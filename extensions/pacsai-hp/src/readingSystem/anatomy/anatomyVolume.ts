/**
 * RS-36 (ct-analysis-system D-386): the 3D view's display volume, the
 * anatomy series' own CT laid on its labelmap's grid and drawn by volume
 * rendering beside D-345's display surfaces (WeiWei, 5 Dec 2026: "Yes, build
 * it" to the plan's volume rendering in the 3D cell).
 *
 * A picture, never a measurement (invariant 9: a number's evidence is a
 * caliper or a mask on the native series): nothing here is read back as a
 * value, written anywhere or sent to the archive.
 *
 * In order:
 *   1. placeSlices: every image of the series on one slice of its labelmap's
 *      grid, its columns along the grid's columns and its rows along its rows
 *      (either way round), each slice filled once; else no volume, with why.
 *   2. planDisplay: a grid within a voxel budget (volumeBudgetFor: the
 *      larger one on a machine with 8 GB or more). The series' own pixels are
 *      kept (D-388): first the series alone is fitted (slices thin against
 *      the pixels averaged in slabs, else pixels averaged in blocks of 2, 4 or
 *      8), and only then do slices more than UPSAMPLE_WHEN times the pixel
 *      apart get up to MAX_UPSAMPLE - 1 slices between each two, as many as
 *      the budget leaves room for: the CT's counterpart of D-345's
 *      interpolation of the masks between slices.
 *   3. createZResampler: the slices between come from a cubic B-spline along
 *      the body (D-388), whose every value is a weighted mean of the four
 *      slices around it, so it never leaves their range and a bone's edge does
 *      not ring, and which bends smoothly through every slice, so a sloping
 *      edge does not step from slice to slice. It adds no detail the slices
 *      did not record, and softens a little along the body, where a thick
 *      series holds none.
 *   4. The table: D-091's body window (voxels above -500 HU, their largest
 *      26-connected part, holes filled on each acquired slice), on blocks of
 *      pixels (BODY_GRID of them across at most) and grown by one block so the
 *      skin is never cut; what lies outside it and above TABLE_ABOVE_HU is
 *      drawn as air until the reader shows the table.
 *
 * Pure: no window, React, OHIF or vtk.js here.
 */
import {
  applyPoint,
  applyVector,
  indexFromLps,
  lpsFromIndex,
  FIT_POSITION_TOLERANCE,
  FIT_STEP_TOLERANCE,
  type ImageGeometry,
  type Mat4,
  type Vec3,
} from './anatomyGeometry';

/** At most this many voxels in a display volume (16-bit: twice this in bytes on the graphics card). */
export const VOXEL_BUDGET = 64 * 1024 * 1024;
/** On a machine with 8 GB or more (D-388): about 320 MB on the graphics card, the same in the page. */
export const LARGE_VOXEL_BUDGET = 160 * 1024 * 1024;

/**
 * The budget for this machine: the larger one where the browser says it has
 * 8 GB or more (navigator.deviceMemory, which says at most 8), else the
 * smaller one, also where the browser does not say.
 */
export function volumeBudgetFor(deviceMemory: unknown): number {
  return typeof deviceMemory === 'number' && deviceMemory >= 8 ? LARGE_VOXEL_BUDGET : VOXEL_BUDGET;
}
/** WebGL 2's 3D textures are this long on most graphics cards; the scene gives its own. */
export const MAX_TEXTURE_DIM = 2048;
/** Pixels are averaged in blocks of at most this many across. */
export const MAX_IN_PLANE = 8;
/** Slices further apart than this many display pixels get slices between them. */
export const UPSAMPLE_WHEN = 2;
/** At most this many steps between two slices (so MAX_UPSAMPLE - 1 slices added). */
export const MAX_UPSAMPLE = 4;
/** D-091's body window: voxels strictly above this (libs/physics/connectivity.py's BODY_WINDOW_ABOVE_HU). */
export const BODY_WINDOW_ABOVE_HU = -500;
/** The body window is found on blocks of pixels, at most this many across. */
export const BODY_GRID = 128;
/** Outside the body, what lies above this is the table, its pad, a blanket or a cable. */
export const TABLE_ABOVE_HU = -900;
/** What a hidden voxel becomes. */
export const AIR_HU = -1024;
/** A grid whose axes are this far from square (cosine) is tilted: no volume. */
export const SQUARE_TOLERANCE = 1e-3;

