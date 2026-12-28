import { studyRefFor } from '@ohif/core/src/utils/attempt/attemptTrace';
import {
  IMAGES_WIDTH_VAR,
  LINE_SETTLE_MS,
  createReadingDock,
  isErrorPath,
  isReadingPath,
  onParkedChange,
  type ReadingDock,
} from './readingDock';
import type { IslandLoadResult } from './islandLoader';

const A = '1.2.840.1.1';
const B = '1.2.840.1.2';

type Opts = Record<string, (arg?: unknown) => void> & { studyInstanceUid: string };

function fakeIsland({ firstAnswers = [] as Array<Record<string, unknown>> } = {}) {
  let generation = 1;
  let options: Opts | null = null;
  const answers = [...firstAnswers];
  const handle = {
    api: 'pacsai.reportIsland',
    version: 1,
    setCase: jest.fn(() => answers.shift() ?? { ok: true, generation: ++generation, sameCase: false }),
    setVisibility: jest.fn(),
    setFocus: jest.fn(() => true),
    settle: jest.fn(async () => ({ studyInstanceUid: A, generation, state: 'reportable', draft: 'saved' })),
    unmount: jest.fn(),
    toggleDictation: jest.fn(() => true),
  };
  const module = {
    ISLAND_API: 'pacsai.reportIsland',
    ISLAND_API_VERSION: 1,
    ISLAND_BUILD: 'test',
    mountReportEditor: jest.fn((_el: HTMLElement, o: Opts) => {
      options = o;
      return handle;
    }),
  };
  return {
    module,
    handle,
    options: () => options as Opts,
    gen: () => generation,
  };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

function setPath(path: string) {
  window.history.replaceState(null, '', path);
}

let dock: ReadingDock | null = null;
function makeDock(load: () => Promise<IslandLoadResult>) {
  dock = createReadingDock({ win: window, load, isReadingPath, isErrorPath });
  return dock;
}

beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1080 });
  setPath('/viewer/viewer/radcopilot?StudyInstanceUIDs=' + A);
});
afterEach(async () => {
  await dock?.destroy();
  jest.runOnlyPendingTimers();
  dock = null;
  jest.useRealTimers();
});

const column = () => document.querySelector('[data-pacsai-reading-column]') as HTMLElement | null;
const cover = () => document.querySelector('[data-pacsai-reading-cover]') as HTMLElement;

describe("the reading dock's gear menu items (18 Oct)", () => {
  function islandWithMenu() {
    const isl = fakeIsland();
    let quiet = false;
    Object.assign(isl.handle, {
      openReportSettings: jest.fn(() => true),
      quietWorkspace: jest.fn(() => quiet),
      setQuietWorkspace: jest.fn((on: boolean) => {
        quiet = on;
        return true;
      }),
    });
    return isl;
  }

  it('lists nothing before the report is up, then its settings and the quiet_workspace switch', async () => {
    const isl = islandWithMenu();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    expect(d.menuOptions()).toEqual([]);
    d.enter(A);
    await flush();
    expect(d.menuOptions().map(o => o.title)).toEqual(['Report settings', 'Quiet report layout: off']);
    d.menuOptions()[0].onClick();
    expect((isl.handle as unknown as { openReportSettings: jest.Mock }).openReportSettings).toHaveBeenCalledTimes(1);
    d.menuOptions()[1].onClick();
    expect((isl.handle as unknown as { setQuietWorkspace: jest.Mock }).setQuietWorkspace).toHaveBeenCalledWith(true);
    expect(d.menuOptions()[1].title).toBe('Quiet report layout: on');
    d.menuOptions()[1].onClick();
    expect((isl.handle as unknown as { setQuietWorkspace: jest.Mock }).setQuietWorkspace).toHaveBeenLastCalledWith(false);
  });

  it('Report settings from Images brings the report back first (its popups hide with it)', async () => {
    const isl = islandWithMenu();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    isl.options().onReady({ studyInstanceUid: A, generation: 1, state: 'reportable' });
    isl.options().onDictation({ started: true, busy: false, available: true, pending: 0 });
    expect(d.setMode('images')).toBe(true);
    expect(d.getSnapshot().mode).toBe('images');
    d.menuOptions()[0].onClick();
    expect(d.getSnapshot().mode).toBe('both');
    expect((isl.handle as unknown as { openReportSettings: jest.Mock }).openReportSettings).toHaveBeenCalledTimes(1);
  });

  it('F55 PR 2: the sound cues switch, listed only where the app allows the cues, and flipped from the menu', async () => {
    const isl = islandWithMenu();
    let allowed = false;
    let cues = false;
    Object.assign(isl.handle, {
      earcons: jest.fn(() => (allowed ? cues : null)),
      setEarcons: jest.fn((on: boolean) => {
        cues = on;
        return true;
      }),
    });
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    expect(d.menuOptions().map(o => o.title)).toEqual([
      'Report settings',
      'Quiet report layout: off',
    ]);
    allowed = true;
    expect(d.menuOptions().map(o => o.title)).toEqual([
      'Report settings',
      'Quiet report layout: off',
      'Sound cues: off',
    ]);
    d.menuOptions()[2].onClick();
    expect((isl.handle as unknown as { setEarcons: jest.Mock }).setEarcons).toHaveBeenCalledWith(
      true
    );
    expect(d.menuOptions()[2].title).toBe('Sound cues: on');
    d.menuOptions()[2].onClick();
    expect(
      (isl.handle as unknown as { setEarcons: jest.Mock }).setEarcons
    ).toHaveBeenLastCalledWith(false);
    // A switch that throws or answers something else lists nothing.
    (isl.handle as unknown as { earcons: jest.Mock }).earcons.mockImplementation(() => {
      throw new Error('gone');
    });
    expect(d.menuOptions()).toHaveLength(2);
    (isl.handle as unknown as { earcons: jest.Mock }).earcons.mockImplementation(() => 'on');
    expect(d.menuOptions()).toHaveLength(2);
  });

  it('lists nothing for an island without them (a v1 build from before), and nothing once the dock is gone', async () => {
    const isl = fakeIsland();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    expect(d.menuOptions()).toEqual([]);
    const withMenu = islandWithMenu();
    await d.destroy();
    const d2 = makeDock(async () => ({ ok: true, module: withMenu.module as never, build: 'test' }));
    d2.enter(A);
    await flush();
    expect(d2.menuOptions()).toHaveLength(2);
    await d2.destroy();
    expect(d2.menuOptions()).toEqual([]);
  });
});

describe("the reading dock's Logout with the app's sign-in (21 Oct)", () => {
  const loaded = (isl: ReturnType<typeof fakeIsland>) => async () =>
    ({ ok: true, module: isl.module as never, build: 'test' }) as IslandLoadResult;
  function appDock(isl: ReturnType<typeof fakeIsland>, extra: Record<string, unknown> = {}) {
    const log: string[] = [];
    const signOutOfApp = jest.fn(async () => {
      log.push('signOut');
      return true;
    });
    const leaveAfterSignOut = jest.fn((signedOut: boolean) => log.push(`leave:${signedOut}`));
    isl.handle.settle.mockImplementation(async () => {
      log.push('settle');
      return { studyInstanceUid: A, generation: isl.gen(), state: 'reportable', draft: 'saved' };
    });
    dock = createReadingDock({
      win: window,
      load: loaded(isl),
      isReadingPath,
      isErrorPath,
      viewerUserIsApp: () => true,
      signOutOfApp,
      leaveAfterSignOut,
      ...extra,
    });
    return { d: dock, log, signOutOfApp, leaveAfterSignOut };
  }

  it("is not taken when the viewer's user is its own, or without the app's sign-out: OHIF's /logout as before", async () => {
    const isl = fakeIsland();
    const plain = makeDock(loaded(isl));
    expect(plain.logout()).toBe(false);
    await plain.destroy();
    const own = appDock(fakeIsland(), { viewerUserIsApp: () => false });
    expect(own.d.logout()).toBe(false);
    expect(own.signOutOfApp).not.toHaveBeenCalled();
    await own.d.destroy();
    const noSignOut = appDock(fakeIsland(), { signOutOfApp: undefined });
    expect(noSignOut.d.logout()).toBe(false);
  });

  it('settles the report first (its draft saved while the session takes it), then signs out of the app, then leaves', async () => {
    const isl = fakeIsland();
    const { d, log, leaveAfterSignOut } = appDock(isl);
    d.enter(A);
    await flush();
    expect(d.logout()).toBe(true);
    await flush();
    expect(log).toEqual(['settle', 'signOut', 'leave:true']);
    expect(leaveAfterSignOut).toHaveBeenCalledWith(true);
  });

  it('a second Logout while one runs adds nothing', async () => {
    const isl = fakeIsland();
    const { d, signOutOfApp } = appDock(isl);
    d.enter(A);
    await flush();
    expect(d.logout()).toBe(true);
    expect(d.logout()).toBe(true);
    await flush();
    expect(signOutOfApp).toHaveBeenCalledTimes(1);
  });

  it("a sign-out that did not answer leaves for the app's own sign-out page", async () => {
    const isl = fakeIsland();
    const { d, leaveAfterSignOut } = appDock(isl, { signOutOfApp: jest.fn(async () => false) });
    d.enter(A);
    await flush();
    d.logout();
    await flush();
    expect(leaveAfterSignOut).toHaveBeenCalledWith(false);
  });

  it('a report that does not settle within the bound does not hold the sign-out; no report at all signs out at once', async () => {
    const isl = fakeIsland();
    const { d, log, signOutOfApp } = appDock(isl);
    d.enter(A);
    await flush();
    isl.handle.settle.mockImplementation(() => new Promise(() => {}));
    d.logout();
    await flush();
    expect(signOutOfApp).not.toHaveBeenCalled();
    jest.advanceTimersByTime(10_000);
    await flush();
    expect(log).toEqual(['signOut', 'leave:true']);
    // The leave's own settle answers again, so the dock can go.
    isl.handle.settle.mockImplementation(async () => ({
      studyInstanceUid: A,
      generation: isl.gen(),
      state: 'reportable',
      draft: 'saved',
    }));
    await d.destroy();

    const none = appDock(fakeIsland());
    expect(none.d.logout()).toBe(true);
    await flush();
    expect(none.log).toEqual(['signOut', 'leave:true']);
  });
});

