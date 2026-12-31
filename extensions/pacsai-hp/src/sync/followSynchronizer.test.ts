/**
 * Rev 11 milestone 19, PR 2 (F110): the two scroll links on the panes, as cornerstone tells of new images. What is a roll
 * of the reader's, and what is a pane going along; and the same way through the body.
 */
import { getEnabledElementByViewportId, utilities as csUtils } from '@cornerstonejs/core';
import createAllInOneScrollSynchronizer from './createAllInOneScrollSynchronizer';
import createScrollSyncSynchronizer, { about } from './createScrollSyncSynchronizer';
import { cut, images, type Cut } from './__fixtures__/stacks';
import { sawImage, sawMove, sawScroll, sendPane, sentTo } from './followSynchronizer';
import {
  BY_HAND,
  forgetLinks,
  linkMarkOf,
  offerLinks,
  pressLink,
  resetLink,
  setLinkHost,
  type LinkHost,
} from './paneLink';
import { placedByCode } from './placedByCode';
import { onPaneWheel, watchRollAlone } from './rollAlone';
import { meetSoon, paneGoes, paneIsUp, placePanes } from './stackOpening';
import { setMetadataReader } from './stackPlaces';

jest.mock(
  '@cornerstonejs/core',
  () => ({
    getEnabledElementByViewportId: jest.fn(),
    Enums: { Events: { STACK_NEW_IMAGE: 'STACK_NEW_IMAGE' } },
    utilities: { jumpToSlice: jest.fn() },
    metaData: { get: () => undefined },
  }),
  { virtual: true }
);
jest.mock(
  '@cornerstonejs/tools',
  () => ({
    SynchronizerManager: {
      createSynchronizer: (_name: string, _event: string, callback: unknown) => callback,
    },
    Synchronizer: class {},
  }),
  { virtual: true }
);

type Sync = (s: { id: string }, from: { viewportId: string }, to: { viewportId: string }) => void;
interface Stack {
  viewportId: string;
  ids: string[];
  /** The image it shows, and the one it is on its way to. */
  current: number;
  target: number;
  element: HTMLElement;
  /** Cornerstone's own timer for an image not loaded yet. */
  timer?: number | ReturnType<typeof setTimeout>;
}

const PAGE = 'page-scroll-ax-0';
const today: Cut = { study: 'T', series: 'T.ax', space: 'ST', count: 60, step: 3, top: 190 };
const prior: Cut = { study: 'P', series: 'P.ax', space: 'SP', count: 64, step: 5, top: 196 };

let panes: Record<string, Stack>;
let slow: Set<string>;
let sync: Sync;
/** The new image of a pane is up: every link of it is told. */
const told = (id: string, times = 1) => {
  const other = Object.keys(panes).find(x => x !== id)!;
  for (let i = 0; i < times; i++) {
    sawImage(id);
    sync({ id: PAGE }, { viewportId: id }, { viewportId: other });
  }
};
const settle = () => {
  // images still on their way come, and are told, until nothing moves
  for (let i = 0; i < 5; i++) {
    jest.advanceTimersByTime(1);
    for (const p of Object.values(panes)) {
      if (p.current !== p.target && !slow.has(p.viewportId)) {
        p.current = p.target;
        told(p.viewportId);
      }
    }
  }
};
/** The reader rolls a pane; an image that is here is up at once. */
const roll = (id: string, index: number) => {
  panes[id].target = index;
  sawScroll(id);
  if (!slow.has(id)) {
    panes[id].current = index;
    told(id);
  }
  settle();
};
const at = () => [panes.t.current, panes.p.current];