/** A series' labelmap grid, as the anatomy artifact gives it (contract 1.10). */
export interface VolumeGrid {
  /** (slices, rows, columns). */
  shape: [number, number, number];
  /** Row-major 4 x 4, from (column, row, slice) indices to RAS mm. */
  affineRAS: Mat4;
}

export type Placement =
  | {
      ok: true;
      /** For each slice of the grid, the image that fills it. */
      slot: number[];
      /** Whether the images' columns, and rows, run against the grid's. */
      flipColumns: boolean;
      flipRows: boolean;
    }
  | { ok: false; reason: string };

const near = (x: number, to: number, tolerance: number) => Math.abs(x - to) <= tolerance;

/**
 * Where each image of a series lies on its labelmap's grid: one slice each,
 * the image's columns along the grid's columns and its rows along its rows,
 * its first pixel at a corner, every slice filled once.
 */
export function placeSlices(grid: VolumeGrid, images: Array<ImageGeometry | null>): Placement {
  const toIndex = indexFromLps(grid.affineRAS);
  if (!toIndex) {
    return { ok: false, reason: "its labelmap's grid has no inverse" };
  }
  if (!images.length) {
    return { ok: false, reason: 'the viewer has no images of this series' };
  }
  const [nK, nJ, nI] = grid.shape;
  const slot: number[] = new Array(nK).fill(-1);
  let flipColumns: boolean | null = null;
  let flipRows: boolean | null = null;
  for (let n = 0; n < images.length; n++) {
    const img = images[n];
    if (
      !img ||
      !img.position ||
      !img.rowCosines ||
      !img.columnCosines ||
      !(img.rowSpacing > 0) ||
      !(img.columnSpacing > 0)
    ) {
      return { ok: false, reason: 'an image has no complete plane' };
    }
    const r = img.rowCosines;
    const c = img.columnCosines;
    const o = applyPoint(toIndex, img.position);
    const u = applyVector(toIndex, [
      r[0] * img.columnSpacing,
      r[1] * img.columnSpacing,
      r[2] * img.columnSpacing,
    ]);
    const v = applyVector(toIndex, [
      c[0] * img.rowSpacing,
      c[1] * img.rowSpacing,
      c[2] * img.rowSpacing,
    ]);
    if (
      [...o, ...u, ...v].some(x => !Number.isFinite(x)) ||
      !near(Math.abs(u[0]), 1, FIT_STEP_TOLERANCE) ||
      !near(u[1], 0, FIT_STEP_TOLERANCE) ||
      !near(u[2], 0, FIT_STEP_TOLERANCE) ||
      !near(Math.abs(v[1]), 1, FIT_STEP_TOLERANCE) ||
      !near(v[0], 0, FIT_STEP_TOLERANCE) ||
      !near(v[2], 0, FIT_STEP_TOLERANCE)
    ) {
      return {
        ok: false,
        reason: "its images' rows and columns do not run along its labelmap's grid",
      };
    }
    const fc = u[0] < 0;
    const fr = v[1] < 0;
    if ((flipColumns !== null && fc !== flipColumns) || (flipRows !== null && fr !== flipRows)) {
      return {
        ok: false,
        reason: "its images' rows and columns do not run along its labelmap's grid",
      };
    }
    flipColumns = fc;
    flipRows = fr;
    const at: Vec3 = [Math.round(o[0]), Math.round(o[1]), Math.round(o[2])];
    if (
      !near(o[0], at[0], FIT_POSITION_TOLERANCE) ||
      !near(o[1], at[1], FIT_POSITION_TOLERANCE) ||
      !near(o[2], at[2], FIT_POSITION_TOLERANCE)
    ) {
      return { ok: false, reason: "an image's pixels sit between its labelmap's voxels" };
    }
    if (at[0] !== (fc ? nI - 1 : 0) || at[1] !== (fr ? nJ - 1 : 0)) {
      return { ok: false, reason: "an image does not cover its labelmap's slice" };
    }
    if (at[2] < 0 || at[2] >= nK) {
      return { ok: false, reason: "an image lies outside its labelmap's slices" };
    }
    if (slot[at[2]] >= 0) {
      return { ok: false, reason: 'two of its images lie on one slice' };
    }
    slot[at[2]] = n;
  }
  const missing = slot.filter(s => s < 0).length;
  if (missing) {
    return {
      ok: false,
      reason: `${missing} of its ${nK} slices have no image in the viewer`,
    };
  }
  return { ok: true, slot, flipColumns: Boolean(flipColumns), flipRows: Boolean(flipRows) };
}

