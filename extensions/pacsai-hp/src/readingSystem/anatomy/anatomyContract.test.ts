import { RsRefused } from '../rsContract';
import { phraseOf, readAffine, readAnatomy } from './anatomyContract';
import { AFFINE, SERIES, makeAnatomyDoc, makeSurfaces } from './anatomyTestData';

const series = (over: Record<string, unknown> = {}) =>
  readAnatomy(makeAnatomyDoc({}, over), 'clinical').series[0];

describe('the anatomy artifact as the pane reads it (RS-36, contract 1.10)', () => {
  it('reads each series: its grid, its labelmaps with their file names and labels, and what was left undrawn', () => {
    const doc = readAnatomy(makeAnatomyDoc(), 'clinical');
    expect(doc.artifact).toBe('anatomy');
    expect(doc.series).toHaveLength(1);
    const s = doc.series[0];
    expect(s.seriesUID).toBe(SERIES);
    expect(s.invalid).toBeNull();
    expect(s.grid?.shape).toEqual([5, 6, 8]);
    expect(s.grid?.affineRAS).toEqual(AFFINE);
    expect(s.unnamed).toBe(3);
    expect(s.labelmaps.map(l => [l.task, l.basename, l.datatype])).toEqual([
      ['trunk_cavities', '0.trunk_cavities.labels.nii.gz', 'uint8'],
      ['total', '0.total.labels.nii.gz', 'uint8'],
      ['vertebrae_pp', '0.vertebrae_pp.labels.nii.gz', 'uint8'],
    ]);
    expect(s.labelmaps[1].labels.map(l => [l.value, l.name, l.rawClass])).toEqual([
      [1, 'liver', 'liver'],
      [2, 'spleen', 'spleen'],
    ]);
  });

  it("refuses another major, the other mode's documents and another artifact, as every document is", () => {
    expect(() =>
      readAnatomy(makeAnatomyDoc({ contractVersion: 'pacsai.reading/2.0' }), 'clinical')
    ).toThrow(RsRefused);
    expect(() => readAnatomy(makeAnatomyDoc({ mode: 'fixture' }), 'clinical')).toThrow(
      /fixture documents/
    );
    expect(() => readAnatomy(makeAnatomyDoc({ artifact: 'report' }), 'clinical')).toThrow(
      /Expected a anatomy document/
    );
    // A newer minor is read, its unknown fields ignored.
    expect(
      readAnatomy(
        makeAnatomyDoc({ contractVersion: 'pacsai.reading/1.11', newField: 1 }),
        'clinical'
      ).series
    ).toHaveLength(1);
  });

  it('keeps a malformed series with the reason and no labelmaps: never part of a set', () => {
    const lm = makeAnatomyDoc().series[0].labelmaps as Array<Record<string, unknown>>;
    const cases: Array<[Record<string, unknown>, RegExp]> = [
      [{ seriesUID: 'not a uid' }, /names no series/],
      [{ grid: { shape: [5, 6], affineRAS: AFFINE } }, /grid/],
      [
        {
          grid: {
            shape: [5, 6, 8],
            affineRAS: [
              [1, 0, 0, 0],
              [0, 1, 0, 0],
              [0, 0, 0, 0],
              [0, 0, 0, 1],
            ],
          },
        },
        /grid/,
      ],
      [{ grid: null }, /labelmaps but no grid/],
      [{ labelmaps: 'none' }, /not a list/],
      [{ labelmaps: [{ ...lm[1], file: '../../etc/passwd' }] }, /anatomy\/<n>\.<task>/],
      [
        { labelmaps: [{ ...lm[1], file: 'anatomy/0.total.labels.nii.gz?x=1' }] },
        /anatomy\/<n>\.<task>/,
      ],
      [{ labelmaps: [{ ...lm[1], sha256: 'xyz' }] }, /sha256/],
      [{ labelmaps: [{ ...lm[1], datatype: 'float32' }] }, /uint8 or uint16/],
      [
        {
          labelmaps: [
            {
              ...lm[1],
              labels: [
                { value: 1, name: 'a', voxels: 1 },
                { value: 1, name: 'b', voxels: 1 },
              ],
            },
          ],
        },
        /share a value/,
      ],
      [{ labelmaps: [{ ...lm[1], labels: [{ value: 300, name: 'a', voxels: 1 }] }] }, /1 to 255/],
      [{ labelmaps: [{ ...lm[1], labels: [{ value: 1, name: 'a', voxels: -1 }] }] }, /voxel count/],
      [{ labelmaps: [lm[1], lm[1]] }, /both total/],
    ];
    for (const [over, why] of cases) {
      const s = series(over);
      expect(s.invalid).toMatch(why);
      expect(s.labelmaps).toEqual([]);
    }
  });

  it('reads a series whose labelmaps were withheld, and counts unnamed proposals however they are given', () => {
    const s = series({ labelmaps: [], labelmapsWithheld: 'the mask store lacks a label' });
    expect(s.invalid).toBeNull();
    expect(s.labelmaps).toEqual([]);
    expect(s.withheld).toBe('the mask store lacks a label');
    expect(series({ unnamed: [1, 2] }).unnamed).toBe(2);
    expect(series({ unnamed: { total: 2, vertebrae_pp: 1 } }).unnamed).toBe(3);
    expect(series({ unnamed: 'many' }).unnamed).toBe(0);
  });

  it('makes a phrase from the concept or class where the document gives none (null on dev for the vertebrae, the cavities, the hips)', () => {
    const lm = makeAnatomyDoc().series[0].labelmaps as Array<Record<string, unknown>>;
    const s = series({
      labelmaps: [
        {
          ...lm[1],
          labels: [
            { value: 1, name: null, concept: 'hip_left', rawClass: 'hip_left', voxels: 1 },
            { value: 2, name: '  ', concept: 'vertebra_L1', rawClass: 'vertebrae_L1', voxels: 1 },
            { value: 3, concept: null, rawClass: 'abdominal_cavity', voxels: 1 },
            { value: 4, name: null, voxels: 1 },
            { value: 5, name: 'liver', concept: 'liver', rawClass: 'liver', voxels: 1 },
          ],
        },
      ],
    });
    expect(s.invalid).toBeNull();
    expect(s.labelmaps[0].labels.map(l => [l.name, l.phraseGiven])).toEqual([
      ['left hip', false],
      ['L1 vertebra', false],
      ['abdominal cavity', false],
      ['label 4', false],
      ['liver', true],
    ]);
    expect(phraseOf('iliopsoas_right')).toBe('right iliopsoas');
    expect(phraseOf('vertebrae_T12')).toBe('T12 vertebra');
    expect(phraseOf('sternum')).toBe('sternum');
    expect(phraseOf('2.25.1')).toBe('');
    expect(phraseOf(null)).toBe('');
  });

  it("reads contract 1.13's per-label numbers leniently: what is malformed is left out, never the series", () => {
    const lm = makeAnatomyDoc().series[0].labelmaps as Array<Record<string, unknown>>;
    const labels = series({
      labelmaps: [
        {
          ...lm[1],
          labels: [
            {
              value: 1,
              name: 'liver',
              voxels: 1,
              measurementEligible: true,
              volumeMl: 12.5,
              volumeLowerBound: true,
              slices: 4,
              indexBox: [
                [2, 0, 0],
                [6, 9, 9],
              ],
              components: 1,
              touchesVolumeEdge: ['first_slice', 'elsewhere'],
              checks: {
                degraded: false,
                degradedBy: [],
                volumeInBand: null,
                relations: [
                  { kind: 'adjacency', status: 'consistent', reason: 'It touches the stomach.' },
                  { kind: 'vertebral_level', status: 'inconsistent', reason: '' },
                ],
              },
            },
            {
              value: 2,
              name: 'spleen',
              voxels: 1,
              measurementEligible: false,
              volumeMl: 9,
              volumeLowerBound: true,
              slices: -1,
              indexBox: [
                [6, 0, 0],
                [2, 9, 9],
              ],
              components: 'two',
              touchesVolumeEdge: 'first_slice',
              checks: {
                degraded: 'yes',
                relations: [{ kind: 'x', status: 'odd', reason: 'r' }, 'bad'],
              },
            },
            { value: 3, name: 'aorta', voxels: 1 },
          ],
        },
      ],
    });
    expect(labels.invalid).toBeNull();
    const [liver, spleen, aorta] = labels.labelmaps[0].labels;
    expect(liver).toMatchObject({
      measurementEligible: true,
      volumeMl: 12.5,
      volumeLowerBound: true,
      slices: 4,
      indexBox: [
        [2, 0, 0],
        [6, 9, 9],
      ],
      components: 1,
      touchesVolumeEdge: ['first_slice'],
      checks: {
        degraded: false,
        degradedBy: [],
        volumeInBand: null,
        relations: [
          { kind: 'adjacency', status: 'consistent', reason: 'It touches the stomach.' },
          // The contract's reason defaults to an empty string: kept, without one.
          { kind: 'vertebral_level', status: 'inconsistent', reason: null },
        ],
      },
    });
    // Not measurement eligible: no volume, whatever the document says; malformed numbers left out.
    expect(spleen).toMatchObject({
      measurementEligible: false,
      volumeMl: null,
      volumeLowerBound: false,
      slices: null,
      indexBox: null,
      components: null,
      touchesVolumeEdge: [],
      // The contract types a status as text: another one is kept (never shown); a non-object is left out.
      checks: {
        degraded: false,
        degradedBy: [],
        volumeInBand: null,
        relations: [{ kind: 'x', status: 'odd', reason: 'r' }],
      },
    });
    // A 1.10-shaped label: none of 1.13's numbers.
    expect(aorta).toMatchObject({
      measurementEligible: false,
      volumeMl: null,
      slices: null,
      checks: null,
    });
  });

  it("reads contract 1.14's attenuation for a measurement-eligible label only, and never without its statistic", () => {
    const lm = makeAnatomyDoc().series[0].labelmaps as Array<Record<string, unknown>>;
    const att = {
      statistic: 'whole-mask median',
      medianHU: 57.4,
      iqrHU: 12.6,
      supported: true,
      reasons: ['', 'ok'],
    };
    const labels = series({
      labelmaps: [
        {
          ...lm[1],
          labels: [
            {
              value: 1,
              name: 'liver',
              voxels: 1,
              measurementEligible: true,
              featureBundle: 'fb:' + 'a'.repeat(32),
              attenuation: att,
            },
            { value: 2, name: 'spleen', voxels: 1, measurementEligible: false, attenuation: att },
            {
              value: 3,
              name: 'aorta',
              voxels: 1,
              measurementEligible: true,
              attenuation: { ...att, statistic: '' },
            },
            {
              value: 4,
              name: 'right kidney',
              voxels: 1,
              measurementEligible: true,
              attenuation: {
                statistic: 'whole-mask median',
                medianHU: 'x',
                iqrHU: -3,
                supported: 'yes',
              },
            },
          ],
        },
      ],
    }).labelmaps[0].labels;
    expect(labels[0].attenuation).toEqual({ ...att, reasons: ['ok'] });
    expect(labels[1].attenuation).toBeNull(); // not measurement eligible
    expect(labels[2].attenuation).toBeNull(); // no statistic: never shown unnamed
    expect(labels[3].attenuation).toEqual({
      statistic: 'whole-mask median',
      medianHU: null,
      iqrHU: null,
      supported: false,
      reasons: [],
    });
  });

  it("reads contract 1.15's research radiomics on a measurement-eligible label only, and only as research", () => {
    const lm = makeAnatomyDoc().series[0].labelmaps as Array<Record<string, unknown>>;
    const computed = {
      use: 'research',
      featureSet: 'radiomics_v1',
      engine: 'pyradiomics 3.0.1',
      state: 'computed',
      reason: '',
      features: {
        firstorder_Median: 41.5,
        glcm_Contrast: null,
        'bad key': 1,
        shape_Sphericity: 'x',
        glrlm_RunEntropy: Infinity,
      },
    };
    const labels = series({
      labelmaps: [
        {
          ...lm[1],
          labels: [
            { value: 1, name: 'liver', voxels: 1, measurementEligible: true, radiomics: computed },
            {
              value: 2,
              name: 'spleen',
              voxels: 1,
              measurementEligible: false,
              radiomics: computed,
            },
            {
              value: 3,
              name: 'aorta',
              voxels: 1,
              measurementEligible: true,
              radiomics: { ...computed, use: 'clinical' },
            },
            {
              value: 4,
              name: 'right kidney',
              voxels: 1,
              measurementEligible: true,
              radiomics: {
                use: 'research',
                featureSet: 'radiomics_v1',
                engine: null,
                state: 'not_computed',
                reason: 'no radiomics engine is installed in this build',
                features: {},
              },
            },
            {
              value: 5,
              name: 'left kidney',
              voxels: 1,
              measurementEligible: true,
              radiomics: { use: 'research' },
            },
          ],
        },
      ],
    }).labelmaps[0].labels;
    expect(labels[0].radiomics).toEqual({
      use: 'research',
      featureSet: 'radiomics_v1',
      engine: 'pyradiomics 3.0.1',
      state: 'computed',
      reason: '',
      features: { firstorder_Median: 41.5, glcm_Contrast: null },
    });
    expect(labels[1].radiomics).toBeNull(); // not measurement eligible
    expect(labels[2].radiomics).toBeNull(); // not research: never shown as research features
    expect(labels[3].radiomics).toMatchObject({
      engine: null,
      state: 'not_computed',
      features: {},
    });
    expect(labels[4].radiomics).toBeNull(); // no state
  });

  it("reads contract 1.17's surfaces: the labelmap's own file, each label's place in it, or why none were made; a malformed one is left out with the reason", () => {
    const lm = makeAnatomyDoc().series[0].labelmaps as Array<Record<string, unknown>>;
    const fx = makeSurfaces('total', [
      { value: 1, centre: [0, 0, 0] },
      { value: 2, centre: [5, 5, 5] },
    ]);
    const withPlaces = (lm[1].labels as Array<Record<string, unknown>>).map(l => ({
      ...l,
      surface: fx.index[l.value as number],
    }));
    const [cavities, total, vertebrae] = series({
      labelmaps: [
        { ...lm[0], surfacesWithheld: '  containers get no surfaces  ' },
        { ...lm[1], labels: withPlaces, surfaces: fx.describe('e'.repeat(64)) },
        // Another labelmap's file (total's, not 0.vertebrae_pp's).
        { ...lm[2], surfaces: fx.describe('e'.repeat(64)) },
      ],
    }).labelmaps;
    expect(cavities).toMatchObject({
      surfaces: null,
      surfacesWithheld: 'containers get no surfaces',
      surfacesInvalid: null,
    });
    expect(total.surfaces).toEqual({
      file: 'anatomy/0.total.surfaces.bin.gz',
      basename: '0.total.surfaces.bin.gz',
      sha256: 'e'.repeat(64),
      vertices: 8,
      triangles: 8,
      triangleBudget: 50000,
    });
    expect(total.labels.map(l => l.surface)).toEqual([fx.index[1], fx.index[2]]);
    expect(vertebrae).toMatchObject({
      surfaces: null,
      surfacesInvalid: 'its surfaces file is named for another labelmap',
    });
    // Malformed: left out with the reason; the labelmap itself still draws.
    const bad = series({
      labelmaps: [{ ...lm[1], surfaces: { ...fx.describe('e'.repeat(64)), use: 'measurement' } }],
    }).labelmaps[0];
    expect(bad.surfaces).toBeNull();
    expect(bad.surfacesInvalid).toMatch(/not for display/);
    expect(bad.labels).toHaveLength(2);
    // Before 1.17: none of it.
    const plain = series().labelmaps[1];
    expect(plain).toMatchObject({ surfaces: null, surfacesWithheld: null, surfacesInvalid: null });
    expect(plain.labels[0].surface).toBeNull();
  });

  it('takes an affine only as a 4 x 4 whose last row is 0 0 0 1 and whose 3 x 3 is invertible', () => {
    expect(readAffine(AFFINE)).toEqual(AFFINE);
    expect(
      readAffine([
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ])
    ).toBeNull();
    expect(
      readAffine([
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, 0],
        [0, 0, 1, 1],
      ])
    ).toBeNull();
    expect(
      readAffine([
        [1, 0, 0, 0],
        [0, 1, 0, 0],
        [0, 0, 1, Infinity],
        [0, 0, 0, 1],
      ])
    ).toBeNull();
  });
});