describe('the reading dock', () => {
  it('mounts the island once, on the route entry, in a column outside the React root', async () => {
    const isl = fakeIsland();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    d.enter(A);
    await flush();
    expect(isl.module.mountReportEditor).toHaveBeenCalledTimes(1);
    expect(isl.options().studyInstanceUid).toBe(A);
    expect(isl.options().paneLayout).toBe(true);
    expect(column()?.parentElement).toBe(document.body);
    // The Tab order follows the screen: the divider before the report.
    const divider = document.querySelector('[data-pacsai-reading-divider]') as HTMLElement;
    expect(divider.compareDocumentPosition(column() as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('[data-pacsai-reading-island]')).toBe(
      isl.module.mountReportEditor.mock.calls[0][0]
    );
    expect(d.getSnapshot()).toMatchObject({ phase: 'mounted', covered: true, mode: 'both' });
    expect(document.documentElement.style.getPropertyValue(IMAGES_WIDTH_VAR)).toBe(`${1912 - Math.round(1912 * 0.4)}px`);
  });

  it('starts the island and the cover below the CT reading system pane, and gives its column to that pane (RS-36)', async () => {
    const isl = fakeIsland();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    expect(d.reportColumn()).toBe(column());
    const island = document.querySelector('[data-pacsai-reading-island]') as HTMLElement;
    const cover = document.querySelector('[data-pacsai-reading-cover]') as HTMLElement;
    // Without the pane, the whole column, as before.
    for (const el of [island, cover]) {
      expect([el.style.top, el.style.right, el.style.bottom, el.style.left]).toEqual(['0px', '0px', '0px', '0px']);
    }
    d.setReadingSystemInset(450.4);
    expect([island.style.top, cover.style.top]).toEqual(['450px', '450px']);
    expect([island.style.bottom, cover.style.bottom]).toEqual(['0px', '0px']);
    d.setReadingSystemInset(0);
    expect([island.style.top, cover.style.top]).toEqual(['0px', '0px']);
    d.setReadingSystemInset(Number.NaN);
    expect(island.style.top).toBe('0px');
  });

  it("holds the cover until the island is ready on the route's study", async () => {
    const isl = fakeIsland();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    expect(cover().style.display).toBe('flex');
    isl.options().onReady({ studyInstanceUid: A, generation: 1, state: 'reportable' });
    expect(d.getSnapshot().covered).toBe(false);
    expect(cover().style.display).toBe('none');
    expect(d.getSnapshot().islandCase).toEqual({ studyRef: studyRefFor(A), generation: 1, state: 'reportable' });
  });

  it('an in-document switch is setCase, covered until B is ready (a late A never uncovers it)', async () => {
    const isl = fakeIsland();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    isl.options().onReady({ studyInstanceUid: A, generation: 1, state: 'reportable' });
    setPath('/viewer/viewer/radcopilot?StudyInstanceUIDs=' + B);
    d.enter(B);
    d.routeLeft(); // the previous run's onModeExit
    jest.runOnlyPendingTimers();
    expect(isl.handle.setCase).toHaveBeenCalledWith(B, undefined);
    expect(isl.module.mountReportEditor).toHaveBeenCalledTimes(1);
    expect(isl.handle.unmount).not.toHaveBeenCalled();
    expect(d.getSnapshot().covered).toBe(true);
    isl.options().onReady({ studyInstanceUid: A, generation: 1, state: 'reportable' });
    expect(d.getSnapshot().covered).toBe(true);
    isl.options().onReady({ studyInstanceUid: B, generation: isl.gen(), state: 'reportable' });
    expect(d.getSnapshot()).toMatchObject({ covered: false, routeStudyRef: studyRefFor(B) });
  });

  it('retries a not-ready island and waits out a Submit in flight', async () => {
    const isl = fakeIsland({
      firstAnswers: [
        { ok: false, reason: 'not-ready' },
        { ok: false, reason: 'submitting' },
      ],
    });
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    d.enter(B);
    expect(isl.handle.setCase).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(200);
    expect(isl.handle.setCase).toHaveBeenCalledTimes(2);
    expect(d.getSnapshot().coverText).toBe('Finishing the signature on the previous case…');
    isl.options().onSigned({ studyInstanceUid: A, sessionId: null });
    expect(isl.handle.setCase).toHaveBeenCalledTimes(3);
    expect(d.getSnapshot().coverText).toBe('Opening the report for this study…');
  });

  it('refuses Images until the microphone state is known, then hides the report and parks nothing', async () => {
    const isl = fakeIsland();
    const parked: string[] = [];
    const off = onParkedChange(s => parked.push(s));
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    expect(d.setMode('images')).toBe(false);
    expect(d.getSnapshot()).toMatchObject({ mode: 'both', counts: { refusedImages: 1 } });
    isl.options().onDictation({ started: true, busy: false, available: true, pending: 0 });
    expect(d.setMode('images')).toBe(true);
    expect(isl.handle.setVisibility).toHaveBeenLastCalledWith(false);
    expect(column()?.getAttribute('aria-hidden')).toBe('true');
    expect(d.getSnapshot().mode).toBe('images');
    d.setMode('report');
    expect(isl.handle.setVisibility).toHaveBeenLastCalledWith(true);
    expect(isl.handle.setFocus).toHaveBeenCalled();
    expect(parked).toEqual(['parked']);
    d.setMode('both');
    expect(parked).toEqual(['parked', 'visible']);
    off();
  });

  it('a new case clears the microphone state: Images is held as Both until it comes', async () => {
    const isl = fakeIsland();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    isl.options().onDictation({ started: true, busy: false, available: true, pending: 0 });
    d.setMode('images');
    d.enter(B);
    isl.options().onDictation(null);
    expect(d.getSnapshot()).toMatchObject({ requested: 'images', mode: 'both', imagesHeld: true });
    expect(isl.handle.setVisibility).toHaveBeenLastCalledWith(true);
    isl.options().onDictation({ started: false, busy: false, available: true, pending: 0 });
    expect(d.getSnapshot()).toMatchObject({ mode: 'images', imagesHeld: false });
  });

  it('shows notices only while the report is hidden', async () => {
    const isl = fakeIsland();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    isl.options().onNotice({ level: 'error', code: 'DRAFT_NOT_SAVED' });
    expect(d.getSnapshot().notices).toEqual([]);
    isl.options().onDictation({ started: true, busy: false, available: true, pending: 0 });
    d.setMode('images');
    isl.options().onNotice({ level: 'error', code: 'DRAFT_NOT_SAVED' });
    isl.options().onAuthRequired({ reason: 'AccessTokenError' });
    isl.options().onNotice({ level: 'warning', code: 'not a code' });
    expect(d.getSnapshot().notices.map(n => n.code)).toEqual(['DRAFT_NOT_SAVED', 'AUTH_REQUIRED']);
    d.setMode('both');
    expect(d.getSnapshot().notices).toEqual([]);
  });

  it('a case switch stays; an error route keeps the report alone; leaving settles, then unmounts', async () => {
    const isl = fakeIsland();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    d.routeLeft();
    jest.runOnlyPendingTimers();
    expect(d.isGone()).toBe(false);

    setPath('/viewer/notfoundstudy');
    d.routeLeft();
    jest.runOnlyPendingTimers();
    expect(d.isGone()).toBe(false);
    expect(d.getSnapshot()).toMatchObject({ viewerShown: false, mode: 'report' });
    expect((document.querySelector('[data-pacsai-reading-images-gone]') as HTMLElement).style.display).toBe('flex');

    setPath('/viewer/viewer/');
    d.routeLeft();
    jest.runOnlyPendingTimers();
    await flush();
    expect(isl.handle.settle).toHaveBeenCalledTimes(1);
    expect(isl.handle.unmount).toHaveBeenCalledTimes(1);
    expect(d.isGone()).toBe(true);
    expect(column()).toBeNull();
    expect(document.documentElement.style.getPropertyValue(IMAGES_WIDTH_VAR)).toBe('');
  });

  it('leaving: nothing of the report on screen while it settles, its recognizer stopped first, the images not held parked', async () => {
    const isl = fakeIsland();
    let release: () => void = () => undefined;
    isl.handle.settle.mockImplementation(
      () =>
        new Promise(resolve => {
          release = () => resolve({ studyInstanceUid: A, generation: 1, state: 'reportable', draft: 'saved' });
        })
    );
    const parked: string[] = [];
    const off = onParkedChange(s => parked.push(s));
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    isl.options().onReady({ studyInstanceUid: A, generation: 1, state: 'reportable' });
    isl.options().onDictation({ started: true, busy: false, available: true, pending: 0 });
    d.setMode('report');
    expect(parked).toEqual(['parked']);
    isl.handle.setVisibility.mockClear();

    setPath('/viewer/viewer/viewer?StudyInstanceUIDs=' + A); // another mode, same document
    d.routeLeft();
    jest.runOnlyPendingTimers();
    await flush();
    // Settling: the column is still in the page (the island mounted), off the window and inert.
    expect(isl.handle.settle).toHaveBeenCalledTimes(1);
    expect(isl.handle.unmount).not.toHaveBeenCalled();
    const col = column() as HTMLElement & { inert?: boolean };
    expect(col).not.toBeNull();
    expect(parseInt(col.style.left, 10)).toBeGreaterThanOrEqual(1920);
    expect(col.inert).toBe(true);
    expect(col.getAttribute('aria-hidden')).toBe('true');
    expect((document.querySelector('[data-pacsai-reading-divider]') as HTMLElement).hidden).toBe(true);
    expect(isl.handle.setVisibility).toHaveBeenLastCalledWith(false);
    expect(isl.handle.toggleDictation).toHaveBeenCalledTimes(1);
    expect(isl.handle.toggleDictation.mock.invocationCallOrder[0]).toBeLessThan(
      isl.handle.settle.mock.invocationCallOrder[0]
    );
    expect(parked).toEqual(['parked', 'visible']);
    expect(document.documentElement.style.getPropertyValue(IMAGES_WIDTH_VAR)).toBe('');
    // A resize while it settles does not bring it back.
    window.dispatchEvent(new Event('resize'));
    expect(parseInt(col.style.left, 10)).toBeGreaterThanOrEqual(1920);

    release();
    await flush();
    expect(isl.handle.unmount).toHaveBeenCalledTimes(1);
    expect(column()).toBeNull();
    off();
  });

  it('leaving with the microphone off, or between states, toggles nothing; a settle that never ends is cut at 10 s', async () => {
    for (let i = 0; i < 2; i++) {
      const isl = fakeIsland();
      isl.handle.settle.mockImplementation(() => new Promise(() => undefined));
      const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
      d.enter(A);
      await flush();
      isl.options().onDictation(
        i === 0
          ? { started: false, busy: false, available: true, pending: 0 }
          : { started: true, busy: true, available: true, pending: 0 }
      );
      setPath('/viewer/viewer/');
      d.routeLeft();
      jest.runOnlyPendingTimers(); // the leave
      await flush();
      expect(isl.handle.toggleDictation).not.toHaveBeenCalled();
      expect(isl.handle.unmount).not.toHaveBeenCalled();
      jest.advanceTimersByTime(10_000);
      await flush();
      expect(isl.handle.unmount).toHaveBeenCalledTimes(1);
      expect(column()).toBeNull();
      setPath('/viewer/viewer/radcopilot?StudyInstanceUIDs=' + A);
    }
  });

  it("the sign-in pop-up's poll: one at a time, and it ends with the dock", async () => {
    const popup = { closed: false };
    const load = jest.fn(async () => ({ ok: false as const, failure: 'APP_SIGNED_OUT' as const }));
    dock = createReadingDock({
      win: window,
      load,
      isReadingPath,
      isErrorPath,
      openAppSignIn: () => popup as unknown as Window,
    });
    dock.enter(A);
    await flush();
    const action = document.querySelector('[data-pacsai-reading-cover-action]') as HTMLButtonElement;
    expect(action.hidden).toBe(false);
    action.click();
    action.click(); // a second click: still one poll
    expect(jest.getTimerCount()).toBe(1);
    // The pop-up closes: the dock asks again.
    popup.closed = true;
    jest.advanceTimersByTime(500);
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(jest.getTimerCount()).toBe(0);
    // Signed out still: Sign in again, then leave while the pop-up is open.
    popup.closed = false;
    action.click();
    expect(jest.getTimerCount()).toBe(1);
    await dock.destroy();
    expect(jest.getTimerCount()).toBe(0);
    popup.closed = true;
    jest.advanceTimersByTime(2000);
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(column()).toBeNull();
  });

  // 30 Oct (the acceptance, pass 2): a signed-out route never enters its mode,
  // so OHIF never calls onModeExit (routeLeft) when the reader leaves it.
  it("leaving a route whose mode never entered: the window's own route takes the dock away", async () => {
    const popup = { closed: false };
    const load = jest.fn(async () => ({ ok: false as const, failure: 'APP_SIGNED_OUT' as const }));
    dock = createReadingDock({
      win: window,
      load,
      isReadingPath,
      isErrorPath,
      openAppSignIn: () => popup as unknown as Window,
    });
    dock.enter(A);
    await flush();
    (document.querySelector('[data-pacsai-reading-cover-action]') as HTMLButtonElement).click();
    expect(jest.getTimerCount()).toBe(1);
    // The router moves to the study list; nothing calls routeLeft.
    window.history.pushState(null, '', '/viewer/viewer/');
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    jest.advanceTimersByTime(0);
    await flush();
    expect(dock.isGone()).toBe(true);
    expect(column()).toBeNull();
    expect(jest.getTimerCount()).toBe(0);
    // The pop-up closes with the session back: no report on the study list.
    popup.closed = true;
    jest.advanceTimersByTime(2000);
    await flush();
    expect(load).toHaveBeenCalledTimes(1);
    expect(column()).toBeNull();
  });

  it("the window's own route: a move that stays on radcopilot keeps the dock, an error route keeps the report", async () => {
    const load = jest.fn(async () => ({ ok: false as const, failure: 'APP_SIGNED_OUT' as const }));
    const d = makeDock(load);
    d.enter(A);
    await flush();
    // radcopilot under a data source: still the reading route.
    window.history.pushState(null, '', '/viewer/viewer/radcopilot/dicomweb?StudyInstanceUIDs=' + A);
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    jest.advanceTimersByTime(0);
    await flush();
    expect(d.isGone()).toBe(false);
    expect(column()).not.toBeNull();
    // The viewer's not-found route keeps the report, as onModeExit's routeLeft does.
    window.history.pushState(null, '', '/viewer/notfoundstudy');
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    jest.advanceTimersByTime(0);
    await flush();
    expect(d.isGone()).toBe(false);
    expect(d.getSnapshot().viewerShown).toBe(false);
    expect(column()).not.toBeNull();
    // A path the watch has already seen is not a move.
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    jest.advanceTimersByTime(0);
    await flush();
    expect(d.isGone()).toBe(false);
  });

  it('asks before the page unloads while a report is open, not after it is signed', async () => {
    const isl = fakeIsland();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    const fire = () => {
      const e = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(fire()).toBe(false); // still loading: nothing on screen to lose
    isl.options().onReady({ studyInstanceUid: A, generation: 1, state: 'reportable' });
    expect(fire()).toBe(true);
    isl.options().onSigned({ studyInstanceUid: A, sessionId: 's' });
    expect(fire()).toBe(false);
  });

  it('relays Alt+1/2/3 from inside the report; outside it leaves them to the viewer', async () => {
    const isl = fakeIsland();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    isl.options().onDictation({ started: false, busy: false, available: true, pending: 0 });
    const inside = document.createElement('input');
    document.querySelector('[data-pacsai-reading-island]')?.appendChild(inside);
    const key = new KeyboardEvent('keydown', { code: 'Digit3', key: '£', altKey: true, bubbles: true, cancelable: true });
    inside.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
    expect(d.getSnapshot().mode).toBe('report');
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    const key2 = new KeyboardEvent('keydown', { code: 'Digit1', altKey: true, bubbles: true, cancelable: true });
    outside.dispatchEvent(key2);
    expect(key2.defaultPrevented).toBe(false);
    expect(d.getSnapshot().mode).toBe('report');
    outside.remove();
  });

  it("F4 toggles the report's microphone on the whole page, once per press; other F4 chords pass", async () => {
    const isl = fakeIsland();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    isl.options().onDictation({ started: true, busy: false, available: true, pending: 0 });
    const press = (target: EventTarget, o: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent('keydown', {
        code: 'F4',
        key: 'F4',
        bubbles: true,
        cancelable: true,
        ...o,
      });
      target.dispatchEvent(e);
      return e;
    };
    // From inside the report.
    const inside = document.createElement('input');
    document.querySelector('[data-pacsai-reading-island]')?.appendChild(inside);
    const e1 = press(inside);
    expect(e1.defaultPrevented).toBe(true);
    expect(isl.handle.toggleDictation).toHaveBeenCalledTimes(1);
    // From the images (outside the report), and in Images mode too.
    d.setMode('images');
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    const e2 = press(outside);
    expect(e2.defaultPrevented).toBe(true);
    expect(isl.handle.toggleDictation).toHaveBeenCalledTimes(2);
    // Held: the repeats are taken, and toggle nothing.
    const r = press(outside, { repeat: true });
    expect(r.defaultPrevented).toBe(true);
    press(outside, { repeat: true });
    expect(isl.handle.toggleDictation).toHaveBeenCalledTimes(2);
    expect(d.getSnapshot().counts.micKeys).toBe(2);
    // Alt/Ctrl/Shift/Meta+F4 are not the microphone key.
    for (const mod of ['altKey', 'ctrlKey', 'shiftKey', 'metaKey']) {
      const e = press(outside, { [mod]: true });
      expect(e.defaultPrevented).toBe(false);
    }
    expect(isl.handle.toggleDictation).toHaveBeenCalledTimes(2);
    // Gone with the dock.
    await d.destroy();
    const callsAtLeave = isl.handle.toggleDictation.mock.calls.length;
    const e3 = press(outside);
    expect(e3.defaultPrevented).toBe(false);
    expect(isl.handle.toggleDictation).toHaveBeenCalledTimes(callsAtLeave);
    inside.remove();
    outside.remove();
  });

  it('says why there is no report when the island cannot be had, and never mounts one', async () => {
    const d = makeDock(async () => ({ ok: false, failure: 'VIEWER_HOST_OFF' }));
    d.enter(A);
    await flush();
    expect(d.getSnapshot()).toMatchObject({ phase: 'failed', failure: 'VIEWER_HOST_OFF', covered: true });
    expect(cover().textContent).toMatch(/not offered in the viewer/);
    expect(d.setMode('images')).toBe(true); // no report to dictate: the images may have the window
  });

  it('refuses a handle that is not v1, and unmounts it', async () => {
    const isl = fakeIsland();
    (isl.handle as { version: number }).version = 2;
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    expect(isl.handle.unmount).toHaveBeenCalledTimes(1);
    expect(d.getSnapshot()).toMatchObject({ phase: 'failed', failure: 'ISLAND_VERSION_MISMATCH' });
  });

  it('the divider moves the report by keys and by drag, and gives the caret back after a drag', async () => {
    const isl = fakeIsland();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    const divider = document.querySelector('[data-pacsai-reading-divider]') as HTMLElement;
    expect(divider.getAttribute('aria-valuenow')).toBe('40');
    const arrow = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true });
    divider.dispatchEvent(arrow);
    expect(arrow.defaultPrevented).toBe(true);
    expect(divider.getAttribute('aria-valuenow')).toBe('42');
    // jsdom has no PointerEvent: a MouseEvent carrying pointerId stands in.
    const pointer = (type: string, clientX: number) => {
      const e = new MouseEvent(type, { clientX, bubbles: true, cancelable: true, button: 0 });
      Object.defineProperty(e, 'pointerId', { value: 1 });
      divider.dispatchEvent(e);
    };
    pointer('pointerdown', 1000);
    pointer('pointermove', 1920 - 4 - 0.5 * 1912);
    pointer('pointerup', 1920 - 4 - 0.5 * 1912);
    expect(d.getSnapshot().reportPercent).toBe(50);
    expect(isl.handle.setFocus).toHaveBeenCalled();
  });
});

