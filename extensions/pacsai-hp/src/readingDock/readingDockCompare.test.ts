/**
 * Rev 11 milestone 19, PR 1 (F108): "Compare this finding" through the dock, from the press to Return, with a fake
 * report and a fake viewer. Everything here is invented.
 */
import {
  IMAGES_BOTTOM_VAR,
  LINK_ONCE_UP_LINE,
  NOT_IN_REPORT_LINE,
  NOTHING_TO_COMPARE_LINE,
  createReadingDock,
  isErrorPath,
  isReadingPath,
  type ReadingDock,
} from './readingDock';
import { COMPARE_STRIP_PX } from './compareStrip';
import { STRIP_HEIGHT_PX } from './readingStrip';
import type { PairShown } from './compareModel';
import type { IslandLoadResult } from './islandLoader';

const A = '1.2.840.1.1';
const B = '1.2.840.1.9';
const P = '1.2.840.1.2';
const P2 = '1.2.840.1.3';
type Opts = Record<string, (...args: unknown[]) => unknown>;

const image = (study: string, n: number) => ({
  studyInstanceUid: study,
  seriesInstanceUid: `${study}.4`,
  sopInstanceUid: `${study}.4.${n}`,
  frame: 1,
  seriesNumber: 4,
  instanceNumber: n,
});
const asked = (
  id: string,
  over: Record<string, unknown> = {},
  prior: Record<string, unknown> = {}
) => ({
  id,
  studyInstanceUid: A,
  today: {
    section: 'LIVER',
    note: null,
    words: 'A probe cyst, 2.1 cm.',
    quoted: false,
    sizes: [[14, 20]],
    image: null,
  },
  prior: {
    studyInstanceUid: P,
    date: 'Jun 12, 2025',
    exam: 'CT PROBE',
    section: 'LIVER',
    note: 'closest words in its final report',
    words: 'A 1.8 cm probe cyst.',
    quoted: true,
    sizes: [[2, 8]],
    image: null,
    report: true,
    ...prior,
  },
  others: [{ studyInstanceUid: P2, date: 'Feb 20, 2024', exam: 'CT OLDER' }],
  ...over,
});
const ct = { modality: 'CT', side: null, plane: 'axial', kind: 'soft', thickness: 3, images: 60 };
const UP: PairShown = { state: 'up', exact: false, today: ct, prior: ct, reach: 'same' };

interface Ask {
  finding: () => unknown;
  onScreen: () => unknown;
  named: () => unknown;
  priorStudy: string;
}
interface Turn {
  wanted: () => boolean;
  free: () => boolean;
  onHang: () => boolean;
}

const flush = async () => {
  for (let i = 0; i < 12; i++) {
    await Promise.resolve();
  }
};

let dock: ReadingDock | null = null;
beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1080 });
  window.history.replaceState(null, '', `/viewer/viewer/radcopilot?StudyInstanceUIDs=${A}`);
});
afterEach(async () => {
  await dock?.destroy();
  jest.runOnlyPendingTimers();
  dock = null;
  jest.useRealTimers();
});

