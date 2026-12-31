/**
 * Rev 11 milestone 19, PR 3: the comparison ended in one press and on again, through OHIF's own HangingProtocolService
 * with the modes' protocols (the regression fixtures' harness), and a grid that follows it as the viewer's does. Every
 * study, series and description here is made up.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- drives OHIF's untyped hanging internals */
const mockStudies: Record<string, unknown> = {};
const mockServices: Record<string, unknown> = {};
const mockOneUp = { toggleOneUpViewportGridStore: null as unknown };
jest.mock('@ohif/core', () => ({
  classes: {},
  DicomMetadataStore: { getStudy: (uid: string) => mockStudies[uid] },
}));
jest.mock('@ohif/extension-default', () => ({
  useToggleOneUpViewportGridStore: {
    getState: () => ({
      ...mockOneUp,
      clearToggleOneUpViewportGridStore: () => (mockOneUp.toggleOneUpViewportGridStore = null),
    }),
  },
}));
/** How each pane's picture stands (viewerPlace.ts), and what was put back; the prior's series like today's (comparePair.ts). */
const mockPlace = { capture: jest.fn(), restore: jest.fn(async () => ({ missing: [] })) };
const mockPair = {
  likeOf: jest.fn((_series: string, _studies: readonly string[]): string | null => null),
};
jest.mock('../readingDock/session', () => ({
  readingViewerServices: () => mockServices,
  readingViewerPlace: () => mockPlace,
  readingComparePair: () => mockPair,
}));
jest.mock('../utils/letGoOfTool', () => ({ __esModule: true, default: jest.fn() }));

// eslint-disable-next-line import/first
import {
  compositeOf,
  makeStudy,
  newService,
  type DS,
  type StudySpec,
} from '../protocols/__fixtures__/hangingHarness';
// eslint-disable-next-line import/first
import {
  getBrowsingMode,
  previewBrowsingMode,
  protocolIdForMode,
  setBrowsingMode,
  storedBrowsingMode,
  type BrowsingMode,
} from '../allinone/browsingMode';
// eslint-disable-next-line import/first
import {
  clearComparisonRoles,
  setAvailablePriors,
  setComparisonRoles,
} from '../priors/roleRegistry';
// eslint-disable-next-line import/first
import letGoOfTool from '../utils/letGoOfTool';
// eslint-disable-next-line import/first
import {
  askComparison,
  comparisonEnded,
  comparisonMarkOf,
  comparisonPrior,
  offerComparison,
  pressComparison,
  subscribeComparison,
} from './comparison';
// eslint-disable-next-line import/first
import { interactionLatched, lateCaseEntered, lateCaseLeft } from './lateArrivals';
// eslint-disable-next-line import/first
import { caseChoiceMade, startHangingCase } from './presetStore';

const ct = (desc: string, date: string, ...series: Array<[string, string]>): StudySpec => ({
  desc,
  modality: 'CT',
  date,
  series: series.map(([d, k]) => ({ d, k })),
});
const LUNG: [string, string] = ['AX LUNG 1.25mm', 'LUNG'];
const SOFT: [string, string] = ['AX SOFT 2.5mm', 'STANDARD'];
const COR: [string, string] = ['COR SOFT 3mm', 'STANDARD'];
const SAG: [string, string] = ['SAG SOFT 3mm', 'STANDARD'];
const CHEST = ct('CT CHEST WITH CONTRAST', '20261101', LUNG, SOFT, COR, SAG);
const CHEST_PRIOR = ct('CT CHEST WITHOUT CONTRAST', '20250301', LUNG, SOFT, COR);

const aMoment = () => new Promise(done => setTimeout(done, 60));
/** Films of one exam, as the viewer lists them: one series each. */
const films = (date: string, ...views: string[]): StudySpec => ({
  desc: 'XR ANKLE 3 VIEWS',
  modality: 'CR',
  date,
  series: views.map((d, i) => ({ d, n: i + 1 })),
});

/** A case open beside its prior, as the reader has it once the prior has come. `late`: the pages were last hung before;
 *  `opened`: another exam the reader has opened from the list, which is none of the case's. */
