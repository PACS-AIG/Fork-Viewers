/**
 * Rev 11 milestone 19, PR 2 (F110): two panes of one link that come to stand beside each other go to one place, once: which
 * of them goes, of two and of more.
 */
import { cut, images, type Cut } from './__fixtures__/stacks';
import { about } from './createScrollSyncSynchronizer';
import {
  BY_HAND,
  forgetLinks,
  goesAlone,
  linkMarkOf,
  offerLinks,
  pressLink,
  setLinkHost,
} from './paneLink';
import { placedByCode } from './placedByCode';
import { goesAlong, paneComes, paneGoes, paneIsUp, placePanes } from './stackOpening';
import { setMetadataReader } from './stackPlaces';

jest.mock('@cornerstonejs/core', () => ({ Enums: { Events: {} } }), { virtual: true });
jest.mock(
  '@cornerstonejs/tools',
  () => ({ SynchronizerManager: { createSynchronizer: jest.fn() }, Synchronizer: class {} }),
  { virtual: true }
);

const PAGE = '@pacsai/compareCT-scroll-ax-0';
/** Every scan of the same body, 3 mm a slice from the same height: at one place is at one index. */
const scan = (study: string, series: string, over: Partial<Cut> = {}): Cut => ({
  study,
  series: `${study}.${series}`,
  space: study,
  count: 60,
  step: 3,
  top: 190,
  ...over,
});
interface OnScreen {
  link: string;
  ids: string[];
  index: number;
  element: Element;
}
let screen: Record<string, OnScreen>;
let moved: string[];

const hang = (link: string, panes: Record<string, [Cut, number]>) => {
  Object.keys(screen ?? {}).forEach(paneGoes);
  screen = Object.fromEntries(
    Object.entries(panes).map(([id, [of, index]]) => [
      id,
      { link, ids: cut(of), index, element: document.createElement('div') },
    ])
  );
  Object.keys(screen).forEach(paneComes);
};
const isUp = (id: string) => paneIsUp(id, screen[id].element, screen[id].ids);
const comes = (...ids: string[]) => {
  ids.forEach(id => {
    isUp(id);
    placePanes();
  });
  return at();
};
const at = () => Object.values(screen).map(({ index }) => index);
/** Another series put in a pane. */
const drop = (id: string, of: Cut) => {
  screen[id] = { ...screen[id], ids: cut(of), index: 0 };
  paneComes(id);
  return comes(id);
};
/** Taken off the screen, and in another element when it is back. */
const goes = (...ids: string[]) =>
  ids.forEach(id => {
    paneGoes(id);
    screen[id].element = document.createElement('div');
    paneComes(id);
  });

beforeEach(() => {
  setMetadataReader(images.read);
  moved = [];
  const pane = (viewportId: string) => ({ viewportId, ...screen[viewportId] });
  setLinkHost({
    panes: () =>
      Object.entries(screen).map(([viewportId, { link }]) => ({
        viewportId,
        link,
        anyPlane: false,
      })),
    pane,
    isPrior: study => study !== 'T',
    isToday: study => study === 'T',
    inOnePlane: () => false,
    about: (from, to) => about(from.ids, from.index, to.ids),
    rest: () => undefined,
    send: (viewportId, index) => {
      moved.push(viewportId);
      screen[viewportId].index = index;
    },
  });
  offerLinks(true);
});
afterEach(() => {
  offerLinks(false);
  forgetLinks();
});

it.each([
  ['t', 'p', 'q'],
  ['q', 'p', 't'],
  ['p', 't', 'q'],
])('today stays, and each prior goes to its level: %s, %s, %s', (...order) => {
  hang(PAGE, { p: [scan('P', 'ax'), 0], t: [scan('T', 'ax'), 30], q: [scan('Q', 'ax'), 7] });
  expect(comes(...order)).toEqual([30, 30, 30]);
  expect(moved).not.toContain('t');
});

it('today taken out of a link of three exams: the two left go by each other now, and to one place', () => {
  hang(PAGE, { t: [scan('T', 'ax'), 30], p: [scan('P', 'ax'), 30], q: [scan('Q', 'ax'), 30] });
  comes('t', 'p', 'q');
  screen.p.index = 40;
  goesAlone('p', 40);
  expect([at(), linkMarkOf('p'), linkMarkOf('q')]).toEqual([[30, 40, 30], 'here', 'about']);
  expect(drop('t', scan('P', 'lung'))).toEqual([40, 40, 40]);
  expect([linkMarkOf('p'), linkMarkOf('q')]).toEqual(['about', 'about']);
});

