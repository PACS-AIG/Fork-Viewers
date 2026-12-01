/**
 * RS-36: the head's midline on a view (the reading system's D-288 skull plane,
 * contract 1.22's brief): where the skull's mid-sagittal plane cuts a view's
 * plane, as a segment in the view's canvas pixels, clipped to the canvas and
 * to the image. The view's plane comes from the viewport's own camera (three
 * canvas points mapped to the world), so native slices, a tilted series, MPR
 * and oblique views are all the same sum. A view within PARALLEL_DEG of
 * parallel to the plane (a sagittal view) shows no line: the cut would be
 * unstable, and the view is the plane itself or beside it.
 *
 * A measured line (a midline shift's, from the septum to its foot on the
 * plane) is drawn where it was measured: its ends projected onto the canvas,
 * only while the view's plane lies within half a slice of both.
 *
 * Everything is in DICOM patient (LPS) mm, cornerstone's world. Pure: no
 * window, React or cornerstone here.
 */
import type { Mat4, Vec3 } from './anatomyGeometry';

/** A view's plane: the world at canvas pixel (0, 0)'s centre, one canvas pixel's step along x and y, and the canvas size (CSS px). */
export interface ViewPlane {
  origin: Vec3;
  stepX: Vec3;
  stepY: Vec3;
  width: number;
  height: number;
}

/** A bound on the drawn segment: an affine function of the world point (coef · X + offset), kept within [lo, hi]. */
export interface Bound {
  coef: Vec3;
  offset: number;
  lo: number;
  hi: number;
}

/** A plane by a point on it and its normal (any length but zero). */
export interface Plane {
  point: Vec3;
  normal: Vec3;
}

/** Views closer than this to parallel with the plane show no line (degrees). */
export const PARALLEL_DEG = 10;
/** A cut shorter than this on the canvas is not drawn (CSS px). */
const MIN_LENGTH = 1;

export type PlaneOnView =
  | { kind: 'line'; from: [number, number]; to: [number, number] }
  /** The view is within PARALLEL_DEG of the plane. */
  | { kind: 'parallel' }
  /** The plane misses the view (or the image on it). */
  | { kind: 'off' };

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
function unit(v: Vec3): Vec3 | null {
  const n = Math.hypot(v[0], v[1], v[2]);
  return n > 1e-12 ? [v[0] / n, v[1] / n, v[2] / n] : null;
}

/** The view's unit normal (stepX × stepY), or null for a degenerate view. */
export const viewNormal = (view: ViewPlane): Vec3 | null => unit(cross(view.stepX, view.stepY));

/** The world point at a canvas position (CSS px; pixel (0, 0)'s centre is (0.5, 0.5)). */
export function worldAt(view: ViewPlane, x: number, y: number): Vec3 {
  const u = x - 0.5;
  const v = y - 0.5;
  return [
    view.origin[0] + u * view.stepX[0] + v * view.stepY[0],
    view.origin[1] + u * view.stepX[1] + v * view.stepY[1],
    view.origin[2] + u * view.stepX[2] + v * view.stepY[2],
  ];
}

/**
 * A stack image's own rectangle as bounds: its columns and rows, each pixel's
 * centre at its DICOM position (half a pixel past the first and last).
 */
export function imageBounds(image: {
  origin: ArrayLike<number>;
  rowCosines: ArrayLike<number>;
  columnCosines: ArrayLike<number>;
  rows: number;
  columns: number;
  rowSpacing: number;
  columnSpacing: number;
}): Bound[] {
  const o: Vec3 = [image.origin[0], image.origin[1], image.origin[2]];
  const r: Vec3 = [image.rowCosines[0], image.rowCosines[1], image.rowCosines[2]];
  const c: Vec3 = [image.columnCosines[0], image.columnCosines[1], image.columnCosines[2]];
  const along = (d: Vec3, spacing: number, count: number): Bound => {
    const coef: Vec3 = [d[0] / spacing, d[1] / spacing, d[2] / spacing];
    return { coef, offset: -dot(coef, o), lo: -0.5, hi: count - 0.5 };
  };
  return [along(r, image.columnSpacing, image.columns), along(c, image.rowSpacing, image.rows)];
}

/**
 * A grid's box as bounds: its voxel indices, from the LPS-to-index matrix
 * (column, row, slice) and its shape (slices, rows, columns).
 */
export function gridBounds(indexFromLps: Mat4, shape: [number, number, number]): Bound[] {
  const sides = [shape[2], shape[1], shape[0]];
  return [0, 1, 2].map(k => ({
    coef: [indexFromLps[k][0], indexFromLps[k][1], indexFromLps[k][2]] as Vec3,
    offset: indexFromLps[k][3],
    lo: -0.5,
    hi: sides[k] - 0.5,
  }));
}

