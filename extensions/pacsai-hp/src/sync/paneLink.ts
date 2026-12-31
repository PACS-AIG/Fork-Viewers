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
 * it. Of the case only, never saved. Reset gives it up, and in that plane the two are `about`.
 *
 * What a layout links opens `about`. A comparison's panes (readingDock/comparePair.ts), and two exams beside each other
 * that no layout links (hung by hand, or by a page that leaves them apart), have links of their own, which open `apart`;
 * a comparison's is gone with it. Of three exams or more in one layout's link (a prior dropped beside another) each goes by
 * today's, never by one another, so that each has one link and its mark says it.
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
  /** Today's own exam, not another of its session. */
  isToday: (study: string) => boolean;
  /** Whether two panes show one plane by the name their layout and their own label give it: the patient's, not the
   *  scanner's. (In the all-in-one the scanner's, as its own link has it.) */
  inOnePlane: (x: Pane, y: Pane) => boolean;
  /** The image of the other pane at the same place in the scan, as that link goes by it. */
  about: (from: Pane, to: Pane, anyPlane: boolean) => number;
  /** Moves a pane to an image, as going along with another does; `opens`: one that has just come up. */
  send: (viewportId: string, index: number, opens?: boolean) => void;
  /** No pane rolls on by itself any more, after a flick of the wheel. */
  rest: () => void;
}

/** What a pane's mark says. `ended`: the other goes on past this scan's end. `about-only` and `apart-about`: there is
 *  nothing in the images to line up by, or they lie too far turned for it, so linking them is `about` again. */
export type LinkMark = 'about' | 'about-only' | 'here' | 'ended' | 'apart' | 'apart-about';
/** The reader has lined the two up: Reset stands beside it (../overlays/linkOverlayItem). */
export const saysLinedUp = (mark: LinkMark | null): boolean => mark === 'here' || mark === 'ended';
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
/** No pane rolls on by itself any further. */
export const stopRolling = (): void => host?.rest();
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
/** A line-up from an image of the one exam to a stack of the other: its two halves, and an image of the series it goes to
 *  there. Null: it does not go by these two. */
function sidesOf(
  { a, b }: LineUp,
  image: ImagePlace | undefined,
  stack: readonly ImagePlace[],
  near: number
): { mine: Side; theirs: Side; at: number } | null {
  const [mine, theirs] = image?.study === a.study ? [a, b] : [b, a];
  if (!isOf(mine, image)) {
    return null;
  }
  // Two series lined up stay opposite each other (the all-in-one holds more); else the one the link goes to.
  const like =
    mine.series === image.series
      ? stack.findIndex(p => p.series === theirs.series && isOf(theirs, p))
      : -1;
  if (like >= 0) {
    return { mine, theirs, at: like };
  }
  return isOf(theirs, spanAt(stack, near).middle) ? { mine, theirs, at: near } : null;
}
/** The place in the other exam of an image of a scan, as the two exams were lined up in its plane, and an image of the
 *  series it is in there. Null: they were not. */
function reach(
  lineUps: readonly LineUp[],
  image: ImagePlace | undefined,
  scan: Span,
  stack: readonly ImagePlace[],
  near: number
): { point: Vec3; at: number } | null {
  for (const lineUp of lineUps) {
    const sides = sidesOf(lineUp, image, stack, near);
    if (sides && isPlaced(image)) {
      const { mine, theirs, at } = sides;
      const point = placeIn(theirs, mine, image, scan, spanAt(stack, at));
      return point && { point, at };
    }
  }
  return null;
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
  const place = reach(lineUps, own[from], spanAt(own, from), stack, near);
  return place && nearestIn(stack, place.at, place.point, near, atLevelOf(own, from).indexOf(from));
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
  const [x, y] = [studyOf(from), studyOf(to)];
  if (!offered || !x || !y || x === y) {
    return null;
  }
  const key = keyOf(name, x, y);
  return { key, link: linkOf(key) };
}

