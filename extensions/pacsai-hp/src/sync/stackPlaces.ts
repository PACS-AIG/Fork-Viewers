/**
 * Rev 11 milestone 19, PR 2 (29 Dec 2026; F110): where the images of a stack lie in the patient, as far as rolling
 * two exams together needs it. From cornerstone's metadata alone, read once for each stack.
 *
 * Positions, never image numbers: two scans of one body are cut at other steps, begin elsewhere and are numbered from
 * either end (on dev, 9 of 66 pairs hung beside each other from opposite ones).
 */

export type Vec3 = readonly [number, number, number];

/** One image of a stack. No `normal` and no `centre`: it does not say where it lies (a film, an ultrasound). */
export interface ImagePlace {
  study: string | null;
  series: string | null;
  /** The patient space its position is in: positions of two spaces say nothing of each other. */
  space: string | null;
  normal: Vec3 | null;
  centre: Vec3 | null;
}

/** One series within a stack (the all-in-one holds several), as the reader rolls through it. */
export interface Span {
  from: number;
  to: number;
  /** Which way through the body it goes, from its first image to its last. Null: its images do not say, or go both. */
  way: Vec3 | null;
  /** The one in its middle, for the plane it was cut in: its first may be a planning picture, across that. */
  middle: ImagePlace;
  /** Its two ends along that plane's normal, and the usual step between its images. */
  normal: Vec3 | null;
  low: number;
  high: number;
  step: number;
  /** Its images that are no level of it: on their own, away from both their neighbours, or across its plane (a planning
   *  picture among them). Not those angled to a disc: they are the scan's own. */
  strays: ReadonlySet<number>;
  /** It has more than one image at a level (two echoes). */
  repeats: boolean;
  /** All its levels lie parallel: it was cut in one go, not angled to each disc. */
  parallel: boolean;
}

export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const plus = (a: Vec3, b: Vec3, times = 1): Vec3 => [
  a[0] + times * b[0],
  a[1] + times * b[1],
  a[2] + times * b[2],
];

/** Two images this near in tilt have levels in common, and one line-up serves both: axials angled to one disc and to the
 *  next, not a sagittal beside a coronal. */
const LEVELS_IN_COMMON = Math.cos(Math.PI / 4);
export const haveLevelsInCommon = (a: Vec3, b: Vec3): boolean =>
  Math.abs(dot(a, b)) >= LEVELS_IN_COMMON;
/** Within two degrees. */
const PARALLEL = Math.cos(Math.PI / 90);
/** Less than ten degrees from square on, two scans lie across each other. */
const ACROSS = Math.cos((80 * Math.PI) / 180);
export const lieAcross = (a: Vec3, b: Vec3): boolean => Math.abs(dot(a, b)) < ACROSS;
/** The way the pictures of one scan face, or its opposite: that which goes through the body as another's do. Within 60
 *  degrees where they lie tells. Turned further from one exam to the other (a head to one side, then to the other), the
 *  pictures do: a plane is shown from the same side of the body, as all 431 series of 25 cases on dev are. */
export const facing = (a: Vec3, as: Vec3): Vec3 => (dot(a, as) <= -0.5 ? [-a[0], -a[1], -a[2]] : a);

/** A stack by its images: another in the same pane has another name. */
export const stackName = (ids: readonly string[]): string =>
  `${ids.length}|${ids[0]}|${ids[ids.length - 1]}`;

const STACKS_KEPT = 32;
const stacks = new Map<string, readonly ImagePlace[]>();

/** Cornerstone's metadata, handed in at registration (./initPaneLinks): this module loads without it. */
type ReadMetadata = (module: string, imageId: string) => unknown;
let read: ReadMetadata = () => undefined;
export function setMetadataReader(next: ReadMetadata): void {
  read = next;
  stacks.clear();
}

