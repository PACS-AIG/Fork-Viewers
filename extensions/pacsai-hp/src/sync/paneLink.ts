/**
 * Rev 11 milestone 19, PR 2 (29 Dec 2026; F110): how today's images and a prior's roll together, said on the panes and
 * the reader's to end and to make.
 *
 * Two exams on a page are, for the whole case,
 *   - about: the other follows by its place in the scan, as it always has. What a page opens with;
 *   - apart: each rolls alone;
 *   - here: the reader has lined the two up, and from there they roll together in millimetres.
 *
 * A line-up is one place in both exams, and from there each goes along its own slices, as far through the one as through
 * the other: a head is cut along nearly the same line of it each time, however it lies in the scanner (on dev it lay up
 * to 76 degrees turned from one exam to the next, where a shift from one patient space to the other was off by up to 2 cm
 * at the scan's ends). All the series of an exam lie in one space (49 of dev's 49 exams), so the two go by it on every page
 * that shows them in that plane. It is the reader's own: nothing is matched or registered, and nothing is measured from
 * it. Of the case only, never saved.
 *
 * What a layout links opens `about`. A comparison's panes (readingDock/comparePair.ts), and two exams beside each other
 * that no layout links (hung by hand, or by a page that leaves them apart), have links of their own, which open `apart`;
 * a comparison's is gone with it.
 *
 * Off (`LINKED_SCROLL` in the app, told by the reading dock) every link is `about`, and nothing is said.
 */
import { isPlacedByCode } from './placedByCode';
import {
  atLevelOf,
  dot,
  facing,
  haveLevelsInCommon,
  lieAcross,
  placesOf,
  plus,
  spanAt,
  type ImagePlace,
  type Span,
  type Vec3,
} from './stackPlaces';

/** A pane's stack, and the image it is on. */
export interface Pane {
  viewportId: string;
  ids: readonly string[];
  index: number;
  /** The image it was sent to last as it went along with another: it may still be on its way there. */
  sentTo?: number;
}
const going = (pane: Pane): Pane => ({ ...pane, index: pane.sentTo ?? pane.index });
/** A pane's own link: by its layout, else BY_HAND. `anyPlane`: it goes through every plane (the all-in-one). */
export interface PaneOnScreen {
  viewportId: string;
  link: string;
  anyPlane: boolean;
}
export interface LinkHost {
  panes: () => readonly PaneOnScreen[];
  /** A pane's stack now; null where it shows none. */
  pane: (viewportId: string) => Pane | null;
  /** An earlier exam: it goes to today's level, never today's to its. */
  isPrior: (study: string) => boolean;
  /** Whether two panes show one plane by the name their layout and their own label give it: the patient's, not the
   *  scanner's. (In the all-in-one the scanner's, as its own link has it.) */
  inOnePlane: (x: Pane, y: Pane) => boolean;
  /** The image of the other pane at the same place in the scan, as that link goes by it. */
  about: (from: Pane, to: Pane, anyPlane: boolean) => number;
  /** Moves a pane to an image, as going along with another does; `opens`: one that has just come up. */
  send: (viewportId: string, index: number, opens?: boolean) => void;
}

/** What a pane's mark says. `ended`: the other goes on past this scan's end. `about-only` and `apart-about`: there is
 *  nothing in the images to line up by, or they lie too far turned for it, so linking them is `about` again. */
export type LinkMark = 'about' | 'about-only' | 'here' | 'ended' | 'apart' | 'apart-about';
export type LinkAsk = 'link' | 'unlink' | 'toggle';

/** One exam's half of a line-up: the series it was made on, its plane and its space, and the place: the middle of the
 *  picture that was up. */
interface Side {
  study: string;
  series: string | null;
  space: string | null;
  normal: Vec3;
  centre: Vec3;
}
interface LineUp {
  a: Side;
  b: Side;
}
interface Link {
  apart: boolean;
  /** The newest first; one for each plane. */
  lineUps: readonly LineUp[];
}
export type HeldLinks = ReadonlyMap<string, Link>;

/** The links that open apart, by name: a comparison's, and that of panes no layout has linked. */
export const COMPARE_LINK = 'pacsai-compare';
export const BY_HAND = 'pacsai-by-hand';
const OPEN_APART: readonly string[] = [COMPARE_LINK, BY_HAND];

