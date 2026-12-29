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
  /** Tilted about x, in degrees, as a head often is. */
  tilt?: number;
  /** Its own rows and columns, of a head that lay turned. */
  turned?: readonly [readonly [number, number, number], readonly [number, number, number]];
  /** Its images say nothing of where they lie. */
  placeless?: boolean;
  /** Another image of the same levels (a second echo). */
  echo?: number;
}

type Vec = [number, number, number];
const known = new Map<string, { cut: Cut; index: number }>();
const SIZE = 101;

const axes = ({ plane = 'ax', tilt = 0, over = false, turned }: Cut): [Vec, Vec] => {
  if (turned) {
    return [[...turned[0]], [...turned[1]]];
  }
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
  } = scan;
  return Array.from({ length: count }, (_, i) => {
    const id = [
      ...[study, series, plane, top, step, count, tilt, up, scan.over, placeless, scan.echo],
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
    const [rowCosines, columnCosines] = axes(image.cut);
    const along = top - image.index * step;
    const centre: Vec =
      plane === 'ax' ? [0, 0, along] : plane === 'cor' ? [0, along, 0] : [along, 0, 0];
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