/**
 * Where a plane cuts a view, on its canvas: the segment within the canvas and
 * every bound (the image's rectangle, a grid's box), top end first; or why
 * there is none.
 */
export function planeOnView(view: ViewPlane, plane: Plane, bounds: Bound[] = []): PlaneOnView {
  const n = unit(plane.normal);
  const vn = viewNormal(view);
  if (!n || !vn) {
    return { kind: 'off' };
  }
  if (Math.abs(dot(n, vn)) > Math.cos((PARALLEL_DEG * Math.PI) / 180)) {
    return { kind: 'parallel' };
  }
  // On the canvas the cut is a + bx (x - 0.5) + by (y - 0.5) = 0.
  const a = dot(sub(view.origin, plane.point), n);
  const bx = dot(view.stepX, n);
  const by = dot(view.stepY, n);
  const g2 = bx * bx + by * by;
  if (g2 < 1e-12) {
    return { kind: 'off' };
  }
  // Its point nearest pixel (0, 0)'s centre, and its unit direction (canvas px).
  const x0 = 0.5 - (a * bx) / g2;
  const y0 = 0.5 - (a * by) / g2;
  const g = Math.sqrt(g2);
  const dx = -by / g;
  const dy = bx / g;
  let t0 = -Infinity;
  let t1 = Infinity;
  // Keep lo <= f0 + t f1 <= hi.
  const keep = (f0: number, f1: number, lo: number, hi: number): boolean => {
    if (Math.abs(f1) < 1e-12) {
      return f0 >= lo && f0 <= hi;
    }
    const ta = (lo - f0) / f1;
    const tb = (hi - f0) / f1;
    t0 = Math.max(t0, Math.min(ta, tb));
    t1 = Math.min(t1, Math.max(ta, tb));
    return t0 <= t1;
  };
  if (!keep(x0, dx, 0, view.width) || !keep(y0, dy, 0, view.height)) {
    return { kind: 'off' };
  }
  const start = worldAt(view, x0, y0);
  const along: Vec3 = [
    dx * view.stepX[0] + dy * view.stepY[0],
    dx * view.stepX[1] + dy * view.stepY[1],
    dx * view.stepX[2] + dy * view.stepY[2],
  ];
  for (const b of bounds) {
    if (!keep(dot(b.coef, start) + b.offset, dot(b.coef, along), b.lo, b.hi)) {
      return { kind: 'off' };
    }
  }
  if (!(t1 - t0 >= MIN_LENGTH)) {
    return { kind: 'off' };
  }
  const p: [number, number] = [x0 + t0 * dx, y0 + t0 * dy];
  const q: [number, number] = [x0 + t1 * dx, y0 + t1 * dy];
  const pFirst = p[1] < q[1] || (p[1] === q[1] && p[0] <= q[0]);
  return { kind: 'line', from: pFirst ? p : q, to: pFirst ? q : p };
}

/**
 * A world point on a view's canvas (CSS px), and how far it lies off the
 * view's plane along its normal (mm); null for a degenerate view.
 */
export function toCanvas(
  view: ViewPlane,
  world: Vec3
): { x: number; y: number; off: number } | null {
  const n = viewNormal(view);
  const sx = view.stepX;
  const sy = view.stepY;
  const a = dot(sx, sx);
  const b = dot(sx, sy);
  const c = dot(sy, sy);
  const det = a * c - b * b;
  if (!n || Math.abs(det) < 1e-18) {
    return null;
  }
  const r = sub(world, view.origin);
  const p = dot(sx, r);
  const q = dot(sy, r);
  return { x: (c * p - b * q) / det + 0.5, y: (a * q - b * p) / det + 0.5, off: dot(r, n) };
}

/**
 * A measured line on a view (contract 1.11's canonical line): its ends on the
 * canvas, only while the view's plane is within `halfSlice` mm of both (half
 * a slice: the slice it was measured on); else null.
 */
export function segmentOnView(
  view: ViewPlane,
  ends: [Vec3, Vec3],
  halfSlice: number
): { from: [number, number]; to: [number, number] } | null {
  const a = toCanvas(view, ends[0]);
  const b = toCanvas(view, ends[1]);
  const within = halfSlice + 1e-6;
  if (!a || !b || Math.abs(a.off) > within || Math.abs(b.off) > within) {
    return null;
  }
  return { from: [a.x, a.y], to: [b.x, b.y] };
}
