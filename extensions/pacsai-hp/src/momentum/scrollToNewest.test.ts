/** Rev 11 milestone 19 (2 Jan 2027): rolled past an image that is not there yet onto one that is. */
import { StackViewport } from '@cornerstonejs/core';
import installScrollToNewest from './scrollToNewest';

jest.mock(
  '@cornerstonejs/core',
  () => ({
    // Cornerstone 2.17.2's own scroll, as far as it decides what is shown
    StackViewport: class {
      static there = new Set<number>();
      shown = 9;
      target = 9;
      debouncedTimeout?: ReturnType<typeof setTimeout>;
      setImageIdIndex(i: number) {
        this.shown = i;
      }
      scroll(delta: number, debounce = true) {
        this.target += delta;
        const { target } = this;
        if (
          (this.constructor as unknown as { there: Set<number> }).there.has(target) ||
          !debounce
        ) {
          this.setImageIdIndex(target);
        } else {
          clearTimeout(this.debouncedTimeout);
          this.debouncedTimeout = setTimeout(() => this.setImageIdIndex(target), 40);
        }
      }
    },
  }),
  { virtual: true }
);

type Stack = { shown: number; scroll: (delta: number, debounce?: boolean) => void };
const Pane = StackViewport as unknown as { new (): Stack; there: Set<number> };
const rolled = (...rolls: number[]) => {
  const pane = new Pane();
  rolls.forEach(delta => pane.scroll(delta));
  jest.advanceTimersByTime(100);
  return pane.shown;
};

it('the image it is at stays, not the one passed', () => {
  jest.useFakeTimers();
  Pane.there.add(7);
  expect(rolled(-1, -1)).toBe(8);
  installScrollToNewest();
  expect(rolled(-1, -1)).toBe(7);
  // one that is not there is still waited for, the newest of them
  expect(rolled(-1)).toBe(8);
  expect(rolled(-1, -1, -1, -1)).toBe(5);
  jest.useRealTimers();
});
