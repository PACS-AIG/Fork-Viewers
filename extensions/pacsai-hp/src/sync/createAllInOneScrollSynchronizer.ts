import { metaData } from '@cornerstonejs/core';
import { Synchronizer } from '@cornerstonejs/tools';
import createFollowSynchronizer, { type About } from './followSynchronizer';
import { fromOtherEnd, oppositeWays, placesOf, spanAt } from './stackPlaces';

/**
 * Plane-aware cross-study scroll synchronizer for the ALL-IN-ONE compare layout.
 *
 * The all-in-one composites are built grouped by plane (axial → coronal → sagittal;
 * see buildAllInOneDisplaySet), so in BOTH the current and prior stack each plane is a
 * single contiguous block laid out in the same order. This synchronizer maps within
 * that block: for the source image's plane, it sweeps the target's contiguous run of
 * the same plane, proportional to where the user is within the source's same-plane
 * block. So scrolling the current's axials sweeps the prior's axials in step, coronals
 * to coronals, sagittals to sagittals — always the same plane opposite the user, both
 * panes traversing a plane together and switching planes together (proportional WITHIN
 * plane, monotonic, no skipping, no leaping). Falls back to a plain proportional map
 * when a plane can't be determined or the target lacks it.
 *
 * (This relies on the plane-grouped composite — on a SeriesNumber-sorted stack the
 * same plane recurs in several non-contiguous runs, which made an earlier version of
 * this mapping skip the prior's later same-plane series. Grouping by plane collapses
 * each plane to one run, so the within-run sweep covers it fully.)
 *
 * Rev 11 milestone 19, PR 2 (29 Dec 2026; F110): the series it comes to goes the same way through the
 * body as the one scrolled, whichever end each is numbered from; and once the reader has lined the two
 * exams up, ./paneLink keeps that series and takes its level from there.
 *
 * Registered as the `pacsaiallinonescroll` sync type and attached to the all-in-one
 * current|prior compare stage (see buildCompareProtocol / hpAllInOne).
 */

/** Coerce a vec3-like (array or Float32Array) to a clean [x,y,z], or undefined. */
function vec3(x: any): number[] | undefined {
  if (!x || typeof x.length !== 'number' || x.length < 3) {
    return undefined;
  }
  const a = [Number(x[0]), Number(x[1]), Number(x[2])];
  return a.some(n => Number.isNaN(n)) ? undefined : a;
}

/**
 * Image plane from orientation: dominant slice-normal axis (normal ∥ S-I = axial,
 * ∥ L-R = sagittal, ∥ A-P = coronal). cornerstone's imagePlaneModule exposes the
 * orientation as rowCosines/columnCosines (fall back to a raw imageOrientationPatient).
 */
export function planeOfImageId(imageId: string): string | undefined {
  const m = metaData.get('imagePlaneModule', imageId) as any;
  if (!m) {
    return undefined;
  }
  let row = vec3(m.rowCosines);
  let col = vec3(m.columnCosines);
  if (!row || !col) {
    const iop = m.imageOrientationPatient;
    if (iop && iop.length >= 6) {
      row = vec3([iop[0], iop[1], iop[2]]);
      col = vec3([iop[3], iop[4], iop[5]]);
    }
  }
  if (!row || !col) {
    return undefined;
  }
  // slice normal = row x col
  const nx = Math.abs(row[1] * col[2] - row[2] * col[1]);
  const ny = Math.abs(row[2] * col[0] - row[0] * col[2]);
  const nz = Math.abs(row[0] * col[1] - row[1] * col[0]);
  if (nz >= nx && nz >= ny) {
    return 'axial';
  }
  return nx >= ny ? 'sagittal' : 'coronal';
}

// Memoize the per-stack plane array (keyed by a cheap signature) so we don't re-read
// metadata for every image on every scroll tick. Bounded to a few stacks.
const planeCache = new Map<string, Array<string | undefined>>();
function planesFor(imageIds: string[]): Array<string | undefined> {
  const sig = `${imageIds.length}|${imageIds[0]}|${imageIds[imageIds.length - 1]}`;
  let planes = planeCache.get(sig);
  if (!planes) {
    planes = imageIds.map(planeOfImageId);
    planeCache.set(sig, planes);
    if (planeCache.size > 32) {
      planeCache.delete(planeCache.keys().next().value as string);
    }
  }
  return planes;
}

// Throttled debug logging to diagnose the sync (flip off once confirmed working).
const DEBUG_SYNC = true;
let lastSyncLog = 0;

const log = (what: string, detail: Record<string, unknown>) => {
  if (DEBUG_SYNC && Date.now() - lastSyncLog > 800) {
    lastSyncLog = Date.now();
    console.log(`[pacsai-hp] allinone-sync ${what}`, detail);
  }
};

export const aboutInPlane: About = (srcIds, srcIdx, tgtIds) => {
  const srcPlanes = planesFor(srcIds as string[]);
  const plane = srcPlanes[srcIdx];
  const tgtPlanes = planesFor(tgtIds as string[]);

  let tgtIdx = -1;
  if (plane) {
    // Where the user is within ALL the source's images of this plane (0..1). Grouped
    // by plane, these are one contiguous block, so this tracks position within it.
    const srcGroup: number[] = [];
    for (let i = 0; i < srcPlanes.length; i++) {
      if (srcPlanes[i] === plane) {
        srcGroup.push(i);
      }
    }
    const srcPos = Math.max(0, srcGroup.indexOf(srcIdx));
    const frac = srcGroup.length > 1 ? srcPos / (srcGroup.length - 1) : 0;

    // Sweep the LARGEST contiguous run of the same plane in the target, proportionally.
    // On the plane-grouped composite this run IS the target's whole same-plane block,
    // so the sweep covers the plane fully and stays monotonic within it.
    let start = -1;
    let len = 0;
    let bestStart = -1;
    let bestLen = 0;
    for (let i = 0; i < tgtPlanes.length; i++) {
      if (tgtPlanes[i] === plane) {
        start = start < 0 ? i : start;
        len += 1;
        if (len > bestLen) {
          bestLen = len;
          bestStart = start;
        }
      } else {
        start = -1;
        len = 0;
      }
    }
    if (bestLen > 0) {
      tgtIdx = bestStart + Math.round(frac * (bestLen - 1));
    }
  }
  // Fallback: plane unknown, or the target has none of it — plain proportional.
  if (tgtIdx < 0) {
    const frac = srcIds.length > 1 ? srcIdx / (srcIds.length - 1) : 0;
    tgtIdx = Math.min(tgtIds.length - 1, Math.max(0, Math.round(frac * (tgtIds.length - 1))));
  }
  // The series it has come to, gone through the way the scrolled one goes.
  const places = placesOf(tgtIds);
  const theirs = spanAt(places, tgtIdx);
  const { from, to, way } = theirs;
  return oppositeWays(spanAt(placesOf(srcIds), srcIdx), theirs)
    ? from + fromOtherEnd(places.slice(from, to + 1), tgtIdx - from, way)
    : tgtIdx;
};

export default function createAllInOneScrollSynchronizer(
  synchronizerName: string,
  _options?: Record<string, unknown>
): Synchronizer {
  return createFollowSynchronizer(synchronizerName, aboutInPlane, { trace: log });
}