function openCase(
  today = CHEST,
  earlier = CHEST_PRIOR,
  mode: BrowsingMode = 'append',
  { late = false, opened = null as StudySpec | null } = {}
) {
  const [cur, pri] = [makeStudy(today, 'today'), makeStudy(earlier, 'prior')];
  Object.assign(pri.study, { isLoaded: true });
  const other = opened ? [makeStudy(opened, 'other')] : [];
  const all = [cur, pri, ...other].flatMap(({ study, displaySets }) => {
    mockStudies[study.StudyInstanceUID] = study;
    return [...displaySets, compositeOf(study, displaySets)].filter(Boolean) as DS[];
  });
  const hps: any = newService(() => all);
  let grid = {
    viewports: new Map<string, any>(),
    activeViewportId: '',
    isHangingProtocolLayout: true,
  };
  const activeTold = new Set<() => void>();
  /** The window on screen, where the reader has chosen one. */
  const seen = { now: undefined as { lower: number; upper: number } | undefined };
  /** Series the reader has turned, or turned over. */
  const views: Record<string, object> = {};
  const seriesOf = (id: string) => grid.viewports.get(id)?.displaySetInstanceUIDs[0];
  let hung = 0;
  hps.subscribe(hps.EVENTS.PROTOCOL_CHANGED, ({ viewportMatchDetails }: any) => {
    const was = seriesOf(grid.activeViewportId);
    const viewports = new Map<string, any>(
      [...viewportMatchDetails].map(([viewportId, { displaySetsInfo }]: any) => [
        viewportId,
        {
          viewportId,
          displaySetInstanceUIDs: displaySetsInfo.map((x: any) => x.displaySetInstanceUID),
          displaySetOptions: displaySetsInfo.map((x: any) => x.displaySetOptions),
          viewportOptions: { presentationIds: { lutPresentationId: `page ${++hung}` } },
        },
      ])
    );
    const ids = [...viewports.keys()];
    const same = ids.find(id => viewports.get(id).displaySetInstanceUIDs[0] === was);
    grid = { ...grid, viewports, activeViewportId: same ?? ids[0] };
  });
  Object.assign(mockServices, {
    hangingProtocolService: hps,
    displaySetService: {
      getActiveDisplaySets: () => all,
      getDisplaySetByUID: (uid: string) => all.find(ds => ds.displaySetInstanceUID === uid),
    },
    viewportGridService: {
      getState: () => grid,
      setActiveViewportId: (id: string) => {
        grid = { ...grid, activeViewportId: id };
        activeTold.forEach(tell => tell());
      },
      // (as OHIF's own: a click on another pane tells of the active pane alone, not of the grid)
      EVENTS: { ACTIVE_VIEWPORT_ID_CHANGED: 'active' },
      subscribe: (_: string, tell: () => void) => {
        activeTold.add(tell);
        return { unsubscribe: () => activeTold.delete(tell) };
      },
    },
    uiNotificationService: { show: jest.fn() },
    cornerstoneViewportService: {
      storePresentation: jest.fn(),
      takeWindowAlong: jest.fn(),
      getCornerstoneViewport: () => ({ getProperties: () => ({ voiRange: seen.now }) }),
      // (a pane has taken in what the grid tells of it, unless a test says otherwise)
      getViewportInfo: (id: string) => ({
        getPresentationIds: () =>
          (mockServices.viewportGridService as any).getState().viewports.get(id)?.viewportOptions
            .presentationIds,
      }),
    },
  });
  mockPair.likeOf.mockReset().mockReturnValue(null);
  hps._servicesManager.services = mockServices;
  mockPlace.capture.mockImplementation(() => ({
    grid: (mockServices.viewportGridService as any).getState(),
    viewports: [...grid.viewports.values()].map(pane => ({
      viewportId: pane.viewportId,
      displaySetInstanceUIDs: pane.displaySetInstanceUIDs,
      view: {
        presentation: { rotation: 0 },
        flipped: [false, false],
        ...views[seriesOf(pane.viewportId)],
      },
    })),
  }));
  mockPlace.restore.mockClear();
  previewBrowsingMode(mode);
  hps.run({ studies: [cur.study], displaySets: cur.displaySets, activeStudy: cur.study });
  setComparisonRoles({ priors: [pri.study.StudyInstanceUID], siblings: [] });
  const compareId = hps.getActiveProtocol().protocol.id;
  if (!late) {
    hps.run(
      { studies: [cur.study, pri.study], displaySets: all, activeStudy: cur.study },
      protocolIdForMode(mode, compareId)
    );
  }
  const names = () =>
    [...grid.viewports.values()].map(pane => {
      const ds = all.find(it => it.displaySetInstanceUID === pane.displaySetInstanceUIDs[0]);
      return ds ? `${ds.StudyInstanceUID.split('.').pop()} ${ds.SeriesDescription}` : 'none';
    });
  const pages = () =>
    hps.getActiveProtocol().protocol.stages as Array<{ id: string; status: string }>;
  const press = (mark: 'end' | 'again') => {
    const id = [...grid.viewports.keys()].find(it => comparisonMarkOf(it) === mark);
    expect(id).toBeDefined();
    pressComparison(id as string);
  };
  const uidOf = (name: string) => {
    const [study, ...rest] = name.split(' ');
    return all.find(
      it => it.StudyInstanceUID.endsWith(study) && it.SeriesDescription === rest.join(' ')
    )?.displaySetInstanceUID;
  };
  return {
    hps,
    names,
    press,
    uidOf,
    /** Who still listens to the grid. */
    heard: () => activeTold.size,
    prior: pri.study as { isLoaded?: boolean },
    said: () =>
      (mockServices.uiNotificationService as any).show.mock.calls.map(([x]: any) => x.message),
    /** The window the layout has for the active pane. */
    window: () => {
      const { displaySetOptions } = grid.viewports.get(grid.activeViewportId);
      return displaySetOptions[0].options?.voi?.windowWidth;
    },
    see: (lower: number, upper: number) => (seen.now = { lower, upper }),
    readPane: (nth: number) =>
      (mockServices.viewportGridService as any).setActiveViewportId(
        [...grid.viewports.keys()][nth]
      ),
    marks: () => [...grid.viewports.keys()].map(comparisonMarkOf),
    page: () => pages()[hps.getState().stageIndex].id,
    goTo: (id: string) =>
      hps.setProtocol(hps.getState().protocolId, {
        stageIndex: pages().findIndex(p => p.id === id),
      }),
    /** The page of today's and the prior's of a kind: its id. */
    goToPairOf: (series: string): string => {
      const { protocolId } = hps.getState();
      const at = pages().findIndex((stage, stageIndex) => {
        if (stage.status !== 'enabled' || !/-cp$/.test(stage.id)) {
          return false;
        }
        hps.setProtocol(protocolId, { stageIndex });
        return names()[0] === `today ${series}`;
      });
      expect(at).toBeGreaterThanOrEqual(0);
      return pages()[at].id;
    },
    enabled: () =>
      pages()
        .filter(p => p.status === 'enabled')
        .map(p => p.id),
    read: (name: string) =>
      (grid = { ...grid, activeViewportId: [...grid.viewports.keys()][names().indexOf(name)] }),
    drag: (from: string, to: string) => {
      const pane = [...grid.viewports.values()][names().indexOf(from)];
      pane.displaySetInstanceUIDs = [uidOf(to)];
    },
    set: (change: Record<string, unknown>) => (grid = { ...grid, ...change }),
    active: () => seriesOf(grid.activeViewportId),
    turn: (view: object) => (views[seriesOf(grid.activeViewportId)] = view),
  };
}