it('a third exam put beside two that stand as the reader left them moves neither', () => {
  hang(PAGE, { t: [scan('T', 'ax'), 30], p: [scan('P', 'ax'), 0], q: [scan('T', 'ax'), 30] });
  comes('t', 'p', 'q');
  screen.p.index = 34;
  goesAlone('p', 34);
  moved = [];
  expect(drop('q', scan('Q', 'ax'))).toEqual([30, 34, 30]);
  expect(moved).toEqual(['q']);
});

it('nor where the prior stands on past today’s end, and as the third leaves again', () => {
  hang(PAGE, {
    t: [scan('T', 'ax'), 59],
    p: [scan('P', 'ax', { count: 90 }), 0],
    q: [scan('T', 'ax'), 59],
  });
  comes('t', 'p', 'q');
  screen.p.index = 45;
  goesAlone('p', 45);
  // rolled on: today's scan has ended
  screen.p.index = 66;
  expect([linkMarkOf('t'), linkMarkOf('p')]).toEqual(['ended', 'here']);
  moved = [];
  expect(drop('q', scan('Q', 'ax')).slice(0, 2)).toEqual([59, 66]);
  expect(drop('q', scan('T', 'ax')).slice(0, 2)).toEqual([59, 66]);
  expect(moved).not.toContain('p');
});

it('of today beside a prior in two windows each, one made large has the reader’s place: the rest go there, each once', () => {
  hang(PAGE, {
    t1: [scan('T', 'ax'), 5],
    t2: [scan('T', 'lung', { up: true }), 54],
    p1: [scan('P', 'lung'), 5],
    p2: [scan('P', 'ax'), 5],
  });
  expect(comes('t1', 't2', 'p1', 'p2')).toEqual([5, 54, 5, 5]);
  expect(moved).toEqual([]);
  goes('t1', 't2', 'p1');
  screen.p2.index = 40;
  ['p1', 't2', 't1'].forEach(isUp);
  placePanes();
  // (today's lung is numbered from the other end)
  expect(at()).toEqual([40, 19, 40, 40]);
  expect(moved.sort()).toEqual(['p1', 't1', 't2']);
});

it('two of one exam go by the same rule while links are offered: the second to the first, or to the one that stood', () => {
  hang(PAGE, { a: [scan('T', 'ax'), 12], b: [scan('T', 'lung'), 0] });
  expect(comes('b', 'a')).toEqual([12, 12]);
  screen.b.index = 40;
  expect(drop('a', scan('T', 'bone'))).toEqual([40, 40]);
});

it('and not offered they are left as ever, unless they are numbered from opposite ends', () => {
  offerLinks(false);
  const pane = (viewportId: string) => ({ viewportId, ...screen[viewportId] });
  hang(PAGE, { a: [scan('T', 'ax'), 12], b: [scan('T', 'lung'), 0] });
  expect(goesAlong(PAGE, pane('a'), pane('b'))).toBe(true);
  expect(comes('b', 'a')).toEqual([12, 0]);
  hang(PAGE, { a: [scan('T', 'ax'), 0], b: [scan('T', 'lung', { up: true }), 0] });
  expect(goesAlong(PAGE, pane('a'), pane('b'))).toBe(false);
  expect(comes('b')).toEqual([0, 0]);
  expect(comes('a')).toEqual([0, 59]);
  expect(goesAlong(PAGE, pane('a'), pane('b'))).toBe(true);
  expect(moved).toEqual(['b']);
});

it('a pane set up twice as it comes back, its first image not here yet, is back all the same', () => {
  hang(PAGE, { t: [scan('T', 'ax'), 30], p: [scan('P', 'ax'), 30] });
  comes('t', 'p');
  goes('t');
  screen.p.index = 44;
  // (its component renders again: the same element, before the two have met)
  isUp('t');
  paneGoes('t');
  paneComes('t');
  expect(comes('t')).toEqual([44, 44]);
});