const studyOf = (pane: Pane): string | null => imageOf(pane)?.study ?? null;
/** The panes of a link that can go along, in the order they stand. */
const panesOf = (name: string): Pane[] =>
  panesUp().flatMap(({ link, pane }) =>
    link === name && pane.ids.length > 1 && studyOf(pane) ? [pane] : []
  );
/** The panes of a layout's link by which its others go, all of one exam: today's; or of earlier ones alone the first's on
 *  the page. */
function leadsOf(name: string): Pane[] {
  const panes = OPEN_APART.includes(name) ? [] : panesOf(name);
  const isToday = (pane: Pane) => host?.isToday(studyOf(pane) ?? '') === true;
  const first = panes.find(isToday) ?? panes.find(pane => !showsPrior(pane)) ?? panes[0];
  return panes.filter(pane => studyOf(pane) === studyOf(first));
}
/** The pane by which two others of a layout's link both go. Null: they go by each other, for one of them leads, or no lead
 *  can take both along (it lies across them). */
function leadBetween(name: string, x: Pane, y: Pane, anyPlane: boolean): Pane | null {
  if (!offered || studyOf(x) === studyOf(y)) {
    return null;
  }
  const leads = leadsOf(name);
  if (leads.some(lead => [x, y].some(pane => studyOf(pane) === studyOf(lead)))) {
    return null;
  }
  const takesBoth = (lead: Pane) => anyPlane || [x, y].every(pane => goesBetween(name, lead, pane));
  return leads.find(takesBoth) ?? null;
}
/** The exam by which two panes of a link go. Empty: they go by each other. */
export function goBy(name: string, x: Pane, y: Pane, anyPlane: boolean): string {
  const lead = leadBetween(name, x, y, anyPlane);
  return (lead && studyOf(lead)) ?? '';
}
/** Where one pane goes by today's as another is rolled: to where today's goes then. As exactly as today's is known to both,
 *  though its scan be short, or end before: by about, as far through its own scan as the other; lined up, to the
 *  millimetre. Null: it stays, for one of the two is let go. */
