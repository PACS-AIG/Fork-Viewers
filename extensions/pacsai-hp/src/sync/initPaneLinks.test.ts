/**
 * Rev 11 milestone 19, PR 2 (F110): the links over the live viewer: which panes the grid's links link, what an exam is to
 * today's, and what cornerstone tells of each pane.
 */
import {
  eventTarget,
  getEnabledElement,
  getEnabledElementByViewportId,
  utilities as csUtils,
} from '@cornerstonejs/core';
import { stopCoasts } from '../momentum/initMomentumScroll';
import { setComparisonRoles } from '../priors/roleRegistry';
import { cut, images, type Cut } from './__fixtures__/stacks';
import initPaneLinks from './initPaneLinks';
import { BY_HAND, forgetLinks, linkedPanes, linkMarkOf, offerLinks, resetLink } from './paneLink';
import { isRolledAlone } from './rollAlone';

jest.mock('../momentum/initMomentumScroll', () => ({ stopCoasts: jest.fn() }));
jest.mock(
  '@cornerstonejs/core',
  () => ({
    Enums: {
      Events: {
        ELEMENT_DISABLED: 'ELEMENT_DISABLED',
        ELEMENT_ENABLED: 'ELEMENT_ENABLED',
        PRE_STACK_NEW_IMAGE: 'PRE_STACK_NEW_IMAGE',
        STACK_NEW_IMAGE: 'STACK_NEW_IMAGE',
        STACK_VIEWPORT_SCROLL: 'STACK_VIEWPORT_SCROLL',
        VIEWPORT_NEW_IMAGE_SET: 'VIEWPORT_NEW_IMAGE_SET',
      },
    },
    eventTarget: new EventTarget(),
    getEnabledElement: jest.fn(),
    getEnabledElementByViewportId: jest.fn(),
    metaData: {
      get: (module: string, id: string) =>
        jest.requireActual('./__fixtures__/stacks').images.read(module, id),
    },
    utilities: { jumpToSlice: jest.fn() },
  }),
  { virtual: true }
);
jest.mock(
  '@cornerstonejs/tools',
  () => ({ SynchronizerManager: { createSynchronizer: jest.fn() }, Synchronizer: class {} }),
  { virtual: true }
);

const scan = (study: string): Cut => ({
  study,
  series: `${study}.ax`,
  space: study,
  count: 40,
  step: 3,
  top: 60,
});
const PAGE = { type: 'pacsaiscroll', id: 'page-scroll-ax-0' };
let grid: Record<
  string,
  { study: string; syncGroups: unknown[]; index?: number; cut?: Cut; displaySet?: string }
>;
let displaySets: Array<{ displaySetInstanceUID: string; StudyInstanceUID: string }> = [];

beforeAll(() =>
  initPaneLinks({
    servicesManager: {
      services: {
        viewportGridService: {
          EVENTS: {},
          subscribe: () => undefined,
          getState: () => ({
            viewports: new Map(
              Object.entries(grid).map(([viewportId, { syncGroups, displaySet }]) => [
                viewportId,
                {
                  viewportId,
                  viewportOptions: { syncGroups },
                  displaySetInstanceUIDs: displaySet ? [displaySet] : [],
                },
              ])
            ),
          }),
        },
        cornerstoneViewportService: {
          getCornerstoneViewport: (id: string) => ({
            type: 'stack',
            getImageIds: () => cut(grid[id].cut ?? scan(grid[id].study)),
            getCurrentImageIdIndex: () => grid[id].index ?? 7,
          }),
        },
        hangingProtocolService: { getState: () => ({ activeStudyUID: 'T' }) },
        displaySetService: {
          getActiveDisplaySets: () => displaySets,
          getDisplaySetByUID: (uid: string) =>
            displaySets.find(d => d.displaySetInstanceUID === uid),
        },
      },
    } as never,
  })
);
beforeEach(() => {
  forgetLinks();
  setComparisonRoles({ priors: ['P'], siblings: ['S'] } as never);
  offerLinks(true);
});
afterEach(() => offerLinks(false));
const marks = () => Object.keys(grid).map(linkMarkOf);
const byHand = () =>
  linkedPanes().flatMap(({ name, panes }) =>
    name === BY_HAND ? panes.map(({ viewportId }) => viewportId) : []
  );

it('a page’s link is of the panes that name it; one kept beside a prior dropped in is not linked by it', () => {
  grid = {
    t: { study: 'T', syncGroups: [PAGE] },
    p: { study: 'P', syncGroups: [{ type: 'voi', id: 'w' }, PAGE] },
  };
  expect([marks(), byHand()]).toEqual([['about', 'about'], []]);
  grid.p.syncGroups = [];
  expect([marks(), byHand()]).toEqual([
    ['apart', 'apart'],
    ['t', 'p'],
  ]);
  // one of a page's two made large keeps the page's link, for when it is small again
  grid = { t: { study: 'T', syncGroups: [PAGE] } };
  expect([marks(), byHand()]).toEqual([[null], []]);
});

it('any exam but today’s and its session’s is an earlier one, chosen as the case’s prior or not', () => {
  grid = { t: { study: 'T', syncGroups: [] }, q: { study: 'Q', syncGroups: [] } };
  expect(marks()).toEqual(['apart', 'apart']);
  grid.q.study = 'S';
  expect(marks()).toEqual([null, null]);
});

