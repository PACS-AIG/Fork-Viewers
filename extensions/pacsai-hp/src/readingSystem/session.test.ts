import { act, fireEvent } from '@testing-library/react';
import {
  DEFAULT_POLL_MS,
  MIN_POLL_MS,
  currentReadingSystem,
  enterReadingSystem,
  leaveReadingSystem,
  readingSystemConfig,
  readingSystemEnabled,
  setReadingSystemUser,
  imageIdsOfSeries,
  planeOfImage,
} from './session';
import {
  makeCandidate,
  makeEvidence,
  makeInbox,
  makeReport,
  makeSnapshot,
  makeVersions,
} from './testDocs';
import { disc, targetJson, targetsDoc } from './refine/refineTestData';
import type { RsEvidenceView } from './rsContract';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flush = async (n = 10) => {
  for (let i = 0; i < n; i++) {
    await new Promise(r => setTimeout(r, 0));
  }
};

function fakeDock() {
  const column = document.createElement('section');
  column.setAttribute('data-pacsai-reading-column', '');
  document.body.append(column);
  const listeners = new Set<() => void>();
  let gone = false;
  const insets: number[] = [];
  return {
    column,
    insets,
    dock: {
      reportColumn: () => column,
      setReadingSystemInset: (px: number) => insets.push(px),
      isGone: () => gone,
      subscribe: (l: () => void) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    },
    go: () => {
      gone = true;
      listeners.forEach(l => l());
    },
  };
}

afterEach(() => {
  act(() => leaveReadingSystem());
  delete window.PACSAI_READING_SYSTEM_API;
  delete window.PACSAI_READING_SYSTEM_MODE;
  delete window.PACSAI_READING_SYSTEM_POLL_MS;
  delete window.PACSAI_READING_SYSTEM_REVIEW;
  document.body.innerHTML = '';
  jest.restoreAllMocks();
});