/** A grid's corner (LPS mm), its three axes (LPS mm per voxel step) and their lengths. */
export interface GridAxes {
  origin: Vec3;
  axes: [Vec3, Vec3, Vec3];
  spacing: [number, number, number];
  /** Whether its axes meet square (a tilted stack's do not). */
  square: boolean;
}

export function gridAxes(affineRAS: Mat4): GridAxes {
  const m = lpsFromIndex(affineRAS);
  // + 0 turns the -0 of a flipped axis into 0.
  const col = (c: number): Vec3 => [m[0][c] + 0, m[1][c] + 0, m[2][c] + 0];
  const axes: [Vec3, Vec3, Vec3] = [col(0), col(1), col(2)];
  const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
  const spacing = axes.map(len) as [number, number, number];
  const cos = (a: number, b: number) =>
    spacing[a] > 0 && spacing[b] > 0
      ? Math.abs(axes[a][0] * axes[b][0] + axes[a][1] * axes[b][1] + axes[a][2] * axes[b][2]) /
        (spacing[a] * spacing[b])
      : 1;
  const square =
    spacing.every(s => s > 0 && Number.isFinite(s)) &&
    cos(0, 1) <= SQUARE_TOLERANCE &&
    cos(0, 2) <= SQUARE_TOLERANCE &&
    cos(1, 2) <= SQUARE_TOLERANCE;
  return { origin: col(3), axes, spacing, square };
}

export interface DisplayPlan {
  /** Pixels averaged in blocks this many across (1, 2, 4 or 8). */
  inPlane: number;
  /** Steps between two slices (1: none added). */
  upsample: number;
  /** Slices averaged into one (1: none). */
  slab: number;
  /** (columns, rows, slices) of the display grid. */
  dims: [number, number, number];
  /** Its spacing, mm. */
  spacing: [number, number, number];
  voxels: number;
  /** Whether it keeps within the budget and the graphics card's 3D texture size. */
  fits: boolean;
}

/**
 * The display grid for a native grid of `dims` (columns, rows, slices) and
 * `spacing` (mm), within `budget` voxels and `maxDim` along every axis (D-388):
 *   1. the series alone, kept as it is when it fits; else its finer axis
 *      gives first: slices thinner than the pixels averaged in slabs, else
 *      pixels averaged in blocks of 2, 4 or 8;
 *   2. then, on slices more than UPSAMPLE_WHEN times the pixel apart, slices
 *      between each two: as many as make it near square (MAX_UPSAMPLE - 1 at
 *      most), fewer while they do not fit, none when not even one does.
 * So the series' own pixels are never averaged to make room for added slices.
 */
export function planDisplay(
  dims: [number, number, number],
  spacing: [number, number, number],
  budget = VOXEL_BUDGET,
  maxDim = MAX_TEXTURE_DIM
): DisplayPlan {
  const [nI, nJ, nK] = dims;
  const [sI, sJ, sK] = spacing;
  const size = (f: number, s: number, up: number) => {
    const dI = Math.max(1, Math.floor(nI / f));
    const dJ = Math.max(1, Math.floor(nJ / f));
    const dK = up > 1 ? (nK - 1) * up + 1 : Math.max(1, Math.floor(nK / s));
    const voxels = dI * dJ * dK;
    return { dI, dJ, dK, voxels, fits: voxels <= budget && Math.max(dI, dJ, dK) <= maxDim };
  };
  // 1. The series alone.
  let f = 1;
  let s = 1;
  while (!size(f, s, 1).fits && (f < MAX_IN_PLANE || s < nK)) {
    const { dI, dJ, dK } = size(f, s, 1);
    const pixel = Math.max(sI, sJ) * f;
    if (Math.max(dI, dJ) > maxDim && f < MAX_IN_PLANE) {
      f *= 2;
    } else if (s < nK && (dK > maxDim || sK * s < pixel || f >= MAX_IN_PLANE)) {
      s += 1;
    } else {
      f *= 2;
    }
  }
  // 2. Slices between thick slices, as many as fit.
  const pixel = Math.max(sI, sJ) * f;
  let up = 1;
  if (s === 1 && nK > 1 && sK > UPSAMPLE_WHEN * pixel) {
    up = Math.max(1, Math.min(MAX_UPSAMPLE, Math.round(sK / pixel)));
    while (up > 1 && !size(f, 1, up).fits) {
      up--;
    }
  }
  const grid = size(f, s, up);
  return {
    inPlane: f,
    upsample: up,
    slab: s,
    dims: [grid.dI, grid.dJ, grid.dK],
    spacing: [sI * f, sJ * f, up > 1 ? sK / up : sK * s],
    voxels: grid.voxels,
    fits: grid.fits,
  };
}

