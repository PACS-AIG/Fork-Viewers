/**
 * Rev 11 milestone 19, PR 2 (F110): the mark on a linked pane: what it says, and what a press and the wheel over it do.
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
    inOnePlane: () => true,
    about: (_, to) => to.index,
    send: () => undefined,
  });
  forgetLinks();
  offerLinks(true);
});
afterEach(() => act(() => offerLinks(false)));

const mark = () => screen.queryByRole('button');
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
  const titles = [18, -30].map(tilt => {
    panes[0] = { ...panes[0], ids: cut({ ...today, tilt }) };
    panes[1] = { ...panes[1], ids: cut({ ...prior, tilt: 18 }) };
    const { unmount } = render(<>{linkOverlayItem.contentF({ viewportId: 'p' })}</>);
    const [text, title] = [mark()?.textContent, mark()?.title];
    unmount();
    expect(text).toBe('≈ Linked');
    return title;
  });
  expect(titles[0]).toMatch(/hold Alt and roll one to line it up/);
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

it('is not there where nothing is linked, or not offered', () => {
  act(() => offerLinks(false));
  show();
  expect(mark()).toBeNull();
  act(() => offerLinks(true));
  expect(mark()).not.toBeNull();
});

it('leaves the caret and the image beneath alone', () => {
  show();
  const down = fireEvent.mouseDown(mark()!);
  expect(down).toBe(false); // prevented: the focus stays where it is
  const above = jest.fn();
  document.body.addEventListener('dblclick', above);
  fireEvent.doubleClick(mark()!);
  document.body.removeEventListener('dblclick', above);
});

it('hands the wheel to its pane, with Alt where it is held: the pointer is still on it after a press', () => {
  const element = show();
  const turns: Array<[number, boolean]> = [];
  element.addEventListener('wheel', e => turns.push([e.deltaY, e.altKey]));
  mark()!.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
  mark()!.dispatchEvent(
    new WheelEvent('wheel', { deltaY: -100, altKey: true, bubbles: true, cancelable: true })
  );
  expect(turns).toEqual([
    [100, false],
    [-100, true],
  ]);
});