describe('the paths', () => {
  it('knows its own route and the error routes', () => {
    expect(isReadingPath('/viewer/viewer/radcopilot')).toBe(true);
    expect(isReadingPath('/viewer/viewer/radcopilot/arc-src-0')).toBe(true);
    expect(isReadingPath('/viewer/viewer/viewer')).toBe(false);
    expect(isReadingPath('/viewer/viewer/')).toBe(false);
    expect(isErrorPath('/viewer/notfoundstudy')).toBe(true);
    expect(isErrorPath('/viewer/viewer/notfoundserver')).toBe(true);
    expect(isErrorPath('/viewer/viewer/')).toBe(false);
  });
});

describe('F56: the reading layouts (29 Oct)', () => {
  type Layout = { mode: string; reportRatio: number };
  function islandWithLayouts(
    menu: { modality: string | null; ownLayout: boolean } | null = {
      modality: 'CT',
      ownLayout: false,
    }
  ) {
    const isl = fakeIsland();
    const told: Layout[] = [];
    const actions: Array<[string, Layout]> = [];
    let shown: Layout | null = null;
    Object.assign(isl.handle, {
      layoutChanged: jest.fn((l: Layout) => {
        told.push({ ...l });
        return true;
      }),
      layoutMenu: jest.fn(() => menu),
      layoutAction: jest.fn((action: string, current: Layout) => {
        actions.push([action, { ...current }]);
        // Reset shows the Saved default through onLayout, as the island does.
        if (action === 'reset' && shown) {
          isl.options().onLayout(shown, 'reader');
        }
        return true;
      }),
    });
    return { isl, told, actions, setDefault: (l: Layout) => (shown = l) };
  }
  async function up(isl: ReturnType<typeof fakeIsland>, { micKnown = true } = {}) {
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    await flush();
    isl.options().onReady({ studyInstanceUid: A, generation: 1, state: 'reportable' });
    if (micKnown) {
      isl.options().onDictation({ started: true, busy: false, available: true, pending: 0 });
    }
    return d;
  }

  it("tells the island the reader's own choices, and not the dock's or the report's", async () => {
    const { isl, told } = islandWithLayouts();
    const d = await up(isl);
    expect(d.setMode('report')).toBe(true);
    expect(told).toEqual([{ mode: 'report', reportRatio: 0.4 }]);
    d.setMode('report');
    expect(told).toHaveLength(1);
    d.setMode('both', 'system');
    expect(told).toHaveLength(1);
    // A spoken mode is the reader's; the report's own request is not.
    expect(isl.options().onModeRequest('images', 'spoken')).toBe(true);
    expect(told[1]).toEqual({ mode: 'images', reportRatio: 0.4 });
    isl.options().onModeRequest('both', 'report');
    isl.options().onModeRequest('report');
    expect(told).toHaveLength(2);
    // Report settings from Images brings the report back: not a choice.
    Object.assign(isl.handle, { openReportSettings: jest.fn(() => true) });
    d.setMode('images');
    const before = told.length;
    d.menuOptions()
      .find(o => o.title === 'Report settings')!
      .onClick();
    expect(d.getSnapshot().mode).toBe('both');
    expect(told).toHaveLength(before);
    expect(d.getSnapshot().layoutCounts.told).toBe(told.length);
  });

  it('tells the divider once a drag ends, and each key step', async () => {
    const { isl, told } = islandWithLayouts();
    await up(isl);
    const divider = document.querySelector('[data-pacsai-reading-divider]') as HTMLElement;
    divider.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })
    );
    expect(told).toEqual([{ mode: 'both', reportRatio: 0.42 }]);
    const pointer = (type: string, clientX: number) => {
      const e = new MouseEvent(type, { clientX, bubbles: true, cancelable: true, button: 0 });
      Object.defineProperty(e, 'pointerId', { value: 1 });
      divider.dispatchEvent(e);
    };
    pointer('pointerdown', 1000);
    pointer('pointermove', 1920 - 4 - 0.5 * 1912);
    pointer('pointermove', 1920 - 4 - 0.45 * 1912);
    expect(told).toHaveLength(1);
    pointer('pointerup', 1920 - 4 - 0.45 * 1912);
    expect(told).toHaveLength(2);
    expect(told[1].mode).toBe('both');
    expect(Math.round(told[1].reportRatio * 100)).toBe(45);
    // A click on the divider that moves nothing tells nothing.
    pointer('pointerdown', 1000);
    pointer('pointerup', 1000);
    expect(told).toHaveLength(2);
  });

  it("shows the island's layout without telling it back; Images waits for the microphone", async () => {
    const { isl, told } = islandWithLayouts();
    const d = await up(isl, { micKnown: false });
    expect(isl.options().onLayout({ mode: 'report', reportRatio: 0.5 })).toBe(true);
    expect(d.getSnapshot()).toMatchObject({
      requested: 'report',
      mode: 'report',
      reportPercent: 50,
    });
    expect(isl.options().onLayout({ mode: 'images', reportRatio: 0.45 })).toBe(true);
    expect(d.getSnapshot()).toMatchObject({
      requested: 'images',
      mode: 'both',
      imagesHeld: true,
      reportPercent: 45,
    });
    isl.options().onDictation({ started: true, busy: false, available: true, pending: 0 });
    expect(d.getSnapshot()).toMatchObject({
      requested: 'images',
      mode: 'images',
      imagesHeld: false,
    });
    expect(told).toEqual([]);
    expect(d.getSnapshot().layoutCounts).toEqual({ restores: 2, refusedRestores: 0, told: 0 });
    for (const bad of [
      null,
      {},
      { mode: 'wide', reportRatio: 0.4 },
      { mode: 'both', reportRatio: 1 },
      { mode: 'both', reportRatio: '0.4' },
    ]) {
      expect(isl.options().onLayout(bad)).toBe(false);
    }
    expect(d.getSnapshot()).toMatchObject({ requested: 'images', reportPercent: 45 });
    expect(d.getSnapshot().layoutCounts.refusedRestores).toBe(5);
  });

  it("keeps a drag under the reader's hand: a layout arriving mid-drag is refused", async () => {
    const { isl } = islandWithLayouts();
    const d = await up(isl);
    const divider = document.querySelector('[data-pacsai-reading-divider]') as HTMLElement;
    const e = new MouseEvent('pointerdown', {
      clientX: 1000,
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    Object.defineProperty(e, 'pointerId', { value: 1 });
    divider.dispatchEvent(e);
    expect(isl.options().onLayout({ mode: 'report', reportRatio: 0.5 })).toBe(false);
    expect(d.getSnapshot().requested).toBe('both');
  });

  // Milestone 7: F56's layout items moved from the gear menu to Arrange's
  // Workspace group (layoutMenu / layoutAction); the gear keeps none of them.
  it('offers the layout items to Arrange, not the gear, and passes the layout on screen', async () => {
    const { isl, actions, setDefault } = islandWithLayouts();
    const d = await up(isl);
    d.setMode('report');
    expect(
      d
        .menuOptions()
        .map(o => o.title)
        .filter(t => /layout/i.test(t))
    ).toEqual([]);
    expect(d.layoutMenu()).toEqual({ modality: 'CT', ownLayout: false });
    expect(d.layoutAction('save')).toBe(true);
    expect(actions[0]).toEqual(['save', { mode: 'report', reportRatio: 0.4 }]);
    expect(d.layoutAction('own-on')).toBe(true);
    expect(actions[1]).toEqual(['own-on', { mode: 'report', reportRatio: 0.4 }]);
    setDefault({ mode: 'both', reportRatio: 0.44 });
    expect(d.layoutAction('reset')).toBe(true);
    expect(actions[2][0]).toBe('reset');
    expect(d.getSnapshot()).toMatchObject({ requested: 'both', reportPercent: 44 });
  });

  it('gives the layout menu only for a modality code, and none when the island cannot remember', async () => {
    let menu: { modality: unknown; ownLayout: unknown } | null = {
      modality: 'CT',
      ownLayout: true,
    };
    const { isl } = islandWithLayouts();
    (isl.handle as unknown as { layoutMenu: jest.Mock }).layoutMenu.mockImplementation(() => menu);
    const d = await up(isl);
    expect(d.layoutMenu()).toEqual({ modality: 'CT', ownLayout: true });
    menu = { modality: null, ownLayout: false };
    expect(d.layoutMenu()).toEqual({ modality: null, ownLayout: false });
    menu = { modality: 'ct<b>', ownLayout: false };
    expect(d.layoutMenu()).toEqual({ modality: null, ownLayout: false });
    menu = { modality: 'CT', ownLayout: 'yes' };
    expect(d.layoutMenu()).toBeNull();
    expect(d.layoutAction('save')).toBe(false);
    menu = null;
    expect(d.layoutMenu()).toBeNull();
    (isl.handle as unknown as { layoutMenu: jest.Mock }).layoutMenu.mockImplementation(() => {
      throw new Error('gone');
    });
    expect(d.layoutMenu()).toBeNull();
  });

  // Milestone 7 (Arrange, N05): a previewed layout is shown, never told; Cancel
  // puts back the layout before it, Apply is the reader's choice.
  it('previews a layout without telling the island, and Cancel puts the held one back', async () => {
    const { isl, told } = islandWithLayouts();
    const d = await up(isl);
    expect(d.layoutNow()).toEqual({ mode: 'both', reportRatio: 0.4 });
    expect(d.previewLayout({ mode: 'both', reportRatio: 0.5 })).toBe(true);
    expect(d.previewLayout({ mode: 'report' })).toBe(true);
    expect(d.getSnapshot()).toMatchObject({ requested: 'report', reportPercent: 50 });
    // A case's remembered layout does not land over a preview.
    expect(isl.options().onLayout({ mode: 'images', reportRatio: 0.3 }, 'case')).toBe(false);
    d.endLayoutPreview(false);
    expect(d.getSnapshot()).toMatchObject({ requested: 'both', reportPercent: 40 });
    expect(told).toEqual([]);
  });

  it("applies a previewed layout as the reader's choice, told once", async () => {
    const { isl, told } = islandWithLayouts();
    const d = await up(isl);
    d.previewLayout({ mode: 'both', reportRatio: 0.45 });
    d.endLayoutPreview(true);
    expect(told).toEqual([{ mode: 'both', reportRatio: 0.45 }]);
    // An apply that changed nothing tells nothing.
    d.previewLayout({ mode: 'both', reportRatio: 0.45 });
    d.endLayoutPreview(true);
    expect(told).toHaveLength(1);
    expect(d.splitBoundsNow()).not.toBeNull();
  });

  it("ends a preview when the reader picks a mode in the header, keeping the reader's pick", async () => {
    const { isl, told } = islandWithLayouts();
    const d = await up(isl);
    d.previewLayout({ mode: 'both', reportRatio: 0.55 });
    expect(d.setMode('report')).toBe(true);
    d.endLayoutPreview(false);
    expect(d.getSnapshot()).toMatchObject({ requested: 'report', reportPercent: 55 });
    expect(told).toEqual([{ mode: 'report', reportRatio: 0.55 }]);
  });

  it('refuses a preview of Images while the microphone state is unknown, and bad values', async () => {
    const { isl } = islandWithLayouts();
    const d = await up(isl, { micKnown: false });
    expect(d.previewLayout({ mode: 'images' })).toBe(false);
    expect(d.previewLayout({ reportRatio: 1.5 })).toBe(false);
    expect(d.previewLayout({ mode: 'side' as never })).toBe(false);
    expect(d.getSnapshot().counts.refusedImages).toBe(1);
  });

  it("refuses the case's remembered layout once the reader chose in the case, and takes it again for the next case", async () => {
    const { isl, told } = islandWithLayouts();
    const d = await up(isl);
    expect(d.setMode('report')).toBe(true);
    expect(isl.options().onLayout({ mode: 'both', reportRatio: 0.5 }, 'case')).toBe(false);
    expect(d.getSnapshot()).toMatchObject({ requested: 'report', reportPercent: 40 });
    // The reader's own Reset is shown whatever was chosen, and is not told back.
    expect(isl.options().onLayout({ mode: 'both', reportRatio: 0.44 }, 'reader')).toBe(true);
    expect(d.getSnapshot()).toMatchObject({ requested: 'both', reportPercent: 44 });
    expect(told).toHaveLength(1);
    // The next case opens with its remembered layout again.
    setPath('/viewer/viewer/radcopilot?StudyInstanceUIDs=' + B);
    d.enter(B);
    d.routeLeft();
    jest.runOnlyPendingTimers();
    expect(isl.handle.setCase).toHaveBeenCalledWith(B, undefined);
    expect(isl.options().onLayout({ mode: 'report', reportRatio: 0.5 }, 'case')).toBe(true);
    expect(d.getSnapshot()).toMatchObject({ requested: 'report', reportPercent: 50 });
    expect(d.getSnapshot().layoutCounts.refusedRestores).toBe(1);
  });

  it('tells a choice made while the island loaded once it is up, and keeps it over the remembered one', async () => {
    const { isl, told } = islandWithLayouts();
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    expect(d.getSnapshot().phase).toBe('loading');
    expect(d.setMode('report')).toBe(true);
    expect(told).toEqual([]);
    await flush();
    expect(d.getSnapshot().phase).toBe('mounted');
    expect(told).toEqual([{ mode: 'report', reportRatio: 0.4 }]);
    expect(isl.options().onLayout({ mode: 'both', reportRatio: 0.46 }, 'case')).toBe(false);
    expect(d.getSnapshot().requested).toBe('report');
  });

  it("tells a choice again when the case is ready, if the island's tree was not up to take it", async () => {
    const { isl, told } = islandWithLayouts();
    // The island's handle answers false until its tree is up.
    let up = false;
    (isl.handle as unknown as { layoutChanged: jest.Mock }).layoutChanged.mockImplementation(
      (l: { mode: string; reportRatio: number }) => {
        if (!up) {
          return false;
        }
        told.push({ ...l });
        return true;
      }
    );
    const d = makeDock(async () => ({ ok: true, module: isl.module as never, build: 'test' }));
    d.enter(A);
    d.setMode('report');
    await flush();
    expect(told).toEqual([]);
    expect(d.getSnapshot().layoutCounts.told).toBe(0);
    up = true;
    isl.options().onReady({ studyInstanceUid: A, generation: 1, state: 'reportable' });
    expect(told).toEqual([{ mode: 'report', reportRatio: 0.4 }]);
    // Told once: a later ready tells nothing more.
    isl.options().onReady({ studyInstanceUid: A, generation: 1, state: 'reportable' });
    expect(told).toHaveLength(1);
  });

  it('an island without them (a v1 build from before) is told nothing and lists nothing', async () => {
    const isl = fakeIsland();
    const d = await up(isl);
    expect(d.setMode('report')).toBe(true);
    expect(d.getSnapshot().layoutCounts.told).toBe(0);
    expect(d.menuOptions()).toEqual([]);
  });
});