/** Where a display grid lies (LPS), for vtk.js: its first voxel, spacing and unit axes. */
export interface DisplayGeometry {
  dims: [number, number, number];
  spacing: [number, number, number];
  origin: Vec3;
  /** The i, j and k axes' unit vectors, one after another (vtk.js's ImageData direction). */
  direction: number[];
}

/**
 * The display grid's place: a block of pixels lies at its pixels' centre, a
 * slab of slices at its slices' centre, and an added slice between the two it
 * lies between, so the volume lies exactly where the series and its surfaces do.
 */
export function displayGeometry(axesOf: GridAxes, plan: DisplayPlan): DisplayGeometry {
  const { origin, axes } = axesOf;
  const f = plan.inPlane;
  const half = (f - 1) / 2;
  const slabHalf = plan.upsample > 1 ? 0 : (plan.slab - 1) / 2;
  const at: Vec3 = [0, 1, 2].map(
    d => origin[d] + axes[0][d] * half + axes[1][d] * half + axes[2][d] * slabHalf + 0
  ) as Vec3;
  const kStep = plan.upsample > 1 ? 1 / plan.upsample : plan.slab;
  const steps: [Vec3, Vec3, Vec3] = [
    axes[0].map(x => x * f) as Vec3,
    axes[1].map(x => x * f) as Vec3,
    axes[2].map(x => x * kStep) as Vec3,
  ];
  const spacing = steps.map(a => Math.hypot(a[0], a[1], a[2])) as [number, number, number];
  const direction = steps.flatMap((a, n) => a.map(x => x / spacing[n] + 0));
  return { dims: plan.dims, spacing, origin: at, direction };
}

/**
 * One image's values (pixels times slope plus intercept, in HU) on the grid's
 * columns and rows, as means of blocks `factor` pixels across: `whole` keeps
 * only whole blocks (the display grid), else a block at the edge is the mean
 * of the pixels it has (the body window's).
 */
export function blockMeans(
  pixels: ArrayLike<number>,
  slope: number,
  intercept: number,
  columns: number,
  rows: number,
  flipColumns: boolean,
  flipRows: boolean,
  factor: number,
  whole: boolean
): { values: Float32Array; across: number; down: number } {
  const across = whole ? Math.max(1, Math.floor(columns / factor)) : Math.ceil(columns / factor);
  const down = whole ? Math.max(1, Math.floor(rows / factor)) : Math.ceil(rows / factor);
  const sums = new Float64Array(across * down);
  const counts = whole ? null : new Uint16Array(across * down);
  const iEnd = Math.min(columns, across * factor);
  const jEnd = Math.min(rows, down * factor);
  // Each grid column's pixel column and block, worked out once for every row.
  const uOf = new Int32Array(iEnd);
  const cellOf = new Int32Array(iEnd);
  for (let i = 0; i < iEnd; i++) {
    uOf[i] = flipColumns ? columns - 1 - i : i;
    cellOf[i] = Math.floor(i / factor);
  }
  for (let j = 0; j < jEnd; j++) {
    const v = flipRows ? rows - 1 - j : j;
    const rowAt = v * columns;
    const outRow = Math.floor(j / factor) * across;
    for (let i = 0; i < iEnd; i++) {
      const cell = outRow + cellOf[i];
      sums[cell] += pixels[rowAt + uOf[i]];
      if (counts) {
        counts[cell]++;
      }
    }
  }
  const values = new Float32Array(across * down);
  const per = factor * factor;
  for (let n = 0; n < values.length; n++) {
    const count = counts ? counts[n] : per;
    values[n] = count ? (sums[n] / count) * slope + intercept : AIR_HU;
  }
  return { values, across, down };
}

const toInt16 = (x: number) => (x > 32767 ? 32767 : x < -32768 ? -32768 : Math.round(x));

export interface ZResampler {
  /** The next slice's display values (slices in order, first to last). */
  push(slice: Float32Array): void;
  /** After the last slice. */
  finish(): void;
}

/**
 * Lays a series' slices, one at a time in order, into `out` along the body:
 * as they are (upsample 1, slab 1), averaged `slab` at a time, or `upsample`
 * steps from each slice to the next along a cubic B-spline (D-388), whose
 * every value, a slice's own included, is a weighted mean of the four slices
 * around it. A slice's values are `plane` long; `slices` is how many will come.
 */