async function mounted({ report = true, links = false } = {}) {
  let options = {} as Opts;
  const handle = {
    api: 'pacsai.reportIsland',
    version: 1,
    setCase: jest.fn(() => ({ ok: true, generation: 2, sameCase: false })),
    setVisibility: jest.fn(),
    setFocus: jest.fn(() => true),
    settle: jest.fn(async () => ({ studyInstanceUid: A, generation: 1, state: 'reportable' })),
    unmount: jest.fn(),
    holdPlace: jest.fn(() => true),
    returnToPlace: jest.fn(() => null),
    commands: jest.fn(() => [
      { id: 'compare', label: 'Compare', by: 'viewer', keys: ['alt+c'], spoken: true },
      { id: 'link', label: 'Link', by: 'viewer', keys: ['alt+l'], spoken: true },
    ]),
    ...(report
      ? {
          compareFinding: jest.fn((_prior?: string) => true),
          setComparing: jest.fn((_id: string | null) => true),
          openComparedReport: jest.fn(() => true),
        }
      : {}),
  };
  // the images: what is on them, and the pair
  const at = {
    grid: 'as the reader has it',
    pair: false,
    strayed: false,
    answer: UP as PairShown,
    slice: 30,
    /** A tool in use; whether the pair went over a pair's own panes. */
    busy: false,
    over: [] as boolean[],
    /** How the two panes roll, and what the dock hears that by. */
    link: 'linked' as 'linked' | 'apart' | null,
    linkChanged: () => undefined as void,
  };
  const viewerPlace = {
    capture: jest.fn(() => ({ grid: at.grid })),
    restore: jest.fn(async (held: { grid: string }) => {
      Object.assign(at, { grid: held.grid, pair: held.grid === 'the pair' });
      return { missing: [] as string[] };
    }),
    forget: jest.fn(),
    series: () => [],
    selection: jest.fn(() => ({ image: image(A, at.slice) })),
    line: () => null,
    seeLines: () => undefined,
    findImage: () => null,
    openImage: jest.fn(async () => {
      at.grid = 'an image open';
      return 'shown';
    }),
  };
  const comparePair = {
    show: jest.fn(async (_ask: Ask, turn: Turn) => {
      if (at.answer.state === 'up') {
        at.over.push(turn.onHang());
        Object.assign(at, { grid: 'the pair', pair: true });
      }
      return at.answer;
    }),
    onScreen: jest.fn(() => at.pair),
    strayed: jest.fn((_exams: readonly string[]) => at.strayed),
    toNamed: jest.fn((_image: unknown): PairShown | null => ({ ...UP, exact: true })),
  };
  const paneLinks = {
    offer: jest.fn(),
    now: () => at.link,
    watch: (told: () => void) => {
      at.linkChanged = told;
      return () => undefined;
    },
    ask: jest.fn((ask: string) => (ask === 'link' ? ('linked' as const) : ('apart' as const))),
  };
  const comparedPrior = jest.fn();
  const compareEnded = jest.fn();
  const letGoOfTool = jest.fn();
  dock = createReadingDock({
    win: window,
    load: async () =>
      ({
        ok: true,
        build: 'test',
        measurementUse: true,
        ...(links ? { linkedScroll: true } : {}),
        module: {
          ISLAND_API: 'pacsai.reportIsland',
          ISLAND_API_VERSION: 1,
          mountReportEditor: (_el: HTMLElement, o: Opts) => {
            options = o;
            return handle;
          },
        } as never,
      }) as IslandLoadResult,
    isReadingPath,
    isErrorPath,
    viewerPlace: viewerPlace as never,
    comparePair: comparePair as never,
    paneLinks,
    comparedPrior,
    compareEnded,
    toolBusy: () => at.busy,
    letGoOfTool,
  });
  dock.enter(A);
  await flush();
  options.onReady({ studyInstanceUid: A, generation: 1, state: 'reportable' });
  options.onDictation({ started: true, busy: false, available: true, pending: 0 });
  const compare = async (value: unknown) => {
    const taken = options.onCompare(value);
    await flush();
    return taken;
  };
  return {
    d: dock,
    handle,
    options,
    at,
    viewerPlace,
    comparePair,
    paneLinks,
    comparedPrior,
    compareEnded,
    letGoOfTool,
    compare,
  };
}
const stripEl = () => document.querySelector('[data-pacsai-compare]') as HTMLElement;
const press = (name: string) =>
  (document.querySelector(`[data-pacsai-compare-${name}]`) as HTMLButtonElement).click();
const said = () => stripEl().textContent;
const bottom = () => document.documentElement.style.getPropertyValue(IMAGES_BOTTOM_VAR);
const key = (code: string, over: Partial<KeyboardEventInit> = {}) =>
  window.dispatchEvent(
    new KeyboardEvent('keydown', { code, altKey: true, bubbles: true, ...over })
  );