beforeEach(() => {
  clearComparisonRoles();
  setBrowsingMode('append');
  startHangingCase();
  mockOneUp.toggleOneUpViewportGridStore = null;
  lateCaseEntered(true);
  offerComparison(true);
});
afterEach(() => {
  lateCaseLeft();
  offerComparison(false);
});

it('takes the prior off every page, and today’s series stays on the one put up', () => {
  const c = openCase();
  expect(c.names()).toEqual(['today AX LUNG 1.25mm', 'prior AX LUNG 1.25mm']);
  expect(c.marks()).toEqual([null, 'end']);
  c.press('end');
  expect(c.names()).toContain('today AX LUNG 1.25mm');
  expect(c.names().join()).not.toMatch(/prior/);
  expect(c.enabled().filter(id => /-cp$/.test(id))).toEqual([]);
  // for this case alone: nothing is stored, no preset goes over it, and what arrives later waits
  expect([getBrowsingMode(), storedBrowsingMode()]).toEqual(['current', 'append']);
  expect([caseChoiceMade(), interactionLatched()]).toEqual([true, true]);
  expect(letGoOfTool).toHaveBeenCalled();
});

it('puts up the page that shows the series the reader is at, both ways, and keeps it the active one', () => {
  const c = openCase();
  for (const series of ['COR SOFT 3mm', 'AX SOFT 2.5mm']) {
    const at = c.goToPairOf(series);
    const before = c.active();
    c.press('end');
    expect(c.names()).toContain(`today ${series}`);
    expect(c.active()).toBe(before);
    c.press('again');
    expect(c.names()).toEqual([`today ${series}`, `prior ${series}`]);
    expect(c.page()).toBe(at);
  }
});

it('Compare is of the pane the reader has gone to since', () => {
  const c = openCase();
  c.press('end');
  c.read('today COR SOFT 3mm');
  expect(c.marks().filter(Boolean)).toEqual(['again']);
  c.press('again');
  expect(c.names()).toEqual(['today COR SOFT 3mm', 'prior COR SOFT 3mm']);
});