export function createZResampler({
  plane,
  slices,
  upsample,
  slab,
  out,
}: {
  plane: number;
  slices: number;
  upsample: number;
  slab: number;
  out: Int16Array;
}): ZResampler {
  const outSlices = out.length / plane;
  let received = 0;
  if (upsample > 1) {
    // The uniform cubic B-spline's weights at each step of an interval (t = q / upsample), for the slices
    // before it, at its start, at its end and after it: never negative, summing to 1.
    const basis = Array.from({ length: upsample }, (_, q) => {
      const t = q / upsample;
      const t2 = t * t;
      const t3 = t2 * t;
      const u = 1 - t;
      return [
        (u * u * u) / 6,
        (3 * t3 - 6 * t2 + 4) / 6,
        (-3 * t3 + 3 * t2 + 3 * t + 1) / 6,
        t3 / 6,
      ];
    });
    const weighted = (
      at: number,
      w: number[],
      a: Float32Array,
      b: Float32Array,
      c: Float32Array,
      d: Float32Array
    ) => {
      const base = at * plane;
      for (let p = 0; p < plane; p++) {
        out[base + p] = toInt16(w[0] * a[p] + w[1] * b[p] + w[2] * c[p] + w[3] * d[p]);
      }
    };
    /** Interval a, from slice a to a + 1, from the slices a - 1 to a + 2 (an end's slice standing in past it). */
    const interval = (
      a: number,
      before: Float32Array,
      y0: Float32Array,
      y1: Float32Array,
      after: Float32Array
    ) => {
      for (let q = 0; q < upsample; q++) {
        weighted(a * upsample + q, basis[q], before, y0, y1, after);
      }
    };
    // The last four slices received.
    const window: Float32Array[] = [];
    return {
      push(slice) {
        window.push(slice);
        if (window.length > 4) {
          window.shift();
        }
        received++;
        // With slices k - 3 to k in hand, the interval from k - 2 to k - 1 is known.
        const k = received - 1;
        if (k >= 2) {
          const n = window.length;
          const y0 = window[n - 3];
          interval(k - 2, n >= 4 ? window[n - 4] : y0, y0, window[n - 2], window[n - 1]);
        }
      },
      finish() {
        const n = window.length;
        if (received === 1) {
          weighted(0, [0, 1, 0, 0], window[0], window[0], window[0], window[0]);
          return;
        }
        // The last interval (the last slice standing in past it), then the last slice itself.
        const last = window[n - 1];
        const prev = window[n - 2];
        const before = n >= 3 ? window[n - 3] : prev;
        interval(received - 2, before, prev, last, last);
        weighted((received - 1) * upsample, [0, 1 / 6, 4 / 6, 1 / 6], before, prev, last, last);
      },
    };
  }
  const acc = slab > 1 ? new Float64Array(plane) : null;
  return {
    push(slice) {
      const k = received++;
      if (!acc) {
        if (k < outSlices) {
          const at = k * plane;
          for (let p = 0; p < plane; p++) {
            out[at + p] = toInt16(slice[p]);
          }
        }
        return;
      }
      const target = Math.floor(k / slab);
      if (target >= outSlices) {
        return;
      }
      for (let p = 0; p < plane; p++) {
        acc[p] += slice[p];
      }
      if (k % slab === slab - 1) {
        const at = target * plane;
        for (let p = 0; p < plane; p++) {
          out[at + p] = toInt16(acc[p] / slab);
          acc[p] = 0;
        }
      }
    },
    finish() {},
  };
}

/**
 * D-091's body window on blocks: of the voxels `above` marks (a block's mean
 * strictly above BODY_WINDOW_ABOVE_HU), their largest 26-connected part (ties:
 * the part met first, column by column, row by row, slice by slice), with its
 * holes filled on each acquired slice (so the lungs and the bowel's gas stay
 * inside it, even where the volume's last slice cuts a lung open). 1 inside.
 */
