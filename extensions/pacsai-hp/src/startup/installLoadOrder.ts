/**
 * loadOrder.ts in the viewer: in the place of Cornerstone's download queue, which every request for an image goes
 * through, whoever asks (a pane, the series list, the prefetchers, the 3D view). Those ask as they always have.
 *
 * Behind a switch of the viewer's own (window.PACSAI_LOAD_ORDER, from the deploy's VIEWER_LOAD_ORDER): images start to
 * load before the report's app has told its own. Off, nothing here is in place.
 */
import {
  cache,
  Enums,
  eventTarget,
  imageLoader,
  imageLoadPoolManager,
  imageRetrievalPoolManager,
} from '@cornerstonejs/core';
import { getImagePoolGovernor } from './browserImagePoolGovernor';
import { createLoadOrder, type Ask, type LoadOrder, type Look, type PaneNow } from './loadOrder';

declare global {
  interface Window {
    PACSAI_LOAD_ORDER?: unknown;
    /** What waits and what is on its way, for a look in the console. */
    __pacsaiLoadOrder?: LoadOrder['counts'];
  }
}

type DisplaySet = { images?: unknown[]; imageIds?: string[]; unsupported?: boolean };
/** What is used of Cornerstone's viewports; a stack's has all of it. */
interface Viewport {
  type?: string;
  getImageIds?: () => string[];
  getTargetImageIdIndex?: () => number;
  getCurrentImageIdIndex?: () => number;
  getCornerstoneImage?: () => { imageId?: string } | undefined;
  loadImages?: (ids: string[], tell: Viewport) => Promise<unknown>;
}
/** What Cornerstone's queue is asked by its callers. */
interface DownloadQueue {
  addRequest: (
    send: Ask['send'],
    type: string,
    details: { imageId?: string } | undefined,
    priority?: number
  ) => void;
  clearRequestStack: (type: string) => void;
}

/**
 * The archive refuses it or does not have it, and will not next time (initImageRetry goes by the same). A pane's own
 * request is streamed, and has the status in its words only.
 */
export function isRefused(error: unknown): boolean {
  const { status, message } = (error ?? {}) as { status?: number; message?: string };
  const is = status ?? Number(/got status (\d+)/.exec(message ?? '')?.[1]);
  return is >= 400 && is < 500 && is !== 408 && is !== 429;
}