describe('the reading system switches (RS-36)', () => {
  it('is off without an API base, and reads clinical documents unless told fixture', () => {
    expect(readingSystemConfig()).toBeNull();
    expect(readingSystemEnabled()).toBe(false);
    window.PACSAI_READING_SYSTEM_API = '/api/reading-system/';
    expect(readingSystemConfig()).toEqual({
      base: '/api/reading-system',
      mode: 'clinical',
      pollMs: DEFAULT_POLL_MS,
      review: false,
    });
    window.PACSAI_READING_SYSTEM_MODE = ' Fixture ';
    window.PACSAI_READING_SYSTEM_POLL_MS = '10';
    expect(readingSystemConfig()).toEqual({
      base: '/api/reading-system',
      mode: 'fixture',
      pollMs: MIN_POLL_MS,
      review: false,
    });
    window.PACSAI_READING_SYSTEM_API = '   ';
    expect(readingSystemEnabled()).toBe(false);
  });

  it("shows the draft's review surfaces only when told: 1, true, on or yes, as the dock's switch reads", () => {
    window.PACSAI_READING_SYSTEM_API = '/rs-api';
    expect(readingSystemConfig()!.review).toBe(false);
    const review = (v: unknown) => {
      window.PACSAI_READING_SYSTEM_REVIEW = v;
      return readingSystemConfig()!.review;
    };
    for (const v of ['1', 'true', 'on', 'yes', ' ON ', 'Yes', 1, true]) {
      expect([v, review(v)]).toEqual([v, true]);
    }
    for (const v of ['', '0', 'off', 'no', 'false', 'review', 0, false, null, undefined]) {
      expect([v, review(v)]).toEqual([v, false]);
    }
  });

  it('switch unset: the pane mounts without the review surfaces, takes no K, and the measured lines still reach the overlay', async () => {
    window.PACSAI_READING_SYSTEM_API = '/rs-api';
    window.PACSAI_READING_SYSTEM_MODE = 'fixture';
    const evidence = makeEvidence();
    evidence.findings[0] = {
      ...evidence.findings[0],
      canonical: {
        ...evidence.findings[0].canonical,
        direction: 'left',
        line: {
          kind: 'septum_on_ventricle_parts_against_skull_plane',
          ends_mm: [
            [2.4, -29.3, 35],
            [0, -29.5, 35],
          ],
          frameOfReferenceUID: '2.25.3003',
          seriesUID: '2.25.3002',
          sopInstanceUID: null,
        },
      },
    };
    const answers: Record<string, unknown> = {
      report: makeReport(),
      versions: makeVersions({ opened: true }),
      inbox: makeInbox(),
      evidence_view: evidence,
      snapshots: makeSnapshot(),
    };
    (window as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
      const key = Object.keys(answers).find(k => url.includes(`/${k}`)) ?? '';
      return key
        ? { status: 200, ok: true, json: async () => answers[key] }
        : { status: 404, ok: false, json: async () => ({}) };
    });
    const { dock, column } = fakeDock();
    await act(async () => {
      enterReadingSystem('study-x', dock);
      await flush();
    });
    expect(currentReadingSystem()!.getSnapshot().phase).toBe('ready');
    expect(column.querySelector('[data-pacsai-rs-pane] [data-rs-bar]')?.textContent).toBe(
      'CT analysis'
    );
    for (const part of ['[data-rs-copilot-toggle]', '[data-rs-draft]', '[data-rs-inbox-count]']) {
      expect([part, column.querySelector(part) === null]).toEqual([part, true]);
    }
    act(() => {
      fireEvent.keyDown(document.body, { key: 'k' });
    });
    expect(currentReadingSystem()!.getSnapshot().copilotOpen).toBe(false);
    const state = (
      window as unknown as {
        __pacsaiReadingSystem: { getState: () => { anatomy: { lines: unknown[] } } };
      }
    ).__pacsaiReadingSystem.getState();
    expect(state.anatomy.lines).toEqual([{ key: 'F1', label: '12 mm L' }]);
  });

  it('puts no pane anywhere without the API base or without the dock', () => {
    const { dock, column } = fakeDock();
    enterReadingSystem('study-x', dock);
    expect(column.querySelector('[data-pacsai-rs-pane]')).toBeNull();
    window.PACSAI_READING_SYSTEM_API = '/rs-api';
    enterReadingSystem('study-x', null);
    expect(document.querySelector('[data-pacsai-rs-pane]')).toBeNull();
  });

  it("mounts the pane in the dock's column, reads the study, names the viewer's user, and goes with the dock", async () => {
    window.PACSAI_READING_SYSTEM_API = '/rs-api';
    window.PACSAI_READING_SYSTEM_MODE = 'fixture';
    const posted: Array<Record<string, unknown>> = [];
    const answers: Record<string, unknown> = {
      report: makeReport(),
      versions: makeVersions(),
      inbox: makeInbox(),
      evidence_view: makeEvidence(),
      snapshots: makeSnapshot(),
    };
    const fetchMock = jest.fn(async (url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'POST') {
        posted.push(JSON.parse(init.body ?? '{}'));
        return {
          status: 200,
          ok: true,
          json: async () => ({
            artifact: 'intake_response',
            status: 'recorded',
            httpStatus: 200,
            revision: 4,
          }),
        };
      }
      const key = Object.keys(answers).find(k => url.includes(`/${k}`)) ?? '';
      return { status: 200, ok: true, json: async () => answers[key] };
    });
    (window as unknown as { fetch: unknown }).fetch = fetchMock;
    setReadingSystemUser(() => ({ profile: { preferred_username: 'dr.reader', sub: 'sub-1' } }));
    const { dock, column, go, insets } = fakeDock();
    await act(async () => {
      enterReadingSystem('study-x', dock);
      await flush();
    });
    expect(column.firstElementChild?.hasAttribute('data-pacsai-rs-pane')).toBe(true);
    // The island starts below the pane: the dock is told the pane's height.
    expect(insets[insets.length - 1]).toBeGreaterThan(0);
    expect(currentReadingSystem()?.getSnapshot().phase).toBe('ready');
    expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith('/rs-api/'))).toBe(true);
    expect(posted[0]?.event).toEqual({ type: 'opened' });
    expect(posted[0]?.reader).toEqual({ id: 'dr.reader', role: 'radiologist' });
    // The harness's view names the study by reference, never by UID.
    const state = (
      window as unknown as { __pacsaiReadingSystem: { getState: () => Record<string, unknown> } }
    ).__pacsaiReadingSystem.getState();
    expect(state.phase).toBe('ready');
    expect(String(state.study)).toMatch(/^fnv1a64:/);
    // Entering again keeps the one pane.
    await act(async () => {
      enterReadingSystem('study-x', dock);
      await flush();
    });
    expect(column.querySelectorAll('[data-pacsai-rs-pane]')).toHaveLength(1);
    act(() => go());
    expect(column.querySelector('[data-pacsai-rs-pane]')).toBeNull();
    expect(insets[insets.length - 1]).toBe(0);
    expect(currentReadingSystem()?.getSnapshot().phase).toBe('idle');
  });
});