it('keeps a series the reader dragged in: on the page that has it, else in the place it was in', () => {
  const c = openCase();
  c.drag('today AX LUNG 1.25mm', 'today COR SOFT 3mm');
  c.press('end');
  expect(c.names().filter(name => name === 'today COR SOFT 3mm')).toHaveLength(1);
  const plain = openCase(
    ct('CT CHEST', '20261101', LUNG, ['AX LUNG B70 0.6', 'LUNG'], SOFT, COR, SAG)
  );
  const own = 'today AX LUNG B70 0.6';
  plain.drag('today AX LUNG 1.25mm', own);
  plain.press('end');
  // (in the lung's place on a page of several, not by itself)
  expect([plain.names()[0], plain.names().length > 1]).toEqual([own, true]);
  plain.press('again');
  expect(plain.names()[0]).toBe(own);
  expect(plain.names()[1]).toMatch(/^prior AX LUNG/);
  // and one put in the coronal's place stands in that place, beside the page's others
  const second = 'today COR THIN 1mm';
  const reformats = openCase(
    ct('CT CHEST', '20261101', LUNG, SOFT, COR, SAG, ['COR THIN 1mm', 'STANDARD'])
  );
  const coronal = reformats.goToPairOf('COR SOFT 3mm') && 'today COR SOFT 3mm';
  reformats.drag(coronal, second);
  reformats.press('end');
  expect(reformats.names()).toEqual(['today AX LUNG 1.25mm', 'today AX SOFT 2.5mm', second]);
});

it('a series only ever compared, whose place no page of today’s alone has, has a page to itself', () => {
  const names = ['AX T1 SE', 'AX T2 TSE', 'AX FLAIR', 'AX DWI TRACE', 'AX SWI'];
  const brain = (date: string): StudySpec => ({
    desc: 'MRI BRAIN WITHOUT CONTRAST',
    modality: 'MR',
    date,
    series: names.map(d => ({ d, n: 24 })),
  });
  const c = openCase(brain('20261106'), brain('20250506'));
  const at = c.goToPairOf('AX SWI');
  const before = c.active();
  c.press('end');
  // (the page of the other four stays as it is)
  expect([c.page(), c.names()]).toEqual(['current-any', ['today AX SWI']]);
  expect(c.active()).toBe(before);
  c.press('again');
  expect([c.page(), c.names()]).toEqual([at, ['today AX SWI', 'prior AX SWI']]);
});

it('another series put in that place since is the one that is compared', () => {
  const c = openCase();
  c.press('end');
  c.drag('today AX LUNG 1.25mm', 'today COR SOFT 3mm');
  c.press('again');
  expect(c.names()).toEqual(['today COR SOFT 3mm', 'prior COR SOFT 3mm']);
});

it('one no page compares goes, with the prior’s like it, on the page of its window', () => {
  const THIN = 'today AX SOFT THIN 0.6mm';
  const c = openCase(
    ct('CT CHEST', '20261101', LUNG, SOFT, COR, SAG, ['AX SOFT THIN 0.6mm', 'STANDARD'])
  );
  const soft = c.goToPairOf('AX SOFT 2.5mm');
  c.press('end');
  c.drag('today AX SOFT 2.5mm', THIN);
  mockPair.likeOf.mockReturnValue(c.uidOf('prior AX SOFT 2.5mm') as string);
  c.press('again');
  expect([c.page(), c.names()]).toEqual([soft, [THIN, 'prior AX SOFT 2.5mm']]);
});

it('two series the reader had put beside each other are so again', () => {
  const c = openCase();
  c.drag('today AX LUNG 1.25mm', 'today SAG SOFT 3mm');
  c.drag('prior AX LUNG 1.25mm', 'prior COR SOFT 3mm');
  c.press('end');
  expect(c.names()).toContain('today SAG SOFT 3mm');
  c.press('again');
  expect(c.names()).toEqual(['today SAG SOFT 3mm', 'prior COR SOFT 3mm']);
});

it('one series with a lung page and a soft tissue page comes back on the page it was ended on, or is at now', () => {
  const [today, earlier] = [ct('CT CHEST', '20261101', SOFT), ct('CT CHEST', '20250301', SOFT)];
  const c = openCase(today, earlier);
  const pages = c.enabled().filter(id => /^ax.*-cp$/.test(id));
  expect(pages).toHaveLength(2);
  const windows = pages.map(id => {
    c.goTo(id);
    const width = c.window();
    c.press('end');
    expect(c.window()).toBe(width);
    c.press('again');
    expect([c.page(), c.window()]).toEqual([id, width]);
    return width;
  });
  expect(new Set(windows).size).toBe(2);
  // ended at the one window, and gone on to the other since
  c.press('end');
  const at = c.window();
  [0, 1].forEach(nth => c.window() === at && c.readPane(nth));
  expect(c.window()).not.toBe(at);
  c.press('again');
  expect(c.page()).toBe(pages[windows.indexOf(windows.find(width => width !== at) as number)]);
});