const stack = (viewportId: string, scan: Cut): Stack => ({
  viewportId,
  ids: cut(scan),
  current: 0,
  target: 0,
  element: document.createElement('div'),
});
/** A pane's stack is up; OHIF is done with it a moment later. */
const isUp = (id: string) => {
  paneIsUp(id, panes[id].element, panes[id].ids);
  meetSoon();
};
/** A pane is taken off the screen, and is back later in another element, on the image it was left on. */
const goes = (id: string) => {
  paneGoes(id);
  panes[id].element = document.createElement('div');
};
const comes = (id: string) => {
  told(id, 2);
  isUp(id);
  settle();
};
/** Two panes hung; `up`: their first images are, and were told. */
function open(first: Cut, second: Cut, create = createScrollSyncSynchronizer, up = true) {
  Object.keys(panes ?? {}).forEach(paneGoes);
  panes = { t: stack('t', first), p: stack('p', second) };
  slow = new Set();
  sync = create(PAGE) as unknown as Sync;
  if (up) {
    ['t', 'p'].forEach(isUp);
    jest.advanceTimersByTime(1);
  }
}
/** The panes on screen: `linked`, by their names, by one link. */
const hang = (link: string, linked: readonly string[]) => {
  const host: LinkHost = {
    panes: () => linked.map(viewportId => ({ viewportId, link, anyPlane: false })),
    pane: id => {
      const { ids, current } = panes[id];
      return { viewportId: id, ids, index: current, sentTo: sentTo(id) };
    },
    isPrior: study => study === 'P',
    isToday: study => study === 'T',
    inOnePlane: () => true,
    about: (from, to) => about(from.ids, from.index, to.ids),
    send: sendPane,
    rest: () => undefined,
  };
  setLinkHost(host);
};

beforeAll(watchRollAlone);
beforeEach(() => {
  jest.useFakeTimers();
  setMetadataReader(images.read);
  (getEnabledElementByViewportId as jest.Mock).mockImplementation((id: string) => {
    const p = panes[id];
    return {
      viewport: {
        getCurrentImageIdIndex: () => p.current,
        getTargetImageIdIndex: () => p.target,
        getImageIds: () => p.ids,
        element: p.element,
        debouncedTimeout: p.timer,
        scroll: (by: number, waits?: boolean) => {
          expect(waits).toBe(false);
          p.target += by;
        },
      },
    };
  });
  (csUtils.jumpToSlice as jest.Mock).mockImplementation(
    (element: HTMLElement, { imageIndex }: { imageIndex: number }) => {
      Object.values(panes).find(p => p.element === element)!.target = imageIndex;
    }
  );
  hang(PAGE, ['t', 'p']);
  open(today, prior);
});
afterEach(() => {
  offerLinks(false);
  forgetLinks();
  jest.useRealTimers();
});

describe.each([false, true])('linked by the place in the scan (offered: %s)', offered => {
  beforeEach(() => offerLinks(offered));
  it('the other goes along, and its own new image moves nothing back', () => {
    roll('t', 30);
    expect(at()).toEqual([30, 32]);
    told('p', 3);
    expect(at()).toEqual([30, 32]);
    roll('p', 40);
    expect(at()).toEqual([37, 40]);
  });
  it('two numbered from opposite ends go the same way through the body', () => {
    open(today, { ...prior, up: true });
    roll('t', 0);
    expect(at()).toEqual([0, 63]);
    roll('t', 59);
    expect(at()).toEqual([59, 0]);
    roll('p', 63);
    expect(at()).toEqual([0, 63]);
  });
  it('so do two of a head that lay turned, however far; across each other, by number as ever', () => {
    const turned = (nod: number, up = true, was = 0) =>
      open({ ...today, lying: { nod: was } }, { ...prior, up, lying: { nod } });
    for (const [was, is] of [
      [0, 63],
      [-55, 55],
    ]) {
      turned(is, true, was);
      roll('t', 0);
      expect(at()).toEqual([0, 63]);
      turned(is, false, was);
      roll('t', 59);
      expect(at()).toEqual([59, 63]);
    }
    // (with links offered, across each other they are not linked)
    turned(85);
    const was = at()[1];
    roll('t', 59);
    expect(at()).toEqual([59, offered ? was : 63]);
  });
  it('an image the other pane passes on a slow line, or one that takes long, pulls nothing back', () => {
    roll('t', 10);
    slow.add('p');
    roll('t', 14);
    roll('t', 20);
    expect([panes.p.current, panes.p.target]).toEqual([11, 21]);
    // it shows the one it was sent to first, while it goes on to the 21st
    panes.p.current = 15;
    told('p');
    settle();
    expect(at()[0]).toBe(20);
    // the reader has rolled on meanwhile; the late one comes at last
    roll('t', 21);
    panes.p.current = panes.p.target;
    told('p');
    expect(at()).toEqual([21, 22]);
    // and the reader's own roll of that pane is one again
    slow.clear();
    roll('p', 40);
    expect(at()).toEqual([37, 40]);
  });
});

