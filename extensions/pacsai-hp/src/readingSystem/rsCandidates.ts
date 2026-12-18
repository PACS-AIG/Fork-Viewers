/**
 * RS-29: the kidney detector's weaker marks, as the viewer tells them apart
 * (ct-analysis-system's D-399 and D-403, output contract 1.23).
 *
 * D-399 reads the detector in two tiers: candidates at its cut-off (the
 * operating point its pin states), and weaker ones under it, shown as possible
 * marks. From 1.23 each localized candidate of the evidence view says where a
 * pinned detector's score for it stands: `detectorSupport` is
 * `at_operating_point`, `below_operating_point`, or null (no source is such a
 * detector's). It speaks for the detector's sources only, so a possible mark
 * is exactly a candidate the detector alone found (`sourceKinds` names the
 * detector and nothing else) whose support is below the operating point. A
 * candidate the anatomy, the physics, a lesion task or a reader also found is
 * that finding, drawn as any other whatever the detector's score; so is one
 * at the operating point, and one that says nothing.
 *
 * A 1.22 document has no detectorSupport and a value this viewer does not know
 * reads as null: neither is ever a possible mark, and nothing here throws.
 *
 * A candidate's observationId is only a key (its refine target has the same
 * one): never shown, logged or read for meaning. Nothing here reads a class,
 * a score or a model. Pure: no window, React or OHIF here.
 */
import type { RsDetectorSupport, RsEvidenceView } from './rsContract';

const SUPPORT: ReadonlySet<string> = new Set<RsDetectorSupport>([
  'at_operating_point',
  'below_operating_point',
]);

const isObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** A candidate's detectorSupport: one of the contract's two words, else null (absent, null or unknown). */
export function detectorSupportOf(candidate: unknown): RsDetectorSupport | null {
  const v = isObject(candidate) ? candidate.detectorSupport : null;
  return typeof v === 'string' && SUPPORT.has(v) ? (v as RsDetectorSupport) : null;
}

/** Whether the detector alone found it: its sourceKinds name the detector and no other kind. */
export function foundByDetectorAlone(candidate: unknown): boolean {
  const kinds = isObject(candidate) ? candidate.sourceKinds : null;
  return Array.isArray(kinds) && kinds.length > 0 && kinds.every(k => k === 'detector');
}

/** Whether a candidate is a possible mark: the detector alone found it, below its operating point. */
export function isPossibleMark(candidate: unknown): boolean {
  return (
    foundByDetectorAlone(candidate) && detectorSupportOf(candidate) === 'below_operating_point'
  );
}

/**
 * The observation ids of the evidence view's possible marks: the keys their
 * refine targets share. An observation that some candidate names without
 * being a possible mark is drawn as any other, so it is left out.
 */
export function possibleMarkIds(ev: RsEvidenceView | null | undefined): Set<string> {
  const list = (ev as { candidates?: unknown } | null | undefined)?.candidates;
  const possible = new Set<string>();
  const plain = new Set<string>();
  for (const c of Array.isArray(list) ? list : []) {
    const id = isObject(c) ? c.observationId : null;
    if (typeof id === 'string' && id) {
      (isPossibleMark(c) ? possible : plain).add(id);
    }
  }
  plain.forEach(id => possible.delete(id));
  return possible;
}
