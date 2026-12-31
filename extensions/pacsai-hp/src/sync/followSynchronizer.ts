/**
 * Rev 11 milestone 19, PR 2 (29 Dec 2026; F110): what the two scroll links have in common (createScrollSyncSynchronizer,
 * createAllInOneScrollSynchronizer), out of which each was made: as a pane shows another image, the panes linked with it
 * go along. Each says where to, by a pane's place in the scan.
 *
 * While links are offered, how two exams are linked (./paneLink) says where to, and every pane is heard by itself
 * (sawImage), not through the synchronizers: these hear nothing of a pane that stays on the screen until a third of a
 * second after its page has changed (./initScrollSyncBinding).
 */
import {
  getEnabledElementByViewportId,
  Enums as CoreEnums,
  utilities as csUtils,
} from '@cornerstonejs/core';
import { SynchronizerManager, Synchronizer } from '@cornerstonejs/tools';
import { besideOf, goesAlone, linkedPanes, linkMarkOf, linksOffered, type Pane } from './paneLink';
import { isPlacedByCode } from './placedByCode';
import { isRolledAlone } from './rollAlone';
import { goesAlong } from './stackOpening';
import { stackName } from './stackPlaces';

const { createSynchronizer } = SynchronizerManager;

/** The image of the other stack at the same place in the scan as this one's. */
export type About = (ids: readonly string[], index: number, others: readonly string[]) => number;

interface StackLike {
  getCurrentImageIdIndex: () => number;
  /** The image it is on its way to. */
  getTargetImageIdIndex?: () => number;
  /** Cornerstone's own, not told of in its types: an image not loaded yet is asked for a moment later. */
  debouncedTimeout?: number;
  scroll?: (by: number, waits?: boolean) => void;
  getImageIds: () => string[];
  element: HTMLDivElement;
}
const stackOf = (viewportId: string): StackLike | null => {
  const viewport = getEnabledElementByViewportId(viewportId)?.viewport as unknown as
    | Partial<StackLike>
    | undefined;
  return viewport?.getCurrentImageIdIndex && viewport.getImageIds && viewport.element
    ? (viewport as StackLike)
    : null;
};

const paneOf = (viewportId: string, stack: StackLike): Pane => ({
  viewportId,
  ids: stack.getImageIds(),
  index: stack.getCurrentImageIdIndex(),
});

// Going along is no roll of the reader's. `updating` covers what happens at once; `sent` what comes later: the pane's own
// new image, once it has loaded. It is ours while the pane is on its way to where it was last sent, or there: that image,
// one it was sent to before (one that takes seconds from a far archive must not pull the reader's own pane back), or the
// one it stood on (told again: a pane that opens loads its first image more than once). The reader's own roll of the pane
// gives it another place to go to, a jump another image, and a pane made anew has another element: each ends it, in a pane
// alone on screen too (sawImage). Never used up by the first event: a link bound again can leave a second listener on the
// element (cornerstone cannot take one off), and each asks.
let updating = false;
const sent = new WeakMap<Element, { name: string; images: readonly number[] }>();
/** The images a pane was sent to, in turn; null: it was not, as it is. */
function sentOf({ element }: StackLike, ids: readonly string[]): readonly number[] | null {
  const to = sent.get(element);
  return to?.name === stackName(ids) ? to.images : null;
}
/** Where a pane was sent last. Not cornerstone's own target: that is an old one after a jump that was no roll (the CT
 *  findings' own). */
export function sentTo(viewportId: string): number | undefined {
  const stack = stackOf(viewportId);
  const images = stack && sentOf(stack, stack.getImageIds());
  return images?.[images.length - 1];
}
function isSentTo(pane: Pane, stack: StackLike, index: number, stood: readonly number[]): void {
  const images = [...(sentOf(stack, pane.ids) ?? stood), index];
  sent.set(stack.element, { name: stackName(pane.ids), images });
}

/** `once`: a single move, not one of a roll. Its image is asked for at once: a pane that opens is often resized a moment
 *  later, and put back on the image it is on. */
function send(pane: Pane, stack: StackLike, index: number, once = false): void {
  // (the image the reader last moved it to is no longer waited for: it may never come now, or it is this one)
  moved.delete(pane.viewportId);
  const target = stack.getTargetImageIdIndex?.() ?? pane.index;
  if (pane.index === index && target === index) {
    return;
  }
  // (with links not offered, the image it stood on is a roll when it is told again, as it ever was)
  isSentTo(pane, stack, index, once || linksOffered() ? [pane.index] : []);
  updating = true;
  try {
    // (an image asked for a moment ago, not loaded yet, is asked for after this one all the same: cornerstone's timer
    // is left running, and the pane would end there)
    clearTimeout(stack.debouncedTimeout);
    // (a scroll, or jumpToSlice as the scroll bar does: the bar and the image number go along, as with a bare index they
    // do not)
    if (once && stack.scroll) {
      stack.scroll(index - target, false);
    } else {
      csUtils.jumpToSlice(stack.element, { imageIndex: index, debounceLoading: true });
    }
  } finally {
    updating = false;
  }
}
function isOnItsWay(pane: Pane, stack: StackLike): boolean {
  const images = sentOf(stack, pane.ids) ?? [];
  const last = images[images.length - 1];
  return images.includes(pane.index) && (stack.getTargetImageIdIndex?.() ?? last) === last;
}
function wasSent(pane: Pane, stack: StackLike): boolean {
  const is = isOnItsWay(pane, stack);
  if (!is) {
    sent.delete(stack.element);
  } else if (pane.index === sentTo(pane.viewportId)) {
    // (it is there: what it passed is no longer on its way)
    sent.set(stack.element, { name: stackName(pane.ids), images: [pane.index] });
  }
  return is;
}
/** Moves a pane to an image as going along does, by its name. */
export function sendPane(viewportId: string, index: number, opens = false): void {
  const stack = stackOf(viewportId);
  if (stack) {
    send(paneOf(viewportId, stack), stack, index, opens);
  }
}
/** Whether the image a pane shows is a roll of the reader's: not where it was sent, nor where it has just been put back
 *  (Return, Back: every pane has its own image already). */