describe('F58: Hold / Back (29 Oct)', () => {
  function islandWithPlace({ report = true } = {}) {
    const isl = fakeIsland();
    const ret = { caret: 'restored', section: 'FINDINGS', placedSince: 2, waiting: 0 };
    const told: unknown[] = [];
    if (report) {
      Object.assign(isl.handle, {
        holdPlace: jest.fn(() => true),
        returnToPlace: jest.fn(() => ret),
        layoutChanged: jest.fn((l: unknown) => {
          told.push(l);
          return true;
        }),
      });
    }
    return { isl, ret, told };
  }
  function viewerPlace() {
    let series = [
      { uid: 'a', label: 'series 1' },
      { uid: 'b', label: 'series 2' },
    ];
    const view = { held: 'the grid' };
    const adapter = {
      capture: jest.fn(() => view),
      restore: jest.fn(async () => ({ missing: [] as string[] })),
      series: jest.fn(() => series),
    };
    return {
      adapter,
      view,
      arrive: (s: { uid: string; label: string }) => (series = [...series, s]),
    };
  }
  async function up(isl: ReturnType<typeof fakeIsland>, adapter: unknown) {
    dock = createReadingDock({
      win: window,
      load: async () => ({ ok: true, module: isl.module as never, build: 'test' }),
      isReadingPath,
      isErrorPath,
      viewerPlace: adapter as never,
    });
    const d = dock;
    d.enter(A);
    await flush();
    isl.options().onReady({ studyInstanceUid: A, generation: 1, state: 'reportable' });
    isl.options().onDictation({ started: true, busy: false, available: true, pending: 0 });
    return d;
  }

  it('holds the images, the report and the mode, and Back puts them back with a line', async () => {
    const { isl, told } = islandWithPlace();
    const vp = viewerPlace();
    const d = await up(isl, vp.adapter);
    expect(d.holdPlace()).toBe(true);
    expect(vp.adapter.capture).toHaveBeenCalledTimes(1);
    expect((isl.handle as unknown as { holdPlace: jest.Mock }).holdPlace).toHaveBeenCalledTimes(1);
    expect(d.getSnapshot().place).toMatchObject({ held: true, holds: 1 });
    expect(d.getSnapshot().place.line).toMatch(/^Place held: the images and the report/);
    // The reader moves on: another mode, and a series arrives.
    d.setMode('report');
    vp.arrive({ uid: 'c', label: 'series 5' });
    const toldBefore = told.length;
    await expect(d.backToPlace()).resolves.toBe(true);
    expect(d.getSnapshot()).toMatchObject({ requested: 'both', mode: 'both' });
    expect(told).toHaveLength(toldBefore);
    expect(vp.adapter.restore).toHaveBeenCalledWith(vp.view, expect.any(Function), false);
    expect(
      (isl.handle as unknown as { returnToPlace: jest.Mock }).returnToPlace
    ).toHaveBeenCalledTimes(1);
    expect(d.getSnapshot().place.line).toBe(
      'Back to your place. Since then: 1 new series (series 5), 2 sentences placed.'
    );
    expect(d.getSnapshot().place.lastBack).toEqual({
      missing: 0,
      arrived: 1,
      caret: 'restored',
      section: 'FINDINGS',
      placedSince: 2,
      waiting: 0,
    });
    // The place stays: Back again works.
    await expect(d.backToPlace()).resolves.toBe(true);
    expect(d.getSnapshot().place).toMatchObject({ held: true, backs: 2 });
  });

  it('names a series no longer available, and says nothing is held before a hold', async () => {
    const { isl } = islandWithPlace();
    const vp = viewerPlace();
    vp.adapter.restore.mockResolvedValue({ missing: ['series 3'] });
    const d = await up(isl, vp.adapter);
    await expect(d.backToPlace()).resolves.toBe(false);
    expect(d.getSnapshot().place.line).toMatch(/^Nothing held yet/);
    expect(vp.adapter.restore).not.toHaveBeenCalled();
    d.holdPlace();
    await d.backToPlace();
    expect(d.getSnapshot().place.line).toMatch(
      /Series 3 is no longer available; its viewport is left as it is\.$/
    );
  });

  it('Alt+H holds and Alt+B goes back on the whole page; a held key acts once', async () => {
    const { isl } = islandWithPlace();
    const vp = viewerPlace();
    const d = await up(isl, vp.adapter);
    const key = (code: string, repeat = false) => {
      const e = new KeyboardEvent('keydown', {
        code,
        altKey: true,
        repeat,
        bubbles: true,
        cancelable: true,
      });
      window.dispatchEvent(e);
      return e;
    };
    expect(key('KeyH').defaultPrevented).toBe(true);
    key('KeyH', true);
    expect(d.getSnapshot().place.holds).toBe(1);
    key('KeyB');
    await flush();
    expect(vp.adapter.restore).toHaveBeenCalledTimes(1);
    // Without Alt, or with another modifier, nothing.
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyH', bubbles: true }));
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'KeyH', altKey: true, ctrlKey: true, bubbles: true })
    );
    expect(d.getSnapshot().place.holds).toBe(1);
  });

  it('takes a spoken hold and back from the island', async () => {
    const { isl } = islandWithPlace();
    const vp = viewerPlace();
    const d = await up(isl, vp.adapter);
    expect(isl.options().onPlaceRequest('hold')).toBe(true);
    expect(d.getSnapshot().place.held).toBe(true);
    expect(isl.options().onPlaceRequest('back')).toBe(true);
    await flush();
    expect(vp.adapter.restore).toHaveBeenCalledTimes(1);
    expect(isl.options().onPlaceRequest('forward')).toBe(false);
  });

  it('a held place belongs to its case: another case opened clears it', async () => {
    const { isl } = islandWithPlace();
    const vp = viewerPlace();
    const d = await up(isl, vp.adapter);
    d.holdPlace();
    setPath('/viewer/viewer/radcopilot?StudyInstanceUIDs=' + B);
    d.enter(B);
    d.routeLeft();
    jest.runOnlyPendingTimers();
    expect(d.getSnapshot().place.held).toBe(false);
    await expect(d.backToPlace()).resolves.toBe(false);
    expect(vp.adapter.restore).not.toHaveBeenCalled();
  });

  it('an island without the report half (an older build) still holds the images', async () => {
    const { isl } = islandWithPlace({ report: false });
    const vp = viewerPlace();
    const d = await up(isl, vp.adapter);
    d.holdPlace();
    expect(d.getSnapshot().place.line).toBe(
      'Place held: the images. Say "back" or press Alt+B to return'
    );
    await d.backToPlace();
    expect(vp.adapter.restore).toHaveBeenCalledTimes(1);
    expect(d.getSnapshot().place.lastBack).toMatchObject({ caret: null, section: null });
  });

  it('the line goes after a while', async () => {
    const { isl } = islandWithPlace();
    const vp = viewerPlace();
    const d = await up(isl, vp.adapter);
    d.holdPlace();
    expect(d.getSnapshot().place.line).not.toBeNull();
    jest.advanceTimersByTime(12_001);
    expect(d.getSnapshot().place.line).toBeNull();
    expect(d.getSnapshot().place.held).toBe(true);
  });
});

