import { StackViewport } from '@cornerstonejs/core';

type Scrolls = { scroll: (this: { debouncedTimeout?: number }, ...args: unknown[]) => void };

/**
 * A stack pane shows the image it was last rolled to. (Cornerstone 2.17's StackViewport.scroll waits 40 ms for an image
 * that is not there yet, and lets that timer run on when the next roll lands on one that is: the pane then went back to
 * the image it had passed, under the number of the one it was at, and stayed there until it was rolled again.)
 */
export default function installScrollToNewest(): void {
  const stack = StackViewport.prototype as unknown as Scrolls;
  const { scroll } = stack;
  stack.scroll = function (...args) {
    clearTimeout(this.debouncedTimeout);
    scroll.apply(this, args);
  };
}
