import type { RsCanonical, RsEvidenceView } from './rsContract';
import {
  amountOf,
  amountWithSide,
  lineLabel,
  measuredLines,
  quantityTitle,
  readMeasuredLine,
  studyMeasurements,
} from './rsMeasurements';
import { makeEvidence } from './testDocs';

/** A midline shift's line as the reading system publishes it (made-up UIDs and numbers). */
const LINE = {
  kind: 'septum_on_ventricle_parts_against_skull_plane',
  ends_mm: [
    [12.2, -29.3, 35.0],
    [9.8, -29.5, 34.9],
  ],
  frameOfReferenceUID: '2.25.3003',
  seriesUID: '2.25.3002',
  sopInstanceUID: '2.25.3004',
};
const shift = (over: Partial<RsCanonical> & Record<string, unknown> = {}): RsCanonical =>
  ({
    kind: 'septum_on_ventricle_parts_against_skull_plane',
    value: 2.434,
    display: 2,
    units: 'mm',
    direction: 'right',
    line: LINE,
    range: null,
    recipeId: null,
    statistic: null,
    hu: null,
    huDisplay: null,
    phase: null,
    ...over,
  }) as RsCanonical;

/** An evidence view with one reported shift finding (the first of the test findings) and these measurements. */
function evidence(measurements?: unknown[], findingCanonical?: RsCanonical): RsEvidenceView {
  const ev = makeEvidence();
  if (findingCanonical) {
    ev.findings = [{ ...ev.findings[0], canonical: findingCanonical }, ...ev.findings.slice(1)];
  }
  if (measurements) {
    // As served: items the reader must take leniently, malformed ones included.
    (ev as unknown as { measurements: unknown[] }).measurements = measurements;
  }
  return ev;
}

describe('measured lines and the numbers kept out of the report (RS-36, contract 1.22)', () => {
  it('reads a measured line: its ends, series, frame of reference and instance; null across slices', () => {
    expect(readMeasuredLine(LINE)).toEqual({
      kind: 'septum_on_ventricle_parts_against_skull_plane',
      ends: [
        [12.2, -29.3, 35],
        [9.8, -29.5, 34.9],
      ],
      seriesUID: '2.25.3002',
      frameOfReferenceUID: '2.25.3003',
      sopInstanceUID: '2.25.3004',
    });
    expect(readMeasuredLine({ ...LINE, sopInstanceUID: null })?.sopInstanceUID).toBeNull();
  });

  it('drops a malformed line and never throws', () => {
    for (const bad of [
      null,
      'line',
      { ...LINE, ends_mm: [[1, 2, 3]] },
      {
        ...LINE,
        ends_mm: [
          [1, 2, 3],
          [1, 'x', 3],
        ],
      },
      {
        ...LINE,
        ends_mm: [
          [1, 2, 3],
          [1, 2, Infinity],
        ],
      },
      { ...LINE, seriesUID: undefined },
      { ...LINE, frameOfReferenceUID: 'not a uid' },
      { ...LINE, sopInstanceUID: 'x y' },
    ]) {
      expect(readMeasuredLine(bad)).toBeNull();
    }
  });

  it('says the number with its side, never "0 mm": the display, else one decimal, else "< 0.1"', () => {
    expect(amountOf(shift())).toBe('2 mm');
    expect(amountWithSide(shift())).toBe('2 mm to the right');
    expect(lineLabel(shift())).toBe('2 mm R');
    expect(lineLabel(shift({ value: 2.69, display: 3, direction: 'left' }))).toBe('3 mm L');
    // Rounds to 0 mm: no display (D-380), so the value to one decimal.
    expect(amountWithSide(shift({ value: 0.34, display: null }))).toBe('0.3 mm to the right');
    expect(lineLabel(shift({ value: -0.02, display: null }))).toBe('< 0.1 mm R');
    // A display of 0 is never said either.
    expect(amountOf(shift({ value: 0.4, display: 0 }))).toBe('0.4 mm');
    expect(amountOf(shift({ value: null, display: null }))).toBeNull();
    expect(amountWithSide(shift({ direction: null }))).toBe('2 mm');
  });

  it("names a quantity in words: the septum's midline shift, or the third ventricle's stand-in", () => {
    expect(quantityTitle('midline_shift')).toBe('Midline shift');
    expect(quantityTitle('third_ventricle_shift')).toBe('Third ventricle shift');
    expect(quantityTitle('some_new_quantity')).toBe('Some new quantity');
  });

  it("lists a 1.22 document's measurements for the Copilot, none in a 1.21 document, a malformed item left out", () => {
    const ev = evidence([
      {
        entryId: 'M-1',
        kind: 'plain_measurement',
        section: 'ventricles_and_extra_axial_spaces',
        tier: 'available',
        quantity: 'midline_shift',
        authorization: 'permitted_derivation',
        canonical: shift(),
      },
      { entryId: 'M-2', quantity: 'third_ventricle_shift', canonical: shift({ line: null }) },
      { entryId: '', quantity: 'midline_shift', canonical: shift() },
      { entryId: 'M-4', canonical: shift() },
      { entryId: 'M-5', quantity: 'midline_shift', canonical: 'x' },
      'not an item',
    ]);
    expect(studyMeasurements(ev)).toEqual([
      { entryId: 'M-1', title: 'Midline shift', amount: '2 mm to the right', hasLine: true },
      {
        entryId: 'M-2',
        title: 'Third ventricle shift',
        amount: '2 mm to the right',
        hasLine: false,
      },
    ]);
    expect(studyMeasurements(evidence())).toEqual([]);
    expect(studyMeasurements(null)).toEqual([]);
  });

  it("draws each finding's line (reported) and each measurement's (not), once per entry, labelled", () => {
    const reported = shift({ value: 2.69, display: 3, direction: 'left' });
    const ev = evidence(
      [
        { entryId: 'M-1', quantity: 'midline_shift', canonical: shift() },
        {
          entryId: 'M-2',
          quantity: 'midline_shift',
          canonical: shift({ line: { bad: true } as never }),
        },
      ],
      reported
    );
    const lines = measuredLines(ev);
    expect(lines.map(l => [l.key, l.label, l.reported])).toEqual([
      [ev.findings[0].entryId, '3 mm L', true],
      ['M-1', '2 mm R', false],
    ]);
    expect(lines[0].line.seriesUID).toBe('2.25.3002');
    expect(measuredLines(null)).toEqual([]);
    // A finding without a line draws nothing.
    expect(measuredLines(evidence())).toEqual([]);
  });
});