function placeByLead(
  name: string,
  from: Pane,
  lead: Pane,
  to: Pane,
  near: number,
  anyPlane: boolean
): Found | null {
  const go = (x: Pane, y: Pane): Found | null =>
    host && placeBeside(name, x, y, host.about(x, y, anyPlane), anyPlane);
  const there = go(from, lead);
  const place = there && go({ ...lead, index: there.index }, to);
  if (!place || there.about !== place.about) {
    return place;
  }
  if (there.about) {
    return { index: near, ended: false, about: true };
  }
  const [own, between, stack] = [from, lead, to].map(({ ids }) => placesOf(ids));
  const lineUps = (x: Pane, y: Pane) => linkBetween(name, x, y)?.link.lineUps ?? [];
  const scan = spanAt(own, from.index);
  const half = reach(lineUps(from, lead), own[from.index], scan, between, there.index);
  const leads = half && spanAt(between, half.at);
  const image = half && { ...between[there.index], centre: half.point };
  const whole = image && leads && reach(lineUps(lead, to), image, leads, stack, place.index);
  const nth = atLevelOf(own, from.index).indexOf(from.index);
  return (whole && nearestIn(stack, whole.at, whole.point, place.index, nth)) ?? place;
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
  const lead = leadBetween(name, from, to, anyPlane);
  if (lead) {
    return placeByLead(name, from, lead, to, near, anyPlane);
  }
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
  const study = studyOf(pane);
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
 * layout links are all that name one link, each with those it goes by (leadsOf). Panes with the reader's own link go two by
 * two, in the order they stand (soft tissue over lung is two pairs), an earlier exam with another whose images say where
 * they lie.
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
      if (leadBetween(name, from, to, anyPlane)) {
        return [];
      }
      if (name === BY_HAND) {
        const [x, y] = [from, to].map(pane => studyOf(pane) ?? '');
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
/** Of a pair, the pane that goes to where the other is: a prior's, to today's level; of two priors, not that of the exam
 *  the others go by. */
function goesOf({ name, from, to }: Pair): Pane {
  const leads = leadsOf(name).map(studyOf);
  const stays = (pane: Pane) => !showsPrior(pane) || leads.includes(studyOf(pane));
  return stays(to) && !stays(from) ? from : to;
}
/** One pane of a pair goes to where the other is now, or is going: that one may just have been sent there itself. */
function bring(pair: Pair, goes: Pane = goesOf(pair)): void {
  const { name, anyPlane, from, to } = pair;
  const there = host?.pane((goes === to ? from : to).viewportId);
  const index = there ? besideOf(name, going(there), goes, anyPlane) : null;
  if (index !== null) {
    host?.send(goes.viewportId, index);
  }
}
/** Any other pair of the same two exams on screen is linked with them: a pane goes to where the one it shares a link with
 *  has just been `lined` up, else the earlier exam's to today's level. */
function bringAlong(key: string, lined: readonly string[]): void {
  for (const pair of pairs().filter(pair => pair.key === key)) {
    const go = [pair.from, pair.to].filter(({ viewportId }) => !lined.includes(viewportId));
    if (go.length) {
      bring(pair, go.length === 1 ? go[0] : undefined);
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
  if (!host || !there || !here || isPlacedByCode(goes, here.ids[here.index])) {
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
/** Whether two panes go by a line-up anywhere in the series they are in: axials angled to each disc can have one for the
 *  upper discs and another for the lowest. */
const goesBy = (lineUp: LineUp, { from, to }: Pair): boolean =>
  [
    [from, to],
    [to, from],
  ].some(([me, it]) => {
    const [span, stack] = [seriesIn(me), placesOf(it.ids)];
    return placesOf(me.ids).some(
      (image, n) =>
        n >= span.from &&
        n <= span.to &&
        !span.strays.has(n) &&
        sidesOf(lineUp, image, stack, it.index) !== null
    );
  });
/** Reset: the reader gives up where a pane was lined up with another exam in this plane. The two go by about there, on every
 *  page, the prior at today's level. What is lined up in another plane or with another prior stays, and so do the panes
 *  that go by it. */
export function resetLink(viewportId: string): void {
  if (!saysLinedUp(linkMarkOf(viewportId))) {
    return;
  }
  const linked = pairs().filter(({ link }) => !link.apart);
  const own = linked.filter(({ from, to }) => [from, to].some(p => p.viewportId === viewportId));
  const given = new Set(own.flatMap(p => p.link.lineUps.filter(l => goesBy(l, p))));
  const due = linked.filter(p => p.link.lineUps.some(l => given.has(l) && goesBy(l, p)));
  stopRolling();
  for (const key of new Set(own.map(p => p.key))) {
    const link = linkOf(key);
    setLink(key, { ...link, lineUps: link.lineUps.filter(l => !given.has(l)) });
  }
  // (one between two windows of today's goes once, by the one its mark speaks of)
  const brought = new Set<string>();
  for (const pair of due) {
    const goes = goesOf(pair);
    if (!brought.has(goes.viewportId)) {
      brought.add(goes.viewportId);
      bring(pair, goes);
    }
  }
}
/** Whether anything on screen rolls together with another exam; null: no two exams there could. */
export function linksOnScreen(): 'linked' | 'apart' | null {
  const all = pairs();
  return all.length ? (all.some(pair => !pair.link.apart) ? 'linked' : 'apart') : null;
}
/** `already`: they are as asked, and stay so (a line-up is made only of two that were rolled apart); `lined`: from where the
 *  reader lined them up; `about`: and cannot be lined up. */
export type LinkAnswer = 'linked' | 'apart' | 'already' | 'lined' | 'about';
/** Asked by its key, its words or the menu, for all on screen: one key ends every link. Null: there are no two exams to
 *  link. */
export function askLink(ask: LinkAsk): LinkAnswer | null {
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
    if (panesUp().some(({ viewportId }) => saysLinedUp(linkMarkOf(viewportId)))) {
      return 'lined';
    }
    return ending || all.some(({ placed }) => placed) ? 'already' : 'about';
  }
  return ending ? 'apart' : 'linked';
}