const ABOUT: Link = { apart: false, lineUps: [] };
const APART: Link = { apart: true, lineUps: [] };

let offered = false;
let host: LinkHost | null = null;
let links: HeldLinks = new Map();
const listeners = new Set<() => void>();

const tell = () => listeners.forEach(listener => listener());
export function subscribeLinks(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setLinkHost(next: LinkHost | null): void {
  host = next;
}
let looking = false;
/** Two exams beside each other are earlier and later, or both earlier; not two of today's session (the whole spine). */
const isOfTwoTimes = (x: string, y: string): boolean =>
  host?.isPrior(x) === true || host?.isPrior(y) === true;
/** Other panes, another stack in one, or another image (its scan ends, the all-in-one comes to a plane not lined up):
 *  what each says is looked at again, once they have settled. */
export function panesChanged(): void {
  if (offered && !looking) {
    looking = true;
    setTimeout(() => {
      looking = false;
      tell();
    }, 0);
  }
}
/** The app's switch, once the reading dock knows it. */
export function offerLinks(on: boolean): void {
  if (on !== offered) {
    offered = on;
    tell();
  }
}
export const linksOffered = (): boolean => offered;

// ---- the links of the case ---------------------------------------------------------------------

/** Two exams have one link on all of the case's pages, whichever layout's it is. */
const keyOf = (link: string, x: string, y: string): string =>
  [OPEN_APART.includes(link) ? link : 'page', ...[x, y].sort()].join('|');
const isCompared = (key: string): boolean => key.startsWith(`${COMPARE_LINK}|`);
const linkOf = (key: string): Link =>
  links.get(key) ?? (OPEN_APART.some(link => key.startsWith(`${link}|`)) ? APART : ABOUT);
function setLink(key: string, link: Link): void {
  links = new Map(links).set(key, link);
  tell();
}

/** The links as they are, for a held place; and back to them. */
export const holdLinks = (): HeldLinks => links;
export function restoreLinks(held: HeldLinks): void {
  if (held !== links) {
    links = held;
    tell();
  }
}
/** Another case. */
export const forgetLinks = (): void => restoreLinks(new Map());

/** A comparison of these two exams opens: each rolls alone. What was lined up in an earlier one of them is kept. */
export function openCompared(today: string, prior: string): void {
  const key = keyOf(COMPARE_LINK, today, prior);
  setLink(key, { ...linkOf(key), apart: true });
}
/** Whether the reader has linked the two in the comparison. */
export const isComparedLinked = (today: string, prior: string): boolean =>
  offered && !linkOf(keyOf(COMPARE_LINK, today, prior)).apart;
/** The comparison is over, and its links with it. */
export function endCompared(): void {
  const rest = [...links].filter(([key]) => !isCompared(key));
  if (rest.length < links.size) {
    restoreLinks(new Map(rest));
  }
}

// ---- one place in two exams --------------------------------------------------------------------

type Placed = ImagePlace & { study: string; normal: Vec3; centre: Vec3 };
const isPlaced = (image: ImagePlace | undefined): image is Placed =>
  !!image?.study && !!image.normal && !!image.centre;
const isOf = (side: Side, image: ImagePlace | undefined): image is Placed =>
  isPlaced(image) &&
  image.study === side.study &&
  image.space === side.space &&
  (side.space !== null || image.series === side.series) &&
  haveLevelsInCommon(image.normal, side.normal);

interface Found {
  index: number;
  /** The place is past this scan's end: the image is its last one there. */
  ended: boolean;
  /** Not as the reader lined the two up: they are not, or one is on a picture that is no level (a planning picture). */
  about?: boolean;
}
/** The image of one series of a stack nearest a place, `near` deciding between two as near; of several at that level (two
 *  echoes), the `nth`. */
function nearestIn(
  stack: readonly ImagePlace[],
  at: number,
  point: Vec3,
  near: number,
  nth: number
): Found | null {
  const span = spanAt(stack, at);
  let [best, off] = [-1, Infinity];
  for (let i = span.from; i <= span.to; i++) {
    const image = stack[i];
    if (!isPlaced(image) || span.strays.has(i)) {
      continue;
    }
    const away = Math.abs(dot(point, image.normal) - dot(image.centre, image.normal));
    const asNear = Math.abs(away - off) < 0.01;
    if (asNear ? Math.abs(i - near) < Math.abs(best - near) : away < off) {
      [best, off] = [i, away];
    }
  }
  if (best < 0 || !span.normal) {
    return null;
  }
  const level = dot(point, span.normal);
  const reach = span.step / 2 + 0.5;
  const same = atLevelOf(stack, best);
  return {
    index: same[Math.min(nth, same.length - 1)],
    ended: level < span.low - reach || level > span.high + reach,
  };
}
/** The place in the other exam of an image of this one: as far from where the two were lined up along the other scan's
 *  slices as it is along its own. Axials angled to each disc are not cut along one line: there it is the same step through
 *  the patient; null: it cannot be told, for the other scan lies turned from it. */
function placeIn(theirs: Side, mine: Side, image: Placed, scan: Span, other: Span): Vec3 | null {
  const step = plus(image.centre, mine.centre, -1);
  if (!scan.normal || !other.normal) {
    return null;
  }
  if (!scan.parallel || !other.parallel) {
    return haveLevelsInCommon(scan.normal, other.normal) ? plus(theirs.centre, step) : null;
  }
  const onward = facing(other.normal, facing(theirs.normal, mine.normal));
  return plus(theirs.centre, onward, dot(step, facing(scan.normal, mine.normal)));
}
/** Where a stack shows the place another shows at `from`, as the two exams were lined up in its plane. Null: they were
 *  not. */
function lined(
  lineUps: readonly LineUp[],
  own: readonly ImagePlace[],
  from: number,
  stack: readonly ImagePlace[],
  near: number
): Found | null {
  const image = own[from];
  for (const { a, b } of lineUps) {
    for (const [mine, theirs] of [
      [a, b],
      [b, a],
    ] as const) {
      if (!isOf(mine, image)) {
        continue;
      }
      // Two series lined up stay opposite each other (the all-in-one holds more); else the one the link goes to.
      const like =
        mine.series === image.series
          ? stack.findIndex(p => p.series === theirs.series && isOf(theirs, p))
          : -1;
      if (like >= 0 || isOf(theirs, spanAt(stack, near).middle)) {
        const nth = atLevelOf(own, from).indexOf(from);
        const at = like < 0 ? near : like;
        const point = placeIn(theirs, mine, image, spanAt(own, from), spanAt(stack, at));
        return point && nearestIn(stack, at, point, near, nth);
      }
    }
  }
  return null;
}

const imageOf = (pane: Pane): ImagePlace | undefined => placesOf(pane.ids)[pane.index];
/** The series a pane is in, whatever picture of it is up. */
const seriesIn = (pane: Pane): Span => spanAt(placesOf(pane.ids), pane.index);
/** How two series can go together. `levels`: they can be lined up, for they have levels in common; or they are one plane by
 *  name, each cut in one go, of a patient whose head lay turned further than that from one exam to the other (two scans 48
 *  and two 77 degrees apart on dev). `about`: only by about, for they do not say how they lie, or are angled to each disc
 *  and turned as well. Null: they lie across each other. */
function fitOf(x: Span, y: Span, areOnePlane: () => boolean): 'levels' | 'about' | null {
  if (!x.normal || !y.normal) {
    return 'about';
  }
  if (haveLevelsInCommon(x.normal, y.normal)) {
    return 'levels';
  }
  if (lieAcross(x.normal, y.normal) || !areOnePlane()) {
    return null;
  }
  return x.parallel && y.parallel ? 'levels' : 'about';
}
const fitIn = (from: Pane, to: Pane) =>
  fitOf(seriesIn(from), seriesIn(to), () => host?.inOnePlane(from, to) === true);
/** Whether a link goes between two panes; the reader's own only where they can be lined up. */
function goesBetween(link: string, from: Pane, to: Pane): boolean {
  const fit = fitIn(from, to);
  return fit === 'levels' || (fit === 'about' && !OPEN_APART.includes(link));
}
/** Whether two series beside each other could be lined up, `onePlane` by name. */
export const couldLineUp = (
  ids: readonly string[],
  others: readonly string[],
  onePlane: boolean
): boolean => {
  const [x, y] = [ids, others].map(images =>
    spanAt(placesOf(images), Math.floor(images.length / 2))
  );
  return ids.length > 1 && others.length > 1 && fitOf(x, y, () => onePlane) === 'levels';
};
/** A picture of its series' own levels, and not one that lies by itself. */
const isLevel = (pane: Pane): boolean => !seriesIn(pane).strays.has(pane.index);
/** The link of two panes that show two exams; null: one exam's own panes, whose images are the same. */
function linkBetween(name: string, from: Pane, to: Pane): { key: string; link: Link } | null {
  const [x, y] = [imageOf(from)?.study, imageOf(to)?.study];
  if (!offered || !x || !y || x === y) {
    return null;
  }
  const key = keyOf(name, x, y);
  return { key, link: linkOf(key) };
}

/** Where the other pane of a link goes as one is rolled, or null: it stays. `near` is where it would go by its place in
 *  the scan. */
function placeBeside(
  name: string,
  from: Pane,
  to: Pane,
  near: number,
  anyPlane: boolean
): Found | null {
  const byAbout = { index: near, ended: false, about: true };
  const between = linkBetween(name, from, to);
  if (!between) {
    return byAbout;
  }
  const [own, stack] = [placesOf(from.ids), placesOf(to.ids)];
  if (between.link.apart || (!anyPlane && !goesBetween(name, from, { ...to, index: near }))) {
    return null;
  }
  return lined(between.link.lineUps, own, from.index, stack, near) ?? byAbout;
}
export const follow = (
  name: string,
  from: Pane,
  to: Pane,
  near: number,
  anyPlane = false
): number | null => placeBeside(name, from, to, near, anyPlane)?.index ?? null;
/** Where this pane stands of a link as the reader lined the two up, each of them on an image that says so; null: they
 *  roll together by about here (the all-in-one, come to a plane not lined up). */
function linedPlace({ lineUps }: Link, me: Pane, it: Pane): Found | null {
  const [mine, theirs] = [
    lined(lineUps, placesOf(it.ids), it.index, placesOf(me.ids), me.index),
    lined(lineUps, placesOf(me.ids), me.index, placesOf(it.ids), it.index),
  ];
  return theirs && mine;
}
/** Of two panes, whether this one shows the earlier exam. */
export const showsPrior = (pane: Pane): boolean => {
  const study = imageOf(pane)?.study;
  return !!study && host?.isPrior(study) === true;
};

/** Whether two panes can be lined up as they stand: each is on a picture that says where it lies. */
const canLineUp = (from: Pane, to: Pane): boolean =>
  [from, to].every(pane => isPlaced(imageOf(pane)) && isLevel(pane)) &&
  fitIn(from, to) === 'levels';
/** The two are at one place now: from here on they roll together. False: nothing in the images to line up by. */
function lineUp(name: string, from: Pane, to: Pane): boolean {
  const between = linkBetween(name, from, to);
  const [x, y] = [imageOf(from), imageOf(to)];
  if (!between || !isPlaced(x) || !isPlaced(y) || !canLineUp(from, to)) {
    return false;
  }
  const side = ({ study, series, space, normal, centre }: Placed): Side => ({
    study,
    series,
    space,
    normal,
    centre,
  });
  const made: LineUp = { a: side(x), b: side(y) };
  // (one for a plane: the reader's last)
  const others = between.link.lineUps.filter(
    l => !((isOf(l.a, x) && isOf(l.b, y)) || (isOf(l.a, y) && isOf(l.b, x)))
  );
  setLink(between.key, { apart: false, lineUps: [made, ...others] });
  return true;
}
/** The reader rolls a pane by itself: every link of it goes on from the image that pane is going to, not from the one it
 *  still shows. Those it is linked with stay. */
export function goesAlone(viewportId: string, index: number): void {
  const own = pairs().flatMap(({ name, key, link, from, to }) => {
    const it = from.viewportId === viewportId ? to : to.viewportId === viewportId ? from : null;
    return it ? [{ name, key, link, me: it === to ? from : to, it }] : [];
  });
  const stay = [viewportId, ...own.map(({ it }) => it.viewportId)];
  const lined = own.filter(
    ({ name, link, me, it }) => !link.apart && lineUp(name, { ...me, index }, going(it))
  );
  new Set(lined.map(({ key }) => key)).forEach(key => bringAlong(key, stay));
}

/** The image of a prior's series at the level of an image of today's, as the reader lined the two exams up: in a
 *  comparison of them, else on their pages. Null: they were not, in that plane. */
export function linedLevel(
  ids: readonly string[],
  index: number,
  stack: readonly string[]
): Found | null {
  const [own, places] = [placesOf(ids), placesOf(stack)];
  const [x, y] = [own[index]?.study, places[0]?.study];
  if (!offered || !x || !y || x === y) {
    return null;
  }
  const middle = Math.floor(places.length / 2);
  const by = (link: string) => lined(linkOf(keyOf(link, x, y)).lineUps, own, index, places, middle);
  return by(COMPARE_LINK) ?? by('page');
}

// ---- the panes on screen -----------------------------------------------------------------------

interface Pair {
  name: string;
  anyPlane: boolean;
  from: Pane;
  to: Pane;
  key: string;
  link: Link;
  /** Both are on a picture that says where it lies: they can be lined up as they stand. */
  placed: boolean;
}
const panesUp = (): Array<PaneOnScreen & { pane: Pane }> =>
  (host?.panes() ?? []).flatMap(p => {
    const pane = host?.pane(p.viewportId);
    return pane ? [{ ...p, pane }] : [];
  });
/**
 * The two exams linked on screen, as pairs of panes: a single picture has nothing to roll through, and is in none. What a
 * layout links are all that name one link. Panes with the reader's own link go two by two, in the order they stand (soft
 * tissue over lung is two pairs), an earlier exam with another whose images say where they lie.
 */
function pairs(): Pair[] {
  if (!offered) {
    return [];
  }
  const all = panesUp().filter(({ pane }) => pane.ids.length > 1);
  const taken = new Set<string>();
  return all.flatMap((p, i) =>
    all.slice(i + 1).flatMap(q => {
      const { link: name, anyPlane, pane: from } = p;
      const to = q.pane;
      const between = name === q.link ? linkBetween(name, from, to) : null;
      if (!between || !(anyPlane || goesBetween(name, from, to))) {
        return [];
      }
      if (name === BY_HAND) {
        const [x, y] = [from, to].map(pane => imageOf(pane)?.study ?? '');
        if (!isOfTwoTimes(x, y) || taken.has(p.viewportId) || taken.has(q.viewportId)) {
          return [];
        }
        taken.add(p.viewportId).add(q.viewportId);
      }
      return [{ ...between, name, anyPlane, from, to, placed: canLineUp(from, to) }];
    })
  );
}
const pairWith = (viewportId: string): Pair | undefined =>
  pairs().find(({ from, to }) => from.viewportId === viewportId || to.viewportId === viewportId);
/** The panes on screen by their links, whichever exams they show: all that name one, and of the reader's own the two that
 *  go together. */
export function linkedPanes(): Array<{ name: string; anyPlane: boolean; panes: readonly Pane[] }> {
  const byHand = pairs().filter(({ name }) => name === BY_HAND);
  const named = panesUp().filter(({ link }) => link !== BY_HAND);
  return [
    ...byHand.map(({ name, anyPlane, from, to }) => ({ name, anyPlane, panes: [from, to] })),
    ...[...new Set(named.map(({ link }) => link))].map(name => {
      const own = named.filter(({ link }) => link === name);
      return { name, anyPlane: own[0].anyPlane, panes: own.map(({ pane }) => pane) };
    }),
  ].filter(({ panes }) => panes.length > 1);
}

/** What a pane says of its link; null: it has none to another exam. */
export function linkMarkOf(viewportId: string): LinkMark | null {
  const pair = pairWith(viewportId);
  if (!pair) {
    return null;
  }
  if (pair.link.apart) {
    return pair.placed ? 'apart' : 'apart-about';
  }
  const [me, it] = pair.to.viewportId === viewportId ? [pair.to, pair.from] : [pair.from, pair.to];
  const place = linedPlace(pair.link, me, it);
  return place ? (place.ended ? 'ended' : 'here') : pair.placed ? 'about' : 'about-only';
}

const end = (pair: Pair) => setLink(pair.key, { ...linkOf(pair.key), apart: true });
/** Links the two from where they stand; or by about, where they do not say where they lie, and then the earlier exam goes
 *  there. */
function make(pair: Pair): void {
  const asTheyStand = lineUp(pair.name, pair.from, pair.to);
  if (!asTheyStand) {
    setLink(pair.key, { ...linkOf(pair.key), apart: false });
  }
  bringAlong(pair.key, asTheyStand ? [pair.from.viewportId, pair.to.viewportId] : []);
}
/** Any other pair of the same two exams on screen is linked with them: a pane goes to where the one it shares a link with
 *  has just been `lined` up, else the earlier exam's to today's level. */
function bringAlong(key: string, lined: readonly string[]): void {
  for (const { name, anyPlane, from, to } of pairs().filter(pair => pair.key === key)) {
    const [mine, theirs] = [from, to].map(({ viewportId }) => lined.includes(viewportId));
    if (mine && theirs) {
      continue;
    }
    const isFrom = mine !== theirs ? mine : showsPrior(to) || !showsPrior(from);
    const [stays, goes] = isFrom ? [from, to] : [to, from];
    const index = besideOf(name, stays, goes, anyPlane);
    if (index !== null && index !== goes.index) {
      host?.send(goes.viewportId, index);
    }
  }
}
/** Where the other pane of a link goes as the one is rolled: its image, or null: it stays. */
export const besideOf = (name: string, from: Pane, to: Pane, anyPlane: boolean): number | null =>
  host ? follow(name, from, to, host.about(from, to, anyPlane), anyPlane) : null;
/** Of two linked panes that have come to stand beside each other the one goes to the other's place. Not where it is there
 *  already, or has led the other to where that stands (not to its end, but where the two are `back` as they were); nor
 *  where it has just been put back by code (Return, Back). */
export function bringBeside(
  name: string,
  stays: string,
  goes: string,
  anyPlane: boolean,
  back: boolean
): void {
  const [there, here] = [host?.pane(stays), host?.pane(goes)];
  if (!host || !there || !here || isPlacedByCode(goes, here.index)) {
    return;
  }
  const { about } = host;
  const level = (x: Pane, y: Pane) => placeBeside(name, x, y, about(x, y, anyPlane), anyPlane);
  const place = level(there, here);
  // (lined up, a prior on its planning picture has led today nowhere)
  const hasLed = (led: Found | null, x: Pane) =>
    led?.index === x.index && (back || !led.ended) && led.about === place?.about;
  const together = [there, going(there)].some(x =>
    [here, going(here)].some(y => level(x, y)?.index === y.index || hasLed(level(y, x), x))
  );
  if (place && !together) {
    host.send(goes, place.index, true);
  }
}
/** The mark pressed on a pane: a link ends, or is made from here. */
export function pressLink(viewportId: string): void {
  const pair = pairWith(viewportId);
  if (pair) {
    (pair.link.apart ? make : end)(pair);
  }
}
/** Whether anything on screen rolls together with another exam; null: no two exams there could. */
export function linksOnScreen(): 'linked' | 'apart' | null {
  const all = pairs();
  return all.length ? (all.some(pair => !pair.link.apart) ? 'linked' : 'apart') : null;
}
/** Asked by its key, its words or the menu, for all on screen: one key ends every link. `already`: they are as asked, and
 *  stay so (a line-up is made only of two that were rolled apart); `about`: and cannot be lined up. Null: there are no two
 *  exams to link. */
export function askLink(ask: LinkAsk): 'linked' | 'apart' | 'already' | 'about' | null {
  const all = pairs();
  if (!all.length) {
    return null;
  }
  const ending = ask === 'unlink' || (ask === 'toggle' && linksOnScreen() === 'linked');
  // (of two pairs of the same two exams, the first says where they are)
  const due = new Map(all.map(pair => [pair.key, pair] as const).reverse());
  const asked = [...due.values()].filter(pair => pair.link.apart !== ending);
  asked.forEach(ending ? end : make);
  if (!asked.length) {
    return ending || all.some(({ placed }) => placed) ? 'already' : 'about';
  }
  return ending ? 'apart' : 'linked';
}