it.each([false, true])(
  'the reader’s own roll of the pane going along, its last image still on its way (offered: %s)',
  offered => {
    offerLinks(offered);
    roll('t', 10);
    slow.add('p');
    for (let i = 11; i <= 40; i++) {
      roll('t', i);
    }
    // rolled back by hand, to one of the images it had been sent past, that is here
    slow.clear();
    roll('p', 25);
    expect(at()).toEqual([23, 25]);
  }
);

it('an image asked for a moment before, and not loaded, is not gone to after the last', () => {
  const late = jest.fn();
  panes.p.timer = setTimeout(late, 40);
  roll('t', 30);
  jest.advanceTimersByTime(100);
  expect(late).not.toHaveBeenCalled();
});

it.each([false, true])(
  'two numbered from opposite ends open at one end of the body, whichever comes up first (offered: %s)',
  offered => {
    offerLinks(offered);
    for (const order of ['tp', 'pt']) {
      // (each first image is told twice: a link bound again leaves a second listener)
      const opens = () => open(today, { ...prior, up: true }, createScrollSyncSynchronizer, false);
      opens();
      [...order].forEach(comes);
      expect(at()).toEqual([0, 63]);
      // on a busy machine a pane's first image comes again, before it has left it
      opens();
      slow.add('p');
      [...order].forEach(comes);
      jest.advanceTimersByTime(400);
      told('p', 2);
      slow.clear();
      settle();
      expect(at()).toEqual([0, 63]);
      // or before it has been sent anywhere at all
      opens();
      comes('p');
      jest.advanceTimersByTime(450);
      told('p', 2);
      comes('t');
      expect(at()).toEqual([0, 63]);
      roll('t', 59);
      expect(at()).toEqual([59, 0]);
    }
  }
);

describe('panes that open beside each other', () => {
  beforeEach(() => offerLinks(true));
  it('a page seen before: the prior goes to where today is now, from the image it was left on', () => {
    for (const here of [true, false]) {
      for (const order of ['tp', 'pt']) {
        open(today, prior, createScrollSyncSynchronizer, false);
        panes.t.current = panes.t.target = 24;
        panes.p.current = panes.p.target = 19;
        if (!here) {
          slow.add('p');
        }
        [...order].forEach(comes);
        // (told again while its new image is on its way)
        told('p');
        slow.clear();
        settle();
        expect(at()).toEqual([24, 26]);
      }
    }
  });
  it('as it was left, whichever of the two led there, it stays', () => {
    roll('p', 40);
    expect(at()).toEqual([37, 40]);
    ['t', 'p'].forEach(goes);
    ['t', 'p'].forEach(comes);
    expect(at()).toEqual([37, 40]);
  });
  it('today, back once already on a page of its own, does not go to a prior’s first image', () => {
    hang(PAGE, ['t']);
    roll('t', 30);
    goes('t');
    comes('t');
    hang(PAGE, ['t', 'p']);
    open(today, prior, createScrollSyncSynchronizer, false);
    panes.t.current = panes.t.target = 30;
    comes('t');
    comes('p');
    expect(at()).toEqual([30, 32]);
    // set up once more where it stands, with what it has
    panes.p.current = panes.p.target = 40;
    paneGoes('t');
    comes('t');
    expect(at()[0]).toBe(30);
  });
  it('every pane is heard at once, whatever the viewer has bound, one exam’s own too; not offered, through its links', () => {
    for (const other of [prior, { ...today, series: 'T.b', count: 64 }]) {
      open(today, other);
      sync = () => undefined;
      roll('t', 30);
      expect(at()).toEqual([30, 32]);
      roll('p', 40);
      expect(at()).toEqual([37, 40]);
    }
    offerLinks(false);
    roll('t', 20);
    expect(at()).toEqual([20, 40]);
  });
  it.each([true, false])(
    'today rolled on before the prior’s first image is up: the prior goes along (offered: %s)',
    offered => {
      offerLinks(offered);
      open(today, { ...prior, up: true }, createScrollSyncSynchronizer, false);
      slow.add('p');
      comes('t');
      roll('t', 20);
      expect(panes.p.target).toBe(42);
      // and what the prior shows until it is up is no roll, though the reader is not there yet
      told('p', 2);
      expect(panes.t.target).toBe(20);
      // OHIF puts it on its first image again
      isUp('p');
      panes.p.current = panes.p.target = 0;
      slow.clear();
      told('p');
      settle();
      expect(at()).toEqual([20, 42]);
    }
  );
  it('a pair only since the one was rolled into the other’s plane goes to one place at that roll', () => {
    const cor: Cut = { ...today, series: 'T.cor', plane: 'cor', count: 40, top: 60 };
    hang(BY_HAND, ['t', 'p']);
    open(today, prior);
    panes.t.ids = [...cut(today), ...cut(cor)];
    ['t', 'p'].forEach(isUp);
    settle();
    pressLink('t');
    roll('t', 30);
    expect(at()[1]).toBe(18);
    roll('t', 70);
    expect(linkMarkOf('t')).toBeNull();
    // (a pane is pressed meanwhile: the panes on screen are looked at again)
    placePanes();
    roll('t', 40);
    settle();
    expect(at()).toEqual([40, 24]);
    roll('t', 44);
    expect(at()).toEqual([44, 26]);
  });
  it('of four put up by hand, one that is back goes to its own partner’s place', () => {
    panes.t2 = stack('t2', { ...today, series: 'T.lung' });
    panes.p2 = stack('p2', { ...prior, series: 'P.lung' });
    hang(BY_HAND, ['t', 'p', 't2', 'p2']);
    ['t2', 'p2'].forEach(isUp);
    jest.advanceTimersByTime(1);
    pressLink('t');
    // the prior's lung goes as today's is made large, and is rolled there; then it is back where it had been
    goes('p2');
    panes.t2.current = panes.t2.target = 30;
    sawImage('p2');
    isUp('p2');
    jest.advanceTimersByTime(1);
    expect([panes.p2.target, panes.p.target, panes.t.target]).toEqual([18, 0, 0]);
  });
});

