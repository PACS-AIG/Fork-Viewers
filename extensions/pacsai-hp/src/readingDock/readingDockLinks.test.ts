/**
 * Rev 11 milestone 19, PR 2 (F110): the link of the exams on screen through the dock: offered while the app's switch is on,
 * asked by its key and by the report's words. With a fake report and fake panes; everything here is invented.
 */
import {
  LINED_ALREADY_LINE,
  LINKED_ABOUT_LINE,
  LINKED_ALREADY_LINE,
  NOTHING_TO_LINK_LINE,
  ROLLS_ALONE_LINE,
  createReadingDock,
  isErrorPath,
  isReadingPath,
  type ReadingDock,
} from './readingDock';
import type { IslandLoadResult } from './islandLoader';

const A = '1.2.840.1.1';
type Opts = Record<string, (...args: unknown[]) => unknown>;
const LINK = { id: 'link', label: 'Link the images', by: 'viewer', keys: ['alt+l'], spoken: true };

const flush = async () => {
  for (let i = 0; i < 12; i++) {
    await Promise.resolve();
  }
};

let dock: ReadingDock | null = null;
beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1080 });
  window.history.replaceState(null, '', `/viewer/viewer/radcopilot?StudyInstanceUIDs=${A}`);
});
afterEach(async () => {
  await dock?.destroy();
  jest.runOnlyPendingTimers();
  dock = null;
  jest.useRealTimers();
});

async function mounted({ on = true, listed = true, panes = true } = {}) {
  let options = {} as Opts;
  const handle = {
    api: 'pacsai.reportIsland',
    version: 1,
    setCase: jest.fn(() => ({ ok: true, generation: 2, sameCase: false })),
    setVisibility: jest.fn(),
    setFocus: jest.fn(() => true),
    settle: jest.fn(async () => ({ studyInstanceUid: A, generation: 1, state: 'reportable' })),
    unmount: jest.fn(),
    commands: jest.fn(() => (listed ? [LINK] : [])),
  };
  const state = {
    answer: 'linked' as 'linked' | 'apart' | null,
    already: 'already' as 'already' | 'lined' | 'about',
  };
  const unwatch = jest.fn();
  const paneLinks = {
    offer: jest.fn(),
    now: jest.fn(() => state.answer),
    ask: jest.fn((ask: string) => {
      const was = state.answer;
      if (was) {
        const apart = ask === 'unlink' || (ask === 'toggle' && was === 'linked');
        state.answer = apart ? 'apart' : 'linked';
      }
      if (!was || was !== state.answer) {
        return state.answer;
      }
      return was === 'apart' ? ('already' as const) : state.already;
    }),
    watch: jest.fn(() => unwatch),
  };
  dock = createReadingDock({
    win: window,
    load: async () =>
      ({
        ok: true,
        build: 'test',
        ...(on ? { linkedScroll: true } : {}),
        module: {
          ISLAND_API: 'pacsai.reportIsland',
          ISLAND_API_VERSION: 1,
          mountReportEditor: (_el: HTMLElement, o: Opts) => {
            options = o;
            return handle;
          },
        },
      }) as unknown as IslandLoadResult,
    isReadingPath,
    isErrorPath,
    ...(panes ? { paneLinks } : {}),
  });
  dock.enter(A);
  await flush();
  const press = (over: Partial<KeyboardEventInit> = {}) => {
    const e = new KeyboardEvent('keydown', {
      code: 'KeyL',
      key: '¬',
      altKey: true,
      bubbles: true,
      cancelable: true,
      ...over,
    });
    document.body.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const links = () => dock!.getSnapshot().links;
  return { options, handle, paneLinks, unwatch, state, press, links };
}

it('offered while the app’s switch is on, and no longer once the report is gone', async () => {
  const { paneLinks, unwatch, links, options } = await mounted();
  expect(paneLinks.offer.mock.calls).toEqual([[true]]);
  expect(links()).toEqual({ on: true, state: 'linked', asks: 0 });
  expect(typeof options.onLinkRequest).toBe('function');
  expect(unwatch).not.toHaveBeenCalled();
  await dock!.destroy();
  expect(paneLinks.offer).toHaveBeenLastCalledWith(false);
  expect(unwatch).toHaveBeenCalledTimes(paneLinks.watch.mock.calls.length);
});

it('the key ends it and makes it, once a press; the words say which', async () => {
  const { press, paneLinks, links, options } = await mounted();
  expect(press()).toBe(true);
  expect(links()).toEqual({ on: true, state: 'apart', asks: 1 });
  expect(press({ repeat: true })).toBe(true);
  expect(links().asks).toBe(1);
  press();
  expect(links().state).toBe('linked');
  expect(options.onLinkRequest('unlink')).toBe(true);
  expect(links().state).toBe('apart');
  options.onLinkRequest('link');
  expect(paneLinks.ask.mock.calls).toEqual([['toggle'], ['toggle'], ['unlink'], ['link']]);
  expect(options.onLinkRequest('lock')).toBe(false);
  expect(paneLinks.ask).toHaveBeenCalledTimes(4);
});

it('asked for what is so already, it says what to do instead', async () => {
  const { options, state } = await mounted();
  const line = () => dock!.getSnapshot().place.line;
  options.onLinkRequest('link');
  expect(line()).toBe(LINKED_ALREADY_LINE);
  // (lined up by the reader, how to undo that)
  state.already = 'lined';
  options.onLinkRequest('link');
  expect(line()).toBe(LINED_ALREADY_LINE);
  // (and neither where these two cannot be lined up)
  state.already = 'about';
  options.onLinkRequest('link');
  expect(line()).toBe(LINKED_ABOUT_LINE);
  options.onLinkRequest('unlink');
  options.onLinkRequest('unlink');
  expect(line()).toBe(ROLLS_ALONE_LINE);
});

it('with no earlier exam beside today’s images it says so', async () => {
  const { press, state, links } = await mounted();
  state.answer = null;
  press();
  expect(dock!.getSnapshot().place.line).toBe(NOTHING_TO_LINK_LINE);
  expect(links()).toEqual({ on: true, state: null, asks: 1 });
});

it('in a menu or dialog of the report the key is the dialog’s', async () => {
  const { paneLinks } = await mounted();
  const host = document.createElement('div');
  host.setAttribute('data-pacs-island-portal-host', '');
  document.body.append(host);
  host.dispatchEvent(
    new KeyboardEvent('keydown', { code: 'KeyL', key: 'l', altKey: true, bubbles: true })
  );
  expect(paneLinks.ask).not.toHaveBeenCalled();
  host.remove();
});

it.each([
  ['the switch off', { on: false }],
  ['a viewer without it', { panes: false }],
  ['a report whose list has no such key', { listed: false }],
])('%s: the key is nobody’s', async (_what, how) => {
  const { press, paneLinks, options, links } = await mounted(how);
  expect(press()).toBe(false);
  expect(paneLinks.ask).not.toHaveBeenCalled();
  const offered = 'listed' in how;
  expect(links()).toEqual({ on: offered, state: offered ? 'linked' : null, asks: 0 });
  expect('onLinkRequest' in options).toBe(offered);
});
