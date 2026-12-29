/**
 * Rev 11 milestone 19, PR 1 (28 Dec 2026; F108, "an exact Return"): the layout's half of a held place.
 *
 * Hold / Back, the way back from an image and Arrange's Cancel kept the grid and each pane's view
 * (readingDock/viewerPlace.ts), not which layout it was. Back after another prior was picked left the prior's
 * pane without its label, and the next page showed the other prior; after the next page, another grid or another
 * browsing mode, next and previous went on from the wrong one.
 *
 * So what is held with the images: the protocol and its page, the browsing mode in use, which studies are the
 * priors, and what the viewer itself remembers to come back to (the grid before a pane was made large). Put back
 * only where it is no longer so, by hanging that page again; the held grid goes over it at once.
 */
import { DicomMetadataStore } from '@ohif/core';
import {
  useToggleOneUpViewportGridStore,
  useViewportGridStore,
  useViewportsByPositionStore,
} from '@ohif/extension-default';
import { getBrowsingMode, previewBrowsingMode, type BrowsingMode } from '../allinone/browsingMode';
import { getPriorUIDs, getSiblingUIDs, setComparisonRoles } from '../priors/roleRegistry';
import { readingViewerServices } from '../readingDock/session';
import type { HangingPlace } from '../readingDock/viewerPlace';
import { holdLinks, restoreLinks, type HeldLinks } from '../sync/paneLink';
import { runProtocolOver, type ArrangeHanging } from './arrangeSession';

interface HeldHanging {
  protocolId: string;
  stageIndex: number;
  study: string | undefined;
  browsing: BrowsingMode;
  priors: string[];
  siblings: string[];
}
interface Held {
  hanging: HeldHanging | null;
  /** The grid a double-click goes back to from one pane made large. */
  oneUp: unknown;
  /** PR 2 (F110): how the exams were linked, as the reader had lined them up. */
  links: HeldLinks;
}
type Grid = { viewports: Map<string, { viewportId?: string; positionId?: string }> };

const hanging = (): ArrangeHanging | null =>
  (readingViewerServices()?.hangingProtocolService as ArrangeHanging | undefined) ?? null;
const displaySets = () =>
  (
    readingViewerServices()?.displaySetService as
      | { getActiveDisplaySets?: () => Array<{ StudyInstanceUID?: string }> }
      | undefined
  )?.getActiveDisplaySets?.() ?? [];
const sameStudies = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every(uid => b.includes(uid));

function hangingNow(): HeldHanging | null {
  const at = hanging()?.getState?.();
  return at?.protocolId
    ? {
        protocolId: at.protocolId,
        stageIndex: at.stageIndex ?? 0,
        study: at.activeStudyUID,
        browsing: getBrowsingMode(),
        priors: getPriorUIDs(),
        siblings: getSiblingUIDs(),
      }
    : null;
}

export const hangingPlace: HangingPlace = {
  now: () =>
    ({
      hanging: hangingNow(),
      oneUp: useToggleOneUpViewportGridStore.getState().toggleOneUpViewportGridStore,
      links: holdLinks(),
    }) satisfies Held,

  back: value => {
    const held = value as Held;
    restoreLinks(held.links);
    useToggleOneUpViewportGridStore.getState().setToggleOneUpViewportGridStore(held.oneUp);
    const [was, is] = [held.hanging, hangingNow()];
    // (held before the case's prior, or the session's other studies, were found, there is no layout with them in it to
    // come back to: they would be taken off every page)
    const foundSince = (then: string[], now: string[]) => !then.length && now.length > 0;
    if (!was || !is || was.study !== is.study) {
      return false;
    }
    if (foundSince(was.priors, is.priors) || foundSince(was.siblings, is.siblings)) {
      return false;
    }
    const roles = sameStudies(was.priors, is.priors) && sameStudies(was.siblings, is.siblings);
    if (
      roles &&
      was.protocolId === is.protocolId &&
      was.stageIndex === is.stageIndex &&
      was.browsing === is.browsing
    ) {
      return false;
    }
    if (!roles) {
      setComparisonRoles({ priors: was.priors, siblings: was.siblings });
    }
    // (in use, not stored: the mode the reader chose since stays theirs for the next case)
    previewBrowsingMode(was.browsing);
    return runProtocolOver(
      { hanging, displaySets, getStudy: uid => DicomMetadataStore.getStudy(uid) },
      was.protocolId,
      was.stageIndex
    );
  },

  forget: (panes, was) => {
    const isOne = (id: unknown) => typeof id === 'string' && panes.includes(id);
    const holds = (grid: unknown) =>
      [...((grid as Grid | null)?.viewports?.keys() ?? [])].some(isOne);
    // a page left with the panes on it would open with them again: with the reader's own grid instead
    const pages = useViewportGridStore.getState();
    for (const [page, grid] of Object.entries(pages.viewportGridState)) {
      if (holds(grid)) {
        pages.setViewportGridState(page, was);
      }
    }
    const oneUp = useToggleOneUpViewportGridStore.getState();
    if (holds(oneUp.toggleOneUpViewportGridStore)) {
      oneUp.clearToggleOneUpViewportGridStore();
    }
    const byPosition = Object.entries(useViewportsByPositionStore.getState().viewportsByPosition);
    if (byPosition.some(([, v]) => isOne((v as { viewportId?: string })?.viewportId))) {
      useViewportsByPositionStore.setState({
        viewportsByPosition: Object.fromEntries(
          byPosition.filter(([, v]) => !isOne((v as { viewportId?: string })?.viewportId))
        ),
      });
    }
  },
};
