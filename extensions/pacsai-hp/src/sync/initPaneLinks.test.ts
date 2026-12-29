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
import { setComparisonRoles } from '../priors/roleRegistry';
import { cut, type Cut } from './__fixtures__/stacks';
import initPaneLinks from './initPaneLinks';
import { BY_HAND, forgetLinks, linkedPanes, linkMarkOf, offerLinks } from './paneLink';
import { isRolledAlone } from './rollAlone';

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
let grid: Record<string, { study: string; syncGroups: unknown[]; index?: number }>;

beforeAll(() =>
  initPaneLinks({
    servicesManager: {
      services: {
        viewportGridService: {
          EVENTS: {},
          subscribe: () => undefined,
          getState: () => ({
            viewports: new Map(
              Object.entries(grid).map(([viewportId, { syncGroups }]) => [
                viewportId,
                { viewportId, viewportOptions: { syncGroups } },
              ])
            ),
          }),
        },
        cornerstoneViewportService: {
          getCornerstoneViewport: (id: string) => ({
            type: 'stack',
            getImageIds: () => cut(scan(grid[id].study)),
            getCurrentImageIdIndex: () => grid[id].index ?? 7,
          }),
        },
        hangingProtocolService: { getState: () => ({ activeStudyUID: 'T' }) },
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
  jest.useRealTimers();
});
