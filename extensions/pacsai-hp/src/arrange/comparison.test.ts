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
/** How each pane's picture stands (viewerPlace.ts), and what was put back. */
const mockPlace = { capture: jest.fn(), restore: jest.fn(async () => ({ missing: [] })) };
jest.mock('../readingDock/session', () => ({
  readingViewerServices: () => mockServices,
  readingViewerPlace: () => mockPlace,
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
import { clearComparisonRoles, setComparisonRoles } from '../priors/roleRegistry';
// eslint-disable-next-line import/first
import letGoOfTool from '../utils/letGoOfTool';
// eslint-disable-next-line import/first
import {
  askComparison,
  comparisonMarkOf,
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

/** A case open beside its prior, as the reader has it once the prior has come. */
function openCase(today = CHEST, earlier = CHEST_PRIOR, mode: BrowsingMode = 'append') {
  const [cur, pri] = [makeStudy(today, 'today'), makeStudy(earlier, 'prior')];
  const all = [cur, pri].flatMap(({ study, displaySets }) => {
    mockStudies[study.StudyInstanceUID] = study;
    return [...displaySets, compositeOf(study, displaySets)].filter(Boolean) as DS[];
  });
  const hps: any = newService(() => all);
  let grid = {
    viewports: new Map<string, any>(),
    activeViewportId: '',
    isHangingProtocolLayout: true,
  };
  /** Series the reader has turned, or turned over. */
  const views: Record<string, object> = {};
  const seriesOf = (id: string) => grid.viewports.get(id)?.displaySetInstanceUIDs[0];
  hps.subscribe(hps.EVENTS.PROTOCOL_CHANGED, ({ viewportMatchDetails }: any) => {
    const was = seriesOf(grid.activeViewportId);
    const viewports = new Map<string, any>(
      [...viewportMatchDetails].map(([viewportId, { displaySetsInfo }]: any) => [
        viewportId,
        {
          viewportId,
          displaySetInstanceUIDs: displaySetsInfo.map((x: any) => x.displaySetInstanceUID),
          displaySetOptions: displaySetsInfo.map((x: any) => x.displaySetOptions),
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
      setActiveViewportId: (id: string) => (grid = { ...grid, activeViewportId: id }),
    },
    uiNotificationService: { show: jest.fn() },
    cornerstoneViewportService: { storePresentation: jest.fn() },
  });
  hps._servicesManager.services = mockServices;
  mockPlace.capture.mockImplementation(() => ({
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
  hps.run(
    { studies: [cur.study, pri.study], displaySets: all, activeStudy: cur.study },
    protocolIdForMode(mode, compareId)
  );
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
  return {
    hps,
    names,
    press,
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
      const [study, ...rest] = to.split(' ');
      pane.displaySetInstanceUIDs = [
        all.find(
          it => it.StudyInstanceUID.endsWith(study) && it.SeriesDescription === rest.join(' ')
        )?.displaySetInstanceUID,
      ];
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
  expect(plain.names()).toContain(own);
  plain.press('again');
  expect(plain.names()[0]).toBe(own);
  expect(plain.names()[1]).toMatch(/^prior AX LUNG/);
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
  expect(mockOneUp.toggleOneUpViewportGridStore).toBeNull();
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

const aMoment = () => new Promise(done => setTimeout(done, 60));
it('a picture that stands straight is OHIF’s to put up', async () => {
  const c = openCase();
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
  expect(held.viewports).toEqual([
    expect.objectContaining({
      displaySetInstanceUIDs: [series],
      view: expect.objectContaining(view),
    }),
  ]);
  // (until the pages change once more)
  expect(isWanted()).toBe(true);
  c.press('again');
  expect(isWanted()).toBe(false);
  await aMoment();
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
  expect(openCase(CHEST, CHEST_PRIOR, 'manual').marks().filter(Boolean)).toEqual([]);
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
  expect(askComparison('again')).toBe('on');
  expect(c.names()).toEqual(['today AX LUNG 1.25mm', 'prior AX LUNG 1.25mm']);
  c.set({ isHangingProtocolLayout: false });
  expect([askComparison('now'), askComparison('end')]).toEqual([null, null]);
  stop();
  told.mockClear();
  offerComparison(false);
  expect(told).not.toHaveBeenCalled();
});
