/**
 * Rev 11 milestone 19, F114 (2 Jan 2027): which image is fetched next, and how many at once.
 *
 * Five parts of the viewer ask for images, each by itself, and all of them went at once, up to a hundred: the one the
 * reader was waiting for shared the line with the rest. Here one place decides, by what the reader is doing: what is on
 * screen; the next ones the way they roll, a few behind; the same around the other panes' images, half as many; what the
 * next pages open on; the series list's pictures; then the rest of the stacks on screen. And no more than fill the line.
 *
 * Nothing asked for is called back while the case is read: it waits its turn. (Called back a moment before its pane
 * asked for it, an image left that pane empty for good.) What still waits as the case is left is dropped.
 *
 * Pure: installLoadOrder.ts puts it in Cornerstone's download queue, which every request goes through.
 */

/** A stack on screen. */
export interface PaneNow {
  ids: readonly string[];
  /** The image it shows, or is about to. */
  at: number;
  /** The way it was last rolled. */
  way: 1 | -1;
}
/** How long an image can wait, counted in images ahead of the reader: below 1 it is on screen. */
export type Rank = number;
export interface Reading {
  /** The active one first. */
  panes: readonly PaneNow[];
  /** What the next pages' panes open on, from that image on; the nearest page first. */
  pages: ReadonlyArray<readonly string[]>;
  /** What others than the panes have asked for. */
  asked: ReadonlyArray<{ id: string; rank: Rank }>;
}

/** Of a page not turned to yet: its first image soon, for a few of them make the turn a quick one, and some more later. */
const PAGE_AHEAD = 6;
/** The list's pictures, from here on one for every two images ahead. */
const LIST_FROM = 14;

/** The image needed most of all that are not taken (there already, or on their way), if it cannot wait for `below`. */
export function nextImage(
  { panes, pages, asked }: Reading,
  isTaken: (id: string, rank: Rank) => boolean,
  below: Rank = Infinity
): { id: string; rank: Rank } | null {
  let best: { id: string; rank: Rank } | null = null;
  const offer = (id: string | undefined, rank: Rank): void => {
    if (id !== undefined && rank < below && !isTaken(id, rank)) {
      best = { id, rank };
      below = rank;
    }
  };
  panes.forEach(({ ids, at, way }, i) => {
    const [from, step] = i ? [3, 2] : [0, 1];
    offer(ids[at], i ? 0.5 : 0);
    for (let d = 1; d < ids.length && from + step * d < below; d++) {
      offer(ids[at + d * way], from + step * d);
      offer(ids[at - d * way], from + step * (3 * d + 2));
    }
  });
  pages.forEach((ids, page) =>
    ids.slice(0, PAGE_AHEAD).forEach((id, d) => offer(id, d ? 40 + page + 8 * d : 8 + 2 * page))
  );
  asked.forEach(({ id, rank }) => offer(id, rank));
  return best;
}

/** Until something has come the line is not known: one goes, and one more for every half second without an answer. */
const AT_FIRST_MS = 500;
/** At most ever: a connection takes about a hundred at once. */
const MOST = 100;
/** A CT or MR image's bytes, until one has come. */
const USUAL_SIZE = 500_000;
/**
 * The line is as fast as in the better ones of its last dozen quarters of a second: a pause between images is not its
 * own, and in the best of them bytes may have come in a lump, told late by a busy browser.
 */
const WINDOW_MS = 250;
const WINDOWS = 12;
/** So much more is on its way than the line brings while an answer begins: an image wanted now waits no longer. */
const MARGIN_MS = 150;

/**
 * How much may be on its way: as much as the line brings until the answer to a new request begins, and a little more.
 * So the next one is asked for just before the line would stand idle, and what is wanted now finds it nearly free.
 * Learnt from the bytes as they come.
 */