describe('a finding compared', () => {
  it('and the images linked, in one breath: said to be next, the page it leaves let be; the key is of that page', async () => {
    const f = await mounted({ links: true });
    expect(f.options.onCompare(asked('c1'))).toBe(true);
    expect(f.options.onLinkRequest('toggle')).toBe(true);
    expect(f.paneLinks.ask).not.toHaveBeenCalled();
    expect(f.d.getSnapshot().place.line).toBe(LINK_ONCE_UP_LINE);
    key('KeyL');
    expect(f.paneLinks.ask.mock.calls).toEqual([['toggle']]);
    await flush();
    f.options.onLinkRequest('link');
    expect(f.paneLinks.ask).toHaveBeenLastCalledWith('link');
  });
  it('says to press “Link here” only while there is one: the panes’ marks change that, and no more', async () => {
    const f = await mounted({ links: true });
    f.at.answer = { ...UP, links: true };
    const now = (link: 'linked' | 'apart' | null) => {
      f.at.link = link;
      f.at.linkChanged();
      return said();
    };
    f.at.link = 'apart';
    await f.compare(asked('c1'));
    expect(said()).toContain('at about the same level. Roll the prior to line it up, then press');
    // the reader has scrolled the prior's words to the sentence
    const column = document.querySelector('[data-pacsai-compare-prior]') as HTMLElement;
    column.scrollTop = 140;
    // (null: one of the two made large, there is no mark)
    for (const link of ['linked', null] as const) {
      expect(now(link)).toContain('Opened at about the same level.');
      expect(said()).not.toMatch(/Roll the prior|Link here/);
      expect(now('apart')).toContain('then press Link here.');
    }
    const place = document.querySelector('[data-pacsai-compare-place]') as HTMLElement;
    expect(place.title).toBe(place.textContent);
    expect(document.querySelector('[data-pacsai-compare-prior]')).toBe(column);
    expect(column.scrollTop).toBe(140);
    press('return');
    await flush();
    now('linked');
    expect(stripEl().style.display).toBe('none');
  });
  it('shows both reports’ words at once, under the images, and the pair as soon as it is up', async () => {
    const f = await mounted();
    expect(stripEl().style.display).toBe('none');
    expect(f.options.onCompare(asked('c1'))).toBe(true);
    expect(stripEl().style.display).toBe('flex');
    expect(bottom()).toBe(`${COMPARE_STRIP_PX}px`);
    expect(said()).toContain('Opening that exam…');
    await flush();
    expect(said()).toContain('TODAY · LIVER');
    expect(said()).toContain('JUN 12, 2025 · LIVER · closest words in its final report');
    expect(said()).toContain('“A 1.8 cm probe cyst.”');
    expect(said()).toContain('Opened at about the same level.');
    const sizes = [...document.querySelectorAll('[data-pacsai-compare-size]')].map(
      e => e.textContent
    );
    expect(sizes).toEqual(['2.1 cm', '1.8 cm']);
    expect(f.d.getSnapshot().compare).toMatchObject({ on: true, state: 'up', asks: 1, returns: 0 });
  });

  it('asks the viewer for the finding’s own image, else the one on screen, and the prior’s named one, as they are then', async () => {
    const f = await mounted();
    f.comparePair.show.mockImplementation(() => new Promise(() => undefined));
    const own = asked('c1');
    await f.compare({ ...own, today: { ...own.today, image: image(A, 7) } });
    const ask = f.comparePair.show.mock.calls[0][0];
    const now = () => [ask.priorStudy, ask.finding(), ask.onScreen(), ask.named()];
    expect(now()).toEqual([P, image(A, 7), image(A, 30), null]);
    // its exam takes its time: the reader rolls on, and that report's words come, with the image its record names
    f.at.slice = 53;
    const read = asked('c1', {}, { image: image(P, 9) });
    await f.compare({ ...read, today: { ...read.today, image: image(A, 7) } });
    expect(now()).toEqual([P, image(A, 7), image(A, 53), image(P, 9)]);
  });

  it('waits for a tool in use, and gives a line half drawn up at Return alone', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    const { free } = f.comparePair.show.mock.calls[0][1];
    expect(free()).toBe(true);
    f.at.busy = true;
    expect(free()).toBe(false);
    expect(f.letGoOfTool).not.toHaveBeenCalled();
    press('return');
    await flush();
    expect(f.letGoOfTool).toHaveBeenCalledTimes(1);
  });

  it('is told to the report, and its prior shown as one', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    expect(f.handle.setComparing).toHaveBeenLastCalledWith('c1');
    expect(f.comparedPrior).toHaveBeenLastCalledWith(P);
    expect(f.d.comparing()).toBe(true);
    press('return');
    await flush();
    expect(f.handle.setComparing).toHaveBeenLastCalledWith(null);
    expect(f.comparedPrior).toHaveBeenLastCalledWith(null);
    expect(f.compareEnded).toHaveBeenCalledTimes(1);
    expect(f.d.comparing()).toBe(false);
  });

  it('takes the prior’s words once they have come, and the image its record names with them', async () => {
    const f = await mounted();
    const reading = {
      note: 'reading its report…',
      words: null,
      sizes: [],
      section: null,
      report: false,
    };
    await f.compare(asked('c1', {}, reading));
    expect(said()).toContain('reading its report…');
    expect(document.querySelector('[data-pacsai-compare-report]')).toBeNull();
    const looks = f.viewerPlace.capture.mock.calls.length;
    await f.compare(asked('c1', {}, { image: image(P, 9) }));
    expect(f.comparePair.show).toHaveBeenCalledTimes(1);
    expect(f.comparePair.toNamed).toHaveBeenCalledWith(image(P, 9));
    expect(said()).toContain('Opened on the image that report’s record names');
    expect(f.viewerPlace.capture).toHaveBeenCalledTimes(looks);
  });

  it('says why there is nothing to compare, in the header, and moves nothing', async () => {
    const f = await mounted();
    expect(await f.compare({ line: 'No earlier exam to compare with' })).toBe(true);
    expect(f.d.getSnapshot().place.line).toBe('No earlier exam to compare with');
    expect(stripEl().style.display).toBe('none');
    expect(await f.compare(asked('c1', { today: null }))).toBe(false);
    expect(f.comparePair.show).not.toHaveBeenCalled();
  });

  it('with no images of that exam, its words stand alone and the images stay', async () => {
    const f = await mounted();
    f.at.answer = { ...UP, state: 'none', today: null, prior: null };
    await f.compare(asked('c1'));
    expect(said()).toContain('That exam has no images here to compare.');
    expect(said()).toContain('“A 1.8 cm probe cyst.”');
    f.d.selectionChanged();
    expect(f.d.getSnapshot().compare).toMatchObject({ on: true, state: 'none' });
  });
});

