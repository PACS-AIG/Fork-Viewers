/**
 * RS-36: the numbers a study's evidence view measured along a line, and the
 * ones its report leaves out, as the pane draws and lists them (contract 1.22's
 * brief).
 *
 *   - A finding whose number was measured along a line carries the line in its
 *     canonical evidence (1.11, D-293): its two ends in DICOM patient (LPS) mm,
 *     its series and frame of reference, and the instance both ends lie on
 *     (null when it crosses slices). For the midline shift it runs from the
 *     septum's point to its foot on the skull's plane.
 *   - 1.22 (D-380) adds the study's `measurements`: machine measurements the
 *     report leaves out because they fall under their relevance minimum (a
 *     midline shift under 2.5 mm), each with canonical evidence built as a
 *     reported finding's is. A value that rounds to 0 mm has no display.
 *
 * Chrome, never report text (invariant 1): nothing here reaches the draft, a
 * passage, the inbox or the change list. Never "0 mm" (invariant 12): a value
 * with no display shows to one decimal, and under 0.05 as "< 0.1".
 *
 * A malformed line or item is dropped and never throws. Pure: no window,
 * React or cornerstone here.
 */
import type { RsCanonical, RsEvidenceView } from './rsContract';

export type Vec3 = [number, number, number];

/** A line a number was measured along (canonical.line), as the pane draws it. */
export interface MeasuredLine {
  kind: string;
  ends: [Vec3, Vec3];
  seriesUID: string;
  frameOfReferenceUID: string;
  /** The instance both ends lie on, or null when the line crosses slices. */
  sopInstanceUID: string | null;
}

/** A line to draw on the images, by its entry: its label ("2 mm R"), and whether the report states it. */
export interface DrawnMeasurement {
  key: string;
  label: string;
  line: MeasuredLine;
  reported: boolean;
}

/** A number the report leaves out, for the Copilot's study view. */
export interface StudyMeasurement {
  entryId: string;
  /** "Midline shift" */
  title: string;
  /** "2 mm to the right", never "0 mm". */
  amount: string;
  /** Whether it has a line to show on the images. */
  hasLine: boolean;
}

/** A DICOM UID's characters (matched against the viewer's, never shown). */
const UID = /^[0-9.]{1,64}$/;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function readPoint(v: unknown): Vec3 | null {
  return Array.isArray(v) && v.length === 3 && v.every(finite) ? [v[0], v[1], v[2]] : null;
}

/** canonical.line as the pane draws it, or null (none, or malformed). */
export function readMeasuredLine(v: unknown): MeasuredLine | null {
  if (!isObject(v) || !Array.isArray(v.ends_mm) || v.ends_mm.length !== 2) {
    return null;
  }
  const a = readPoint(v.ends_mm[0]);
  const b = readPoint(v.ends_mm[1]);
  const series = typeof v.seriesUID === 'string' ? v.seriesUID.trim() : '';
  const frame = typeof v.frameOfReferenceUID === 'string' ? v.frameOfReferenceUID.trim() : '';
  const instance = typeof v.sopInstanceUID === 'string' ? v.sopInstanceUID.trim() : null;
  if (!a || !b || !UID.test(series) || !UID.test(frame)) {
    return null;
  }
  if (instance !== null && !UID.test(instance)) {
    return null;
  }
  return {
    kind: typeof v.kind === 'string' ? v.kind : '',
    ends: [a, b],
    seriesUID: series,
    frameOfReferenceUID: frame,
    sopInstanceUID: instance,
  };
}

const QUANTITY_TITLES: Record<string, string> = {
  midline_shift: 'Midline shift',
  third_ventricle_shift: 'Third ventricle shift',
};