/**
 * Rev 11 milestone 25, PR 6 (F61's selection message, F87; F05): the dock tells
 * the island what the reader is looking at (identifiers only) and the viewer's
 * own hotkeys, and reads its own keys from the report's command list.
 */
import { SELECTION_EVERY_MS } from './readingDock';

describe('milestone 25, PR 6: the selection and the keys', () => {
  type Sel = {
    studyInstanceUid: string;
    seriesInstanceUid: string | null;
    sopInstanceUid: string | null;
    measurement: string | null;
    timepoint: 'current' | 'prior';
  };
  function withPlace(
    isl: ReturnType<typeof fakeIsland>,
    start: Sel | null,
    extra: Record<string, unknown> = {}
  ) {
    const at = { current: start };
    const viewerPlace = {
      capture: () => null,
      restore: async () => ({ missing: [] }),
      series: () => [],
      selection: jest.fn(() => at.current),
    };
    dock = createReadingDock({
      win: window,
      load: async () => ({ ok: true, module: isl.module as never, build: 'test' }),
      isReadingPath,
      isErrorPath,
      viewerPlace: viewerPlace as never,
      ...extra,
    });
    return { d: dock, at, viewerPlace };
  }
  const today: Sel = {
    studyInstanceUid: A,
    seriesInstanceUid: '1.2.840.1.1.4',
    sopInstanceUid: '1.2.840.1.1.4.1',
    measurement: null,
    timepoint: 'current',
  };

  it('tells the selection once the report is up, again only when it changed, at most once a SELECTION_EVERY_MS', async () => {
    const isl = fakeIsland();
    const told: unknown[] = [];
    Object.assign(isl.handle, { setSelection: jest.fn((s: unknown) => (told.push(s), true)) });
    const { d, at, viewerPlace } = withPlace(isl, today);
    d.selectionChanged();
    // no report up yet: nothing to tell
    expect(told).toEqual([]);
    jest.advanceTimersByTime(SELECTION_EVERY_MS);
    d.enter(A);
    await flush();
    expect(told).toEqual([today]);
    expect(viewerPlace.selection).toHaveBeenLastCalledWith(A);
    d.selectionChanged();
    jest.advanceTimersByTime(SELECTION_EVERY_MS);
    expect(told).toHaveLength(1);
    // a stack scrolled: the first change at once, the last one after the window
    for (const n of [2, 3, 4]) {
      at.current = { ...today, sopInstanceUid: `1.2.840.1.1.4.${n}` };
      d.selectionChanged();
    }
    expect(told).toHaveLength(2);
    jest.advanceTimersByTime(SELECTION_EVERY_MS);
    expect(told).toHaveLength(3);
    expect((told[2] as Sel).sopInstanceUid).toBe('1.2.840.1.1.4.4');
    at.current = null;
    d.selectionChanged();
    jest.advanceTimersByTime(SELECTION_EVERY_MS);
    expect(told).toHaveLength(4);
    expect(told[3]).toBeNull();
  });

  it('with the report alone on screen no image is said to be on it, and they are again once they are back (milestone 16, PR 3)', async () => {
    const isl = fakeIsland();
    const told: Array<{ image?: unknown } | null> = [];
    Object.assign(isl.handle, { setSelection: jest.fn((s: never) => (told.push(s), true)) });
    const image = { sopInstanceUid: today.sopInstanceUid };
    const { d } = withPlace(isl, { ...today, image } as Sel);
    d.enter(A);
    await flush();
    expect(told.at(-1)?.image).toBe(image);
    expect(d.setMode('report')).toBe(true);
    jest.advanceTimersByTime(SELECTION_EVERY_MS);
    expect(told.at(-1)).toEqual({ ...today, image: null });
    d.setMode('both');
    jest.advanceTimersByTime(SELECTION_EVERY_MS);
    expect(told.at(-1)?.image).toBe(image);
  });

  it('a selection the island refused is told again at the next change; an island without setSelection is told nothing', async () => {
    const isl = fakeIsland();
    let take = false;
    const setSelection = jest.fn(() => take);
    Object.assign(isl.handle, { setSelection });
    const { d } = withPlace(isl, today);
    d.enter(A);
    await flush();
    expect(setSelection).toHaveBeenCalledTimes(1);
    take = true;
    jest.advanceTimersByTime(SELECTION_EVERY_MS);
    d.selectionChanged();
    expect(setSelection).toHaveBeenCalledTimes(2);
    await d.destroy();
    const old = fakeIsland();
    const { d: d2 } = withPlace(old, today);
    d2.enter(A);
    await flush();
    expect(() => d2.selectionChanged()).not.toThrow();
  });

  it("tells the viewer's own hotkeys at the mount", async () => {
    const isl = fakeIsland();
    const setViewerKeys = jest.fn(() => true);
    Object.assign(isl.handle, { setViewerKeys });
    const hotkeys = [
      { label: 'Zoom', keys: ['z'] },
      { label: 'Reading layout: Images', keys: ['alt+1'] },
    ];
    const { d } = withPlace(isl, today, { viewerHotkeys: () => hotkeys });
    d.enter(A);
    await flush();
    expect(setViewerKeys).toHaveBeenCalledWith(hotkeys);
  });

  it("reads its own keys from the report's list: Hold on the key the list gives it", async () => {
    const isl = fakeIsland();
    Object.assign(isl.handle, {
      commands: () => [{ id: 'hold', label: 'Hold', by: 'viewer', keys: ['alt+j'], spoken: true }],
      holdPlace: jest.fn(() => true),
    });
    const { d } = withPlace(isl, today);
    d.enter(A);
    await flush();
    const before = d.getSnapshot().place.holds;
    const listed = new KeyboardEvent('keydown', {
      code: 'KeyJ',
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(listed);
    expect(listed.defaultPrevented).toBe(true);
    expect(d.getSnapshot().place.holds).toBe(before + 1);
    const old = new KeyboardEvent('keydown', {
      code: 'KeyH',
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.body.dispatchEvent(old);
    expect(old.defaultPrevented).toBe(false);
    expect(d.getSnapshot().place.holds).toBe(before + 1);
  });
});

/**
 * Rev 11 milestone 16, PR 1 (MEAS-01, U05): the line the reader has measured, told once it
 * is finished and only while the app takes lines; an image the report asks for, and Return.
 */
describe('milestone 16, PR 1: a measured line, its image and the way back', () => {
  const line = {
    id: 'line-1',
    tool: 'Length',
    value: 45.1,
    unit: 'mm',
    spacing: 'image',
    modality: 'CT',
    image: {
      studyInstanceUid: A,
      seriesInstanceUid: `${A}.4`,
      sopInstanceUid: `${A}.4.5`,
      frame: 1,
      seriesNumber: 4,
      instanceNumber: 5,
    },
    timepoint: 'current',
  };
  function setUp({ on = true, take = true, opens = 'shown' as string } = {}) {
    const isl = fakeIsland();
    const told: unknown[] = [];
    let takes = take;
    const setMeasurement = jest.fn((l: unknown) => {
      if (takes) {
        told.push(l);
      }
      return takes;
    });
    Object.assign(isl.handle, { setMeasurement });
    const at = { line: line as unknown, busy: false, opens };
    const order: string[] = [];
    const did = <T>(what: string, answer: T): T => {
      order.push(what);
      return answer;
    };
    const viewerPlace = {
      capture: jest.fn(() => did('capture', { grid: 'before' })),
      restore: jest.fn(async () => did('restore', { missing: [] })),
      series: () => [],
      selection: () => null,
      line: jest.fn(() => at.line),
      seeLines: jest.fn(),
      findImage: jest.fn((_: string, is: (sop: string) => boolean) =>
        is(`${A}.4.5`) ? line.image : null
      ),
      openImage: jest.fn(async () => did('open', at.opens)),
    };
    dock = createReadingDock({
      win: window,
      load: async () => ({
        ok: true,
        module: isl.module as never,
        build: 'test',
        ...(on ? { measurementUse: true } : {}),
      }),
      isReadingPath,
      isErrorPath,
      viewerPlace: viewerPlace as never,
      toolBusy: () => at.busy,
    });
    return { d: dock, isl, told, at, order, viewerPlace, takeNow: (v: boolean) => (takes = v) };
  }
  const settled = () => jest.advanceTimersByTime(LINE_SETTLE_MS);
  type Asks = {
    onFindImage: (is: (sop: string) => boolean) => unknown;
    onOpenImage: (image: unknown) => Promise<string>;
    onReturnFromImage: () => Promise<boolean>;
  };
  const asks = (isl: ReturnType<typeof fakeIsland>) => isl.options() as unknown as Asks;
  const up = async (o: Parameters<typeof setUp>[0] = {}) => {
    const f = setUp(o);
    f.d.enter(A);
    await flush();
    settled();
    return f;
  };

  it('tells the line once the report is up, again only when it changed, and when it is gone', async () => {
    const f = await up();
    expect(f.told).toEqual([line]);
    f.d.lineChanged();
    settled();
    expect(f.told).toHaveLength(1);
    f.at.line = { ...line, value: 47.2 };
    f.d.lineChanged();
    settled();
    f.at.line = null;
    f.d.lineChanged();
    settled();
    expect(f.told).toEqual([line, { ...line, value: 47.2 }, null]);
  });

  it('waits until the line is finished: nothing while the tool is in use, click then click included', async () => {
    const f = await up();
    f.at.busy = true;
    f.at.line = { ...line, value: 12 };
    f.d.lineChanged();
    for (let i = 0; i < 20; i++) {
      settled();
    }
    expect(f.told).toHaveLength(1);
    f.at.line = { ...line, value: 51 };
    f.at.busy = false;
    settled();
    expect(f.told[1]).toEqual({ ...line, value: 51 });
    expect(f.told).toHaveLength(2);
  });

  it('nothing crosses with the switch off, and an older report without the call is told nothing', async () => {
    const off = await up({ on: false });
    off.d.lineChanged();
    settled();
    expect(off.viewerPlace.line).not.toHaveBeenCalled();
    expect(off.told).toEqual([]);
    expect(asks(off.isl).onOpenImage).toBeUndefined();
    expect(asks(off.isl).onFindImage).toBeUndefined();
    await off.d.destroy();
    const old = setUp();
    delete (old.isl.handle as Record<string, unknown>).setMeasurement;
    old.d.enter(A);
    await flush();
    expect(settled).not.toThrow();
  });

  it('a line the report refused is told again at the next change', async () => {
    const f = await up({ take: false });
    expect(f.told).toEqual([]);
    f.takeNow(true);
    f.d.lineChanged();
    settled();
    expect(f.told).toEqual([line]);
  });

  it('a line an older report does not take leaves it none, not the one told before', async () => {
    const f = setUp();
    const older = f.isl.handle as unknown as { setMeasurement: jest.Mock };
    older.setMeasurement.mockImplementation((l: { tool?: string } | null) => {
      const takes = !l || l.tool === 'Length';
      if (takes) {
        f.told.push(l);
      }
      return takes;
    });
    f.d.enter(A);
    await flush();
    settled();
    f.at.line = { ...line, id: 'two', tool: 'Bidirectional' };
    f.d.lineChanged();
    settled();
    expect(f.told).toEqual([line, null]);
    f.at.line = line;
    f.d.lineChanged();
    settled();
    expect(f.told).toEqual([line, null, line]);
  });

  it('what a tool laid itself is learnt at every change, at once, before the report is up too', async () => {
    const f = setUp();
    f.d.lineChanged();
    expect(f.viewerPlace.seeLines).toHaveBeenCalledTimes(1);
    f.d.enter(A);
    await flush();
    settled();
    const before = f.viewerPlace.seeLines.mock.calls.length;
    f.d.lineChanged();
    f.d.lineChanged();
    expect(f.viewerPlace.seeLines).toHaveBeenCalledTimes(before + 2);
    f.viewerPlace.seeLines.mockImplementation(() => {
      throw new Error('no measurements');
    });
    f.at.line = { ...line, value: 47.2 };
    f.d.lineChanged();
    settled();
    expect(f.told[f.told.length - 1]).toMatchObject({ value: 47.2 });
  });

  it('opens an image of the open case, keeping where the reader was once, and Return puts it back once', async () => {
    const f = await up();
    const a = asks(f.isl);
    expect(a.onFindImage(sop => sop.endsWith('.5'))).toEqual(line.image);
    expect(await a.onOpenImage(line.image)).toBe('shown');
    expect(await a.onOpenImage({ ...line.image, sopInstanceUid: `${A}.4.9` })).toBe('shown');
    expect(f.order).toEqual(['capture', 'open', 'open']);
    expect(await a.onReturnFromImage()).toBe(true);
    expect(f.viewerPlace.restore).toHaveBeenCalledWith(
      { grid: 'before' },
      expect.any(Function),
      false
    );
    expect(await a.onReturnFromImage()).toBe(false);
    expect(f.viewerPlace.restore).toHaveBeenCalledTimes(1);
  });

  it("refuses another case's image, and goes back by itself when the image is not here", async () => {
    const f = await up({ opens: 'gone' });
    const a = asks(f.isl);
    expect(await a.onOpenImage({ ...line.image, studyInstanceUid: B })).toBe('gone');
    expect(f.order).toEqual([]);
    expect(await a.onOpenImage(line.image)).toBe('gone');
    await flush();
    expect(f.order).toEqual(['capture', 'open', 'restore']);
    expect(await a.onReturnFromImage()).toBe(false);
  });

  it('from the report alone, the images come back beside it; Return shows the report alone again, unless the reader chose since', async () => {
    const f = await up();
    const a = asks(f.isl);
    // Images is refused until the report's microphone state is known
    f.isl.options().onDictation({ started: true, busy: false, available: true, pending: 0 });
    f.d.setMode('report');
    await a.onOpenImage(line.image);
    expect(f.d.layoutNow().mode).toBe('both');
    await a.onReturnFromImage();
    expect(f.d.layoutNow().mode).toBe('report');
    await a.onOpenImage(line.image);
    f.d.setMode('images');
    await a.onReturnFromImage();
    expect(f.d.layoutNow().mode).toBe('images');
  });

  it("in a window too narrow for both, the images come up in the report's place, and Return puts the panes back", async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1180 });
    const f = await up();
    const a = asks(f.isl);
    const shown = () => f.d.getSnapshot().mode;
    expect(shown()).toBe('report');
    // Images is refused until the report's microphone state is known: never opened out of sight
    expect(await a.onOpenImage(line.image)).toBe('failed');
    expect(f.viewerPlace.openImage).not.toHaveBeenCalled();
    expect(shown()).toBe('report');
    f.isl.options().onDictation({ started: true, busy: false, available: true, pending: 0 });
    expect(await a.onOpenImage(line.image)).toBe('shown');
    expect(shown()).toBe('images');
    await a.onReturnFromImage();
    expect([shown(), f.d.layoutNow().mode]).toEqual(['report', 'both']);
    // back at the report by its own mode first, then Return: the panes as they were
    await a.onOpenImage(line.image);
    f.d.setMode('report');
    await a.onReturnFromImage();
    expect([shown(), f.d.layoutNow().mode]).toEqual(['report', 'both']);
  });

  it('a case change ends the way back', async () => {
    const f = await up();
    const a = asks(f.isl);
    await a.onOpenImage(line.image);
    f.d.enter(B);
    await flush();
    expect(await a.onReturnFromImage()).toBe(false);
    expect(f.viewerPlace.restore).not.toHaveBeenCalled();
  });

  it('a Return while the image is still opening ends the opening', async () => {
    const f = await up();
    const a = asks(f.isl);
    let wanted: (() => boolean) | undefined;
    let answer: (v: string) => void = () => undefined;
    f.viewerPlace.openImage.mockImplementationOnce(((_: unknown, w: () => boolean) => {
      wanted = w;
      return new Promise<string>(r => (answer = r));
    }) as never);
    const opening = a.onOpenImage(line.image);
    await flush();
    expect(wanted!()).toBe(true);
    await a.onReturnFromImage();
    expect(wanted!()).toBe(false);
    answer('failed');
    expect(await opening).toBe('failed');
    // the opening that was ended does not go back a second time
    expect(f.viewerPlace.restore).toHaveBeenCalledTimes(1);
  });
});