describe('Return', () => {
  it('puts back the images as they were before the first of several, and forgets the panes', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    await f.compare(asked('c2'));
    expect(f.at.over).toEqual([false, true]);
    press('return');
    await flush();
    expect(f.at.grid).toBe('as the reader has it');
    expect(f.viewerPlace.forget).toHaveBeenCalledWith(['compare-today', 'compare-prior'], {
      grid: 'as the reader has it',
    });
    expect(stripEl().style.display).toBe('none');
    expect(bottom()).toBe('0px');
  });

  it('is what the report says and Alt+B does too, where nothing is held', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    void f.options.onCompareEnd();
    await flush();
    expect(f.at.grid).toBe('as the reader has it');
    await f.compare(asked('c2'));
    key('KeyB');
    await flush();
    expect(f.at.grid).toBe('as the reader has it');
    expect(f.d.getSnapshot().compare.returns).toBe(2);
  });

  it('gives the images their room back before they are put back', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    let roomThen = '';
    f.viewerPlace.restore.mockImplementation(async () => {
      roomThen = bottom();
      return { missing: [] };
    });
    press('return');
    await flush();
    expect(roomThen).toBe('0px');
  });

  it('from the report alone: the images came up beside it, and go again', async () => {
    const f = await mounted();
    f.d.setMode('report');
    await f.compare(asked('c1'));
    expect(f.d.getSnapshot().requested).toBe('both');
    press('return');
    await flush();
    expect(f.d.getSnapshot().requested).toBe('report');
  });

  it('asked for again while the images are on their way back: the first place still stands', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    let finish = () => undefined as void;
    let wanted: () => boolean = () => true;
    f.viewerPlace.restore.mockImplementation(((held: { grid: string }, still: () => boolean) => {
      wanted = still;
      return new Promise(resolve => {
        finish = () => resolve({ missing: [] });
        f.at.grid = 'half way';
      });
    }) as never);
    press('return');
    await flush();
    expect(f.d.comparing()).toBe(true); // (nothing hangs over it meanwhile)
    await f.compare(asked('c2'));
    expect(wanted()).toBe(false);
    expect(f.at.over).toEqual([false, false]); // (the panes of the first are not to stay)
    finish();
    await flush();
    f.viewerPlace.restore.mockImplementation(async (held: { grid: string }) => {
      f.at.grid = held.grid;
      return { missing: [] };
    });
    press('return');
    await flush();
    expect(f.at.grid).toBe('as the reader has it');
  });
});