describe("the skull's midline plane in a series' frame (RS-36, D-288; contract 1.22's brief)", () => {
  /** A head series' frame as the reading system publishes it (made-up numbers). */
  const skull = (over: Record<string, unknown> = {}) => ({
    frame: {
      available: false,
      reason: 'no vertebral frame on a head',
      midline: {
        source: 'skull',
        available: true,
        point: [0.4, -230.0, -640.0],
        normal: [0.996, -0.087, 0.0],
        skull_ml: 690.0,
        symmetry: 0.94,
        imaged_fraction: 1.0,
        check: {
          status: 'consistent',
          reason: '3 of 3 pairs agree within 6 mm and 10 degrees',
          pairs: { eye: { agrees: true, angle_deg: 1.7, midpoint_mm: 0.3 } },
          skipped: [],
        },
        ...over,
      },
    },
  });

  it('reads an available skull plane: its point, its normal made unit length, its quality and its pair check', () => {
    const m = series(skull()).midline!;
    expect(m.available).toBe(true);
    expect(m.point).toEqual([0.4, -230, -640]);
    expect(Math.hypot(...m.normal!)).toBeCloseTo(1, 12);
    expect(m.normal![0]).toBeCloseTo(0.996 / Math.hypot(0.996, 0.087), 12);
    expect([m.symmetry, m.imagedFraction, m.skullMl, m.reason]).toEqual([0.94, 1, 690, null]);
    expect(m.check).toEqual({
      status: 'consistent',
      reason: '3 of 3 pairs agree within 6 mm and 10 degrees',
    });
    // The series itself reads as before.
    expect(series(skull()).invalid).toBeNull();
  });

  it('keeps an unavailable plane’s reason and quality, never its point to draw', () => {
    const m = series(
      skull({
        available: false,
        reason: "the skull's symmetry index is 0.41, below 0.6",
        symmetry: 0.41,
      })
    ).midline!;
    expect(m.available).toBe(false);
    expect([m.point, m.normal]).toEqual([null, null]);
    expect(m.reason).toBe("the skull's symmetry index is 0.41, below 0.6");
    expect(m.symmetry).toBe(0.41);
    // With only a reason, as a series without a skull gives it.
    const bare = series({
      frame: {
        midline: {
          source: 'skull',
          available: false,
          reason: 'total gave no skull on this series',
        },
      },
    }).midline!;
    expect([bare.available, bare.reason, bare.symmetry, bare.check]).toEqual([
      false,
      'total gave no skull on this series',
      null,
      null,
    ]);
    expect(
      series({ frame: { midline: { source: 'skull', available: false } } }).midline!.reason
    ).toBe('no reason given');
  });

  it("reads the spine's trace a body protocol publishes under the same key as no plane, and a 1.21 frame without one as none", () => {
    expect(
      series({
        frame: {
          available: true,
          midline: { x0: 1.2, y0: -30.5, x_slope: 0.01, y_slope: -0.02, from: ['L1', 'L2'] },
        },
      }).midline
    ).toBeNull();
    expect(series({ frame: { levels: [] } }).midline).toBeNull();
    expect(series({ frame: undefined }).midline).toBeNull();
    expect(series({ frame: 'skull' }).midline).toBeNull();
  });

  it('drops a malformed plane and never throws: the series still reads', () => {
    const bad: Array<Record<string, unknown>> = [
      { point: undefined },
      { point: [0, 0] },
      { point: [0, 'x', 0] },
      { normal: [0, 0, 0] },
      { normal: [Infinity, 0, 0] },
      { available: 'yes' },
      { source: 'spine' },
    ];
    for (const over of bad) {
      const s = series(skull(over));
      expect(s.midline).toBeNull();
      expect(s.invalid).toBeNull();
      expect(s.labelmaps).toHaveLength(3);
    }
    // Quality values that are not numbers, or a check without a status, are left out.
    const m = series(
      skull({ symmetry: 'high', imaged_fraction: null, check: { reason: 'x' } })
    ).midline!;
    expect([m.available, m.symmetry, m.imagedFraction, m.check]).toEqual([true, null, null, null]);
  });
});