export function bodyWindow(
  above: Uint8Array,
  across: number,
  down: number,
  slices: number
): Uint8Array {
  const plane = across * down;
  const n = plane * slices;
  const labels = new Int32Array(n);
  let parent = new Int32Array(1024);
  let next = 1;
  const find = (x: number) => {
    let r = x;
    while (parent[r] !== r) {
      r = parent[r];
    }
    while (parent[x] !== r) {
      const up = parent[x];
      parent[x] = r;
      x = up;
    }
    return r;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra < rb) {
      parent[rb] = ra;
    } else if (rb < ra) {
      parent[ra] = rb;
    }
  };
  for (let k = 0; k < slices; k++) {
    for (let j = 0; j < down; j++) {
      for (let i = 0; i < across; i++) {
        const p = k * plane + j * across + i;
        if (!above[p]) {
          continue;
        }
        let mine = 0;
        // The 13 neighbours met before this voxel: the 9 of the slice before, then 4 of its own.
        for (let dk = -1; dk <= 0; dk++) {
          const kk = k + dk;
          if (kk < 0) {
            continue;
          }
          for (let dj = -1; dj <= 1; dj++) {
            const jj = j + dj;
            if (jj < 0 || jj >= down || (dk === 0 && dj > 0)) {
              continue;
            }
            for (let di = -1; di <= 1; di++) {
              const ii = i + di;
              if (ii < 0 || ii >= across || (dk === 0 && dj === 0 && di >= 0)) {
                continue;
              }
              const q = kk * plane + jj * across + ii;
              const l = labels[q];
              if (!l) {
                continue;
              }
              if (!mine) {
                mine = l;
              } else if (l !== mine) {
                union(mine, l);
              }
            }
          }
        }
        if (!mine) {
          if (next >= parent.length) {
            const grown = new Int32Array(parent.length * 2);
            grown.set(parent);
            parent = grown;
          }
          parent[next] = next;
          mine = next++;
        }
        labels[p] = mine;
      }
    }
  }
  const body = new Uint8Array(n);
  if (next === 1) {
    return body;
  }
  const sizes = new Float64Array(next);
  for (let p = 0; p < n; p++) {
    if (labels[p]) {
      sizes[find(labels[p])]++;
    }
  }
  // A part's root is its smallest label, the one its first voxel got: the first met wins a tie.
  let best = 0;
  for (let l = 1; l < next; l++) {
    if (sizes[l] > sizes[best]) {
      best = l;
    }
  }
  for (let p = 0; p < n; p++) {
    if (labels[p] && find(labels[p]) === best) {
      body[p] = 1;
    }
  }
  // Holes, slice by slice: what the outside cannot reach across the slice (4-connected) is inside.
  const reached = new Uint8Array(plane);
  const stack = new Int32Array(plane);
  for (let k = 0; k < slices; k++) {
    const base = k * plane;
    reached.fill(0);
    let top = 0;
    const seed = (q: number) => {
      if (!body[base + q] && !reached[q]) {
        reached[q] = 1;
        stack[top++] = q;
      }
    };
    for (let i = 0; i < across; i++) {
      seed(i);
      seed((down - 1) * across + i);
    }
    for (let j = 0; j < down; j++) {
      seed(j * across);
      seed(j * across + across - 1);
    }
    while (top) {
      const q = stack[--top];
      const i = q % across;
      const j = (q - i) / across;
      if (i > 0) {
        seed(q - 1);
      }
      if (i < across - 1) {
        seed(q + 1);
      }
      if (j > 0) {
        seed(q - across);
      }
      if (j < down - 1) {
        seed(q + across);
      }
    }
    for (let q = 0; q < plane; q++) {
      if (!reached[q]) {
        body[base + q] = 1;
      }
    }
  }
  return body;
}

/** A mask grown by one block on each slice (its 8 neighbours), so the body's edge is never cut. */
export function growInPlane(
  mask: Uint8Array,
  across: number,
  down: number,
  slices: number
): Uint8Array {
  const plane = across * down;
  const out = new Uint8Array(mask.length);
  for (let k = 0; k < slices; k++) {
    const base = k * plane;
    for (let j = 0; j < down; j++) {
      for (let i = 0; i < across; i++) {
        if (!mask[base + j * across + i]) {
          continue;
        }
        for (let dj = -1; dj <= 1; dj++) {
          const jj = j + dj;
          if (jj < 0 || jj >= down) {
            continue;
          }
          for (let di = -1; di <= 1; di++) {
            const ii = i + di;
            if (ii >= 0 && ii < across) {
              out[base + jj * across + ii] = 1;
            }
          }
        }
      }
    }
  }
  return out;
}

/** The body window's blocks: how many pixels a block is across, and its grid. */
export interface BodyBlocks {
  factor: number;
  across: number;
  down: number;
}

/** Blocks for a slice of `columns` x `rows` pixels: BODY_GRID of them across at most. */
export function bodyBlocks(columns: number, rows: number): BodyBlocks {
  const factor = Math.max(1, Math.ceil(Math.max(columns, rows) / BODY_GRID));
  return { factor, across: Math.ceil(columns / factor), down: Math.ceil(rows / factor) };
}