describe('while that exam is on its way', () => {
  /** The pair comes up only when told to. */
  const slow = (f: Awaited<ReturnType<typeof mounted>>) => {
    const { at, comparePair } = f;
    const now = comparePair.show.getMockImplementation() as typeof comparePair.show;
    let arrive = async () => undefined as void;
    comparePair.show.mockImplementation(
      (_ask, turn) =>
        new Promise(resolve => {
          arrive = async () => {
            if (turn.wanted()) {
              at.over.push(turn.onHang());
              Object.assign(at, { grid: 'the pair', pair: true });
            }
            resolve(UP);
            await flush();
          };
        })
    );
    /** The next exam is here already. */
    const quick = () => comparePair.show.mockImplementation(now);
    return { ...f, arrive: () => arrive(), quick };
  };
  const waiting = async () => {
    const f = slow(await mounted());
    await f.compare(asked('c1'));
    return f;
  };

  it('the reader reads on: Return goes to where they were as the pair came up, not as they pressed', async () => {
    const f = await waiting();
    expect(said()).toContain('Opening that exam…');
    f.at.grid = 'rolled on';
    await f.arrive();
    expect(said()).toContain('Opened at about the same level.');
    press('return');
    await flush();
    expect(f.at.grid).toBe('rolled on');
  });

  it('Return before it has come leaves the images where they are now', async () => {
    const f = await waiting();
    f.at.grid = 'rolled on';
    press('return');
    await flush();
    expect(f.viewerPlace.restore).not.toHaveBeenCalled();
    await f.arrive();
    expect(f.at.grid).toBe('rolled on');
    expect(stripEl().style.display).toBe('none');
  });

  it('an image opened meanwhile, and the pair then: Return goes to before that image', async () => {
    const f = await waiting();
    await f.options.onOpenImage(image(A, 3));
    expect(f.at.grid).toBe('an image open');
    await f.arrive();
    press('return');
    await flush();
    expect(f.at.grid).toBe('as the reader has it');
  });

  it('asked at another finding meanwhile: the same, and the first does not come up over it', async () => {
    const f = await waiting();
    const first = f.arrive;
    f.at.grid = 'rolled on';
    await f.compare(asked('c2'));
    f.at.grid = 'rolled further';
    await first();
    await f.arrive();
    press('return');
    await flush();
    expect(f.at.grid).toBe('rolled further');
  });

  it('a place held meanwhile is the reader’s alone: Back to it ends the comparison', async () => {
    const f = await waiting();
    key('KeyH');
    await f.arrive();
    key('KeyB');
    await flush();
    expect(f.at.grid).toBe('as the reader has it');
    expect(stripEl().style.display).toBe('none');
  });

  it('another prior meanwhile, one that is here: Return goes to where they were as that came up', async () => {
    const f = await waiting();
    f.at.grid = 'rolled on';
    f.quick();
    await f.compare(asked('c2', {}, { studyInstanceUid: P2 }));
    press('return');
    await flush();
    expect(f.at.grid).toBe('rolled on');
  });
  it('and so where an image was opened before that: to before the image', async () => {
    const f = await waiting();
    await f.options.onOpenImage(image(A, 3));
    f.quick();
    await f.compare(asked('c2', {}, { studyInstanceUid: P2 }));
    press('return');
    await flush();
    expect(f.at.grid).toBe('as the reader has it');
  });

  it('compared again right after Return: the images are put back whole while it is waited for', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    let wanted: () => boolean = () => false;
    f.viewerPlace.restore.mockImplementation(((_held: unknown, still: () => boolean) => {
      wanted = still;
      return new Promise(() => undefined);
    }) as never);
    press('return');
    await flush();
    const g = slow(f);
    await g.compare(asked('c2'));
    expect(wanted()).toBe(true);
    expect(g.d.comparePrior(P2)).toBe(false); // (the panes are the reader's own again: a prior picked there is theirs)
    await g.arrive();
    expect(wanted()).toBe(false);
  });

  it('a place held while another prior is on its way over the pair: Back brings the pair, its words, and asks again', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    const g = slow(f);
    await g.compare(asked('c2', {}, { studyInstanceUid: P2, date: 'Feb 20, 2024' }));
    key('KeyH');
    press('return');
    await flush();
    expect(g.at.grid).toBe('as the reader has it');
    key('KeyB');
    await flush();
    expect(g.at.grid).toBe('the pair');
    expect(said()).toContain('FEB 20, 2024 (opening)');
    expect(g.comparePair.show).toHaveBeenCalledTimes(3);
    await g.arrive();
    expect(said()).toContain('Opened at about the same level.');
    press('return');
    await flush();
    expect(g.at.grid).toBe('as the reader has it');
  });
});

