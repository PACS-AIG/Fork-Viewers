/** A flick of the wheel coasts on; whatever puts the panes elsewhere ends that (Rev 11 milestone 19: Reset of two exams). */
import { eventTarget, getEnabledElement, utilities as csUtils } from '@cornerstonejs/core';
import initMomentumScroll, { stopCoasts } from './initMomentumScroll';

jest.mock(
  '@cornerstonejs/core',
  () => ({
    Enums: {
      Events: { ELEMENT_DISABLED: 'ELEMENT_DISABLED', ELEMENT_ENABLED: 'ELEMENT_ENABLED' },
    },
    eventTarget: new EventTarget(),
    getEnabledElement: jest.fn(),
    utilities: { jumpToSlice: jest.fn() },
  }),
  { virtual: true }
);

const element = document.createElement('div');
let index = 0;
const viewport = { getCurrentImageIdIndex: () => index, getImageIds: () => Array(200).fill('') };
const tell = (type: string) =>
  eventTarget.dispatchEvent(new CustomEvent(type, { detail: { element } }));

beforeAll(() => initMomentumScroll());
beforeEach(() => {
  jest.useFakeTimers();
  index = 0;
  (getEnabledElement as jest.Mock).mockReturnValue({ viewport });
  (csUtils.jumpToSlice as jest.Mock).mockImplementation((_element, { imageIndex }) => {
    index = imageIndex;
  });
  tell('ELEMENT_ENABLED');
});
afterEach(() => {
  tell('ELEMENT_DISABLED');
  jest.useRealTimers();
});

const flick = () => {
  for (let i = 0; i < 6; i++) {
    element.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));
    jest.advanceTimersByTime(20);
  }
};

it('a flick coasts on by itself, and comes to rest', () => {
  flick();
  expect(index).toBe(0);
  jest.advanceTimersByTime(2000);
  const rest = index;
  expect(rest).toBeGreaterThan(3);
  jest.advanceTimersByTime(2000);
  expect(index).toBe(rest);
});
it.each([
  ['under way', 200],
  ['about to begin', 0],
])('ended from elsewhere, %s, it goes no further', (_what, after) => {
  flick();
  jest.advanceTimersByTime(after);
  const [there, begun] = [index, index > 0];
  stopCoasts();
  jest.advanceTimersByTime(2000);
  expect([begun, index]).toEqual([after > 0, there]);
  // and the next flick coasts as ever
  flick();
  jest.advanceTimersByTime(2000);
  expect(index).toBeGreaterThan(there + 3);
});
it('a pane that closes takes along the scroll it had still to do', () => {
  const late = jest.fn();
  const waits = { ...viewport, debouncedTimeout: setTimeout(late, 40) };
  (getEnabledElement as jest.Mock).mockReturnValue({ viewport: waits });
  tell('ELEMENT_DISABLED');
  jest.advanceTimersByTime(100);
  expect(late).not.toHaveBeenCalled();
});
