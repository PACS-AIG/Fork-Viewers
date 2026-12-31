/**
 * Rev 11 milestone 19, PR 3: the viewer's small controls, offered while the app's switch is on, and the report's words
 * for the pages' comparison.
 */
import type { IslandLoadResult } from './islandLoader';
import { createReadingDock, type ReadingDock } from './readingDock';

const A = '1.2.3';
type State = 'on' | 'away' | 'ended' | null;
type Options = { onComparison?: (ask: unknown) => State };
let dock: ReadingDock | null = null;
const flush = async () => {
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
  }
};

async function mounted({ on = true, has = true } = {}) {
  const state = { now: 'on' as State };
  let options: Options = {};
  const chrome = {
    offer: jest.fn(),
    comparison: jest.fn((ask: string) => {
      if (ask === 'end' && state.now === 'on') {
        state.now = 'ended';
      } else if (ask === 'again' && state.now === 'ended') {
        state.now = 'on';
      }
      return state.now;
    }),
  };
  const handle = { api: 'pacsai.reportIsland', version: 1 } as Record<string, unknown>;
  ['setCase', 'setVisibility', 'setFocus', 'settle', 'unmount'].forEach(name => {
    handle[name] = jest.fn(() => (name === 'setCase' ? { ok: true, generation: 1 } : true));
  });
  dock = createReadingDock({
    win: window,
    load: async () =>
      ({
        ok: true,
        build: 'test',
        ...(on ? { viewerChrome: true } : {}),
        module: {
          ISLAND_API: 'pacsai.reportIsland',
          ISLAND_API_VERSION: 1,
          mountReportEditor: (_: HTMLElement, o: Options) => {
            options = o;
            return handle;
          },
        },
      }) as unknown as IslandLoadResult,
    isReadingPath: () => true,
    isErrorPath: () => false,
    ...(has ? { chrome } : {}),
  });
  dock.enter(A);
  await flush();
  return { options, chrome, state };
}
const line = () => dock?.getSnapshot().place.line;

afterEach(async () => {
  await dock?.destroy();
  dock = null;
});

it('offered while the app’s switch is on, and no longer once the report is gone', async () => {
  const { chrome, options } = await mounted();
  expect(chrome.offer.mock.calls).toEqual([[true]]);
  expect(typeof options.onComparison).toBe('function');
  await dock?.destroy();
  expect(chrome.offer).toHaveBeenLastCalledWith(false);
  expect(options.onComparison?.('now')).toBeNull();
});

it.each([[{ on: false }], [{ has: false }]])(
  'not offered (%j), the words are the report’s',
  async how => {
    const { chrome, options } = await mounted(how);
    expect(options.onComparison).toBeUndefined();
    expect(chrome.offer.mock.calls).toEqual('has' in how ? [] : [[false]]);
  }
);

it('tells how the comparison is, ends it, and has it again', async () => {
  const { options, chrome } = await mounted();
  expect(['now', 'end', 'now', 'again'].map(ask => options.onComparison?.(ask))).toEqual([
    'on',
    'ended',
    'ended',
    'on',
  ]);
  expect(line()).toBeNull();
  expect(options.onComparison?.('close')).toBeNull();
  expect(chrome.comparison).not.toHaveBeenCalledWith('close');
});

it('asked for what is so already, or cannot be, it says so', async () => {
  const { options, state } = await mounted();
  options.onComparison?.('again');
  expect(line()).toMatch(/stands beside today’s already/);
  options.onComparison?.('end');
  options.onComparison?.('end');
  expect(line()).toMatch(/off the pages already\. Press Compare/);
  state.now = null;
  options.onComparison?.('end');
  expect(line()).toMatch(/^No page of the prior/);
});

it('where it cannot be had again now, the viewer has said why: no line of its own', async () => {
  const { options, state, chrome } = await mounted();
  chrome.comparison.mockImplementation(() => state.now);
  for (const now of ['ended', 'away'] as const) {
    state.now = now;
    expect(options.onComparison?.('again')).toBe(now);
  }
  expect(options.onComparison?.('end')).toBe('away');
  expect(line()).toBeNull();
});
