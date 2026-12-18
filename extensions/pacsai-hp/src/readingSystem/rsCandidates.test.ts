import type { RsEvidenceView } from './rsContract';
import {
  detectorSupportOf,
  foundByDetectorAlone,
  isPossibleMark,
  possibleMarkIds,
} from './rsCandidates';
import { makeCandidate, makeEvidence } from './testDocs';

describe('a possible mark: the detector alone, below its operating point (RS-29, D-403)', () => {
  it('is a candidate the detector alone found, below its operating point', () => {
    expect(isPossibleMark(makeCandidate())).toBe(true);
  });

  it('is not one at the operating point', () => {
    expect(isPossibleMark(makeCandidate({ detectorSupport: 'at_operating_point' }))).toBe(false);
  });

  it('is not one another kind of source also found, whatever the detector’s score', () => {
    for (const other of ['lesion_task', 'physics', 'reader']) {
      expect(isPossibleMark(makeCandidate({ sourceKinds: ['detector', other] }))).toBe(false);
      expect(isPossibleMark(makeCandidate({ sourceKinds: [other, 'detector'] }))).toBe(false);
    }
    expect(isPossibleMark(makeCandidate({ sourceKinds: ['lesion_task'] }))).toBe(false);
  });

  it('is not one whose support is null', () => {
    expect(isPossibleMark(makeCandidate({ detectorSupport: null }))).toBe(false);
  });

  it('is not one from a document before 1.23 (no support at all)', () => {
    const { detectorSupport: _absent, ...before } = makeCandidate();
    expect('detectorSupport' in before).toBe(false);
    expect(detectorSupportOf(before)).toBeNull();
    expect(isPossibleMark(before)).toBe(false);
  });

  it('reads a support it does not know as null, and never fails', () => {
    for (const unknown of ['below', 'BELOW_OPERATING_POINT', 'possible', '', 0.4, true, {}, []]) {
      const c = makeCandidate({ detectorSupport: unknown as never });
      expect(() => isPossibleMark(c)).not.toThrow();
      expect(detectorSupportOf(c)).toBeNull();
      expect(isPossibleMark(c)).toBe(false);
    }
  });

  it('reads the two words it knows', () => {
    expect(detectorSupportOf(makeCandidate())).toBe('below_operating_point');
    expect(detectorSupportOf(makeCandidate({ detectorSupport: 'at_operating_point' }))).toBe(
      'at_operating_point'
    );
  });

  it('needs the detector named, and nothing else: no kinds, or kinds it cannot read, are not alone', () => {
    expect(foundByDetectorAlone(makeCandidate())).toBe(true);
    expect(foundByDetectorAlone(makeCandidate({ sourceKinds: [] }))).toBe(false);
    expect(foundByDetectorAlone(makeCandidate({ sourceKinds: undefined }))).toBe(false);
    expect(foundByDetectorAlone(makeCandidate({ sourceKinds: 'detector' as never }))).toBe(false);
    expect(foundByDetectorAlone(makeCandidate({ sourceKinds: ['detector', null] as never }))).toBe(
      false
    );
    expect(foundByDetectorAlone(makeCandidate({ sourceKinds: ['Detector'] }))).toBe(false);
  });

  it('takes anything that is not a candidate as no possible mark, without throwing', () => {
    for (const v of [null, undefined, 'candidate', 3, [], [makeCandidate()]]) {
      expect(isPossibleMark(v)).toBe(false);
      expect(detectorSupportOf(v)).toBeNull();
    }
  });
});

describe('the evidence view’s possible marks, by the observation their refine target shares', () => {
  const view = (candidates: unknown[]): RsEvidenceView =>
    makeEvidence({ contractVersion: 'pacsai.reading/1.23', candidates } as Partial<RsEvidenceView>);

  it('lists the observations of the possible marks only', () => {
    const ids = possibleMarkIds(
      view([
        makeCandidate({ entryId: 'C1', observationId: 'obs-below' }),
        makeCandidate({
          entryId: 'C2',
          observationId: 'obs-at',
          detectorSupport: 'at_operating_point',
        }),
        makeCandidate({
          entryId: 'C3',
          observationId: 'obs-anatomy-too',
          sourceKinds: ['detector', 'lesion_task'],
        }),
        makeCandidate({ entryId: 'C4', observationId: 'obs-null', detectorSupport: null }),
        makeCandidate({ entryId: 'C5', observationId: 'obs-physics', sourceKinds: ['physics'] }),
      ])
    );
    expect([...ids]).toEqual(['obs-below']);
  });

  it('has none in a document without candidates (before 1.4) or with an empty list', () => {
    expect(possibleMarkIds(makeEvidence()).size).toBe(0);
    expect(possibleMarkIds(view([])).size).toBe(0);
    expect(possibleMarkIds(null).size).toBe(0);
    expect(possibleMarkIds(undefined).size).toBe(0);
  });

  it('has none in a 1.22 document, whose candidates say nothing of the detector’s support', () => {
    const { detectorSupport: _absent, ...before } = makeCandidate();
    const ev = makeEvidence({
      contractVersion: 'pacsai.reading/1.22',
      candidates: [before],
    } as Partial<RsEvidenceView>);
    expect(possibleMarkIds(ev).size).toBe(0);
  });

  it('skips entries it cannot read, and a candidate with no observation to join by', () => {
    const ids = possibleMarkIds(
      view([
        null,
        'candidate',
        makeCandidate({ observationId: null }),
        makeCandidate({ observationId: '' }),
        makeCandidate({ observationId: 7 as never }),
        makeCandidate({ observationId: 'obs-ok' }),
      ])
    );
    expect([...ids]).toEqual(['obs-ok']);
    expect(possibleMarkIds({ candidates: 'none' } as unknown as RsEvidenceView).size).toBe(0);
  });

  it('draws an observation as any other when another candidate names it without being a possible mark', () => {
    const ids = possibleMarkIds(
      view([
        makeCandidate({ entryId: 'C1', observationId: 'obs-shared' }),
        makeCandidate({
          entryId: 'C2',
          observationId: 'obs-shared',
          detectorSupport: 'at_operating_point',
        }),
      ])
    );
    expect(ids.size).toBe(0);
  });
});
