/**
 * Rev 11 milestone 16, PR 1 (U05): an image put back by code (Return from an image, Hold / Back)
 * is not a scroll the panes' syncs follow; any other image is, as before.
 */
import { getEnabledElementByViewportId, utilities as csUtils } from '@cornerstonejs/core';
import createAllInOneScrollSynchronizer from './createAllInOneScrollSynchronizer';
import createScrollSyncSynchronizer from './createScrollSyncSynchronizer';
import { isPlacedByCode, placedByCode } from './placedByCode';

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
      // the callback itself, to call as an event would
      createSynchronizer: (_name: string, _event: string, callback: unknown) => callback,
    },
    Synchronizer: class {},
  }),
  { virtual: true }
);

type Sync = (s: unknown, from: { viewportId: string }, to: { viewportId: string }) => void;
/** Today's 50 images (the all-in-one) beside a prior's 24, as in the reading window. */
function panes(id: string) {
  const at: Record<string, number> = { [`${id}-now`]: 3, [`${id}-prior`]: 1 };
  const count = (v: string) => (v.endsWith('-now') ? 50 : 24);
  const elements = Object.fromEntries(Object.keys(at).map(v => [v, { v }]));
  (getEnabledElementByViewportId as jest.Mock).mockImplementation((v: string) => ({
    viewport: {
      getCurrentImageIdIndex: () => at[v],
      getImageIds: () => Array.from({ length: count(v) }, (_, i) => `${v}:${i}`),
      element: elements[v],
    },
  }));
  (csUtils.jumpToSlice as jest.Mock).mockImplementation(
    (element: { v: string }, o: { imageIndex: number }) => {
      at[element.v] = o.imageIndex;
    }
  );
  return at;
}

describe.each([
  ['the all-in-one sync', createAllInOneScrollSynchronizer],
  ['the scroll sync', createScrollSyncSynchronizer],
])('%s and an image put back by code', (name, create) => {
  const id = name.replace(/\W/g, '');
  const now = { viewportId: `${id}-now` };
  const prior = { viewportId: `${id}-prior` };

  it("a reader's scroll of the prior moves today's pane (the round trip is not exact: 3 becomes 2)", () => {
    const at = panes(id);
    (create('x') as unknown as Sync)(null, prior, now);
    expect(at[now.viewportId]).toBe(2);
  });

  it("the prior put back leaves today's pane where it was put", () => {
    const at = panes(id);
    placedByCode(prior.viewportId, `${prior.viewportId}:1`);
    const sync = create('x') as unknown as Sync;
    sync(null, prior, now);
    expect(at[now.viewportId]).toBe(3);
    // the reader scrolls it on: followed again
    at[prior.viewportId] = 12;
    sync(null, prior, now);
    expect(at[now.viewportId]).toBe(26);
  });
});

it('holds for that image in that viewport, and for a short while', () => {
  jest.useFakeTimers();
  placedByCode('p', 'axial:7');
  const asked = [
    ['p', 'axial:7'],
    ['p', 'axial:8'],
    ['q', 'axial:7'],
  ];
  expect(asked.map(([pane, image]) => isPlacedByCode(pane, image))).toEqual([true, false, false]);
  jest.advanceTimersByTime(3001);
  expect(isPlacedByCode('p', 'axial:7')).toBe(false);
  jest.useRealTimers();
});

it('is not the image of that number in the next series the viewport has', () => {
  placedByCode('p', 'axial:7');
  expect(isPlacedByCode('p', 'coronal:7')).toBe(false);
  // (nor where the stack does not say which image it was)
  placedByCode('r', undefined);
  expect(isPlacedByCode('r', undefined)).toBe(false);
});