export function createLine(now: () => number) {
  const live = new Map<string, { since: number; bytes: number }>();
  const came: Array<{ window: number; bytes: number }> = [];
  const waits: number[] = [];
  const sizes: number[] = [];
  const keep = <T>(list: T[], x: T) => {
    list.push(x);
    if (list.length > WINDOWS) {
      list.shift();
    }
  };
  return {
    sent(id: string): void {
      live.set(id, { since: now(), bytes: 0 });
    },
    /** So many bytes of it are there by now. */
    progress(id: string, bytes: number): void {
      const it = live.get(id);
      if (!it || bytes <= it.bytes) {
        return;
      }
      if (!it.bytes) {
        keep(waits, now() - it.since);
      }
      const window = Math.floor(now() / WINDOW_MS);
      if (came.at(-1)?.window !== window) {
        keep(came, { window, bytes: 0 });
      }
      came[came.length - 1].bytes += bytes - it.bytes;
      it.bytes = bytes;
    },
    ended(id: string): void {
      const it = live.get(id);
      if (it?.bytes) {
        keep(sizes, it.bytes);
      }
      live.delete(id);
    },
    /** Whether one more may be sent while these are on their way. */
    hasRoom(ids: readonly string[]): boolean {
      if (!came.length) {
        const first = Math.min(...ids.map(id => live.get(id)!.since));
        return !ids.length || ids.length <= Math.floor((now() - first) / AT_FIRST_MS);
      }
      const size = sizes.length ? sizes.reduce((sum, x) => sum + x, 0) / sizes.length : USUAL_SIZE;
      const toCome = ids.reduce((sum, id) => sum + Math.max(0, size - live.get(id)!.bytes), 0);
      const best = came.map(({ bytes }) => bytes).sort((a, b) => b - a);
      const rate = best[Math.floor(best.length / 4)] / WINDOW_MS;
      return ids.length < MOST && toCome < rate * (Math.min(...waits) + MARGIN_MS);
    },
  };
}

/** A request for an image, as Cornerstone's download queue takes it. */
export interface Ask {
  send: () => unknown;
  /** 'interaction' (a pane's, to show it), 'thumbnail' (the series list's) or 'prefetch'. */
  type: string;
  priority: number;
}
/** What the reader is doing. */
export interface Look extends Pick<Reading, 'panes' | 'pages'> {
  /** The volumes on screen (MPR, 3D): all their images are needed, in the order asked. */
  volumes?: ReadonlyArray<readonly string[]>;
  /** Of the small pictures: one the reader waits for (a pane's scout, the series under the pointer), or one in view. */
  placeOf?: (id: string) => 'now' | 'soon' | undefined;
}
export interface LoadOrderDeps {
  look: () => Look | null;
  isLoaded: (id: string) => boolean;
  /** Asks for an image that nobody has asked for: its request comes back through `add` at once. */
  load: (id: string) => void;
  /** Until the case's first image is drawn, what is on screen goes alone. */
  isHeld: () => boolean;
  now?: () => number;
  soon?: (run: () => void) => void;
  later?: (run: () => void, ms: number) => void;
}

/** The 3D view's own reading of a series (readingSystem/anatomy/volumeLoader.ts) asks at 10; a pane at 5 or less. */
const A_PANES_PRIORITY = 5;
/** A pane asks for an image as it shows it. Older than this and of no stack on screen, it has been left. */
const FRESH_MS = 2000;
/** Nothing of it has come for so long: it stands in nobody's way any more. */
const STUCK_MS = 4000;
/**
 * Fetched and not there: the cache had no room, or it failed (initImageRetry asks for it three times more within seven
 * seconds). By itself it is fetched again only near the reader, 8 seconds later, then 16, and so on up to five minutes;
 * one the archive refuses is not.
 */
const NEAR: Rank = 12;
const AGAIN_MS = 4000;
const AGAIN_AT_MOST_MS = 300_000;