const isRoll = (pane: Pane, stack: StackLike): boolean =>
  !wasSent(pane, stack) && !isPlacedByCode(pane.viewportId, pane.ids[pane.index]);
/** When each pane was moved last, as a turn, and to which image: by the reader or by a jump, not as it went along. */
const moved = new Map<string, { turn: number; to: number }>();
/** The image each told of last. */
const told = new Map<string, number>();
let turn = 0;
/** Whether a pane has been moved since that one was, and its own image is still to come. */
function isMovedSince(it: Pane, me: Pane): boolean {
  const [theirs, mine] = [it, me].map(({ viewportId }) => moved.get(viewportId));
  return !!theirs && theirs.turn > (mine?.turn ?? 0) && theirs.to !== told.get(it.viewportId);
}
/** A pane asks for another image, by a roll or a jump: it is no longer on its way to where it was sent. */
export function sawMove(viewportId: string): void {
  const stack = updating ? null : stackOf(viewportId);
  const pane = stack && paneOf(viewportId, stack);
  if (pane && !isOnItsWay(pane, stack)) {
    moved.set(viewportId, { turn: ++turn, to: pane.index });
    sent.delete(stack.element);
  }
}
/** A pane shows another image, linked or not: the panes it shares a link with go along. But not one that has been moved
 *  since: its own image will take this one along. */
export function sawImage(viewportId: string): void {
  const stack = stackOf(viewportId);
  const me = stack && paneOf(viewportId, stack);
  if (!me) {
    return;
  }
  told.set(viewportId, me.index);
  if (!isRoll(me, stack) || !linksOffered()) {
    return;
  }
  for (const { name, anyPlane, panes } of linkedPanes()) {
    const others = panes.filter(pane => pane.viewportId !== viewportId);
    for (const it of others.length < panes.length ? others : []) {
      const target = isMovedSince(it, me) ? null : stackOf(it.viewportId);
      const index =
        target && goesAlong(name, me, it, anyPlane) ? besideOf(name, me, it, anyPlane) : null;
      if (target && index !== null) {
        send(it, target, index);
      }
    }
  }
}
/** A pane is going to another image. Rolled by itself (./rollAlone), it takes no other along, though its images come
 *  seconds later from a far archive; and its links go on from there. */
export function sawScroll(viewportId: string): void {
  const stack = updating ? null : stackOf(viewportId);
  if (!stack) {
    return;
  }
  const pane = paneOf(viewportId, stack);
  const target = stack.getTargetImageIdIndex?.() ?? pane.index;
  moved.set(viewportId, { turn: ++turn, to: target });
  const alone = isRolledAlone(viewportId) && linkMarkOf(viewportId) !== null;
  if (alone && !isPlacedByCode(viewportId, pane.ids[target])) {
    isSentTo(pane, stack, target, [pane.index]);
    goesAlone(viewportId, target);
  } else if (!isOnItsWay(pane, stack)) {
    sent.delete(stack.element);
  }
}

export default function createFollowSynchronizer(
  synchronizerName: string,
  about: About,
  options: {
    /** The link does nothing for this pair, and why. */
    dead?: (reason: string, sourceId: string, targetId: string, detail?: unknown) => void;
    trace?: (what: string, detail: Record<string, unknown>) => void;
  } = {}
): Synchronizer {
  const { dead, trace } = options;

  const callback = (
    synchronizer: Synchronizer,
    { viewportId: sourceId }: { viewportId: string },
    { viewportId: targetId }: { viewportId: string }
  ) => {
    if (updating || linksOffered()) {
      return;
    }
    const [source, target] = [stackOf(sourceId), stackOf(targetId)];
    if (!source || !target) {
      dead?.('not a stack viewport (volume hang / not enabled yet?)', sourceId, targetId, {
        source: !!source,
        target: !!target,
      });
      return;
    }
    const [from, to] = [paneOf(sourceId, source), paneOf(targetId, target)];
    if (!from.ids.length || !to.ids.length) {
      dead?.('empty image stack', sourceId, targetId, { from: from.ids.length, to: to.ids.length });
      return;
    }

    if (!isRoll(from, source)) {
      trace?.('echo suppressed', { viewportId: sourceId, index: from.index });
      return;
    }
    if (goesAlong(synchronizer?.id ?? synchronizerName, from, to)) {
      const index = about(from.ids, from.index, to.ids);
      trace?.('map', { source: sourceId, target: targetId, from: from.index, index });
      send(to, target, index);
    }
  };

  return createSynchronizer(synchronizerName, CoreEnums.Events.STACK_NEW_IMAGE, callback);
}