/** A quantity's words: "Midline shift", or its id as words. */
export function quantityTitle(quantity: string): string {
  const known = QUANTITY_TITLES[quantity];
  if (known) {
    return known;
  }
  const words = quantity.replace(/_/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : quantity;
}

/**
 * The number with its units: the display (a whole number), else the value to
 * one decimal, "< 0.1" under 0.05; never "0" (invariant 12). Null without a
 * value.
 */
export function amountOf(c: RsCanonical): string | null {
  const units = typeof c.units === 'string' && c.units.trim() ? ` ${c.units.trim()}` : '';
  if (finite(c.display) && c.display !== 0) {
    return `${c.display}${units}`;
  }
  if (!finite(c.value)) {
    return null;
  }
  const size = Math.abs(c.value);
  return `${size < 0.05 ? '< 0.1' : size.toFixed(1)}${units}`;
}

const SIDES: Record<string, [string, string]> = {
  right: ['to the right', 'R'],
  left: ['to the left', 'L'],
};

/** "2 mm to the right" (the Copilot's words). */
export function amountWithSide(c: RsCanonical): string | null {
  const amount = amountOf(c);
  if (!amount) {
    return null;
  }
  const side = typeof c.direction === 'string' ? SIDES[c.direction] : undefined;
  return side ? `${amount} ${side[0]}` : amount;
}

/** "2 mm R" (the line's label on the images). */
export function lineLabel(c: RsCanonical): string | null {
  const amount = amountOf(c);
  if (!amount) {
    return null;
  }
  const side = typeof c.direction === 'string' ? SIDES[c.direction] : undefined;
  return side ? `${amount} ${side[1]}` : amount;
}

/** The study's measurements the report leaves out (1.22), each read leniently; a 1.21 document has none. */
function measurementItems(
  ev: RsEvidenceView | null | undefined
): Array<{ entryId: string; quantity: string; canonical: RsCanonical }> {
  const list = (ev as { measurements?: unknown } | null | undefined)?.measurements;
  if (!Array.isArray(list)) {
    return [];
  }
  const out: Array<{ entryId: string; quantity: string; canonical: RsCanonical }> = [];
  for (const item of list) {
    if (
      isObject(item) &&
      typeof item.entryId === 'string' &&
      item.entryId.trim() &&
      typeof item.quantity === 'string' &&
      item.quantity.trim() &&
      isObject(item.canonical)
    ) {
      out.push({
        entryId: item.entryId,
        quantity: item.quantity.trim(),
        canonical: item.canonical as RsCanonical,
      });
    }
  }
  return out;
}

/** The numbers kept out of the report, for the Copilot's study view: only those with an amount to say. */
export function studyMeasurements(ev: RsEvidenceView | null | undefined): StudyMeasurement[] {
  const out: StudyMeasurement[] = [];
  for (const m of measurementItems(ev)) {
    const amount = amountWithSide(m.canonical);
    if (amount) {
      out.push({
        entryId: m.entryId,
        title: quantityTitle(m.quantity),
        amount,
        hasLine: readMeasuredLine(m.canonical.line) !== null,
      });
    }
  }
  return out;
}

/**
 * Every line to draw: each finding's (reported) and each measurement's (kept
 * out of the report), once per entry, with its label.
 */
export function measuredLines(ev: RsEvidenceView | null | undefined): DrawnMeasurement[] {
  if (!ev) {
    return [];
  }
  const out: DrawnMeasurement[] = [];
  const seen = new Set<string>();
  const add = (entryId: unknown, canonical: RsCanonical | null | undefined, reported: boolean) => {
    if (typeof entryId !== 'string' || !entryId || seen.has(entryId) || !isObject(canonical)) {
      return;
    }
    const line = readMeasuredLine(canonical.line);
    const label = lineLabel(canonical);
    if (line && label) {
      seen.add(entryId);
      out.push({ key: entryId, label, line, reported });
    }
  };
  for (const f of Array.isArray(ev.findings) ? ev.findings : []) {
    add(f?.entryId, f?.canonical, true);
  }
  for (const m of measurementItems(ev)) {
    add(m.entryId, m.canonical, false);
  }
  return out;
}