it('at another window of the series than the page’s, both exams are at the reader’s', () => {
  const head = (date: string) =>
    ct('CT HEAD WITHOUT CONTRAST', date, ['AX BRAIN 5mm', 'H31s'], ['COR BRAIN 3mm', 'H31s']);
  const c = openCase(head('20261101'), head('20250301'));
  expect(c.names()).toEqual(['today AX BRAIN 5mm', 'prior AX BRAIN 5mm']);
  const { takeWindowAlong } = mockServices.cornerstoneViewportService as any;
  const along = () => {
    const calls = takeWindowAlong.mock.calls.map(([x]: any) => x.displaySetInstanceUIDs[0]);
    takeWindowAlong.mockClear();
    return calls;
  };
  const [today, prior] = ['today AX BRAIN 5mm', 'prior AX BRAIN 5mm'].map(c.uidOf);
  c.press('end');
  // its page of three windows, at the one the reader was at
  expect([c.names(), c.window()]).toEqual([Array(3).fill('today AX BRAIN 5mm'), 80]);
  c.press('again');
  expect(along()).toEqual([today, today]);
  // at another series, whose page has that window too, the prior's is its own
  c.press('end');
  c.goTo('current-only-2');
  c.read('today COR BRAIN 3mm');
  along();
  c.press('again');
  expect(c.names()).toEqual(['today COR BRAIN 3mm', 'prior COR BRAIN 3mm']);
  expect(along()).toEqual([c.uidOf('today COR BRAIN 3mm')]);
  c.goTo('ax-0-cp');
  c.press('end');
  c.readPane(2);
  expect(c.window()).toBe(2000);
  along();
  c.press('again');
  expect(c.names()).toEqual(['today AX BRAIN 5mm', 'prior AX BRAIN 5mm']);
  expect(along()).toEqual([today, prior]);
  // ended while both are at the bone window: that picture of the page of three is the reader's
  c.see(-500, 1499);
  c.press('end');
  expect(c.window()).toBe(2000);
  along();
  // as the two stood, the prior is as OHIF keeps it
  c.press('again');
  expect(along()).toEqual([today]);
  // at the page's own window next: in that place the prior has had the bone window, and is at today's again
  c.press('end');
  c.readPane(0);
  c.see(0, 79);
  along();
  c.press('again');
  expect(along()).toEqual([today, prior]);
  // (the prior's other series has not, though it goes to a place of the same name)
  c.press('end');
  c.goTo('current-only-2');
  c.read('today COR BRAIN 3mm');
  along();
  c.press('again');
  expect(along()).toEqual([c.uidOf('today COR BRAIN 3mm')]);
  c.goTo('ax-0-cp');
  // and at one of their own, the one of the window the layout had for it
  c.see(18, 52);
  c.press('end');
  expect(c.window()).toBe(80);
});

it('the window the reader has a series at goes with it to its next place, before the pages change', () => {
  const c = openCase();
  c.goToPairOf('COR SOFT 3mm');
  const { takeWindowAlong } = mockServices.cornerstoneViewportService as any;
  const pages: string[][] = [];
  takeWindowAlong.mockImplementation(() => pages.push(c.names()));
  const pane = (mockServices.viewportGridService as any).getState().viewports.values().next().value;
  c.press('end');
  const [[from, place]] = takeWindowAlong.mock.calls;
  expect(from).toEqual(pane);
  expect(place).toEqual(
    (mockServices.viewportGridService as any)
      .getState()
      .viewports.get((mockServices.viewportGridService as any).getState().activeViewportId)
      .displaySetOptions[0]
  );
  expect(pages).toEqual([['today COR SOFT 3mm', 'prior COR SOFT 3mm']]);
});

describe('at a series no page of the case compares', () => {
  const VIEWS = ['AP', 'LATERAL', 'OBLIQUE'];
  const ankle = () => {
    const c = openCase(films('20261101', ...VIEWS), films('20250301', ...VIEWS));
    c.press('end');
    expect(c.names()).toEqual(VIEWS.map(view => `today ${view}`));
    c.readPane(1);
    return c;
  };

  it('a film’s second view: the prior’s like it stands beside it', () => {
    const c = ankle();
    mockPair.likeOf.mockReturnValue(c.uidOf('prior LATERAL') as string);
    c.press('again');
    expect(mockPair.likeOf).toHaveBeenCalledWith(c.uidOf('today LATERAL'), [
      expect.stringMatching(/prior$/),
    ]);
    expect(c.names()).toEqual(['today LATERAL', 'prior LATERAL']);
    // and ended there, it is the lateral that stays the active one
    c.press('end');
    expect(c.names()).toEqual(VIEWS.map(view => `today ${view}`));
    expect(c.active()).toBe(c.uidOf('today LATERAL'));
  });

  it('with none like it, what the reader is at stays, they are told, and the prior is on the other pages', () => {
    const c = ankle();
    // (two of its three views on a page of their own)
    c.goTo('current-tile-2');
    c.readPane(1);
    const before = c.names();
    expect(before).toHaveLength(2);
    c.press('again');
    expect([c.names(), c.page()]).toEqual([before, 'current-tile-2']);
    expect(c.active()).toBe(c.uidOf('today LATERAL'));
    expect(c.said()).toEqual([expect.stringMatching(/^The prior has no series like this one/)]);
    expect(getBrowsingMode()).toBe('append');
    expect(c.enabled().filter(id => /-cp$/.test(id)).length).toBeGreaterThan(0);
    expect([c.marks().filter(Boolean), askComparison('now')]).toEqual([[], 'away']);
  });

  it('with the prior’s series still on their way, it says so and leaves all as it is', () => {
    const c = ankle();
    c.prior.isLoaded = false;
    const before = c.names();
    c.press('again');
    expect(c.names()).toEqual(before);
    expect(c.said()).toEqual([expect.stringMatching(/still on their way\. Press Compare again/)]);
    expect(c.marks().filter(Boolean)).toEqual(['again']);
  });
});