describe('with links not offered, as ever', () => {
  beforeEach(() => offerLinks(false));
  it('a pane that is back in another element is told of its image, and the other goes to it', () => {
    roll('t', 20);
    // the prior goes as today is made large, and is rolled; back, it opens where it was
    roll('t', 40);
    goes('p');
    panes.p.current = panes.p.target = 21;
    comes('p');
    expect(at()).toEqual([20, 21]);
  });
  it('a pane put back on the image it stood on, as it was being sent on, is where the reader is', () => {
    panes.p.current = panes.p.target = 19;
    slow.add('p');
    roll('t', 24);
    expect(panes.p.target).toBe(26);
    told('p');
    settle();
    expect(panes.t.current).toBe(18);
  });
});

it('of two rolls whose images are still to come the later one leads, whichever image comes first', () => {
  offerLinks(true);
  roll('t', 10);
  // (cornerstone is on the image as it asks for it; it is up, and told, only later)
  const asks = (id: string, index: number) => {
    panes[id].target = panes[id].current = index;
    sawScroll(id);
    sawMove(id);
  };
  asks('t', 17);
  asks('p', 9);
  told('t');
  expect(at()).toEqual([17, 9]);
  told('p');
  settle();
  expect(at()).toEqual([8, 9]);
  // a jump that is no roll leads too, once it has been asked for
  panes.t.current = 40;
  sawMove('t');
  told('t');
  expect(panes.p.target).toBe(43);
});

it('nor is a pane waited for that is back on the image it shows: it has none to come', () => {
  offerLinks(true);
  roll('t', 10);
  expect(at()).toEqual([10, 11]);
  panes.t.target = panes.t.current = 20;
  sawScroll('t');
  sawMove('t');
  // (one on and one back, on images not here yet: it has shown the 11th all along)
  for (const target of [12, 11]) {
    panes.p.target = target;
    sawScroll('p');
  }
  told('t');
  expect(panes.p.target).toBe(21);
});

it('a jump that moves a pane without a roll (the CT findings’ own) takes the other along', () => {
  open(today, prior);
  // the prior has been sent along, and is there; cornerstone is not told where a jump puts it
  roll('t', 20);
  expect(at()).toEqual([20, 21]);
  panes.p.current = 50;
  sawMove('p');
  told('p', 2);
  expect(panes.t.target).toBe(47);
  // and back to where it was sent before is the reader's own too
  settle();
  roll('t', 20);
  roll('p', 40);
  panes.p.current = 21;
  told('p');
  expect(panes.t.target).toBe(20);
});