describe("the study's measured lines through the session (RS-36, contract 1.22's brief)", () => {
  it("hands the evidence view's lines to the overlay, jumps to a sentence's line opening nothing, and opens the study's view with no sentence", async () => {
    window.PACSAI_READING_SYSTEM_API = '/rs-api';
    window.PACSAI_READING_SYSTEM_MODE = 'fixture';
    // The jump goes through the Draft's sentence and the Copilot's list: the review surfaces.
    window.PACSAI_READING_SYSTEM_REVIEW = 'on';
    const line = (z: number) => ({
      kind: 'septum_on_ventricle_parts_against_skull_plane',
      ends_mm: [
        [2.4, -29.3, z],
        [0, -29.5, z],
      ],
      frameOfReferenceUID: '2.25.3003',
      seriesUID: '2.25.3002',
      sopInstanceUID: null,
    });
    const evidence = makeEvidence();
    evidence.findings[0] = {
      ...evidence.findings[0],
      canonical: { ...evidence.findings[0].canonical, direction: 'left', line: line(35) },
    };
    (evidence as unknown as { measurements: unknown[] }).measurements = [
      {
        entryId: 'M-1',
        kind: 'plain_measurement',
        section: 'ventricles_and_extra_axial_spaces',
        tier: 'available',
        quantity: 'midline_shift',
        authorization: 'permitted_derivation',
        canonical: { value: 2.434, display: 2, units: 'mm', direction: 'right', line: line(40) },
      },
    ];
    const answers: Record<string, unknown> = {
      report: makeReport(),
      versions: makeVersions({ opened: true }),
      inbox: makeInbox(),
      evidence_view: evidence,
      snapshots: makeSnapshot(),
    };
    (window as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
      const key = Object.keys(answers).find(k => url.includes(`/${k}`)) ?? '';
      return key
        ? { status: 200, ok: true, json: async () => answers[key] }
        : { status: 404, ok: false, json: async () => ({}) };
    });
    const { dock, column } = fakeDock();
    await act(async () => {
      enterReadingSystem('study-x', dock);
      await flush();
    });
    const harness = () =>
      (
        window as unknown as {
          __pacsaiReadingSystem: {
            getState: () => {
              copilotOpen?: boolean;
              anatomy: { lines: unknown[]; counts: Record<string, number> };
            };
          };
        }
      ).__pacsaiReadingSystem.getState();
    expect(harness().anatomy.lines).toEqual([
      { key: 'F1', label: '12 mm L' },
      { key: 'M-1', label: '2 mm R' },
    ]);
    // No sentence: the Copilot key opens the study's view, its number kept out of the report.
    await act(async () => {
      currentReadingSystem()!.openCopilot();
      await flush();
    });
    const study = column.querySelector('[data-rs-copilot-study]')!;
    expect(study.querySelector('[data-rs-copilot-measurement="M-1"] span')?.textContent).toBe(
      'Midline shift · 2 mm to the right · not in the report'
    );
    expect(column.querySelector('[data-rs-copilot] h4')?.textContent).toBe('Copilot: this study');
    // Its Show asks the overlay for the line (no viewports here: asked, and missed).
    act(() => {
      (study.querySelector('[data-rs-copilot-show="M-1"]') as HTMLButtonElement).click();
    });
    expect(harness().anatomy.counts).toMatchObject({ lineJumps: 1, lineMisses: 1 });
    act(() => currentReadingSystem()!.closeCopilot());
    // A sentence whose finding was measured along a line: selected, its line asked for, nothing opened.
    act(() => {
      (column.querySelector('[data-rs-passage="p-liver"]') as HTMLElement).click();
    });
    expect(currentReadingSystem()!.getSnapshot().selection?.entryId).toBe('F1');
    expect(currentReadingSystem()!.getSnapshot().copilotOpen).toBe(false);
    expect(harness().anatomy.counts).toMatchObject({ lineJumps: 2 });
    // Nothing of it in the draft: the report's text is as served.
    expect(column.textContent).not.toContain('not in the report');
  });
});

