import { Synchronizer } from '@cornerstonejs/tools';
import { asFarDown } from '../readingDock/compareModel';
import createFollowSynchronizer, { type About } from './followSynchronizer';
import { fromOtherEnd, oppositeWays, placesOf, spanAt } from './stackPlaces';

/**
 * Cross-study scroll synchronizer.
 *
 * The built-in `imageslice` synchronizer matches slices by world position within
 * a shared frame of reference, so it can't sync a current study against a prior
 * (different study / frame of reference). This synchronizer instead maps the
 * scrolled slice *proportionally* by index, so scrolling the current series moves
 * the matching prior viewport even when their slice counts differ.
 *
 * Rev 11 milestone 19, PR 2 (29 Dec 2026; F110): the same way through the body, whichever end each
 * is numbered from (on dev the two went opposite ways on a page of 7 cases in 22, nearly always the
 * sagittals); and how the two exams are linked, which the reader sees and changes, is ./paneLink's.
 *
 * Registered as the `pacsaiscroll` sync type and attached per plane/sequence in
 * the comparison protocols (see buildCompareProtocol).
 *
 * DEBUGGING: set `window.PACSAI_DEBUG_SYNC = true` in the console for a throttled
 * per-event trace (no redeploy needed). Structural bail reasons — the "sync is bound
 * but silently dead, why?" cases — are warned ONCE per (pair, reason) regardless of
 * the flag, so a dead sync always leaves a fingerprint in the console.
 */

/** Runtime-flippable verbose trace: `window.PACSAI_DEBUG_SYNC = true` in the console. */
const verbose = () => (window as any).PACSAI_DEBUG_SYNC === true;
let lastTraceLog = 0;
const trace = (msg: string, data: Record<string, unknown>) => {
  if (!verbose() || Date.now() - lastTraceLog < 500) {
    return;
  }
  lastTraceLog = Date.now();
  console.log(`[pacsai-hp] pacsaiscroll ${msg}`, data);
};

// A structural bail means the sync will NEVER fire for this pair until something
// changes (wrong viewport type, empty stack) — warn once per (pair, reason) so it's
// visible without the verbose flag but can't flood the console.
const warnedBails = new Set<string>();
const warnBailOnce = (reason: string, srcId: string, tgtId: string, data?: unknown) => {
  const key = `${srcId}|${tgtId}|${reason}`;
  if (warnedBails.has(key)) {
    return;
  }
  warnedBails.add(key);
  console.warn(`[pacsai-hp] pacsaiscroll DEAD for pair — ${reason}`, {
    source: srcId,
    target: tgtId,
    ...(data ? { detail: data } : {}),
  });
};

/** As far down the other stack as this image is down its own, so differing slice counts still track end to end. */
export const about: About = (ids, index, others) => {
  const places = placesOf(ids);
  const { way } = spanAt(places, index);
  const turned = oppositeWays(way, spanAt(placesOf(others), 0).way);
  const from = turned ? fromOtherEnd(places, index, way) : index;
  return asFarDown(from, ids.length, others.length);
};

export default function createScrollSyncSynchronizer(
  synchronizerName: string,
  _options?: Record<string, unknown>
): Synchronizer {
  return createFollowSynchronizer(synchronizerName, about, { dead: warnBailOnce, trace });
}