/** What the table hides: the display voxels outside the body above TABLE_ABOVE_HU, and their values. */
export interface TableVoxels {
  indices: Uint32Array;
  values: Int16Array;
  /** Whether they are drawn as air now. */
  hidden: boolean;
}

/**
 * The display voxels outside the (grown) body window, above TABLE_ABOVE_HU,
 * with their values. A display voxel lies in the block of its pixels' centre,
 * and is outside only when every acquired slice it comes from has it outside.
 */
export function findTable(
  values: Int16Array,
  plan: DisplayPlan,
  body: Uint8Array,
  blocks: BodyBlocks,
  slices: number
): TableVoxels {
  const [dI, dJ, dK] = plan.dims;
  const f = plan.inPlane;
  const blockOf = (d: number, limit: number) =>
    Math.min(limit - 1, Math.floor((f * d + (f - 1) / 2) / blocks.factor));
  const ci = Int32Array.from({ length: dI }, (_, i) => blockOf(i, blocks.across));
  const cj = Int32Array.from({ length: dJ }, (_, j) => blockOf(j, blocks.down));
  const plane = blocks.across * blocks.down;
  const from = (k: number): [number, number] => {
    if (plan.upsample > 1) {
      return [Math.floor(k / plan.upsample), Math.min(slices - 1, Math.ceil(k / plan.upsample))];
    }
    return [k * plan.slab, Math.min(slices - 1, k * plan.slab + plan.slab - 1)];
  };
  const outside = (k: number, j: number, i: number) => {
    const [a, b] = from(k);
    const q = cj[j] * blocks.across + ci[i];
    for (let s = a; s <= b; s++) {
      if (body[s * plane + q]) {
        return false;
      }
    }
    return true;
  };
  let count = 0;
  const each = (visit: (p: number) => void) => {
    for (let k = 0; k < dK; k++) {
      for (let j = 0; j < dJ; j++) {
        const row = (k * dJ + j) * dI;
        for (let i = 0; i < dI; i++) {
          const p = row + i;
          if (values[p] > TABLE_ABOVE_HU && outside(k, j, i)) {
            visit(p);
          }
        }
      }
    }
  };
  each(() => count++);
  const indices = new Uint32Array(count);
  const kept = new Int16Array(count);
  let n = 0;
  each(p => {
    indices[n] = p;
    kept[n++] = values[p];
  });
  return { indices, values: kept, hidden: false };
}

/** Draws the table (its own values) or hides it (air); answers whether anything changed. */
export function setTableShown(values: Int16Array, table: TableVoxels, shown: boolean): boolean {
  if (table.hidden === !shown) {
    return false;
  }
  for (let n = 0; n < table.indices.length; n++) {
    values[table.indices[n]] = shown ? table.values[n] : AIR_HU;
  }
  table.hidden = !shown;
  return true;
}

/** A preset as Cornerstone's VIEWPORT_PRESETS give it: ParaView's strings, a count then the numbers. */
export interface VolumePreset {
  name: string;
  colorTransfer: string;
  scalarOpacity: string;
  gradientOpacity: string;
  specularPower: string;
  specular: string;
  shade: string;
  ambient: string;
  diffuse: string;
  interpolation?: string;
}

export interface ParsedPreset {
  name: string;
  /** (HU, red, green, blue), each colour 0 to 1. */
  colors: Array<[number, number, number, number]>;
  /** (HU, opacity). */
  opacities: Array<[number, number]>;
  /** (gradient, opacity) at its least and most. */
  gradient: [number, number, number, number];
  shade: boolean;
  ambient: number;
  diffuse: number;
  specular: number;
  specularPower: number;
  /** A maximum intensity projection, not a composite. */
  mip: boolean;
}

const numbers = (text: string, group: number): number[] | null => {
  const all = String(text ?? '')
    .trim()
    .split(/\s+/)
    .map(Number);
  const [count, ...rest] = all;
  if (
    !Number.isInteger(count) ||
    count !== rest.length ||
    count === 0 ||
    count % group !== 0 ||
    rest.some(x => !Number.isFinite(x))
  ) {
    return null;
  }
  return rest;
};