export function createLoadOrder({
  look,
  isLoaded,
  load,
  isHeld,
  now = () => performance.now(),
  soon = run => queueMicrotask(run),
  later = (run, ms) => void setTimeout(run, ms),
}: LoadOrderDeps) {
  const line = createLine(now);
  const waiting = new Map<string, Array<Ask & { at: number }>>();
  const onTheirWay = new Map<string, { isOnScreen: boolean; last: number }>();
  const fetched = new Map<string, { at: number; times: number; isRefused: boolean }>();
  const stacks = new WeakMap<readonly string[], Set<string>>();
  let isPlanned = false;
  let nextLook = Infinity;
  let loading: string | null = null;

  const isIn = (ids: readonly string[], id: string): boolean => {
    let all = stacks.get(ids);
    if (!all) {
      all = new Set(ids);
      stacks.set(ids, all);
    }
    return all.has(id);
  };
  /** How long those can wait that others than the panes asked for. (An image of a stack on screen goes by its distance.) */
  const ranked = ({ panes, volumes = [], placeOf }: Look): Array<{ id: string; rank: Rank }> => {
    const list: Array<{ id: string; rank: Rank }> = [];
    const pictures: Record<'now' | 'soon' | 'later', string[]> = { now: [], soon: [], later: [] };
    const t = now();
    let [volume, view3d, rest] = [0, 0, 0];
    for (const [id, asks] of waiting) {
      const isPicture = asks.some(ask => ask.type === 'thumbnail');
      if (isPicture) {
        pictures[placeOf?.(id) ?? 'later'].push(id);
      }
      if (panes.some(pane => isIn(pane.ids, id))) {
        continue;
      }
      const shown = asks.find(ask => ask.type === 'interaction');
      if (shown && shown.priority <= A_PANES_PRIORITY && t - shown.at < FRESH_MS) {
        // (a pane's that is not on the grid yet; the newest first)
        list.unshift({ id, rank: 0.7 });
      } else if (shown && shown.priority > A_PANES_PRIORITY) {
        list.push({ id, rank: 20 + view3d++ });
      } else if (volumes.some(ids => isIn(ids, id))) {
        list.push({ id, rank: 1.5 + volume++ / 2 });
      } else if (!isPicture) {
        list.push({ id, rank: 60 + rest++ });
      }
    }
    return list.concat(
      pictures.now.map((id, k) => ({ id, rank: 1 + k })),
      [...pictures.soon, ...pictures.later].map((id, k) => ({ id, rank: LIST_FROM + 2 * k }))
    );
  };

  const send = (id: string, { send: go }: Ask): void => {
    try {
      go();
    } catch (error) {
      console.warn('[pacsai-hp] an image could not be asked for', error);
      ended(id);
    }
  };
  const run = (): void => {
    isPlanned = false;
    const reading = look() ?? { panes: [], pages: [] };
    let isMissing = false;
    const isTaken = (id: string, rank: Rank): boolean => {
      if (onTheirWay.has(id)) {
        return true;
      }
      if (waiting.has(id)) {
        return false;
      }
      const before = fetched.get(id);
      if (isLoaded(id) || !before) {
        return isLoaded(id);
      }
      if (rank > NEAR || before.isRefused) {
        return true;
      }
      isMissing = true;
      return now() - before.at < Math.min(AGAIN_AT_MOST_MS, AGAIN_MS * 2 ** before.times);
    };
    const asked = ranked(reading);
    const isHeldNow = isHeld();
    for (;;) {
      const live = [...onTheirWay].filter(([, it]) => now() - it.last < STUCK_MS);
      const onScreen = live.flatMap(([id, it]) => (it.isOnScreen ? [id] : []));
      // What is on screen has the line to itself; and goes alone until the first image is drawn.
      const isForScreen = isHeldNow || onScreen.length > 0 || !line.hasRoom(live.map(([id]) => id));
      if (isForScreen && !line.hasRoom(onScreen)) {
        break;
      }
      const next = nextImage({ ...reading, asked }, isTaken, isForScreen ? 1 : Infinity);
      if (!next) {
        break;
      }
      const { id, rank } = next;
      const asks = waiting.get(id);
      onTheirWay.set(id, { isOnScreen: rank < 1, last: now() });
      line.sent(id);
      if (asks) {
        waiting.delete(id);
        asks.forEach(ask => send(id, ask));
      } else {
        loading = id;
        try {
          load(id);
        } catch (_) {
          ended(id);
        } finally {
          loading = null;
        }
      }
    }
    if (isHeldNow) {
      again(150);
    } else if (isMissing) {
      again(1000);
    } else if (onTheirWay.size) {
      again(STUCK_MS / 2);
    }
  };
  /** Nobody tells when the hold is over, that an image is stuck, or that one can be asked for again. */
  const again = (ms: number): void => {
    const at = now() + ms;
    if (at < nextLook) {
      nextLook = at;
      later(() => {
        if (nextLook === at) {
          nextLook = Infinity;
          kick();
        }
      }, ms);
    }
  };
  /** Something has changed: the reader rolled, a page came, an image came. */
  const kick = (): void => {
    if (!isPlanned) {
      isPlanned = true;
      soon(run);
    }
  };
  function ended(id: string, isRefused = false): void {
    if (onTheirWay.delete(id)) {
      fetched.set(id, { at: now(), times: (fetched.get(id)?.times ?? 0) + 1, isRefused });
      line.ended(id);
      kick();
    }
  }

  return {
    kick,
    add(id: string, ask: Ask): void {
      if (id === loading) {
        send(id, ask);
        return;
      }
      waiting.set(id, [...(waiting.get(id) ?? []), { ...ask, at: now() }]);
      kick();
    },
    progress(id: string, bytes: number): void {
      const it = onTheirWay.get(id);
      if (it) {
        it.last = now();
        line.progress(id, bytes);
        // (there may be room again)
        kick();
      }
    },
    /** It is there, or has failed, for good if the archive refuses it. */
    ended,
    /** The case is left: nobody waits for its images any more, and they may be asked for anew. */
    left(): void {
      waiting.clear();
      fetched.clear();
    },
    counts: () => ({
      waiting: waiting.size,
      onTheirWay: onTheirWay.size,
    }),
  };
}
export type LoadOrder = ReturnType<typeof createLoadOrder>;
