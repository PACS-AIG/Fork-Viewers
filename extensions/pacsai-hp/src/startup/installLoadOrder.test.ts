/** Rev 11 milestone 19, F114: what the order reads of the viewer, and that it is in place only when switched on. */
import {
  cache,
  eventTarget,
  imageLoader,
  imageLoadPoolManager,
  imageRetrievalPoolManager as queue,
} from '@cornerstonejs/core';
import installLoadOrder, { createReader, isRefused } from './installLoadOrder';

jest.mock(
  '@cornerstonejs/core',
  () => ({
    cache: { isLoaded: jest.fn() },
    Enums: {
      Events: {
        IMAGE_LOADED: 'LOADED',
        IMAGE_LOAD_FAILED: 'FAILED',
        STACK_VIEWPORT_SCROLL: 'SCROLL',
        VIEWPORT_NEW_IMAGE_SET: 'NEW_SET',
      },
      RequestType: { Interaction: 'interaction', Thumbnail: 'thumbnail', Prefetch: 'prefetch' },
    },
    eventTarget: new EventTarget(),
    imageLoader: { loadAndCacheImage: jest.fn() },
    imageLoadPoolManager: {
      getMaxSimultaneousRequests: () => 25,
      setMaxSimultaneousRequests: jest.fn(),
    },
    imageRetrievalPoolManager: { addRequest: jest.fn(), clearRequestStack: jest.fn() },
  }),
  { virtual: true }
);

const url = (series: string, i: number) => `wadors:x/series/${series}/instances/${i}/frames/1`;
const ids = (series: string, n: number) => Array.from({ length: n }, (_, i) => url(series, i));
const sets: Record<string, { images: unknown[]; SeriesInstanceUID: string }> = {};
const grid = { viewports: new Map(), activeViewportId: 'one', isHangingProtocolLayout: true };
const viewports: Record<string, unknown> = {};
const told: Record<string, () => void> = {};
const service = (name: string, rest: object) => ({
  EVENTS: new Proxy({}, { get: (_, event) => `${name} ${String(event)}` }),
  subscribe: (event: string, run: () => void) => void (told[event] = run),
  ...rest,
});
const pages: string[][] = [];
const off = new Set<number>();
const managers = {
  servicesManager: {
    services: {
      viewportGridService: service('grid', { getState: () => grid }),
      cornerstoneViewportService: {
        getCornerstoneViewport: (id: string) => viewports[id],
        _getInitialImageIndex: (n: number, index = 0) => Math.min(index, n - 1),
      },
      displaySetService: service('sets', { getDisplaySetByUID: (uid: string) => sets[uid] }),
      hangingProtocolService: service('pages', {
        getState: () => ({ stageIndex: 1 }),
        getActiveProtocol: () => ({
          protocol: {
            stages: pages.map((_, i) => ({ status: off.has(i) ? 'disabled' : 'enabled' })),
          },
        }),
        shownByStage: () => pages.map(page => page.map(uid => ({ displaySetInstanceUID: uid }))),
      }),
    },
  },
  extensionManager: {
    getActiveDataSource: () => [
      {
        getImageIdsForDisplaySet: (set: { images: unknown[]; SeriesInstanceUID: string }) =>
          ids(set.SeriesInstanceUID, set.images.length),
      },
    ],
  },
} as never;
const hang = (...panes: Array<[id: string, series: string, options?: object]>) => {
  grid.viewports = new Map(
    panes.map(([viewportId, series, viewportOptions]) => [
      viewportId,
      { viewportId, displaySetInstanceUIDs: [series], viewportOptions },
    ])
  );
};
const shows = (series: string, n: number, at: number, { type = 'stack', current = at } = {}) => {
  const own = ids(series, n);
  return {
    type,
    getImageIds: () => own,
    getTargetImageIdIndex: () => at,
    getCurrentImageIdIndex: () => current,
  };
};

beforeEach(() => {
  Object.entries({ a: 9, b: 5, c: 4 }).forEach(([name, n]) => {
    sets[name] = { images: Array(n).fill({}), SeriesInstanceUID: name };
  });
  Object.keys(viewports).forEach(id => delete viewports[id]);
  grid.activeViewportId = 'one';
});

it('refused, or only failed', () => {
  expect([401, 403, 404, 410].map(status => isRefused({ status }))).not.toContain(false);
  expect([0, 408, 429, 500, 503].map(status => isRefused({ status }))).not.toContain(true);
  expect([undefined, null, 'no', new Error('reset')].map(isRefused)).not.toContain(true);
  // (a streamed request has it in its words)
  const streamed = (status: number) => new Error(`Couldn't retrieve x/y got status ${status}`);
  expect([404, 503].map(status => isRefused(streamed(status)))).toEqual([true, false]);
});