describe('three in one link', () => {
  beforeEach(() => {
    hang(PAGE, { a: [scan('T', 'ax'), 30], b: [scan('T', 'ax'), 30], c: [scan('T', 'ax'), 30] });
    comes('a', 'b', 'c');
  });
  it('one that is put in goes to the others, whichever it is; they stay', () => {
    expect(drop('b', scan('P', 'ax'))).toEqual([30, 30, 30]);
    expect(drop('c', scan('P', 'lung'))).toEqual([30, 30, 30]);
    expect(drop('c', scan('T', 'lung', { count: 180, step: 1 }))).toEqual([30, 30, 91]);
    expect(drop('a', scan('T', 'bone'))).toEqual([30, 30, 91]);
    expect(moved).toEqual(['b', 'c', 'c', 'a']);
  });
  it('the prior made large, rolled, and small: today’s two come to it, one a while after the other', () => {
    drop('b', scan('P', 'ax'));
    goes('a', 'c');
    screen.b.index = 44;
    expect(comes('a')).toEqual([44, 44, 30]);
    expect(comes('c')).toEqual([44, 44, 44]);
  });
});

it('two put up by hand stand beside each other only since the one between them changed', () => {
  hang(BY_HAND, {
    t: [scan('T', 'ax'), 30],
    p: [scan('P', 'ax'), 34],
    lung: [scan('P', 'lung'), 0],
  });
  comes('t', 'p', 'lung');
  pressLink('t');
  goes('p');
  screen.p = { ...screen.p, ids: cut(scan('T', 'cor', { plane: 'cor' })), index: 9 };
  // before today's coronals are up, too
  placePanes();
  expect(at()).toEqual([30, 9, 34]);
  expect(['t', 'p', 'lung'].map(linkMarkOf)).toEqual(['here', null, 'here']);
});

it('two that are at one place stay as they are, and so does one just put back by code', () => {
  hang(PAGE, { t: [scan('T', 'ax'), 30], p: [scan('P', 'ax', { count: 90, step: 2 }), 44] });
  // (about 30 is the prior's 45th; but its 44th is today's 29th, to which the reader rolled it)
  screen.t.index = 29;
  expect(comes('t', 'p')).toEqual([29, 44]);
  goes('t', 'p');
  screen.p.index = 12;
  placedByCode('p', screen.p.ids[12]);
  expect(comes('t', 'p')).toEqual([29, 12]);
  goes('t', 'p');
  screen.p.index = 13;
  expect(comes('t', 'p')).toEqual([29, 44]);
});

it('lined up, a prior that begins above today’s scan opens at today’s level, not on its own first image', () => {
  hang(PAGE, { t: [scan('T', 'ax'), 30], p: [scan('P', 'ax'), 30] });
  comes('t', 'p');
  pressLink('t');
  pressLink('t');
  // the prior's lung begins 90 mm higher; today's first image is the nearest that today has to its first
  hang(PAGE, { t: [scan('T', 'lung'), 0], p: [scan('P', 'lung', { top: 280, count: 90 }), 0] });
  expect(comes('t', 'p')).toEqual([0, 30]);
  // left where the prior had been rolled, within today's scan, it stays there; past its end it comes back
  hang(PAGE, { t: [scan('T', 'ax'), 10], p: [scan('P', 'thin', { count: 180, step: 1 }), 31] });
  expect(comes('t', 'p')).toEqual([10, 31]);
  hang(PAGE, { t: [scan('T', 'ax'), 59], p: [scan('P', 'long', { count: 90 }), 80] });
  expect(comes('t', 'p')).toEqual([59, 59]);
});

it('lined up, a prior that begins with a planning picture does not stay on it', () => {
  hang(PAGE, { t: [scan('T', 'ax'), 30], p: [scan('P', 'ax'), 30] });
  comes('t', 'p');
  pressLink('t');
  pressLink('t');
  // the next axial page: both open on their first picture, the prior's lies across its own series
  hang(PAGE, { t: [scan('T', 'lung'), 0], p: [scan('P', 'lung'), 0] });
  const scout = cut(scan('P', 'lung', { plane: 'cor', count: 1 }));
  screen.p.ids = [...scout, ...screen.p.ids];
  expect(comes('t', 'p')).toEqual([0, 1]);
  expect(['t', 'p'].map(linkMarkOf)).toEqual(['here', 'here']);
});

it('today past the prior’s end stays there as the prior is made large and small, and goes along if it was rolled', () => {
  hang(PAGE, { t: [scan('T', 'ax'), 30], p: [scan('P', 'ax', { top: 160, count: 30 }), 20] });
  comes('t', 'p');
  // (both at 100 mm)
  screen.p.index = 20;
  pressLink('t');
  pressLink('t');
  screen.t.index = 4;
  screen.p.index = 0;
  goes('t');
  expect(comes('t')).toEqual([4, 0]);
  goes('t');
  screen.p.index = 6;
  expect(comes('t')).toEqual([16, 6]);
});