it('has the page of the all-in-one alone too, where the reader has chosen that', () => {
  const c = openCase(CHEST, CHEST_PRIOR, 'allinone');
  expect(c.names()).toEqual(['today All-in-one (4 series)', 'prior All-in-one (3 series)']);
  c.press('end');
  expect(c.names()).toEqual(['today All-in-one (4 series)']);
  expect(getBrowsingMode()).toBe('allinone');
  c.press('again');
  expect(c.page()).toBe('allinone-cp');
});

it('a reader who has the priors off as a rule has Compare for this case', () => {
  setBrowsingMode('current');
  const c = openCase(CHEST, CHEST_PRIOR, 'current');
  expect(c.marks().filter(Boolean)).toEqual(['again']);
  c.press('again');
  expect(c.marks()).toEqual([null, 'end']);
  expect(storedBrowsingMode()).toBe('current');
});

it('has it for a reader whose pages were last hung before the prior came', () => {
  setBrowsingMode('current');
  const c = openCase(CHEST, CHEST_PRIOR, 'current', { late: true });
  expect(c.marks().filter(Boolean)).toEqual(['again']);
  c.press('again');
  expect(c.names()).toEqual(['today AX LUNG 1.25mm', 'prior AX LUNG 1.25mm']);
  expect(c.said()).toEqual([]);
});

it('an exam the reader has opened from the list, or compared with, has no part in the pages', () => {
  const c = openCase(CHEST, CHEST_PRIOR, 'append', {
    opened: ct('CT CHEST', '20230101', LUNG, SOFT, COR),
  });
  for (const mark of ['end', 'again', 'end'] as const) {
    c.press(mark);
    const studies = c.hps.studies.map((it: any) => it.StudyInstanceUID.split('.').pop());
    expect(studies).toEqual(['today', 'prior']);
  }
});

it('says so where no page can show the prior, and leaves the pages as they were', () => {
  setBrowsingMode('current');
  const doseAlone = {
    ...ct('CT CHEST', '20250301'),
    series: [{ d: 'DOSE REPORT', n: 1, m: 'SR' }],
  };
  const c = openCase(CHEST, doseAlone, 'current');
  const before = c.names();
  c.press('again');
  expect((mockServices.uiNotificationService as any).show).toHaveBeenCalledTimes(1);
  expect(c.names()).toEqual(before);
  expect(getBrowsingMode()).toBe('current');
});

it('the prior’s pane made large: today’s series is the one that stood beside it, and that grid is forgotten', () => {
  const c = openCase();
  c.goToPairOf('COR SOFT 3mm');
  const both = [...(mockServices.viewportGridService as any).getState().viewports];
  const at = c.names()[0];
  mockOneUp.toggleOneUpViewportGridStore = {
    viewports: new Map(both),
    activeViewportId: both[0][0],
  };
  c.set({ viewports: new Map([both[1]]), activeViewportId: both[1][0] });
  expect(c.marks()).toEqual(['end']);
  c.press('end');
  expect(c.names()).toContain(at);
  // it is the one the reader is at, and Compare goes back to its page
  expect(c.active()).toBe(c.uidOf(at));
  expect(mockOneUp.toggleOneUpViewportGridStore).toBeNull();
  c.press('again');
  expect(c.names()).toEqual(['today COR SOFT 3mm', 'prior COR SOFT 3mm']);
});

it('says how often it was ended, and whether it is so now, for a prior picked before', () => {
  const c = openCase();
  const before = comparisonEnded.times();
  expect(comparisonEnded.isSo()).toBe(false);
  c.press('end');
  expect([comparisonEnded.times() - before, comparisonEnded.isSo()]).toEqual([1, true]);
  c.press('again');
  expect([comparisonEnded.times() - before, comparisonEnded.isSo()]).toEqual([1, false]);
});

/** A press whose page the grid tells of only once `meanwhile` is over, as it does while the viewer is busy. */
async function pressLate(
  c: ReturnType<typeof openCase>,
  mark: 'end' | 'again',
  meanwhile: () => void
): Promise<void> {
  const grid = mockServices.viewportGridService as any;
  const { getState } = grid;
  const old = getState();
  grid.getState = () => old;
  c.press(mark);
  meanwhile();
  grid.getState = getState;
  await aMoment();
}