/** What the reader is doing, from the grid, the panes and the case's pages. */
export function createReader({
  servicesManager,
  extensionManager,
}: {
  servicesManager: AppTypes.ServicesManager;
  extensionManager: AppTypes.ExtensionManager;
}) {
  const {
    viewportGridService,
    cornerstoneViewportService,
    displaySetService,
    hangingProtocolService,
  } = servicesManager.services;
  const stacks = new WeakMap<object, { of: number; ids: string[] }>();
  const rolled = new Map<
    string,
    { of: string; at: number; way: 1 | -1; target: number; current: number }
  >();
  let pages: string[][] = [];
  let seen = { at: -Infinity, now: new Set<string>(), soon: new Set<string>() };

  /** A display set's images, in the order of its stack. */
  const idsOf = (uid: string | undefined): string[] => {
    const set = (uid ? displaySetService.getDisplaySetByUID(uid) : undefined) as
      | DisplaySet
      | undefined;
    if (!set?.images?.length || set.unsupported) {
      return [];
    }
    const kept = stacks.get(set);
    if (kept?.of === set.images.length) {
      return kept.ids;
    }
    const source = extensionManager.getActiveDataSource?.()?.[0];
    const ids: string[] = source?.getImageIdsForDisplaySet?.(set) ?? set.imageIds ?? [];
    stacks.set(set, { of: set.images.length, ids });
    return ids;
  };

  const viewportOf = (id: string) =>
    cornerstoneViewportService.getCornerstoneViewport(id) as unknown as Viewport | null | undefined;
  /** What a pane is set up with: nothing yet for one whose volume is still being made, which throws. */
  const ownIds = (viewport: Viewport | null | undefined): string[] => {
    try {
      return viewport?.getImageIds?.() ?? [];
    } catch (_) {
      return [];
    }
  };

  const look = (): Look | null => {
    const grid = viewportGridService.getState();
    const volumes: string[][] = [];
    const panes = [...grid.viewports.values()].flatMap((pane): Array<PaneNow & { id: string }> => {
      const { viewportId: id, viewportOptions } = pane;
      const ids = idsOf(pane.displaySetInstanceUIDs?.[0]);
      if (!ids.length) {
        return [];
      }
      const viewport = viewportOf(id);
      const own = ownIds(viewport);
      const type = own.length ? viewport?.type : (viewportOptions?.viewportType ?? 'stack');
      if (type !== 'stack') {
        volumes.push(own.length ? own : ids);
        return [];
      }
      const was = rolled.get(id)?.of === ids[0] ? rolled.get(id) : undefined;
      // (a pane that stays shows the page before this one until it has taken this one in)
      const isUp = own[0] === ids[0] || own.includes(ids[0]);
      // Rolled, its target goes ahead and the image follows 40 ms later; jumped otherwise, its target stays behind: it is
      // where the one that moved last says.
      const target = isUp ? (viewport?.getTargetImageIdIndex?.() ?? 0) : -1;
      const current = isUp ? (viewport?.getCurrentImageIdIndex?.() ?? target) : -1;
      const { index, preset } = viewportOptions?.initialImageOptions ?? {};
      const at = !isUp
        ? cornerstoneViewportService._getInitialImageIndex(ids.length, index, preset)
        : target !== was?.target
          ? target
          : current !== was.current
            ? current
            : was.at;
      // (the way this stack was last rolled; another one in the same pane begins anew)
      const way = !was || at === was.at ? (was?.way ?? 1) : at > was.at ? 1 : -1;
      rolled.set(id, { of: ids[0], at, way, target, current });
      return [{ id, ids: isUp ? own : ids, at, way }];
    });
    const isActive = (pane: { id: string }) => Number(pane.id === grid.activeViewportId);
    return {
      panes: panes.sort((a, b) => isActive(b) - isActive(a)),
      pages,
      volumes,
      placeOf,
    };
  };

  /** Which small pictures the reader waits for, and which are in view (looked at twice a second at most). */
  const placeOf = (imageId: string): 'now' | 'soon' | undefined => {
    if (performance.now() - seen.at > 500) {
      // (a pane's scout says which image it waits for: ViewportScoutNavigator)
      const scouts = [...document.querySelectorAll<HTMLElement>('[data-scout-image]')];
      seen = {
        at: performance.now(),
        now: new Set(scouts.map(scout => scout.dataset.scoutImage ?? '')),
        soon: new Set(),
      };
      document.querySelectorAll('[id^="thumbnail-"]').forEach(tile => {
        const { top, bottom, height } = tile.getBoundingClientRect();
        const set = displaySetService.getDisplaySetByUID(tile.id.slice('thumbnail-'.length));
        if (height && bottom > 0 && top < window.innerHeight && set?.SeriesInstanceUID) {
          // (the pointer on it runs through the series: useHoverScrub)
          seen[tile.matches(':hover') ? 'now' : 'soon'].add(String(set.SeriesInstanceUID));
        }
      });
    }
    const series = /\/series\/([^/]+)\//.exec(imageId)?.[1] ?? '';
    return seen.now.has(imageId) || seen.now.has(series)
      ? 'now'
      : seen.soon.has(series)
        ? 'soon'
        : undefined;
  };

  /**
   * An image that failed is there after all. Its pane is not told: it would stay empty, or on the image before, for it
   * asks for the image it is at only once.
   */
  const showLate = (imageId: string): void => {
    for (const { viewportId } of viewportGridService.getState().viewports.values()) {
      const viewport = viewportOf(viewportId);
      const isAt = ownIds(viewport)[viewport?.getCurrentImageIdIndex?.() ?? -1] === imageId;
      if (isAt && viewport?.getCornerstoneImage?.()?.imageId !== imageId) {
        void viewport?.loadImages?.([imageId], viewport);
      }
    }
  };

  /** What the pages beside this one open on: the next two, and the one before (turned to, one switched off is skipped). */
  const lookAhead = (): void => {
    try {
      const { stageIndex = 0 } = hangingProtocolService.getState() ?? {};
      const { stages } = hangingProtocolService.getActiveProtocol().protocol;
      const shown = hangingProtocolService.shownByStage();
      const turned = (way: 1 | -1) =>
        shown.filter((_, i) => (i - stageIndex) * way > 0 && stages[i]?.status !== 'disabled');
      pages = [...turned(1).slice(0, 2), ...turned(-1).slice(-1)]
        .flatMap(page => page ?? [])
        .map(({ displaySetInstanceUID }) => idsOf(displaySetInstanceUID))
        .filter(ids => ids.length);
    } catch (_) {
      pages = [];
    }
  };
  const left = (): void => {
    pages = [];
  };
  return { look, lookAhead, showLate, left };
}

