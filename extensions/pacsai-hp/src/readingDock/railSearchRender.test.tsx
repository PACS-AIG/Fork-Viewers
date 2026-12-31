/**
 * Rev 11 milestone 19, PR 3: the search box at the top of the series rail (measurement-tracking's RailSearch), and what
 * a study says where the search leaves none of its series (ui-next's StudyItem).
 */
import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';

jest.mock('@ohif/ui-next', () => {
  const { forwardRef } = jest.requireActual('react');
  return {
    Icons: { Search: () => null, Close: () => null },
    Input: forwardRef((props: object, ref: unknown) => {
      const { createElement } = jest.requireActual('react');
      return createElement('input', { ...props, ref });
    }),
  };
});
// eslint-disable-next-line import/first
import { RailSearch } from '../../../measurement-tracking/src/panels/PanelStudyBrowserTracking/RailSearch';

const onOpenFirst = jest.fn(() => true);
const giveBack = jest.fn((to: HTMLElement) => to.focus());
const Rail = () => {
  const [query, setQuery] = useState('');
  return (
    <>
      <button type="button">before</button>
      <RailSearch
        query={query}
        onQuery={setQuery}
        onOpenFirst={onOpenFirst}
        giveBack={giveBack}
      />
    </>
  );
};
const box = () => screen.getByRole('searchbox') as HTMLInputElement;
const before = () => screen.getByText('before');
const type = (value: string) => {
  act(() => before().focus());
  act(() => box().focus());
  fireEvent.change(box(), { target: { value } });
};

beforeEach(() => {
  jest.clearAllMocks();
  onOpenFirst.mockReturnValue(true);
  render(<Rail />);
});

it('Enter opens the first series left, empties the box and gives the focus back', () => {
  type('bone');
  expect(fireEvent.keyDown(box(), { key: 'Enter' })).toBe(false);
  expect(onOpenFirst).toHaveBeenCalledTimes(1);
  expect([box().value, document.activeElement]).toEqual(['', before()]);
  expect(giveBack).toHaveBeenCalledTimes(1);
});

it('with none left, or no words, Enter leaves it all as it is', () => {
  onOpenFirst.mockReturnValue(false);
  type('zebra');
  fireEvent.keyDown(box(), { key: 'Enter' });
  expect([box().value, document.activeElement]).toEqual(['zebra', box()]);
  type(' ');
  fireEvent.keyDown(box(), { key: 'Enter' });
  expect(onOpenFirst).toHaveBeenCalledTimes(1);
});

it('an input method’s own Enter and Escape are not the box’s', () => {
  type('骨');
  fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
  fireEvent.keyDown(box(), { key: 'Escape', isComposing: true });
  expect(onOpenFirst).not.toHaveBeenCalled();
  expect([box().value, document.activeElement]).toEqual(['骨', box()]);
});

it('Escape, and the cross, have the whole list again', () => {
  type('bone');
  fireEvent.keyDown(box(), { key: 'Escape' });
  expect([box().value, document.activeElement]).toEqual(['', before()]);
  expect(screen.queryByLabelText('Show all series')).toBeNull();
  type('bone');
  fireEvent.click(screen.getByLabelText('Show all series'));
  expect([box().value, document.activeElement]).toEqual(['', before()]);
  expect(onOpenFirst).not.toHaveBeenCalled();
});

it('the cross pressed once the reader has gone on elsewhere takes no focus from there', () => {
  type('bone');
  act(() => box().blur());
  fireEvent.click(screen.getByLabelText('Show all series'));
  expect(box().value).toBe('');
  expect(giveBack).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(document.body);
});

it('other keys are the box\u2019s; come to from the images, there is nothing to give the focus back to', () => {
  act(() => box().focus());
  expect(fireEvent.keyDown(box(), { key: 'c' })).toBe(true);
  fireEvent.keyDown(box(), { key: 'Escape' });
  expect(giveBack).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(document.body);
});
