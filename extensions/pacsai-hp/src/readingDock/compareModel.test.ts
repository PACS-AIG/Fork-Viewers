import {
  asFarDown,
  likest,
  notYetWord,
  placeLine,
  readCompared,
  weightingOf,
  type PairShown,
  type SeriesFacts,
} from './compareModel';

// Rev 11 milestone 19, PR 1 (F108): the viewer's rules of "Compare this finding". Everything here is invented.

const A = '1.2.840.1.1';
const P = '1.2.840.1.2';
const image = (study: string, n = 5) => ({
  studyInstanceUid: study,
  seriesInstanceUid: `${study}.4`,
  sopInstanceUid: `${study}.4.${n}`,
  frame: 1,
  seriesNumber: 4,
  instanceNumber: n,
});
const asked = (over: Record<string, unknown> = {}) => ({
  id: 'compare-1',
  studyInstanceUid: A,
  today: {
    section: 'LIVER',
    note: null,
    words: 'A probe cyst, 2.1 cm.',
    quoted: false,
    sizes: [[14, 20]],
    image: image(A),
  },
  prior: {
    studyInstanceUid: P,
    date: 'Jun 12, 2025',
    exam: 'CT PROBE',
    section: 'LIVER',
    note: 'closest words in its final report',
    words: 'A 1.8 cm probe cyst.',
    quoted: true,
    sizes: [[2, 8]],
    image: image(P, 9),
    report: true,
  },
  others: [{ studyInstanceUid: '1.2.840.1.3', date: 'Feb 20, 2024', exam: 'CT PROBE' }],
  ...over,
});

describe('readCompared', () => {
  it('takes a comparison of this case as the report tells it, and nothing it does not know', () => {
    expect(readCompared(asked(), A)).toEqual(asked());
    expect(readCompared({ ...asked(), patient: 'x' }, A)).toEqual(asked());
  });
  it('is none for another case, without a prior, or with the case itself as its prior', () => {
    const { prior } = asked();
    expect(readCompared(asked(), '1.2.840.1.8')).toBeNull();
    expect(readCompared({ ...asked(), studyInstanceUid: undefined }, A)).toBeNull();
    expect(readCompared(asked(), null)).toBeNull();
    for (const bad of [
      null,
      'compare',
      { ...asked(), id: 'two words' },
      { ...asked(), today: null },
      { ...asked(), prior: null },
      { ...asked(), prior: { ...prior, studyInstanceUid: 'x.y' } },
      { ...asked(), prior: { ...prior, studyInstanceUid: A } },
    ]) {
      expect(readCompared(bad, A)).toBeNull();
    }
  });
  it('leaves out an image of another study, a size that is not in the words, and a prior without an id', () => {
    const { today, prior } = asked();
    const read = readCompared(
      {
        ...asked(),
        today: { ...today, image: image(P), sizes: [[14, 20], [14, 99], [9, 3], 'x'] },
        prior: { ...prior, image: image(A) },
        others: [{ date: 'x' }, ...asked().others],
      },
      A
    );
    expect(read?.today.image).toBeNull();
    expect(read?.today.sizes).toEqual([[14, 20]]);
    expect(read?.prior.image).toBeNull();
    expect(read?.others).toEqual(asked().others);
  });
});

const ct = (over: Partial<SeriesFacts> = {}): SeriesFacts => ({
  modality: 'CT',
  side: null,
  plane: 'axial',
  kind: 'soft',
  thickness: 3,
  images: 60,
  ...over,
});

describe('the like series', () => {
  const of = (today: SeriesFacts, ...from: SeriesFacts[]) =>
    likest(
      today,
      from.map(facts => ({ facts }))
    )?.facts;
  it('is in the same plane first, then of the same kind, then as thick, then the fullest', () => {
    const [bone, thick, thin] = [
      ct({ kind: 'bone' }),
      ct({ thickness: 5 }),
      ct({ thickness: 2.5, images: 80 }),
    ];
    const coronal = ct({ plane: 'coronal' });
    expect(of(ct(), coronal, bone, thick, thin)).toBe(thin);
    expect(of(ct(), coronal, bone, thick)).toBe(thick);
    expect(of(ct(), coronal, bone)).toBe(bone);
    expect(of(ct(), coronal)).toBe(coronal);
    expect(of(ct({ kind: 'lung' }), thin, ct({ kind: 'lung', thickness: 5 }))).toMatchObject({
      kind: 'lung',
    });
    expect(of(ct(), ct({ images: 20 }), ct({ images: 61 }))).toMatchObject({ images: 61 });
    expect(of(ct())).toBeUndefined();
  });
  it('is of the same modality before anything else', () => {
    expect(of(ct(), ct({ modality: 'MR' }), ct({ plane: 'sagittal', kind: 'bone' }))).toMatchObject(
      {
        modality: 'CT',
      }
    );
  });
  it('is of the same side of the body before plane and kind, where both say one', () => {
    const [left, right] = [ct({ side: 'L', plane: 'coronal' }), ct({ side: 'R' })];
    expect(of(ct({ side: 'L' }), right, left)).toBe(left);
    expect(of(ct(), left, right)).toBe(right);
  });
  it("tells an MR's weighting by its description", () => {
    for (const [said, is] of [
      ['AX T2 FLAIR', 'flair'],
      ['t2_tirm_tra_dark-fluid', 'flair'],
      ['SAG STIR', 'stir'],
      ['AX DWI b1000', 'dwi'],
      ['ADC', 'adc'],
      ['AX T2* GRE', 'swi'],
      ['SAG T2 TSE', 't2'],
      ['t1_mprage_sag', 't1'],
      ['PROBE', ''],
    ]) {
      expect(weightingOf(said)).toBe(is);
    }
  });
});