describe('what the reader does meanwhile', () => {
  it('another layout ends it, where the reader reads on; Arrange’s Cancel brings both back', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    Object.assign(f.at, { grid: 'the next page', pair: false });
    f.d.selectionChanged();
    expect(stripEl().style.display).toBe('none');
    expect(f.handle.setComparing).toHaveBeenLastCalledWith(null);
    expect(f.viewerPlace.forget).toHaveBeenCalledTimes(1);
    expect(f.compareEnded).toHaveBeenCalledTimes(1);
    Object.assign(f.at, { grid: 'the pair', pair: true });
    jest.advanceTimersByTime(500);
    f.d.selectionChanged();
    expect(stripEl().style.display).toBe('flex');
    expect(f.handle.setComparing).toHaveBeenLastCalledWith('c1');
  });

  it('after another layout, the next comparison returns to that one', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    Object.assign(f.at, { grid: 'the next page', pair: false });
    f.d.selectionChanged();
    await f.compare(asked('c2'));
    press('return');
    await flush();
    expect(f.at.grid).toBe('the next page');
  });

  it('an image opened in it has its own way back, to the comparison; its Return still goes to the first place', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    await f.options.onOpenImage(image(A, 3));
    await f.options.onReturnFromImage();
    expect(f.at.grid).toBe('the pair');
    expect(stripEl().style.display).toBe('flex');
    await f.options.onOpenImage(image(A, 3));
    press('return');
    await flush();
    expect(f.at.grid).toBe('as the reader has it');
    expect(await f.options.onReturnFromImage()).toBe(false);
  });
  it('an image open before it is open again after it, with its own way back', async () => {
    const f = await mounted();
    await f.options.onOpenImage(image(A, 3));
    await f.compare(asked('c1'));
    press('return');
    await flush();
    expect(f.at.grid).toBe('an image open');
    await f.options.onReturnFromImage();
    expect(f.at.grid).toBe('as the reader has it');
  });

  it('Hold in it and Back bring the comparison back with its words; a place held before it, none', async () => {
    const f = await mounted();
    key('KeyH');
    await f.compare(asked('c1'));
    key('KeyB');
    await flush();
    expect(f.at.grid).toBe('as the reader has it');
    expect(stripEl().style.display).toBe('none');
    await f.compare(asked('c2'));
    key('KeyH');
    press('return');
    await flush();
    key('KeyB');
    await flush();
    expect(f.at.grid).toBe('the pair');
    expect(said()).toContain('“A 1.8 cm probe cyst.”');
    expect(f.handle.setComparing).toHaveBeenLastCalledWith('c2');
    expect(f.comparePair.show).toHaveBeenCalledTimes(2); // (it is up: nothing is hung again)
    press('return');
    await flush();
    expect(f.at.grid).toBe('as the reader has it');
  });

  it('another prior on its way: the date says that the images above are not that exam’s yet', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    expect(said()).toContain('JUN 12, 2025 · LIVER');
    f.comparePair.show.mockImplementation(() => new Promise(() => undefined));
    await f.compare(asked('c2', {}, { studyInstanceUid: P2, date: 'Feb 20, 2024' }));
    expect(said()).toContain('FEB 20, 2024 (opening) · LIVER');
    // and today's pane is asked to stay where the reader has it, not on the finding's own image again
    const ask = f.comparePair.show.mock.calls[1][0];
    expect([ask.finding(), ask.onScreen()]).toEqual([null, image(A, 30)]);
  });

  it('another exam put in one of the panes: the line no longer speaks of what was opened there', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    expect(f.comparePair.strayed).toHaveBeenLastCalledWith([A, P]);
    f.at.strayed = true;
    f.d.selectionChanged();
    expect(said()).toContain('One of the two panes shows another exam now.');
    f.at.strayed = false;
    jest.advanceTimersByTime(500);
    f.d.selectionChanged();
    expect(said()).toContain('Opened at about the same level.');
  });

  it('an exam the report does not list: said so, and the reader’s layout is left alone', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    f.handle.compareFinding?.mockReturnValue(false);
    expect(f.d.comparePrior('1.2.840.1.7')).toBe(true);
    expect(f.d.getSnapshot().place.line).toBe(NOT_IN_REPORT_LINE);
  });

  it('with its words alone up, a prior picked on a pane is the layout’s, and late images do not wait', async () => {
    const f = await mounted();
    f.at.answer = { ...UP, state: 'none', today: null, prior: null };
    await f.compare(asked('c1'));
    expect(f.d.comparePrior(P2)).toBe(false);
    expect(f.d.comparing()).toBe(false);
  });

  it('a mode chosen in it stays: compared again right after Return, and back', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    f.d.setMode('images');
    f.viewerPlace.restore.mockImplementation(() => new Promise(() => undefined) as never);
    press('return');
    await flush();
    await f.compare(asked('c2'));
    press('return');
    await flush();
    expect(f.d.getSnapshot().requested).toBe('images');
  });

  it('compared again while Back is still putting the images back: its Return goes to that place', async () => {
    const f = await mounted();
    key('KeyH');
    f.at.grid = 'read on';
    f.viewerPlace.restore.mockImplementation((() => {
      f.at.grid = 'half way';
      return new Promise(() => undefined);
    }) as never);
    key('KeyB');
    await flush();
    await f.compare(asked('c1'));
    f.viewerPlace.restore.mockImplementation(async (held: { grid: string }) => {
      f.at.grid = held.grid;
      return { missing: [] };
    });
    press('return');
    await flush();
    expect(f.at.grid).toBe('as the reader has it');
  });

  it('the return from an image alone holds no late layout', async () => {
    const f = await mounted();
    await f.options.onOpenImage(image(A, 3));
    f.viewerPlace.restore.mockImplementation(() => new Promise(() => undefined) as never);
    void f.options.onReturnFromImage();
    await flush();
    expect(f.d.comparing()).toBe(false);
  });

  it('another prior is asked of the report, from the strip and from the pane’s own menu', async () => {
    const f = await mounted();
    expect(f.d.comparePrior(P2)).toBe(false);
    await f.compare(asked('c1'));
    press('priors-open');
    press('other');
    expect(f.handle.compareFinding).toHaveBeenLastCalledWith(P2);
    expect(document.querySelector('[data-pacsai-compare-priors]')).toBeNull();
    expect(f.d.comparePrior(P2)).toBe(true);
  });

  it('that exam’s report opens in the report’s reader, beside the images', async () => {
    const f = await mounted();
    f.d.setMode('images');
    await f.compare(asked('c1'));
    press('report');
    expect(f.handle.openComparedReport).toHaveBeenCalledTimes(1);
    expect(f.d.getSnapshot().requested).toBe('both');
    press('return');
    await flush();
    expect(f.d.getSnapshot().requested).toBe('images');
  });
});