it('names the active pane in the press itself and never after: a click on another picture stays, however late the page is', async () => {
  const c = openCase();
  c.goToPairOf('COR SOFT 3mm');
  const named = jest.spyOn(mockServices.viewportGridService as any, 'setActiveViewportId');
  await pressLate(c, 'end', () => {
    expect(c.active()).toBe(c.uidOf('today COR SOFT 3mm'));
    expect(named).toHaveBeenCalledTimes(1);
    c.readPane(0);
  });
  expect(c.active()).toBe(c.uidOf('today AX LUNG 1.25mm'));
  await pressLate(c, 'again', () => c.readPane(1));
  expect(c.names()).toEqual(['today AX LUNG 1.25mm', 'prior AX LUNG 1.25mm']);
  expect(c.active()).toBe(c.uidOf('prior AX LUNG 1.25mm'));
  // (each press, and each click)
  expect(named).toHaveBeenCalledTimes(4);
});

it('stores how each series stands before the page changes, for OHIF to open it so', () => {
  const c = openCase();
  const panes = [...(mockServices.viewportGridService as any).getState().viewports.keys()];
  const { storePresentation } = mockServices.cornerstoneViewportService as any;
  let onPage = 0;
  storePresentation.mockImplementation(({ viewportId }: any) => {
    onPage += c.names().some(name => /^prior/.test(name)) ? 1 : 0;
    if (viewportId === panes[0]) {
      throw new Error('no images in it');
    }
  });
  c.press('end');
  expect(storePresentation.mock.calls.map(([x]: any) => x.viewportId)).toEqual(panes);
  expect(onPage).toBe(panes.length);
});

it('a picture that stands straight is OHIF’s to put up, as is one of a scan a little aslant', async () => {
  const c = openCase();
  c.press('end');
  await aMoment();
  c.turn({ presentation: { rotation: 8.5e-7 } });
  c.press('again');
  await aMoment();
  c.turn({ presentation: { rotation: 359.9999991 } });
  c.press('end');
  await aMoment();
  expect(mockPlace.restore).not.toHaveBeenCalled();
});

it.each([
  ['turned', { presentation: { rotation: 90 } }],
  ['turned over', { presentation: { rotation: 0 }, flipped: [true, false] }],
])('a picture the reader had %s is so again in the pane it is in then', async (_, view) => {
  const c = openCase();
  c.goToPairOf('COR SOFT 3mm');
  const series = c.active();
  c.turn(view);
  c.press('end');
  await aMoment();
  const [[held, isWanted]] = mockPlace.restore.mock.calls as any;
  // (its image is not put back with it: for a while the reader's own roll to that image would be taken for this)
  expect(held.viewports).toEqual([
    expect.objectContaining({
      displaySetInstanceUIDs: [series],
      view: expect.objectContaining({ ...view, reference: null, imageIndex: null }),
    }),
  ]);
  // (until the pages change once more, though they be these again in the end)
  expect(isWanted()).toBe(true);
  c.press('again');
  expect(isWanted()).toBe(false);
  c.press('end');
  expect(isWanted()).toBe(false);
  await aMoment();
});

describe('a turned picture', () => {
  const turned = () => {
    const c = openCase();
    c.goToPairOf('COR SOFT 3mm');
    c.turn({ presentation: { rotation: 90 } });
    return c;
  };

  it('is put back once the grid has followed, and leaves the one the reader has clicked on since the active one', async () => {
    const c = turned();
    await pressLate(c, 'end', () => c.readPane(0));
    const [[held]] = mockPlace.restore.mock.calls as any;
    const { viewports, activeViewportId } = held.grid;
    expect(viewports.get(activeViewportId).displaySetInstanceUIDs).toEqual([
      c.uidOf('today AX LUNG 1.25mm'),
    ]);
  });

  it('is not turned in a pane that shows the page before still: its window would be stored as that one\u2019s', async () => {
    const c = turned();
    const viewports = mockServices.cornerstoneViewportService as any;
    const { getViewportInfo } = viewports;
    viewports.getViewportInfo = () => ({
      getPresentationIds: () => ({ lutPresentationId: 'old' }),
    });
    c.press('end');
    await aMoment();
    viewports.getViewportInfo = () => undefined;
    await aMoment();
    expect(mockPlace.restore).not.toHaveBeenCalled();
    viewports.getViewportInfo = getViewportInfo;
    await aMoment();
    expect(mockPlace.restore).toHaveBeenCalledTimes(1);
  });

  // (the pane of today's beside the prior has one name on every page)
  it('is not turned on the page that is up still, nor on another the reader has gone on to', async () => {
    const c = turned();
    c.press('end');
    await aMoment();
    mockPlace.restore.mockClear();
    await pressLate(c, 'again', () => expect(mockPlace.restore).not.toHaveBeenCalled());
    expect(mockPlace.restore).toHaveBeenCalledTimes(1);
    c.press('end');
    await aMoment();
    mockPlace.restore.mockClear();
    const grid = mockServices.viewportGridService as any;
    const { getState } = grid;
    await pressLate(c, 'again', () => {
      grid.getState = getState;
      c.goTo('axlung-0-cp');
    });
    expect(c.names()).toEqual(['today AX LUNG 1.25mm', 'prior AX LUNG 1.25mm']);
    expect(mockPlace.restore).not.toHaveBeenCalled();
  });
});