describe('the level', () => {
  it('is as far down one series as the other', () => {
    expect(asFarDown(0, 60, 40)).toBe(0);
    expect(asFarDown(59, 60, 40)).toBe(39);
    expect(asFarDown(30, 60, 40)).toBe(20);
    expect(asFarDown(0, 1, 40)).toBe(0);
    expect(asFarDown(12, 60, 1)).toBe(0);
  });
});

describe('what is said of the images', () => {
  const shown = (over: Partial<PairShown> = {}): PairShown => ({
    state: 'up',
    exact: false,
    today: ct(),
    prior: ct({ thickness: 5 }),
    reach: 'same',
    ...over,
  });
  it('says what is known of the level, and never that the two are matched', () => {
    const lines = {
      opening: placeLine(null),
      exact: placeLine(shown({ exact: true, reach: 'other-range' })),
      same: placeLine(shown()),
      range: placeLine(shown({ reach: 'other-range' })),
      part: placeLine(shown({ reach: 'other-part' })),
      plane: placeLine(shown({ prior: ct({ plane: 'coronal' }) })),
      kind: placeLine(shown({ prior: ct({ kind: 'bone' }) })),
      side: placeLine(shown({ reach: 'other-side', prior: ct({ plane: 'coronal' }) })),
      partPlane: placeLine(shown({ prior: ct({ plane: 'coronal' }), partial: true })),
      partKind: placeLine(shown({ prior: ct({ kind: 'bone' }), partial: true })),
      untold: placeLine(shown({ reach: 'unknown' })),
      still: placeLine(shown({ still: true })),
      strayed: placeLine(shown({ exact: true }), true),
      linkable: placeLine(shown({ links: true })),
      linked: placeLine(shown({ links: true }), false, false),
      unlinkable: placeLine(shown(), false, false),
      linedUp: placeLine(shown({ links: true, lined: 'at', reach: 'other-range' })),
      linedPast: placeLine(shown({ links: true, lined: 'past' })),
      modality: placeLine(shown({ prior: ct({ modality: 'MR' }) })),
      none: placeLine(shown({ state: 'none', today: null, prior: null })),
      failed: placeLine(shown({ state: 'failed', today: null, prior: null })),
    };
    expect(lines).toEqual({
      opening: 'Opening that exam…',
      exact: 'Opened on the image that report’s record names for these words.',
      same: 'Opened at about the same level. Roll the prior to line it up.',
      range: 'That scan covers another range. Roll the prior to line it up.',
      part: 'That exam is of another part of the body.',
      plane: 'That exam has no axial series: this one is coronal.',
      kind: 'That exam has no axial soft-tissue series: this one is bone. Opened at about the same level. Roll the prior to line it up.',
      side: 'That exam is of the other side.',
      // (not all of it has come: what it does not have is not known)
      partPlane: 'No axial series of that exam has come: this one is coronal.',
      partKind:
        'No axial soft-tissue series of that exam has come: this one is bone. Opened at about the same level. Roll the prior to line it up.',
      untold: 'Nothing in the images tells the level. Roll the prior to line it up.',
      still: 'Both stay where you have them: no image is known for this finding. Roll them to it.',
      strayed: 'One of the two panes shows another exam now. Return, or compare again.',
      // PR 2 (F110): where the reader may link the panes, and has
      linkable:
        'Opened at about the same level. Roll the prior to line it up, then press Link here.',
      linked: 'Opened at about the same level.',
      unlinkable: 'Opened at about the same level. Roll the prior to line it up.',
      linedUp: 'Opened at the level you lined up.',
      linedPast: 'That scan ends before the level you lined up.',
      modality: 'That exam has no CT series: this is its MR.',
      none: 'That exam has no images here to compare.',
      failed: 'The images did not come up. Return, then compare again.',
    });
    for (const line of Object.values(lines)) {
      expect(line).not.toMatch(/match|regist|same finding|same lesion/i);
    }
  });
  it('says whose images stand above the prior’s words while they are not that exam’s', () => {
    expect(notYetWord(null)).toBe('opening');
    expect(notYetWord(shown())).toBeNull();
    expect(notYetWord(shown({ state: 'none' }))).toBe('no images here');
    expect(notYetWord(shown({ state: 'failed' }))).toBe('not opened');
  });
  it('says nothing of the level of a single picture, but that it is another part or the other side', () => {
    const film = {
      modality: 'XR',
      side: null,
      plane: null,
      kind: 'PA',
      thickness: null,
      images: 1,
    };
    expect(placeLine(shown({ today: film, prior: film }))).toBe('');
    expect(placeLine(shown({ today: film, prior: film, still: true }))).toBe('');
    expect(placeLine(shown({ today: film, prior: { ...film, kind: 'LATERAL' } }))).toBe(
      'That exam has no PA series: this one is LATERAL.'
    );
    const at = (reach: PairShown['reach']) => placeLine(shown({ today: film, prior: film, reach }));
    expect(at('unknown')).toBe('');
    expect(at('other-part')).toBe('That exam is of another part of the body.');
    expect(at('other-side')).toBe('That exam is of the other side.');
  });
});