/** A preset's numbers, or null when any of its strings does not read. */
export function parsePreset(p: VolumePreset | null | undefined): ParsedPreset | null {
  if (!p) {
    return null;
  }
  const colors = numbers(p.colorTransfer, 4);
  const opacities = numbers(p.scalarOpacity, 2);
  const gradient = numbers(p.gradientOpacity, 4);
  const scalars = [p.ambient, p.diffuse, p.specular, p.specularPower].map(Number);
  if (
    !colors ||
    !opacities ||
    !gradient ||
    gradient.length !== 4 ||
    scalars.some(x => !Number.isFinite(x))
  ) {
    return null;
  }
  const quads: Array<[number, number, number, number]> = [];
  for (let n = 0; n < colors.length; n += 4) {
    quads.push([colors[n], colors[n + 1], colors[n + 2], colors[n + 3]]);
  }
  const pairs: Array<[number, number]> = [];
  for (let n = 0; n < opacities.length; n += 2) {
    pairs.push([opacities[n], opacities[n + 1]]);
  }
  const mip = p.name === 'CT-MIP';
  return {
    name: p.name,
    colors: quads,
    opacities: pairs,
    gradient: gradient as [number, number, number, number],
    shade: !mip && String(p.shade) === '1',
    ambient: scalars[0],
    diffuse: scalars[1],
    specular: scalars[2],
    specularPower: scalars[3],
    mip,
  };
}

/** The presets the 3D view offers (Cornerstone's, by name), in the menu's order, and what the menu calls them. */
export const VOLUME_PRESETS: Array<{ name: string; label: string }> = [
  // Bone and enhanced vessels from 143 HU up; first, and the default (D-388).
  { name: 'CT-AAA', label: 'Bone and vessels' },
  // From -16 HU up: the soft tissue too, a shell of skin over the bone.
  { name: 'CT-Bone', label: 'Bone and skin' },
  { name: 'CT-Cardiac', label: 'Heart and vessels' },
  { name: 'CT-Liver-Vasculature', label: 'Liver vessels' },
  { name: 'CT-Muscle', label: 'Muscle' },
  { name: 'CT-Soft-Tissue', label: 'Soft tissue' },
  { name: 'CT-MIP', label: 'Maximum intensity' },
];

/** How the reader last drew a volume, kept in this browser. */
export interface VolumeLook {
  preset: string;
  /** The table drawn (it starts hidden). */
  table: boolean;
  /** Soft shadows: vtk.js's local ambient occlusion. */
  shadows: boolean;
}

export const DEFAULT_LOOK: VolumeLook = { preset: 'CT-AAA', table: false, shadows: false };

export function readLook(raw: string | null | undefined): VolumeLook {
  try {
    const v = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    if (!v || typeof v !== 'object') {
      return { ...DEFAULT_LOOK };
    }
    return {
      preset:
        typeof v.preset === 'string' && VOLUME_PRESETS.some(p => p.name === v.preset)
          ? v.preset
          : DEFAULT_LOOK.preset,
      table: typeof v.table === 'boolean' ? v.table : DEFAULT_LOOK.table,
      shadows: typeof v.shadows === 'boolean' ? v.shadows : DEFAULT_LOOK.shadows,
    };
  } catch (_) {
    return { ...DEFAULT_LOOK };
  }
}

/** A series' volume, made for the 3D view. */
export interface DisplayVolume {
  /** The series and its grid: the same key is the same volume. */
  key: string;
  geometry: DisplayGeometry;
  plan: DisplayPlan;
  /** HU, columns fastest, then rows, then slices. */
  values: Int16Array;
  table: TableVoxels;
  /** Bumps whenever `values` change in place (the table shown or hidden). */
  revision: number;
  /** The images it was made from, and their slice spacing (mm). */
  images: number;
  sliceMm: number;
}

export type VolumeState =
  | { status: 'idle' }
  | { status: 'loading'; read: number; total: number }
  | { status: 'building' }
  | { status: 'ready'; volume: DisplayVolume }
  | { status: 'refused'; reason: string }
  | { status: 'failed'; reason: string };

const mm = (x: number) => (Math.round(x * 10) / 10).toString();

/** What the 3D view says about a series' volume. */
export function volumeStatusLine(state: VolumeState): string {
  switch (state.status) {
    case 'idle':
      return 'Volume: not read yet.';
    case 'loading':
      return `Reading the series for the volume: ${state.read} of ${state.total} images`;
    case 'building':
      return 'Building the volume';
    case 'refused':
      return `No volume: ${state.reason}.`;
    case 'failed':
      return `The volume could not be read: ${state.reason}.`;
    case 'ready': {
      const v = state.volume;
      const [a, b, c] = v.geometry.spacing;
      const parts = [`Volume of ${v.images} images at ${mm(a)} × ${mm(b)} × ${mm(c)} mm`];
      if (v.plan.upsample > 1) {
        parts.push(`${mm(v.sliceMm)} mm slices smoothed between`);
      }
      return parts.join(', ');
    }
  }
}