describe('the key and the strip under the images', () => {
  const status = {
    studyInstanceUid: A,
    accession: 'ACC-7',
    exam: 'CT PROBE',
    linked: 'linked',
    lastPlaced: null,
    sign: 'sign',
    blocker: null,
    line: null,
    compare: 'A probe cyst.',
  };
  it('ask the report, once a press; the two strips stand one above the other', async () => {
    const f = await mounted();
    key('KeyC');
    key('KeyC', { repeat: true });
    expect(f.handle.compareFinding).toHaveBeenCalledTimes(1);
    f.d.setMode('images');
    f.options.onReportStatus(status);
    (
      document.querySelector('[data-pacsai-reading-strip-action="compare"]') as HTMLButtonElement
    ).click();
    expect(f.handle.compareFinding).toHaveBeenCalledTimes(2);
    await f.compare(asked('c1'));
    expect(stripEl().style.bottom).toBe(`${STRIP_HEIGHT_PX}px`);
    expect(bottom()).toBe(`${STRIP_HEIGHT_PX + COMPARE_STRIP_PX}px`);
    f.d.setMode('report');
    expect(stripEl().style.display).toBe('none');
  });
  it('Return names the key only while it returns: at another finding it compares that one', async () => {
    const f = await mounted();
    f.options.onReportStatus({ ...status, compare: null });
    await f.compare(asked('c1'));
    expect(document.querySelector('[data-pacsai-compare-return]')?.textContent).toBe(
      'Return Alt+C'
    );
    f.options.onReportStatus(status);
    expect(document.querySelector('[data-pacsai-compare-return]')?.textContent).toBe('Return');
  });
  it('the key is a dialog’s there: the reader may be giving it to another command', async () => {
    const f = await mounted();
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div data-pacs-island-portal-host><input></div>'
    );
    const field = document.querySelector('[data-pacs-island-portal-host] input') as HTMLElement;
    const e = new KeyboardEvent('keydown', {
      code: 'KeyC',
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    field.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(f.handle.compareFinding).not.toHaveBeenCalled();
    field.parentElement?.remove();
  });
  it('Escape closes the other priors, though the focus never left the report', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    press('priors-open');
    const e = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.body.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(document.querySelector('[data-pacsai-compare-priors]')).toBeNull();
  });
  it('say so where the report is not up to it', async () => {
    const f = await mounted();
    f.handle.compareFinding?.mockReturnValue(false);
    key('KeyC');
    expect(f.d.getSnapshot().place.line).toBe(NOTHING_TO_COMPARE_LINE);
  });
  it('a report that shipped before: the key is not taken, and nothing is asked', async () => {
    const f = await mounted({ report: false });
    f.handle.commands.mockReturnValue([]);
    const e = new KeyboardEvent('keydown', {
      code: 'KeyC',
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(f.d.getSnapshot().place.line).toBeNull();
  });
});

describe('the case ends', () => {
  it('signed: the images are put back', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    f.options.onSigned({ studyInstanceUid: A, sessionId: null });
    await flush();
    expect(f.at.grid).toBe('as the reader has it');
    expect(stripEl().style.display).toBe('none');
  });
  it('another case: nothing of it stays, and nothing is put back into the new one', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    window.history.replaceState(null, '', `/viewer/viewer/radcopilot?StudyInstanceUIDs=${B}`);
    f.d.enter(B);
    await flush();
    expect(stripEl().style.display).toBe('none');
    expect(f.comparedPrior).toHaveBeenLastCalledWith(null);
    expect(f.viewerPlace.restore).not.toHaveBeenCalled();
    expect(await f.compare(asked('c2'))).toBe(false); // (the last case's, told late)
    f.at.grid = 'the next case';
    expect(await f.compare(asked('c3', { studyInstanceUid: B }))).toBe(true);
    press('return');
    await flush();
    expect(f.at.grid).toBe('the next case');
  });
  it('the next case opens while the last one’s signature is on its way: its words are not under the new images', async () => {
    const f = await mounted();
    f.at.answer = { ...UP, state: 'none', today: null, prior: null };
    await f.compare(asked('c1'));
    f.handle.setCase.mockReturnValue({ ok: false, reason: 'submitting' } as never);
    window.history.replaceState(null, '', `/viewer/viewer/radcopilot?StudyInstanceUIDs=${B}`);
    f.d.enter(B);
    await flush();
    expect(stripEl().style.display).toBe('none');
    expect(f.comparedPrior).toHaveBeenLastCalledWith(null);
  });
  it('the words of one that is over do not bring it back: after Return, and after another one', async () => {
    const f = await mounted();
    await f.compare(asked('c1', {}, { words: null }));
    press('return');
    await flush();
    expect(await f.compare(asked('c1'))).toBe(false);
    expect(stripEl().style.display).toBe('none');
    expect(f.comparePair.show).toHaveBeenCalledTimes(1);
    await f.compare(asked('c2', {}, { words: null }));
    await f.compare(asked('c3'));
    expect(await f.compare(asked('c2'))).toBe(false);
    expect(f.handle.setComparing).toHaveBeenLastCalledWith('c3');
    // and after Back to a place held before it
    key('KeyH');
    await f.compare(asked('c4', {}, { words: null }));
    key('KeyB');
    await flush();
    expect(await f.compare(asked('c4'))).toBe(false);
  });
  it('signed with nothing compared: an image on its way still opens', async () => {
    const f = await mounted();
    let wanted: () => boolean = () => true;
    f.viewerPlace.openImage.mockImplementation(((_i: unknown, still: () => boolean) => {
      wanted = still;
      return new Promise(() => undefined);
    }) as never);
    void f.options.onOpenImage(image(A, 3));
    await flush();
    f.options.onSigned({ studyInstanceUid: A, sessionId: null });
    expect(wanted()).toBe(true);
  });
  it('another case while the pair is on its way: it does not come up over it', async () => {
    const f = await mounted();
    let wanted: () => boolean = () => true;
    f.comparePair.show.mockImplementation((_a, turn) => {
      wanted = turn.wanted;
      return new Promise(() => undefined);
    });
    f.options.onCompare(asked('c1'));
    f.d.enter(B);
    expect(wanted()).toBe(false);
  });
  it('the reader leaves: the strip goes, and its room', async () => {
    const f = await mounted();
    await f.compare(asked('c1'));
    void f.d.destroy();
    expect(stripEl()?.style.display ?? 'none').toBe('none');
    expect(bottom()).toBe('');
    expect(f.comparedPrior).toHaveBeenLastCalledWith(null);
  });
});
