/**
 * Rev 11 milestone 19, PR 2 (29 Dec 2026; F110): the links between panes (./paneLink) over the live viewer: which panes
 * are linked, from the grid (the layouts name each pane's links), and what each shows, from cornerstone.
 */
import { Enums, eventTarget, getEnabledElement, metaData } from '@cornerstonejs/core';
import { stopCoasts } from '../momentum/initMomentumScroll';
import { getShownRole } from '../priors/roleRegistry';
import { getImagePlane } from '../utils/getImagePlane';
import { aboutInPlane, planeOfImageId } from './createAllInOneScrollSynchronizer';
import { about } from './createScrollSyncSynchronizer';
import { sawImage, sawMove, sawScroll, sendPane, sentTo } from './followSynchronizer';
import { BY_HAND, panesChanged, setLinkHost, type Pane, type PaneOnScreen } from './paneLink';
import { listenToPane, watchRollAlone } from './rollAlone';
import { meetSoon, paneComes, paneGoes, paneIsUp } from './stackOpening';
import { setMetadataReader, stackName } from './stackPlaces';

/** The two scroll links, and whether each goes through every plane. */
const SCROLL_LINKS: Readonly<Record<string, boolean>> = {
  pacsaiscroll: false,
  pacsaiallinonescroll: true,
};

interface StackLike {
  type?: string;
  getImageIds?: () => string[];
  getCurrentImageIdIndex?: () => number;
}