describe('what the reader is doing', () => {
  it('the active pane first, each at the image it is rolled to and the way it was rolled', () => {
    const { look } = createReader(managers);
    hang(['one', 'a'], ['two', 'b']);
    grid.activeViewportId = 'two';
    viewports.one = shows('a', 9, 3);
    viewports.two = shows('b', 5, 4);
    const at = () => look()!.panes.map(p => [p.ids[0], p.at, p.way]);
    expect(at()).toEqual([
      [url('b', 0), 4, 1],
      [url('a', 0), 3, 1],
    ]);
    viewports.two = shows('b', 5, 2);
    expect(at()[0]).toEqual([url('b', 0), 2, -1]);
    // (and that way still once it stands)
    expect(at()[0]).toEqual([url('b', 0), 2, -1]);
    // another stack in the same pane begins anew
    hang(['one', 'b'], ['two', 'a']);
    viewports.two = shows('a', 9, 0);
    expect(at()[0]).toEqual([url('a', 0), 0, 1]);
  });
  it('rolled, it is where it goes; jumped there without a roll, where it is', () => {
    const { look } = createReader(managers);
    hang(['one', 'a']);
    const at = (target: number, current: number) => {
      viewports.one = shows('a', 9, target, { current });
      const [{ at: index, way }] = look()!.panes;
      return [index, way];
    };
    expect(at(2, 2)).toEqual([2, 1]);
    // the target goes ahead of the image
    expect(at(3, 2)).toEqual([3, 1]);
    expect(at(3, 2)).toEqual([3, 1]);
    expect(at(3, 3)).toEqual([3, 1]);
    // a click on a finding, say: the target stays behind
    expect(at(3, 8)).toEqual([8, 1]);
    expect(at(3, 8)).toEqual([8, 1]);
    expect(at(4, 8)).toEqual([4, -1]);
  });
  it('a pane not set up yet, or that shows the page before still, is where it will open', () => {
    const { look } = createReader(managers);
    hang(['one', 'a', { initialImageOptions: { index: 4 } }], ['two', 'b']);
    viewports.two = shows('c', 4, 3);
    expect(look()!.panes.map(p => [p.ids[0], p.at, p.ids.length])).toEqual([
      [url('a', 0), 4, 9],
      [url('b', 0), 0, 5],
    ]);
  });
  it('a volume’s images are no stack’s: they are needed in the order the volume asks', () => {
    const { look } = createReader(managers);
    hang(['one', 'a'], ['two', 'b', { viewportType: 'volume' }]);
    viewports.one = shows('a', 9, 0, { type: 'orthographic' });
    expect(look()).toMatchObject({ panes: [], volumes: [ids('a', 9), ids('b', 5)] });
    // one still being made tells nothing, and keeps nobody else from being seen
    viewports.two = {
      type: 'orthographic',
      getImageIds: () => {
        throw new Error('No actor');
      },
    };
    viewports.one = shows('a', 9, 0);
    expect(look()).toMatchObject({ panes: [{ at: 0 }], volumes: [ids('b', 5)] });
  });
  it('the next two pages, then the one before; those switched off are skipped, and none once the case is left', () => {
    const { look, lookAhead, left } = createReader(managers);
    hang(['one', 'a']);
    const ahead = (...without: number[]) => {
      off.clear();
      without.forEach(i => off.add(i));
      lookAhead();
      return look()!.pages.map(page => page[0]);
    };
    pages.splice(0, 9, ['c'], ['a'], ['b', 'gone'], ['a'], ['c'], ['b']);
    expect(ahead()).toEqual([url('b', 0), url('a', 0), url('c', 0)]);
    expect(ahead(2, 3)).toEqual([url('c', 0), url('b', 0), url('c', 0)]);
    expect(ahead(0)).toEqual([url('b', 0), url('a', 0)]);
    left();
    expect(look()!.pages).toEqual([]);
  });
});