it('stands on nothing else: a grid of the reader’s own, series picked by hand, no prior, or not offered', () => {
  const c = openCase();
  c.set({ isHangingProtocolLayout: false });
  expect(c.marks()).toEqual([null, null]);
  c.set({ isHangingProtocolLayout: true });
  offerComparison(false);
  expect(c.marks()).toEqual([null, null]);
  offerComparison(true);
  expect(comparisonMarkOf('no such pane')).toBeNull();
  // a page with no prior of a case that is compared: the comparison is not ended
  c.goTo(c.enabled().find(id => !/-cp$/.test(id)) as string);
  expect(c.marks().filter(Boolean)).toEqual([]);
  // series picked by hand, one of the prior's among them
  const manual = openCase(CHEST, CHEST_PRIOR, 'manual');
  manual.drag(manual.names()[0], 'prior COR SOFT 3mm');
  expect(manual.names()).toContain('prior COR SOFT 3mm');
  expect(manual.marks().filter(Boolean)).toEqual([]);
  // the priors off as a rule, in a case that has none
  setBrowsingMode('current');
  const none = openCase(CHEST, CHEST_PRIOR, 'current');
  expect(none.marks().filter(Boolean)).toEqual(['again']);
  clearComparisonRoles();
  expect(none.marks().filter(Boolean)).toEqual([]);
  expect(askComparison('now')).toBeNull();
});

it('names the prior that would come back, where it is one alone', () => {
  const [a, b] = ['1.2.840.99.1', '1.2.840.99.2'].map(uid => ({ uid, qualifying: true }));
  setAvailablePriors([a, b]);
  setComparisonRoles({ priors: [b.uid], siblings: [] });
  expect(comparisonPrior()).toBe(b);
  setComparisonRoles({ priors: [a.uid, b.uid], siblings: [] });
  expect(comparisonPrior()).toBeNull();
  setAvailablePriors([]);
});

it('what the pages would show is asked without a change to the ones that are up', () => {
  const { hps } = openCase();
  const live = () => [hps.displaySetMatchDetails, hps.studies, hps.displaySets, hps.getState()];
  const before = live();
  expect(hps.shownByStage({ studies: [], displaySets: [] }).flat().filter(Boolean)).toEqual([]);
  live().forEach((now, i) =>
    i < 3 ? expect(now).toBe(before[i]) : expect(now).toEqual(before[i])
  );
});

it('answers the report’s words, and tells the panes of a change', () => {
  const c = openCase();
  const told = jest.fn();
  const stop = subscribeComparison(told);
  expect(askComparison('now')).toBe('on');
  expect(askComparison('again')).toBe('on');
  expect(askComparison('end')).toBe('ended');
  expect(told).toHaveBeenCalled();
  expect([askComparison('now'), askComparison('end')]).toEqual(['ended', 'ended']);
  // a click on another pane: Compare is there now
  told.mockClear();
  c.readPane(1);
  expect(told).toHaveBeenCalled();
  c.readPane(0);
  expect(askComparison('again')).toBe('on');
  expect(c.names()).toEqual(['today AX LUNG 1.25mm', 'prior AX LUNG 1.25mm']);
  // a page of the case with today's alone: the others have the prior, and it is ended, or had here, all the same
  c.goTo(c.enabled().find(id => !/-cp$/.test(id)) as string);
  const alone = c.names();
  const page = c.page();
  expect(askComparison('now')).toBe('away');
  expect(askComparison('end')).toBe('ended');
  expect([c.names(), c.page()]).toEqual([alone, page]);
  expect(c.marks().filter(Boolean)).toEqual(['again']);
  previewBrowsingMode('append');
  expect([askComparison('now'), askComparison('again'), askComparison('now')]).toEqual([
    'away',
    'on',
    'on',
  ]);
  c.set({ isHangingProtocolLayout: false });
  expect([askComparison('now'), askComparison('end')]).toEqual([null, null]);
  expect(c.heard()).toBe(1);
  stop();
  expect(c.heard()).toBe(0);
  told.mockClear();
  offerComparison(false);
  expect(told).not.toHaveBeenCalled();
  c.set({ isHangingProtocolLayout: true });
  expect([askComparison('now'), askComparison('end')]).toEqual([null, null]);
});