it.each([false, true])(
  'a jump back to where a pane was sent once is the reader’s own, if it left there alone on screen (offered: %s)',
  offered => {
    offerLinks(offered);
    roll('t', 30);
    expect(at()).toEqual([30, 32]);
    // today's pane is away; no link is told of what the prior shows
    sawImage('p');
    panes.p.current = panes.p.target = 44;
    sawImage('p');
    panes.t.current = panes.t.target = 41;
    roll('p', 32);
    expect(at()).toEqual([30, 32]);
  }
);

describe('lined up', () => {
  const lineUp = () => {
    offerLinks(true);
    pressLink('t');
    roll('t', 29);
    roll('p', 18);
    pressLink('p');
  };
  it('in millimetres, whichever is rolled', () => {
    lineUp();
    roll('t', 34);
    expect(at()).toEqual([34, 21]);
    roll('p', 24);
    expect(at()).toEqual([39, 24]);
  });
  it('a page that opens puts the prior at today’s level, whichever comes first', () => {
    lineUp();
    const [soft, other] = [
      { ...today, series: 'T.b' },
      { ...prior, series: 'P.b' },
    ];
    for (const order of [
      ['t', 'p'],
      ['p', 't'],
    ]) {
      open(soft, other, createScrollSyncSynchronizer, false);
      panes.t.current = panes.t.target = 29;
      order.forEach(comes);
      expect(at()).toEqual([29, 18]);
      // and the reader's first roll of the prior is a roll
      roll('p', 21);
      expect(at()).toEqual([34, 21]);
    }
  });
  describe('Alt held', () => {
    const turn = (altKey: boolean, id = 'p') =>
      onPaneWheel(new WheelEvent('wheel', { altKey, deltaY: 100, cancelable: true }), id);
    const click = () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    beforeEach(() => {
      offerLinks(true);
      roll('t', 29);
      expect(at()).toEqual([29, 31]);
      turn(true);
    });
    afterEach(click);
    it('moves one alone, and the link goes on from there; the next roll is of both again', () => {
      for (let i = 30; i >= 18; i--) {
        roll('p', i);
      }
      expect(at()).toEqual([29, 18]);
      expect(linkMarkOf('t')).toBe('here');
      turn(false);
      roll('p', 21);
      expect(at()).toEqual([34, 21]);
      // a page that changes by itself while the last roll was alone is none: the coronals are not lined up by opening
      turn(true);
      const cor = { plane: 'cor' as const, count: 40, step: 3, top: 60 };
      open({ ...today, ...cor }, { ...prior, ...cor });
      expect(linkMarkOf('p')).toBe('about');
    });
    it('on a slow line too: what the reader does before its images are up undoes nothing', () => {
      slow.add('p');
      for (let i = 30; i >= 18; i--) {
        roll('p', i);
      }
      expect(at()).toEqual([29, 31]);
      click();
      // one it passes, then the last
      panes.p.current = 24;
      told('p');
      expect(panes.t.target).toBe(29);
      slow.clear();
      settle();
      expect(at()).toEqual([29, 18]);
      roll('t', 34);
      expect(at()).toEqual([34, 21]);
    });
    it('from the image the other is on, where a jump put it that was no roll', () => {
      // (cornerstone is not told: it takes today to be on its way to its 29th for good)
      slow.add('t');
      panes.t.current = 50;
      told('t');
      settle();
      expect([panes.t.target, ...at()]).toEqual([29, 50, 53]);
      turn(true);
      roll('p', 55);
      expect([linkMarkOf('t'), linkMarkOf('p')]).toEqual(['here', 'here']);
      slow.clear();
      turn(false);
      roll('p', 52);
      expect(at()).toEqual([45, 52]);
    });
    it('from where the other is still going, as it went along a moment before', () => {
      turn(false);
      slow.add('t');
      roll('p', 40);
      turn(true);
      roll('p', 42);
      slow.clear();
      settle();
      expect(at()).toEqual([37, 42]);
      turn(false);
      roll('p', 45);
      expect(at()).toEqual([42, 45]);
    });
    it('a place put back by code, with no key or press, is no such roll', () => {
      placedByCode('p', panes.p.ids[12]);
      roll('p', 12);
      expect([at(), linkMarkOf('t'), linkMarkOf('p')]).toEqual([[29, 12], 'about', 'about']);
    });
    it('from where the other has been moved since it was sent there, its image still to come', () => {
      turn(false);
      roll('p', 40);
      expect(at()).toEqual([37, 40]);
      panes.t.target = panes.t.current = 43;
      sawScroll('t');
      sawMove('t');
      turn(true);
      roll('p', 42);
      told('t');
      settle();
      expect([at(), linkMarkOf('t')]).toEqual([[43, 42], 'here']);
      turn(false);
      roll('p', 45);
      expect(at()).toEqual([48, 45]);
    });
    it('then Reset, today’s own last image still to come: once it is there the two are at one level', () => {
      turn(false);
      slow.add('t').add('p');
      roll('t', 41);
      turn(true);
      roll('p', 36);
      expect(linkMarkOf('p')).toBe('here');
      resetLink('p');
      // (the image of the roll with Alt never comes now)
      expect([panes.t.target, panes.p.target]).toEqual([41, 31]);
      slow.clear();
      settle();
      expect([at(), linkMarkOf('p')]).toEqual([[41, 44], 'about']);
    });
    it('the same where that roll had put the prior on its very level, and its image comes last', () => {
      roll('p', 28);
      turn(false);
      slow.add('t').add('p');
      roll('t', 41);
      turn(true);
      // (cornerstone counts it as there before its picture has come, and is not asked for it again)
      roll('p', 31);
      panes.p.current = 31;
      resetLink('p');
      slow.clear();
      settle();
      expect([at(), linkMarkOf('p')]).toEqual([[41, 44], 'about']);
    });
    it('or today rolled on at once', () => {
      slow.add('p');
      roll('p', 18);
      turn(false, 't');
      roll('t', 34);
      expect(panes.p.target).toBe(21);
      slow.clear();
      settle();
      expect(at()).toEqual([34, 21]);
      expect(linkMarkOf('t')).toBe('here');
    });
  });
  it('nor with no line-up: at about today’s level, and apart it stays where it opens', () => {
    offerLinks(true);
    const opens = () => {
      open(today, prior, createScrollSyncSynchronizer, false);
      panes.t.current = panes.t.target = 30;
      ['t', 'p'].forEach(comes);
      return at();
    };
    expect(opens()).toEqual([30, 32]);
    pressLink('t');
    expect(opens()).toEqual([30, 0]);
  });
  it.each(['t', 'p'])(
    'one made large (%s) keeps the reader’s place, and the other comes to it, set up twice or not',
    big => {
      offerLinks(true);
      const small = big === 't' ? 'p' : 't';
      roll('t', 20);
      // the other pane goes; the reader rolls the one that is left; then it is back where it had been
      goes(small);
      panes[big].current = panes[big].target = 40;
      sawImage(big);
      isUp(small);
      comes(small);
      expect(at()).toEqual(big === 't' ? [40, 43] : [37, 40]);
      // rolled on at once
      roll(small, small === 't' ? 43 : 46);
      expect(at()).toEqual(big === 't' ? [43, 46] : [43, 46]);
    }
  );
  it('apart, neither moves the other', () => {
    offerLinks(true);
    roll('t', 10);
    pressLink('t');
    roll('t', 40);
    expect(at()).toEqual([40, 11]);
    roll('p', 3);
    expect(at()).toEqual([40, 3]);
  });
});

it('the all-in-one goes through the prior’s series as ever, each the way today’s goes', () => {
  const [ax, sag] = [today, { ...today, series: 'T.sag', plane: 'sag' as const, count: 40 }];
  open(ax, prior, createAllInOneScrollSynchronizer);
  panes.t.ids = [...cut(ax), ...cut(sag)];
  panes.p.ids = [
    ...cut(prior),
    ...cut({ ...sag, study: 'P', series: 'P.sag', space: 'SP', up: true }),
  ];
  ['t', 'p'].forEach(isUp);
  jest.advanceTimersByTime(1);
  const planes = images.read;
  jest.requireMock('@cornerstonejs/core').metaData.get = planes;
  roll('t', 30);
  expect(at()[1]).toBe(32);
  roll('t', 60);
  expect(at()[1]).toBe(64 + 39);
  roll('t', 99);
  expect(at()[1]).toBe(64);
});