describe('possible marks through the session (RS-29, contract 1.23)', () => {
  type Harness = {
    refine: { targetsState: string; targets: number; possible: number } | null;
  };
  const harness = () =>
    (
      window as unknown as { __pacsaiReadingSystem: { getState: () => Harness } }
    ).__pacsaiReadingSystem.getState();

  async function open(evidence: RsEvidenceView | null) {
    window.PACSAI_READING_SYSTEM_API = '/rs-api';
    window.PACSAI_READING_SYSTEM_MODE = 'fixture';
    const answers: Record<string, unknown> = {
      report: makeReport(),
      versions: makeVersions({ opened: true }),
      inbox: makeInbox(),
      evidence_view: evidence,
      snapshots: makeSnapshot(),
      refine_targets: targetsDoc([
        targetJson({ observationId: 'obs-kidney', label: 'left kidney, lower' }),
        targetJson({ observationId: 'obs-liver' }, disc([5, 6], 2.2, [2])),
      ]),
    };
    (window as unknown as { fetch: unknown }).fetch = jest.fn(async (url: string) => {
      const key = Object.keys(answers).find(k => url.includes(`/${k}`)) ?? '';
      return answers[key]
        ? { status: 200, ok: true, json: async () => answers[key] }
        : { status: 404, ok: false, json: async () => ({ detail: 'not served' }) };
    });
    const { dock } = fakeDock();
    await act(async () => {
      enterReadingSystem('study-x', dock);
      await flush();
    });
  }

  it('tells the refine tool which lesions are possible marks, from the evidence view the pane read', async () => {
    await open(
      makeEvidence({
        contractVersion: 'pacsai.reading/1.23',
        candidates: [
          makeCandidate({ entryId: 'C1', observationId: 'obs-kidney' }),
          makeCandidate({
            entryId: 'C2',
            observationId: 'obs-liver',
            sourceKinds: ['detector', 'lesion_task'],
          }),
        ],
      })
    );
    expect(harness().refine).toMatchObject({ targetsState: 'ready', targets: 2, possible: 1 });
    // Counts only: no observation id reaches the harness.
    expect(JSON.stringify(harness())).not.toMatch(/obs-kidney|obs-liver/);
  });

  it('draws every lesion as today from a 1.22 evidence view, or without one', async () => {
    const { detectorSupport: _absent, ...before } = makeCandidate({ observationId: 'obs-kidney' });
    await open(
      makeEvidence({
        contractVersion: 'pacsai.reading/1.22',
        candidates: [before],
      } as Partial<RsEvidenceView>)
    );
    expect(harness().refine).toMatchObject({ targetsState: 'ready', targets: 2, possible: 0 });
    act(() => leaveReadingSystem());
    await open(null);
    expect(currentReadingSystem()?.getSnapshot().docs?.evidence).toBeNull();
    expect(harness().refine).toMatchObject({ targetsState: 'ready', targets: 2, possible: 0 });
  });
});

describe("the 3D view's volume through the session (D-386)", () => {
  const instances = (n: number, prefix: string) =>
    Array.from({ length: n }, (_, k) => ({ imageId: `${prefix}${k}` }));

  it("takes a series' images from its largest display set, never the all-in-one's", () => {
    const sets = [
      { SeriesInstanceUID: '2.25.1', instances: instances(2, 'small:') },
      { SeriesInstanceUID: '2.25.1', instances: instances(4, 'big:') },
      { SeriesInstanceUID: '2.25.1', isAllInOne: true, instances: instances(9, 'all:') },
      { SeriesInstanceUID: '2.25.2', instances: instances(3, 'other:') },
    ];
    expect(imageIdsOfSeries(sets, '2.25.1')).toEqual(['big:0', 'big:1', 'big:2', 'big:3']);
    expect(imageIdsOfSeries(sets, '2.25.3')).toBeNull();
    expect(
      imageIdsOfSeries(
        [{ SeriesInstanceUID: '2.25.1', instances: [null, { imageId: '' }, { imageId: 'a' }] }],
        '2.25.1'
      )
    ).toEqual(['a']);
  });

  it("reads an image's plane from cornerstone's metadata, and nothing while it is not complete", () => {
    const planes: Record<string, unknown> = {
      whole: {
        imagePositionPatient: [1, 2, 3],
        rowCosines: [1, 0, 0],
        columnCosines: [0, 1, 0],
        rowPixelSpacing: 0.7,
        columnPixelSpacing: 0.8,
      },
      part: { imagePositionPatient: [1, 2, 3], rowCosines: [1, 0, 0] },
    };
    const metaData = {
      get: (type: string, id: string) => (type === 'imagePlaneModule' ? planes[id] : undefined),
    };
    expect(planeOfImage(metaData, 'whole')).toEqual({
      position: [1, 2, 3],
      rowCosines: [1, 0, 0],
      columnCosines: [0, 1, 0],
      rowSpacing: 0.7,
      columnSpacing: 0.8,
    });
    expect(planeOfImage(metaData, 'part')).toBeNull();
    expect(planeOfImage(metaData, 'none')).toBeNull();
    expect(
      planeOfImage(
        {
          get: () => {
            throw new Error('no provider');
          },
        },
        'whole'
      )
    ).toBeNull();
  });
});