export const loadOrderEnabled = (win: Window = window): boolean => win.PACSAI_LOAD_ORDER === '1';

export default function installLoadOrder(managers: Parameters<typeof createReader>[0]): void {
  if (!loadOrderEnabled()) {
    return;
  }
  const { viewportGridService, hangingProtocolService, displaySetService } =
    managers.servicesManager.services;
  const reader = createReader(managers);
  // (as the prefetcher of the panes' stacks asks: initViewportPrefetch)
  const options = {
    requestType: Enums.RequestType.Prefetch,
    priority: 0,
    preScale: { enabled: true },
  };
  const order = createLoadOrder({
    look: () => {
      try {
        return reader.look();
      } catch (_) {
        // (no grid yet)
        return null;
      }
    },
    isLoaded: id => cache.isLoaded(id),
    load: id => {
      imageLoader
        .loadAndCacheImage(id, options)
        // (that it failed is told by an event, to us and to the retry: initImageRetry)
        .catch(() => undefined);
    },
    isHeld: () => getImagePoolGovernor().isHeld('prefetch'),
  });

  // Cornerstone's own queue, in front of this one, holds nothing back: the order says what goes. (With its hundred places
  // the images rolled past kept them all, and a pane was not given the one it was at, there as it was.)
  const { Interaction, Thumbnail, Prefetch } = Enums.RequestType;
  [Interaction, Thumbnail, Prefetch].forEach(type =>
    imageLoadPoolManager.setMaxSimultaneousRequests(type, Infinity)
  );
  const queue = imageRetrievalPoolManager as unknown as DownloadQueue;
  queue.addRequest = (send, type, details, priority = 0) => {
    if (details?.imageId) {
      order.add(details.imageId, { send, type, priority });
    } else {
      send();
    }
  };
  // (as a case is left: extension-cornerstone's onModeExit)
  queue.clearRequestStack = () => {
    reader.left();
    order.left();
  };

  const { IMAGE_LOADED, IMAGE_LOAD_FAILED } = Enums.Events;
  const detail = (event: unknown) =>
    (event as CustomEvent).detail as {
      imageId?: string;
      image?: { imageId?: string };
      loaded?: number;
      error?: unknown;
    };
  const failed = new Set<string>();
  eventTarget.addEventListener(IMAGE_LOADED, e => {
    const id = detail(e).image?.imageId ?? '';
    order.ended(id);
    if (failed.delete(id)) {
      reader.showLate(id);
    }
  });
  eventTarget.addEventListener(IMAGE_LOAD_FAILED, e => {
    const id = detail(e).imageId ?? '';
    failed.add(id);
    order.ended(id, isRefused(detail(e).error));
  });
  eventTarget.addEventListener('cornerstoneimageloadprogress', e =>
    order.progress(detail(e).imageId ?? '', detail(e).loaded ?? 0)
  );

  const { STACK_VIEWPORT_SCROLL, VIEWPORT_NEW_IMAGE_SET } = Enums.Events;
  [STACK_VIEWPORT_SCROLL, VIEWPORT_NEW_IMAGE_SET].forEach(name =>
    document.addEventListener(name, order.kick, true)
  );
  const { GRID_STATE_CHANGED, ACTIVE_VIEWPORT_ID_CHANGED } = viewportGridService.EVENTS;
  [GRID_STATE_CHANGED, ACTIVE_VIEWPORT_ID_CHANGED].forEach(name =>
    viewportGridService.subscribe(name, order.kick)
  );
  // (a little later: the page that comes up goes first)
  let soon: ReturnType<typeof setTimeout> | undefined;
  const ahead = () => {
    clearTimeout(soon);
    soon = setTimeout(() => {
      reader.lookAhead();
      order.kick();
    }, 300);
  };
  hangingProtocolService.subscribe(hangingProtocolService.EVENTS.PROTOCOL_CHANGED, ahead);
  displaySetService.subscribe(displaySetService.EVENTS.DISPLAY_SETS_CHANGED, ahead);
  window.__pacsaiLoadOrder = order.counts;
}
