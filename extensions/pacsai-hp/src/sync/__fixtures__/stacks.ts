/**
 * Stacks of images of one made-up body for the links' tests: x to the left, y to the back, z up, in millimetres. A scan
 * cuts it from `top` down (an axial), or along y or x, in a patient space of its own.
 */
export interface Cut {
  study: string;
  series: string;
  space: string | null;
  count: number;
  step: number;
  /** The height, or the place along y or x, of its first image as it is cut; numbered from the other end with `up`. */
  top: number;
  plane?: 'ax' | 'cor' | 'sag';
  /** Where its own space puts the body. */
  shift?: readonly [number, number, number];
  up?: boolean;
  /** Its columns run the other way, so its normal does. */
  over?: boolean;
  /** Its slices tilted about x, in degrees, the body lying as ever. */
  tilt?: number;
  /** The body lay turned in the scanner, and its slices with it: nodding about x, then turned about z, in degrees. */
  lying?: { nod?: number; turn?: number };
  /** Its images say nothing of where they lie. */
  placeless?: boolean;
  /** Another image of the same levels (a second echo). */
  echo?: number;
}

type Vec = [number, number, number];
const known = new Map<string, { cut: Cut; index: number }>();
const SIZE = 101;

/** Where something of the body is in the scanner. */
const inScanner = ([x, y, z]: Vec, { lying: { nod = 0, turn = 0 } = {} }: Cut): Vec => {
  const [n, t] = [nod, turn].map(degrees => (degrees * Math.PI) / 180);
  const back = y * Math.cos(n) - z * Math.sin(n);
  const up = y * Math.sin(n) + z * Math.cos(n);
  return [x * Math.cos(t) - back * Math.sin(t), x * Math.sin(t) + back * Math.cos(t), up];
};
const axes = ({ plane = 'ax', tilt = 0, over = false }: Cut): [Vec, Vec] => {
  const a = (tilt * Math.PI) / 180;
  const row: Vec = plane === 'sag' ? [0, 1, 0] : [1, 0, 0];
  const column: Vec = plane === 'ax' ? [0, Math.cos(a), Math.sin(a)] : [0, 0, -1];
  return over ? [row, column.map(x => -x) as Vec] : [row, column];
};

/** The scan's image ids, in the order the reader rolls through them. */
export function cut(scan: Cut): string[] {
  const {
    study,
    series,
    count,
    step,
    top,
    plane = 'ax',
    tilt = 0,
    up = false,
    placeless = false,
    lying: { nod = 0, turn = 0 } = {},
  } = scan;
  return Array.from({ length: count }, (_, i) => {
    const id = [
      ...[study, series, plane, top, step, count, tilt, up, scan.over, placeless, scan.echo],
      ...[nod, turn],
      i,
    ].join('/');
    known.set(id, { cut: scan, index: up ? count - 1 - i : i });
    return id;
  });
}

export const images = {
  read: (module: string, id: string): unknown => {
    const image = known.get(id);
    if (!image) {
      return undefined;
    }
    const {
      study,
      series,
      space,
      step,
      top,
      plane = 'ax',
      shift = [0, 0, 0],
      placeless,
    } = image.cut;
    if (module === 'generalSeriesModule') {
      return { studyInstanceUID: study, seriesInstanceUID: series };
    }
    if (module !== 'imagePlaneModule') {
      return undefined;
    }
    const along = top - image.index * step;
    const [rowCosines, columnCosines, centre] = [
      ...axes(image.cut),
      (plane === 'ax' ? [0, 0, along] : plane === 'cor' ? [0, along, 0] : [along, 0, 0]) as Vec,
    ].map(v => inScanner(v, image.cut));
    return {
      frameOfReferenceUID: placeless ? undefined : (space ?? undefined),
      rows: SIZE,
      columns: SIZE,
      rowPixelSpacing: 2,
      columnPixelSpacing: 2,
      rowCosines,
      columnCosines,
      isDefaultValueSetForRowCosine: !!placeless,
      isDefaultValueSetForColumnCosine: !!placeless,
      imagePositionPatient: centre.map(
        (x, k) => x + shift[k] - (SIZE - 1) * (rowCosines[k] + columnCosines[k])
      ),
    };
  },
};