const vec3 = (v: unknown, at = 0): Vec3 | null => {
  const list =
    Array.isArray(v) || ArrayBuffer.isView(v) ? Array.from(v as ArrayLike<unknown>, Number) : [];
  const three = list.slice(at, at + 3);
  return three.length === 3 && three.every(Number.isFinite) ? [three[0], three[1], three[2]] : null;
};
const text = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** The plane an image was cut in, and its middle. */
function planeOf(m: Record<string, unknown> | undefined): Pick<ImagePlace, 'normal' | 'centre'> {
  const none = { normal: null, centre: null };
  // (OHIF gives an image without an orientation a made-up one, and says so)
  if (
    !m ||
    m.isDefaultValueSetForRowCosine === true ||
    m.isDefaultValueSetForColumnCosine === true
  ) {
    return none;
  }
  const row = vec3(m.rowCosines) ?? vec3(m.imageOrientationPatient);
  const column = vec3(m.columnCosines) ?? vec3(m.imageOrientationPatient, 3);
  const corner = vec3(m.imagePositionPatient);
  if (!row || !column || !corner) {
    return none;
  }
  const normal: Vec3 = [
    row[1] * column[2] - row[2] * column[1],
    row[2] * column[0] - row[0] * column[2],
    row[0] * column[1] - row[1] * column[0],
  ];
  const half = (count: unknown, spacing: unknown) =>
    ((Math.max(1, Number(count) || 1) - 1) * (Number(spacing) || 0)) / 2;
  return {
    normal,
    centre: plus(
      plus(corner, row, half(m.columns, m.columnPixelSpacing)),
      column,
      half(m.rows, m.rowPixelSpacing)
    ),
  };
}

/** Where one image lies. */
export function placeOf(imageId: string): ImagePlace {
  const series = read('generalSeriesModule', imageId) as Record<string, unknown> | undefined;
  const plane = read('imagePlaneModule', imageId) as Record<string, unknown> | undefined;
  return {
    study: text(series?.studyInstanceUID),
    series: text(series?.seriesInstanceUID),
    space: text(plane?.frameOfReferenceUID),
    ...planeOf(plane),
  };
}

/** Where the images of a stack lie, in its order. */
export function placesOf(imageIds: readonly string[]): readonly ImagePlace[] {
  const key = stackName(imageIds);
  const kept = stacks.get(key);
  if (kept) {
    return kept;
  }
  const places = imageIds.map(placeOf);
  // (one read before its images were known is read again)
  if (places.every(p => p.study)) {
    stacks.set(key, places);
    if (stacks.size > STACKS_KEPT) {
      stacks.delete(stacks.keys().next().value as string);
    }
  }
  return places;
}

/** Two images nearer than this are at one level, in millimetres. */
const ONE_LEVEL = 0.01;
/** Whether images show a level more than once: two echoes, in turn or one after the other. */
function showsAgain(levels: readonly number[]): boolean {
  const inOrder = levels.filter(Number.isFinite).sort((a, b) => a - b);
  return inOrder.some((x, i) => i > 0 && x - inOrder[i - 1] < ONE_LEVEL);
}
/** The images of a series at one level with one of them, in its order. */
export function atLevelOf(places: readonly ImagePlace[], index: number): number[] {
  const span = spanAt(places, index);
  const { normal, centre } = places[index] ?? {};
  if (!span.repeats || !normal || !centre) {
    return [index];
  }
  const level = dot(centre, normal);
  const is = (p: ImagePlace) => !!p.centre && Math.abs(dot(p.centre, normal) - level) < ONE_LEVEL;
  return Array.from({ length: span.to - span.from + 1 }, (_, i) => span.from + i).filter(
    i => i === index || (!span.strays.has(i) && is(places[i]))
  );
}

/** Of all its steps this share must go one way for a series to go that way: one picture out of place does not turn it. */
const ONE_WAY = 0.75;
/** Which way through the body images go, in their order: along their own normal, from the first to the last. */
function wayOf(
  images: ReadonlyArray<{ normal: Vec3 | null; centre: Vec3 | null } | null>
): Vec3 | null {
  const normal = images[Math.floor(images.length / 2)]?.normal;
  if (!normal) {
    return null;
  }
  let [up, down] = [0, 0];
  let last: number | null = null;
  for (const image of images) {
    const at = image?.centre ? dot(image.centre, normal) : null;
    if (at !== null && last !== null) {
      up += Number(at - last > 0.001);
      down += Number(last - at > 0.001);
    }
    last = at ?? last;
  }
  if (!(up + down) || Math.max(up, down) < ONE_WAY * (up + down)) {
    return null;
  }
  return up > down ? normal : [-normal[0], -normal[1], -normal[2]];
}
/** How a series goes through the body: the way its pictures face, and the way it runs from its first to its last. */
export type Course = Pick<Span, 'normal' | 'way'>;
export const courseOf = (images: Parameters<typeof wayOf>[0]): Course => ({
  normal: images[Math.floor(images.length / 2)]?.normal ?? null,
  way: wayOf(images),
});
/** Two series numbered from opposite ends of the body; of a head that lay turned as well (two 63 degrees apart on dev).
 *  False where they lie across each other: it cannot be told. */
