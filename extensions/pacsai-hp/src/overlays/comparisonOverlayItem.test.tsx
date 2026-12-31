/**
 * Rev 11 milestone 19, PR 3: End compare on the prior's pane, and Compare: what they say, and what a press is.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

const mockState = { mark: 'end' as 'end' | 'again' | null, alone: false, prior: null as unknown };
const mockListeners = new Set<() => void>();
const mockPress = jest.fn();
jest.mock('../arrange/comparison', () => ({
  comparisonMarkOf: () => mockState.mark,
  comparisonPrior: () => mockState.prior,
  isAllInOneAlone: () => mockState.alone,
  pressComparison: (id: string) => mockPress(id),
  subscribeComparison: (listener: () => void) => {
    mockListeners.add(listener);
    return () => mockListeners.delete(listener);
  },
}));
// eslint-disable-next-line import/first
import { comparisonOverlayItem } from './comparisonOverlayItem';

const button = () => screen.queryByRole('button');
const show = (element = document.createElement('div')) => {
  render(
    <div data-testid="pane">
      {comparisonOverlayItem.contentF({
        viewportId: 'p',
        element,
        formatters: { formatDate: value => `<${value}>` },
      })}
    </div>
  );
  return element;
};

beforeEach(() => {
  jest.useFakeTimers();
  Object.assign(mockState, { mark: 'end', alone: false, prior: null });
  mockPress.mockClear();
});
afterEach(() => {
  jest.runAllTimers();
  jest.useRealTimers();
});

it('says what a press does, and of which prior', () => {
  show();
  expect([button()?.textContent, button()?.title]).toEqual([
    'End compare',
    "Today's exam alone, on every page of this case. Today's images stay as they are.",
  ]);
  mockState.mark = 'again';
  mockState.prior = { uid: 'P', StudyDate: '20250612' };
  act(() => mockListeners.forEach(tell => tell()));
  expect([button()?.textContent, button()?.title]).toEqual([
    'Compare',
    "The prior of <20250612> beside today's again, on every page of this case.",
  ]);
  mockState.mark = null;
  act(() => mockListeners.forEach(tell => tell()));
  expect(button()).toBeNull();
});

it('of several priors, and of the all-in-one alone, it says no more than is so', () => {
  Object.assign(mockState, { mark: 'again', alone: true });
  show();
  expect(button()?.title).toBe("The prior beside today's again.");
});

it('a press is the button\u2019s alone: the pane under it is not made the active one, nor any tool\u2019s', () => {
  show();
  const pane = jest.fn();
  const types = ['pointerdown', 'mousedown', 'click', 'dblclick'];
  // (React hears the document's: what is stopped there does not go on to a handler above the button)
  const Above = () => (
    <div
      onPointerDown={pane}
      onMouseDown={pane}
      onClick={pane}
      onDoubleClick={pane}
    >
      {comparisonOverlayItem.contentF({ viewportId: 'q' })}
    </div>
  );
  const { container } = render(<Above />);
  const inside = container.querySelector('button') as HTMLButtonElement;
  types.forEach(type =>
    fireEvent(inside, new MouseEvent(type, { bubbles: true, cancelable: true }))
  );
  expect(pane).not.toHaveBeenCalled();
  expect(mockPress.mock.calls).toEqual([['q']]);
});

it('a double-click is one press: its second goes to nobody, and half a second later presses are as ever', () => {
  show();
  const heard = jest.fn();
  document.body.addEventListener('mousedown', heard);
  document.body.addEventListener('dblclick', heard);
  const second = () => {
    fireEvent.mouseDown(document.body, { detail: 2 });
    fireEvent.click(button() as HTMLElement, { detail: 2 });
    fireEvent.dblClick(document.body, { detail: 2 });
  };
  fireEvent.click(button() as HTMLElement, { detail: 1 });
  second();
  expect(heard).not.toHaveBeenCalled();
  expect(mockPress).toHaveBeenCalledTimes(1);
  // (a first press elsewhere meanwhile is one)
  fireEvent.mouseDown(document.body, { detail: 1 });
  expect(heard).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(600);
  second();
  expect(heard).toHaveBeenCalledTimes(3);
  document.body.removeEventListener('mousedown', heard);
  document.body.removeEventListener('dblclick', heard);
});

it('the second press of a double-click makes no other pane the active one', () => {
  show();
  const down = jest.fn();
  document.body.addEventListener('pointerdown', down);
  // (a pointer going down does not say that it is the second time)
  const at = (clientX: number, clientY: number) =>
    fireEvent(
      document.body,
      new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX, clientY })
    );
  fireEvent.click(button() as HTMLElement, { detail: 1, clientX: 300, clientY: 80 });
  at(302, 79);
  expect(down).not.toHaveBeenCalled();
  // the reader is elsewhere already
  at(420, 300);
  expect(down).toHaveBeenCalledTimes(1);
  jest.advanceTimersByTime(600);
  at(300, 80);
  expect(down).toHaveBeenCalledTimes(2);
  document.body.removeEventListener('pointerdown', down);
});

it('hands the wheel to its pane, and shows nothing without one', () => {
  const element = show();
  const rolled = jest.fn();
  element.addEventListener('wheel', rolled);
  fireEvent.wheel(button() as HTMLElement, { deltaY: 100 });
  expect(rolled).toHaveBeenCalledTimes(1);
  expect(comparisonOverlayItem.contentF({})).toBeNull();
});
