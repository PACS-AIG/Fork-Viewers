/**
 * Rev 11 milestone 19, PR 2 (29 Dec 2026; F110): the panes of one link that have come to stand beside each other go to one
 * place, once. Until then nothing that any of them shows is a roll: a pane's first image may be told more than once,
 * before its neighbour's or after it, and need not be the one OHIF then puts the pane on (the image it remembers of that
 * stack).
 */
import { bringBeside, goBy, linkedPanes, linksOffered, showsPrior, type Pane } from './paneLink';
import { oppositeWays, placesOf, spanAt, stackName } from './stackPlaces';

/** A pane whose stack is up: the first image of it has come, or will not. */
interface Opening {
  /** No other opening has it. */
  id: number;
  stack: string;
  /** Up all the while since that opening: a pane is often set up once more where it stands, with what it has. */
  since: number;
  /** It is back with what it had, and has met no other yet. */
  again: boolean;
}
/** Openings, comings and goings, in the order they come. */
let turn = 0;
const up = new Map<string, Opening>();
/** When each pane was set up last. */
const came = new Map<string, number>();
/** What each had as it went last. */
const gone = new Map<string, { stack: string; went: number }>();
const lastIn = new WeakMap<Element, Opening>();

/** The pane's place on the screen is given up, or its stack is taken out of it. */
export function paneGoes(viewportId: string): void {
  const had = up.get(viewportId);
  if (had) {
    gone.set(viewportId, { stack: had.stack, went: ++turn });
    up.delete(viewportId);
  }
}
/** A pane is set up; its first image is still to come. */
export function paneComes(viewportId: string): void {
  paneGoes(viewportId);
  came.set(viewportId, ++turn);
}
export function paneIsUp(viewportId: string, element: Element, ids: readonly string[]): void {
  const [id, stack, stood] = [++turn, stackName(ids), lastIn.get(element)];
  const opening =
    stood?.stack === stack
      ? { ...stood, id }
      : { id, stack, since: id, again: gone.get(viewportId)?.stack === stack };
  up.set(viewportId, opening);
  lastIn.set(element, opening);
}
const openingOf = ({ viewportId, ids }: Pane): Opening | null => {
  const opening = up.get(viewportId);
  return opening?.stack === stackName(ids) ? opening : null;
};
interface Standing {
  pane: Pane;
  opening: Opening;
}
const cameAt = ({ pane }: Standing): number => came.get(pane.viewportId) ?? 0;
/** Whether a pane is back beside one that was up all the while it was away: that one was made large, with the reader's
 *  place in it, and is small again. */
const isBackBeside = (me: Standing, other: Standing): boolean =>
  me.opening.again && other.opening.since < (gone.get(me.pane.viewportId)?.went ?? 0);
/** The pane of a link whose place is kept: one that others are back beside; else today's, never a prior's first image; and
 *  of several the one that stood there before another came, else the first. */
function anchorOf(panes: readonly Standing[]): Standing {
  const todays = panes.filter(({ pane }) => !showsPrior(pane));
  const first = todays.length ? todays : panes;
  const beside = (x: Standing) => panes.filter(y => y !== x);
  return (
    [...todays, ...panes].find(x => beside(x).some(y => isBackBeside(y, x))) ??
    first.find(x => beside(x).some(y => x.opening.since < cameAt(y))) ??
    first[0]
  );
}

/** Whether the series two panes are in are numbered from opposite ends of the body. */
const fromOppositeEnds = (x: Pane, y: Pane): boolean => {
  const [mine, theirs] = [x, y].map(({ ids, index }) => spanAt(placesOf(ids), index));
  return oppositeWays(mine, theirs);
};
/** With links not offered, a pane's first image is a roll as it ever was; but of two numbered from opposite ends it would
 *  take the other to its last. (Of an all-in-one's series, some may be: it is asked at every image.) */
const goesToOnePlace = (x: Pane, y: Pane): boolean => linksOffered() || fromOppositeEnds(x, y);

/** The panes that stand beside each other, both up, two by two, by their link and their openings; two that go by a third exam
 *  also by that one: once it is gone they go to one place anew. */
let met: ReadonlySet<string> = new Set();
function meeting(name: string, anyPlane: boolean, x: Standing, y: Standing): string {
  const [first, second] = [x, y].map(({ opening }) => opening.id).sort((a, b) => a - b);
  return [name, goBy(name, x.pane, y.pane, anyPlane), first, second].join('|');
}
const hasNotMet = (pair: string): boolean => !met.has(pair);
/** Whether the other pane goes along with a roll of this one: not before the two have met. But a prior still on its way up
 *  goes along with today's: it need not show its first image before. */
export function goesAlong(name: string, me: Pane, it: Pane, anyPlane = false): boolean {
  if (!goesToOnePlace(me, it)) {
    return true;
  }
  const [mine, theirs] = [openingOf(me), openingOf(it)];
  if (!mine || !theirs) {
    return !!mine && showsPrior(it) && !showsPrior(me);
  }
  const [x, y] = [
    { pane: me, opening: mine },
    { pane: it, opening: theirs },
  ];
  const haveMet = met.has(meeting(name, anyPlane, x, y));
  if (!haveMet) {
    // (a pair only since the one was rolled into the other's plane: put up by hand, an all-in-one beside a series)
    meetSoon();
  }
  return haveMet;
}

/** The panes of a link that have not met go to one place, as they come up: to the one whose place is kept (anchorOf). */
export function placePanes(): void {
  const now = new Set<string>();
  for (const { name, anyPlane, panes } of linkedPanes()) {
    const standing = panes.flatMap(pane => {
      const opening = openingOf(pane);
      return opening ? [{ pane, opening }] : [];
    });
    const pairs = standing.flatMap((x, i) =>
      standing.slice(i + 1).map(y => meeting(name, anyPlane, x, y))
    );
    const unmet = pairs.filter(hasNotMet);
    pairs.forEach(pair => now.add(pair));
    if (!unmet.length) {
      continue;
    }
    const stays = anchorOf(standing);
    for (const it of standing) {
      const isUnmet = unmet.includes(meeting(name, anyPlane, stays, it));
      if (isUnmet && goesToOnePlace(stays.pane, it.pane)) {
        const [there, goes] = [stays.pane.viewportId, it.pane.viewportId];
        bringBeside(name, there, goes, anyPlane, isBackBeside(it, stays));
      }
    }
    for (const { opening } of standing) {
      opening.again = false;
    }
  }
  met = now;
}

let soon = false;
/** The same a moment later, once OHIF is done with what has just come up: it puts the pane on the image it remembers of
 *  that stack. */
export function meetSoon(): void {
  if (!soon) {
    soon = true;
    setTimeout(() => {
      soon = false;
      placePanes();
    }, 0);
  }
}
