/**
 * Rev 11 milestone 19, PR 2 (F110): Alt held while a pane is rolled: the turn handed on, and how long the pane is alone.
 */
import { cut, images, type Cut } from './__fixtures__/stacks';
import { forgetLinks, offerLinks, setLinkHost } from './paneLink';
import { isRolledAlone, listenToPane, watchRollAlone } from './rollAlone';
import { setMetadataReader } from './stackPlaces';

const scan = (study: string): Cut => ({
  study,
  series: study,
  space: study,
  count: 9,
  step: 3,
  top: 9,
});
const pane = document.createElement('div');
const canvas = document.createElement('canvas');
const other = document.createElement('div');
/** What still rolls on after a flick, ended. */
const rest = jest.fn();
const turns: Array<{ deltaY: number; altKey: boolean; on: EventTarget | null }> = [];

beforeAll(() => {
  pane.append(canvas);
  document.body.append(pane, other);
  listenToPane(pane, () => 'T');
  listenToPane(other, () => 'P');
  // (as cornerstone and the coast listen: on the pane, not first)
  pane.addEventListener('wheel', e =>
    turns.push({ deltaY: e.deltaY, altKey: e.altKey, on: e.target })
  );
  watchRollAlone();
  watchRollAlone();
});
beforeEach(() => {
  turns.length = 0;
  rest.mockClear();
  setMetadataReader(images.read);
  setLinkHost({
    panes: () => ['T', 'P'].map(viewportId => ({ viewportId, link: 'page', anyPlane: false })),
    pane: id => ({ viewportId: id, ids: cut(scan(id)), index: 0 }),
    isPrior: () => false,
    isToday: study => study === 'T',
    inOnePlane: () => false,
    about: (_, to) => to.index,
    send: () => undefined,
    rest,
  });
  forgetLinks();
  offerLinks(true);
});
afterEach(() => offerLinks(false));

const turn = (altKey: boolean, deltaY = 100) => {
  const e = new WheelEvent('wheel', { altKey, deltaY, bubbles: true, cancelable: true });
  canvas.dispatchEvent(e);
  return e.defaultPrevented;
};
const key = (type: string, name: string) => {
  const e = new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true });
  document.body.dispatchEvent(e);
  return e.defaultPrevented;
};

it('the turn goes on without Alt, once, and the pane is alone', () => {
  expect(turn(true, -120)).toBe(true);
  expect(turns).toEqual([{ deltaY: -120, altKey: false, on: canvas }]);
  expect(isRolledAlone('T')).toBe(true);
  expect(isRolledAlone('P')).toBe(false);
});

it('until the reader does anything else: a turn without Alt, a press, another key; not Alt itself', () => {
  const alt = { altKey: true, deltaY: 100, bubbles: true, cancelable: true };
  const others: Array<() => unknown> = [
    () => turn(false),
    () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })),
    () => key('keydown', 'ArrowDown'),
    () => other.dispatchEvent(new WheelEvent('wheel', alt)),
  ];
  others.forEach((does, i) => {
    turn(true);
    turn(true);
    key('keydown', 'Alt');
    key('keyup', 'Alt');
    expect(isRolledAlone('T')).toBe(true);
    // a flick coasts on, alone, until then; and no further: it would take the others along
    expect(rest).toHaveBeenCalledTimes(i);
    does();
    expect(isRolledAlone('T')).toBe(false);
    expect(rest).toHaveBeenCalledTimes(i + 1);
    // (the pane rolled last is alone now: done with that, and nothing more to end)
    key('keydown', 'Escape');
    rest.mockClear();
    key('keydown', 'Escape');
    turn(false);
    expect(rest).not.toHaveBeenCalled();
    others.slice(0, i + 1).forEach(() => rest());
  });
});

it('and until it has come to rest: a coast goes on, but no pane that code moves later is of that roll', () => {
  jest.useFakeTimers();
  turn(true);
  for (let i = 0; i < 4; i++) {
    jest.advanceTimersByTime(700);
    expect(isRolledAlone('T')).toBe(true);
  }
  jest.advanceTimersByTime(1100);
  expect(isRolledAlone('T')).toBe(false);
  key('keyup', 'Alt');
  jest.useRealTimers();
});

it('letting go of Alt after a roll is no press of it; any other time it is', () => {
  expect(key('keyup', 'Alt')).toBe(false);
  turn(true);
  expect(key('keyup', 'Alt')).toBe(true);
  expect(key('keyup', 'Alt')).toBe(false);
});

it('a pane that is linked with nothing keeps its wheel as it is', () => {
  offerLinks(false);
  expect(turn(true)).toBe(false);
  expect(turns).toEqual([{ deltaY: 100, altKey: true, on: canvas }]);
  expect(isRolledAlone('T')).toBe(false);
});