it('two coronals of a head that lay turned are one plane, as the exam’s own axials say; the all-in-one goes by the image', () => {
  const lying = { T: {}, P: { turn: 77 } };
  const series = (study: 'T' | 'P', plane: 'ax' | 'cor'): Cut => ({
    ...scan(study),
    series: `${study}.${plane}`,
    plane,
    lying: lying[study],
  });
  const shown = (of: Cut, uid = of.series, isAllInOne = false) => {
    const { rowCosines, columnCosines } = images.read('imagePlaneModule', cut(of)[0]) as Record<
      string,
      number[]
    >;
    return {
      displaySetInstanceUID: uid,
      StudyInstanceUID: of.study,
      isAllInOne,
      instances: [{ ImageOrientationPatient: [...rowCosines, ...columnCosines] }],
    };
  };
  const hang = (of: Cut, displaySet = of.series, link = PAGE) => ({
    study: of.study,
    syncGroups: [link],
    cut: of,
    displaySet,
  });
  grid = { t: hang(series('T', 'cor')), p: hang(series('P', 'cor')) };
  displaySets = [series('T', 'ax'), series('T', 'cor'), series('P', 'cor')].map(of => shown(of));
  // (by itself the prior's lies as a sagittal would; its axials, come later, say how the head lay)
  expect(marks()).toEqual([null, null]);
  displaySets = [...displaySets, shown(series('P', 'ax'))];
  expect(marks()).toEqual(['about', 'about']);
  // the reader puts today's axials there
  grid.t = hang(series('T', 'ax'));
  expect(marks()).toEqual([null, null]);
  // the all-in-ones: of a head bent by 54 degrees the image is still an axial; turned by 77 to the side, no plane of today's
  const ALL = { type: 'pacsaiallinonescroll', id: 'all' };
  const all = (of: Cut, uid: string) => {
    displaySets = [
      ...displaySets.filter(d => d.displaySetInstanceUID !== uid),
      shown(of, uid, true),
    ];
    return hang(of, uid, ALL as never);
  };
  const bent = { ...series('P', 'ax'), lying: { nod: 44 } };
  grid = { t: all({ ...series('T', 'ax'), lying: { nod: -10 } }, 'T.all'), p: all(bent, 'P.all') };
  expect(marks()).toEqual(['about', 'about']);
  grid = { t: all(series('T', 'cor'), 'T.all'), p: all(series('P', 'cor'), 'P.all') };
  expect(marks()).toEqual(['about-only', 'about-only']);
  displaySets = [];
});

it('panes that come up go to one place, once OHIF is done with them; a roll with Alt goes on from where it is going', () => {
  jest.useFakeTimers();
  grid = {
    t: { study: 'T', syncGroups: [PAGE], index: 20 },
    p: { study: 'P', syncGroups: [PAGE], index: 0 },
  };
  const elements = Object.fromEntries(
    Object.keys(grid).map(id => [id, document.body.appendChild(document.createElement('div'))])
  );
  const viewport = (id: string) => ({
    element: elements[id],
    getImageIds: () => cut(scan(grid[id].study)),
    getCurrentImageIdIndex: () => grid[id].index,
    scroll: (by: number) => (grid[id].index = (grid[id].index ?? 0) + by),
  });
  (getEnabledElement as jest.Mock).mockImplementation(element => ({
    viewportId: Object.keys(elements).find(id => elements[id] === element),
  }));
  (getEnabledElementByViewportId as jest.Mock).mockImplementation(id => ({
    viewport: viewport(id),
  }));
  const tell = (type: string, id: string, detail = {}, on: EventTarget = elements[id]) =>
    on.dispatchEvent(new CustomEvent(type, { detail: { viewportId: id, ...detail } }));
  const isUp = (id: string, of = scan(grid[id].study)) =>
    tell('VIEWPORT_NEW_IMAGE_SET', id, { imageIds: cut(of) });
  for (const id of ['t', 'p']) {
    tell('ELEMENT_ENABLED', id, { element: elements[id], renderingEngineId: 'e' }, eventTarget);
  }
  isUp('t');
  // (of what was in the pane before, told late)
  isUp('p', scan('Q'));
  jest.runAllTimers();
  expect(grid.p.index).toBe(0);
  isUp('p');
  // OHIF puts it on the image it remembers, and only then does it go to today's level
  grid.p.index = 33;
  jest.runAllTimers();
  expect(grid.p.index).toBe(20);

  const roll = (altKey: boolean) => {
    const turn = new WheelEvent('wheel', { altKey, deltaY: 100, bubbles: true, cancelable: true });
    elements.p.dispatchEvent(turn);
    grid.p.index = 25;
    tell('STACK_VIEWPORT_SCROLL', 'p');
  };
  roll(false);
  expect([isRolledAlone('p'), marks()]).toEqual([false, ['about', 'about']]);
  roll(true);
  expect([isRolledAlone('p'), marks()]).toEqual([true, ['here', 'here']]);
  expect(csUtils.jumpToSlice).not.toHaveBeenCalled();

  // the prior is taken off, and the same pane comes back elsewhere while today is rolled on
  tell('ELEMENT_DISABLED', 'p', {}, eventTarget);
  grid.t.index = 10;
  isUp('p');
  jest.runAllTimers();
  expect(grid.p.index).toBe(15);

  // Reset: the prior goes to today's level by about, and nothing coasts on
  expect(stopCoasts).not.toHaveBeenCalled();
  resetLink('t');
  expect(marks()).toEqual(['about', 'about']);
  const to = { imageIndex: 10, debounceLoading: true };
  expect((csUtils.jumpToSlice as jest.Mock).mock.calls).toEqual([[elements.p, to]]);
  expect(stopCoasts).toHaveBeenCalledTimes(1);
  jest.useRealTimers();
});