it('the scout a pane waits for and the series under the pointer come first, then those in view', () => {
  document.body.innerHTML = ['a', 'b', 'c']
    .map(uid => `<div id="thumbnail-${uid}"></div>`)
    .join('');
  const [a, b, c] = [...document.querySelectorAll<HTMLElement>('[id^="thumbnail-"]')];
  const at = (tile: HTMLElement, top: number) => {
    tile.getBoundingClientRect = () => ({ top, bottom: top + 90, height: 90 }) as DOMRect;
  };
  at(a, 10);
  at(b, 200);
  at(c, 5000);
  // (this document has no pointer, and says yes to all)
  [a, b, c].forEach(tile => (tile.matches = () => tile === b));
  const scout = document.createElement('div');
  scout.dataset.scoutImage = url('c', 0);
  document.body.append(scout);
  const { look } = createReader(managers);
  hang(['one', 'a']);
  const { placeOf } = look()!;
  expect([url('a', 1), url('b', 3), url('c', 0), url('c', 1), 'x'].map(placeOf!)).toEqual([
    'soon',
    'now',
    'now',
    undefined,
    undefined,
  ]);
  document.body.innerHTML = '';
});

it('an image that failed and came after all is given to the pane that is at it, and to no other', () => {
  const { showLate } = createReader(managers);
  hang(['one', 'a'], ['two', 'a'], ['three', 'b'], ['four', 'c']);
  const shown: string[] = [];
  const at = (id: string, index: number, on?: string) => {
    viewports[id] = {
      ...shows('a', 9, index),
      getCornerstoneImage: () => on && { imageId: on },
      loadImages: ([imageId]: string[]) => Promise.resolve(shown.push(`${id} ${imageId}`)),
    };
  };
  at('one', 4, url('a', 3));
  at('two', 4, url('a', 4));
  at('three', 5);
  // (a volume still being made has no images to tell of)
  viewports.four = {
    getImageIds: () => {
      throw new Error('No actor');
    },
  };
  showLate(url('a', 4));
  expect(shown).toEqual([`one ${url('a', 4)}`]);
});

describe('the switch', () => {
  const { addRequest } = queue as unknown as Record<string, unknown>;
  afterEach(() => delete window.PACSAI_LOAD_ORDER);

  it('off, the download queue is Cornerstone’s own', () => {
    installLoadOrder(managers);
    window.PACSAI_LOAD_ORDER = '';
    installLoadOrder(managers);
    expect((queue as unknown as Record<string, unknown>).addRequest).toBe(addRequest);
    expect(imageLoadPoolManager.setMaxSimultaneousRequests).not.toHaveBeenCalled();
  });
  it('on, requests go in the order the reader needs them, until the case is left', async () => {
    window.PACSAI_LOAD_ORDER = '1';
    hang(['one', 'a']);
    viewports.one = shows('a', 9, 5);
    const sent: string[] = [];
    const add = (id: string, type: string) =>
      (queue as unknown as { addRequest: (...args: unknown[]) => void }).addRequest(
        () => sent.push(id),
        type,
        { imageId: id },
        5
      );
    (imageLoader.loadAndCacheImage as jest.Mock).mockImplementation(id => {
      add(id, 'prefetch');
      return Promise.resolve();
    });
    installLoadOrder(managers);
    // (nothing is held back in front of it)
    const limits = (imageLoadPoolManager.setMaxSimultaneousRequests as jest.Mock).mock.calls;
    expect(limits).toEqual(['interaction', 'thumbnail', 'prefetch'].map(type => [type, Infinity]));
    const later = (ms = 0) => new Promise(done => setTimeout(done, ms));
    add('a picture', 'thumbnail');
    add(url('a', 0), 'prefetch');
    add(url('a', 5), 'interaction');
    await later();
    expect(sent).toEqual([url('a', 5)]);
    const there = new Set<string>();
    (cache.isLoaded as jest.Mock).mockImplementation(id => there.has(id));
    const comes = (i: number) => {
      there.add(url('a', i));
      const image = { imageId: url('a', i) };
      eventTarget.dispatchEvent(new CustomEvent('LOADED', { detail: { image } }));
    };
    const fails = (i: number, status: number) => {
      const detail = { imageId: url('a', i), error: { status } };
      eventTarget.dispatchEvent(new CustomEvent('FAILED', { detail }));
    };
    const next = async (i: number) => {
      comes(i);
      await later();
      return sent.at(-1);
    };
    expect([await next(5), await next(6), await next(7), await next(8)]).toEqual(
      [6, 7, 8, 4].map(i => url('a', i))
    );
    // one the archive does not have makes room for the next
    fails(4, 404);
    await later();
    expect(sent.at(-1)).toBe(url('a', 3));
    // the case is left
    add('a late one', 'thumbnail');
    hang();
    (queue as unknown as { clearRequestStack: (type: string) => void }).clearRequestStack(
      'thumbnail'
    );
    expect(await next(3)).toBe(url('a', 3));
  });
});
