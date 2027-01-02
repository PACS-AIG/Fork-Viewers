/**
 * Rev 11 milestone 19, PR 2 (F110): the mark on a linked pane: what it says, and what a press and the wheel over it do;
 * and Reset beside it.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { cut, images, type Cut } from '../sync/__fixtures__/stacks';
import { forgetLinks, offerLinks, panesChanged, setLinkHost, type Pane } from '../sync/paneLink';
import { setMetadataReader } from '../sync/stackPlaces';
import { linkOverlayItem } from './linkOverlayItem';

const PAGE = 'page-scroll-ax-0';
const today: Cut = { study: 'T', series: 'T.ax', space: 'ST', count: 60, step: 3, top: 190 };
const prior: Cut = { study: 'P', series: 'P.ax', space: 'SP', count: 20, step: 5, top: 196 };
let panes: Pane[];

beforeEach(() => {
  setMetadataReader(images.read);
  panes = [
    { viewportId: 't', ids: cut(today), index: 29 },
    { viewportId: 'p', ids: cut(prior), index: 18 },
  ];
  setLinkHost({
    panes: () => panes.map(({ viewportId }) => ({ viewportId, link: PAGE, anyPlane: false })),
    pane: id => panes.find(p => p.viewportId === id) ?? null,
    isPrior: study => study === 'P',
    isToday: study => study === 'T',
    inOnePlane: () => true,
    about: (_, to) => to.index,
    send: () => undefined,
    rest: () => undefined,
  });
  forgetLinks();
  offerLinks(true);
});
afterEach(() => act(() => offerLinks(false)));

const mark = () => screen.queryByRole('button', { name: /Link|Ends here/ });
/** (None for a reader who cannot see it.) */
const reset = () => screen.queryByRole('button', { name: 'Reset' });
const show = (element = document.createElement('div')) => {
  render(<>{linkOverlayItem.contentF({ viewportId: 'p', element })}</>);
  return element;
};

it('says how the pane is linked, and pressed changes it', async () => {
  show();
  expect(mark()?.textContent).toBe('≈ Linked');
  fireEvent.click(mark()!);
  expect(mark()?.textContent).toBe('Link here');
  expect(mark()?.title).toMatch(/^Each rolls alone\. Roll them to the same place, then press/);
  fireEvent.click(mark()!);
  expect(mark()?.textContent).toBe('Linked');
  // today rolled past the prior's last image: told of the new image, the mark looks again
  panes[0] = { ...panes[0], index: 59 };
  panes[1] = { ...panes[1], index: 19 };
  await act(async () => {
    panesChanged();
    await new Promise(done => setTimeout(done, 5));
  });
  expect(mark()?.textContent).toBe('Ends here');
});

it('says how to line them up only where they can be', () => {
  const titles = [false, true].map(placeless => {
    panes[0] = { ...panes[0], ids: cut({ ...today, placeless }) };
    const { unmount } = render(<>{linkOverlayItem.contentF({ viewportId: 'p' })}</>);
    const [text, title] = [mark()?.textContent, mark()?.title];
    unmount();
    expect(text).toBe('≈ Linked');
    return title;
  });
  expect(titles[0]).toMatch(/hold Alt and roll one to line it up: they go on together from where/);
  expect(titles[1]).toBe(
    'The two roll together, at about the same level. Press to roll each alone.'
  );
});

it('a double-click is one press: its second lines up nothing', () => {
  show();
  fireEvent.click(mark()!, { detail: 1 });
  fireEvent.click(mark()!, { detail: 2 });
  expect(mark()?.textContent).toBe('Link here');
});