export const oppositeWays = (x: Course, y: Course): boolean =>
  !!x.normal &&
  !!x.way &&
  !!y.normal &&
  !!y.way &&
  !lieAcross(x.normal, y.normal) &&
  dot(x.way, x.normal) * dot(y.way, facing(y.normal, x.normal)) < 0;
/**
 * The image as far from a series' end as this one is from its beginning. Where the series shows its levels more than once,
 * it stays in its pass through the body (one echo after the other), and is the same one of its level (both in turn).
 */
export function fromOtherEnd(
  images: ReadonlyArray<{ centre: Vec3 | null } | null>,
  index: number,
  way: Vec3 | null
): number {
  const levels = images.map(image => (way && image?.centre ? dot(image.centre, way) : NaN));
  if (!showsAgain(levels)) {
    return images.length - 1 - index;
  }
  const at = (i: number): number => levels[i];
  /** From one image as far as `keeps` holds between neighbours; not over one that does not say. */
  const run = (from: number, keeps: (a: number, b: number) => boolean): [number, number] => {
    let [first, last] = [from, from];
    while (first > 0 && keeps(at(first - 1), at(first))) {
      first--;
    }
    while (last < images.length - 1 && keeps(at(last), at(last + 1))) {
      last++;
    }
    return [first, last];
  };
  const level = (a: number, b: number) => Math.abs(b - a) < ONE_LEVEL;
  const [first, last] = run(index, (a, b) => b > a - ONE_LEVEL);
  const [here, there] = [run(index, level), run(first + last - index, level)];
  return Math.min(there[1], there[0] + index - here[0]);
}

/** The series each image of a stack is in, once asked for. */
const spans = new WeakMap<readonly ImagePlace[], Span[]>();
/** The series of a stack that one of its images is in. */
export function spanAt(places: readonly ImagePlace[], index: number): Span {
  const kept = spans.get(places) ?? [];
  if (kept[index]) {
    return kept[index];
  }
  const series = places[index]?.series ?? null;
  let [from, to] = [index, index];
  while (from > 0 && places[from - 1].series === series) {
    from--;
  }
  while (to < places.length - 1 && places[to + 1].series === series) {
    to++;
  }
  const own = places.slice(from, to + 1);
  const middle = own[Math.floor(own.length / 2)] ?? places[index];
  const normal = middle?.normal ?? null;
  const at = own.map(p => (normal && p.centre ? dot(p.centre, normal) : NaN));
  const steps = at.slice(1).map((x, i) => Math.abs(x - at[i]));
  const real = steps.filter(Number.isFinite).sort((a, b) => a - b);
  const step = real[Math.floor(real.length / 2)] ?? 0;
  const far = (i: number) => !(steps[i] <= 2.5 * step);
  const across = (p: ImagePlace) => !!normal && !!p.normal && !haveLevelsInCommon(p.normal, normal);
  const strays = new Set(
    own.flatMap((p, i) =>
      across(p) || (own.length > 2 && (i === 0 || far(i - 1)) && (i === own.length - 1 || far(i)))
        ? [from + i]
        : []
    )
  );
  const levels = at.filter((x, i) => Number.isFinite(x) && !strays.has(from + i));
  const isAlong = (p: ImagePlace) =>
    !!normal && !!p.normal && Math.abs(dot(p.normal, normal)) >= PARALLEL;
  const span: Span = {
    from,
    to,
    way: wayOf(own),
    middle,
    normal,
    low: levels.reduce((a, b) => Math.min(a, b), Infinity),
    high: levels.reduce((a, b) => Math.max(a, b), -Infinity),
    step,
    strays,
    repeats: showsAgain(levels),
    parallel: own.every((p, i) => strays.has(from + i) || isAlong(p)),
  };
  for (let i = from; i <= to; i++) {
    kept[i] = span;
  }
  spans.set(places, kept);
  return span;
}