export default function initPaneLinks({
  servicesManager,
}: {
  servicesManager: AppTypes.ServicesManager;
}): void {
  const {
    viewportGridService,
    cornerstoneViewportService,
    hangingProtocolService,
    displaySetService,
  } = servicesManager.services;
  if (!viewportGridService || !cornerstoneViewportService) {
    return;
  }

  const pane = (viewportId: string): Pane | null => {
    const viewport = cornerstoneViewportService.getCornerstoneViewport(viewportId) as unknown as
      | StackLike
      | null
      | undefined;
    const ids = viewport?.type === 'stack' ? (viewport.getImageIds?.() ?? []) : [];
    const index = viewport?.getCurrentImageIdIndex?.() ?? 0;
    return ids.length ? { viewportId, ids, index, sentTo: sentTo(viewportId) } : null;
  };
  /** The plane a pane's series is cut in, as the layouts ask it (../protocols/hangingAttributes): a head's by its exam's
   *  own axials, so once more when another series of that exam has come. The all-in-one holds every plane: there it is that
   *  of the image, as its own link has it. */
  const planes = new WeakMap<object, { of: number; plane: string | undefined }>();
  const planeShown = ({ viewportId, ids, index }: Pane): string | undefined => {
    const [uid] =
      viewportGridService.getState()?.viewports?.get(viewportId)?.displaySetInstanceUIDs ?? [];
    const displaySet = uid ? displaySetService?.getDisplaySetByUID(uid) : undefined;
    if (!displaySet) {
      return undefined;
    }
    if ((displaySet as { isAllInOne?: boolean }).isAllInOne) {
      return planeOfImageId(ids[index]);
    }
    const own = displaySetService
      .getActiveDisplaySets()
      .filter(d => d.StudyInstanceUID === displaySet.StudyInstanceUID);
    const known = planes.get(displaySet);
    if (known?.of === own.length) {
      return known.plane;
    }
    const plane = getImagePlane(displaySet, own);
    planes.set(displaySet, { of: own.length, plane });
    return plane;
  };
  const roleOf = (study: string) =>
    getShownRole(study, hangingProtocolService?.getState?.()?.activeStudyUID);
  setMetadataReader((module, imageId) => metaData.get(module, imageId));
  setLinkHost({
    panes: () => {
      const viewports = [...(viewportGridService.getState()?.viewports?.values() ?? [])];
      const named = viewports.flatMap(({ viewportId, viewportOptions }): PaneOnScreen[] =>
        (viewportOptions?.syncGroups ?? []).flatMap((group: unknown) => {
          const { type, id } = (typeof group === 'string' ? { type: group } : group) as {
            type: string;
            id?: string;
          };
          return type in SCROLL_LINKS
            ? [{ viewportId, link: id ?? type, anyPlane: SCROLL_LINKS[type] }]
            : [];
        })
      );
      const linksOf = (id: string, of: readonly PaneOnScreen[]) =>
        of.filter(p => p.viewportId === id);
      const shared = named.filter(p => named.some(q => q !== p && q.link === p.link));
      // A pane kept as the reader hangs another beside it still names its page's link, and is alone in it: that counts
      // for none, beside another that no layout links. (Made large, a pane is alone as well, and keeps its link.)
      const loose = viewports.filter(v => !linksOf(v.viewportId, shared).length);
      const layoutLinks = loose.length > 1 ? shared : named;
      return viewports.flatMap(({ viewportId }) => {
        const own = linksOf(viewportId, layoutLinks);
        return own.length ? own : [{ viewportId, link: BY_HAND, anyPlane: false }];
      });
    },
    pane,
    // (any exam but today's and its session's: the reader may hang one that is not the case's chosen prior)
    isPrior: study => !['current', 'sibling'].includes(roleOf(study) ?? ''),
    isToday: study => roleOf(study) === 'current',
    inOnePlane: (x, y) => {
      const plane = planeShown(x);
      return plane !== undefined && plane === planeShown(y);
    },
    about: (from, to, anyPlane) => (anyPlane ? aboutInPlane : about)(from.ids, from.index, to.ids),
    send: sendPane,
    rest: stopCoasts,
  });

  const { GRID_STATE_CHANGED, LAYOUT_CHANGED, VIEWPORTS_READY } = viewportGridService.EVENTS;
  for (const event of [GRID_STATE_CHANGED, LAYOUT_CHANGED, VIEWPORTS_READY]) {
    viewportGridService.subscribe(event, panesChanged);
  }
  watchRollAlone();

  const {
    ELEMENT_DISABLED,
    ELEMENT_ENABLED,
    PRE_STACK_NEW_IMAGE,
    STACK_NEW_IMAGE,
    STACK_VIEWPORT_SCROLL,
    VIEWPORT_NEW_IMAGE_SET,
  } = Enums.Events;
  type Told = {
    element?: HTMLDivElement;
    viewportId?: string;
    imageIds?: string[];
  };
  const toldOf = (event: Event): Told => (event as CustomEvent<Told>).detail ?? {};
  const heard = new WeakSet<HTMLElement>();
  const listen = (element: HTMLDivElement) => {
    const name = () => getEnabledElement(element)?.viewportId;
    const on = (type: string, does: (viewportId: string, event: Event) => void) =>
      element.addEventListener(type, event => {
        const viewportId = name();
        if (viewportId) {
          does(viewportId, event);
        }
      });
    listenToPane(element, name);
    on(STACK_VIEWPORT_SCROLL, sawScroll);
    on(PRE_STACK_NEW_IMAGE, sawMove);
    on(STACK_NEW_IMAGE, viewportId => {
      sawImage(viewportId);
      panesChanged();
    });
    on(VIEWPORT_NEW_IMAGE_SET, (viewportId, event) => {
      const { imageIds = [] } = toldOf(event);
      // (told late of a stack that is no longer in the pane, it says nothing of the one that is)
      if (stackName(imageIds) === stackName(pane(viewportId)?.ids ?? [])) {
        paneIsUp(viewportId, element, imageIds);
        meetSoon();
        panesChanged();
      }
    });
  };
  eventTarget.addEventListener(ELEMENT_DISABLED, event => paneGoes(toldOf(event).viewportId ?? ''));
  eventTarget.addEventListener(ELEMENT_ENABLED, event => {
    const { element, viewportId = '' } = toldOf(event);
    paneComes(viewportId);
    if (element && !heard.has(element)) {
      heard.add(element);
      listen(element);
    }
  });
}