describe('Reset', () => {
  it('stands beside the mark only while the two are lined up, and takes them back to “≈”', async () => {
    show();
    const seen = () => [mark()?.textContent, reset() !== null];
    expect(seen()).toEqual(['≈ Linked', false]);
    fireEvent.click(mark()!);
    expect(seen()).toEqual(['Link here', false]);
    fireEvent.click(mark()!);
    expect(seen()).toEqual(['Linked', true]);
    expect(reset()?.title).toBe(
      'Forget where you lined them up, and roll the two together at about the same level.'
    );
    panes[1] = { ...panes[1], index: 19 };
    panes[0] = { ...panes[0], index: 59 };
    await act(async () => {
      panesChanged();
      await new Promise(done => setTimeout(done, 5));
    });
    expect(seen()).toEqual(['Ends here', true]);
    fireEvent.click(reset()!);
    expect(seen()).toEqual(['≈ Linked', false]);
  });
  it('is the pointer’s a moment longer, and does nothing then: a double-click is no press on the image', () => {
    show();
    fireEvent.click(mark()!);
    fireEvent.click(mark()!);
    const button = reset()!;
    fireEvent.click(button, { detail: 1 });
    expect(button.style).toMatchObject({ opacity: '0', transition: 'all 0s 500ms, opacity 0s' });
    const above = jest.fn();
    document.body.addEventListener('dblclick', above);
    fireEvent.click(button, { detail: 2 });
    fireEvent.doubleClick(button);
    document.body.removeEventListener('dblclick', above);
    expect([mark()?.textContent, above.mock.calls.length]).toEqual(['≈ Linked', 0]);
    // lined up again, it is there at once; the second press of a double-click on the mark is none of it
    fireEvent.click(mark()!);
    fireEvent.click(mark()!);
    expect(reset()!.style).toMatchObject({ opacity: '', transition: '', visibility: '' });
    fireEvent.click(reset()!, { detail: 2 });
    expect(mark()?.textContent).toBe('Linked');
  });
  // (in a pane too narrow for both it is on a line of its own under the mark)
  it('takes up no height while it is not there: what stands below is right under the mark', () => {
    show();
    const upright = () => {
      const button = document.querySelector<HTMLElement>('[data-cy="link-reset"]')!;
      const { marginTop, maxHeight, paddingTop, paddingBottom } = button.style;
      const { borderTopWidth, borderBottomWidth } = button.style;
      return [
        marginTop,
        borderTopWidth,
        paddingTop,
        maxHeight,
        paddingBottom,
        borderBottomWidth,
      ].map(parseFloat);
    };
    const none = [0, 0, 0, 0, 0, 0];
    expect(upright()).toEqual(none);
    fireEvent.click(mark()!);
    fireEvent.click(mark()!);
    expect(upright()).toEqual([4, 1, 1, 40, 1, 1]);
    fireEvent.click(reset()!);
    expect(upright()).toEqual(none);
  });
});

it('is not there where nothing is linked, or not offered', () => {
  act(() => offerLinks(false));
  show();
  expect([mark(), reset()]).toEqual([null, null]);
  act(() => offerLinks(true));
  expect(mark()).not.toBeNull();
});

it('leaves the caret and the image beneath alone', () => {
  show();
  fireEvent.click(mark()!);
  fireEvent.click(mark()!);
  const above = jest.fn();
  document.body.addEventListener('dblclick', above);
  for (const button of [mark()!, reset()!]) {
    expect(fireEvent.mouseDown(button)).toBe(false); // prevented: the focus stays where it is
    fireEvent.doubleClick(button);
  }
  document.body.removeEventListener('dblclick', above);
  expect(above).not.toHaveBeenCalled();
});

it('hands the wheel to its pane, with Alt where it is held: the pointer is still on it after a press', () => {
  const element = show();
  fireEvent.click(mark()!);
  fireEvent.click(mark()!);
  const turns: Array<[number, boolean]> = [];
  element.addEventListener('wheel', e => turns.push([e.deltaY, e.altKey]));
  for (const button of [mark()!, reset()!]) {
    for (const [deltaY, altKey] of [
      [100, false],
      [-100, true],
    ] as const) {
      const turn = new WheelEvent('wheel', { deltaY, altKey, bubbles: true, cancelable: true });
      button.dispatchEvent(turn);
      expect(turn.defaultPrevented).toBe(true);
    }
  }
  expect(turns).toEqual([
    [100, false],
    [-100, true],
    [100, false],
    [-100, true],
  ]);
});
