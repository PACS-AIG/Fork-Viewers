/**
 * selectPrior (the on-image prior switcher) over fake services: a pick is for
 * the case it was made on, and one that finishes after an in-document switch
 * A→B writes none of A's roles into B's registry and re-hangs nothing — the
 * relevant-priors load's defect (milestone 6, V04), through the same pinCase.
 * The real pinGeneration, role registry and re-hang (its run() is the fake's);
 * the attempt generation and the active study are the test's to move.
 */
import {
  clearComparisonRoles,
  getPriorUIDs,
  getShownRole,
  getStudyRole,
  setComparedPrior,
  setComparisonRoles,
} from './roleRegistry';

const A = '1.2.840.99.1'; // the case the pick is made on
const B = '1.2.840.99.2'; // the case after the switch
const P1 = '1.2.840.99.10'; // A's hung prior
const P2 = '1.2.840.99.11'; // the prior the reader picks on A
const PB = '1.2.840.99.20'; // B's prior, published by B's load

// The generation the fake attempt trace reports (null: no trace in this document).
const mockTrace: { generation: number | null } = { generation: 1 };
const mockStudies: Record<string, { StudyInstanceUID: string }> = Object.fromEntries(
  [A, B, P1, P2, PB].map(uid => [uid, { StudyInstanceUID: uid }])
);
const mockCreateDisplaySets = jest.fn();

jest.mock('@ohif/core', () => ({
  DicomMetadataStore: { getStudy: (uid: string) => mockStudies[uid] },
  utils: {
    attempt: {
      snapshot: () => (mockTrace.generation === null ? null : { generation: mockTrace.generation }),
    },
  },
  classes: { ImageSet: class {} },
}));
// pinGeneration (@ohif/core/src/utils/attempt/attemptTrace) is the real one.
jest.mock('@ohif/extension-default', () => ({
  requestDisplaySetCreationForStudy: (...args: unknown[]) => mockCreateDisplaySets(...args),
}));

import selectPrior, {
  configurePriorSwitching,
  loadStudySeries,
  requestPriorSwitch,
  setComparedSwitch,
  setComparisonEnded,
} from './selectPrior';
import { endCase } from './pinCase';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => {
    resolve = r;
  });
  return { promise, resolve };
}

/**
 * The viewer's services as selectPrior reads them, with the case at
 * `state.active`; the grid shows `state.shown` (display set UIDs, one per
 * viewport).
 */
function fakeViewer({ pickedMatchable = true } = {}) {
  const state = { active: A as string, shown: [`ds-${A}`, `ds-${P1}`] };
  const displaySets = [A, B, P1, PB].map(uid => ({
    displaySetInstanceUID: `ds-${uid}`,
    StudyInstanceUID: uid,
    numImageFrames: 40,
  }));
  const picked = {
    displaySetInstanceUID: `ds-${P2}`,
    StudyInstanceUID: P2,
    numImageFrames: pickedMatchable ? 40 : 0,
    unsupported: !pickedMatchable,
  };
  displaySets.push(picked as (typeof displaySets)[number]);
  const run = jest.fn();
  const show = jest.fn(({ message }: { message: string }) => `notification:${message}`);
  const hide = jest.fn();
  const services = {
    hangingProtocolService: { getState: () => ({ activeStudyUID: state.active }), run },
    displaySetService: {
      getActiveDisplaySets: () => displaySets,
      getDisplaySetByUID: (uid: string) => displaySets.find(ds => ds.displaySetInstanceUID === uid),
    },
    viewportGridService: {
      getState: () => ({ viewports: new Map(state.shown.map((_, i) => [`vp-${i}`, {}])) }),
      getDisplaySetsUIDsForViewport: (id: string) => [state.shown[Number(id.slice(3))]],
    },
    uiNotificationService: { show, hide },
  };
  const extensionManager = { getActiveDataSource: () => [{}] };
  const managers = { servicesManager: { services }, extensionManager };
  const pick = (studyInstanceUID = P2, replaceUID = P1) =>
    selectPrior({ servicesManager: { services }, extensionManager, studyInstanceUID, replaceUID });
  /** switchStudy to B: the trace opens generation 2, the mode re-hangs for B, B's grid shows. */
  const switchToB = ({ publishRolesOfB = true } = {}) => {
    mockTrace.generation = 2;
    state.active = B;
    state.shown = [`ds-${B}`];
    if (publishRolesOfB) {
      setComparisonRoles({ priors: [PB], siblings: [] });
    }
  };
  return { state, picked, run, show, hide, pick, switchToB, managers };
}

const LOADING = 'notification:Loading selected prior…';
const NOT_HUNG = expect.stringContaining('this protocol has no viewport for it');
const dropped = (where: string) =>
  expect(console.log).toHaveBeenCalledWith(
    '[pacsai-hp]',
    expect.stringContaining(`dropping the result (${where})`)
  );

beforeEach(() => {
  jest.useFakeTimers();
  mockTrace.generation = 1;
  mockCreateDisplaySets.mockReset().mockResolvedValue(undefined);
  clearComparisonRoles();
  setComparisonRoles({ priors: [P1], siblings: [] });
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('selectPrior: a pick on the case', () => {
  it('re-points the prior role and re-hangs the case with it, and clears its indicator', async () => {
    const viewer = fakeViewer();
    await viewer.pick();
    expect(getPriorUIDs()).toEqual([P2]);
    expect(viewer.run).toHaveBeenCalledTimes(1);
    expect(viewer.run.mock.calls[0][0].activeStudy).toBe(mockStudies[A]);
    expect(viewer.hide).toHaveBeenCalledWith(LOADING);
  });
});

describe('selectPrior: a pick whose comparison is ended before it has come (milestone 19, PR 3)', () => {
  const ended = { is: false, times: 0 };
  const end = () => Object.assign(ended, { is: true, times: ended.times + 1 });
  beforeEach(() => {
    Object.assign(ended, { is: false, times: 0 });
    setComparisonEnded({ times: () => ended.times, isSo: () => ended.is });
  });
  afterEach(() => setComparisonEnded(null));

  it('it is the case’s prior, the pages stay as they are, and nothing is said of its having no pane', async () => {
    const viewer = fakeViewer();
    const came = deferred<void>();
    mockCreateDisplaySets.mockImplementation(() => came.promise);
    const pick = viewer.pick();
    end();
    came.resolve();
    await pick;
    expect(getPriorUIDs()).toEqual([P2]);
    expect(viewer.run).not.toHaveBeenCalled();
    expect(viewer.hide).toHaveBeenCalledWith(LOADING);
    viewer.state.shown = [`ds-${A}`];
    jest.advanceTimersByTime(5000);
    expect(viewer.show).toHaveBeenCalledTimes(1);
    // and the switcher takes the next one
    ended.is = false;
    mockCreateDisplaySets.mockResolvedValue(undefined);
    await viewer.pick(P1, P2);
    expect(viewer.run).toHaveBeenCalledTimes(1);
  });

  it('nor where its images are still being read', async () => {
    const viewer = fakeViewer({ pickedMatchable: false });
    await viewer.pick();
    expect(viewer.run).toHaveBeenCalledTimes(1);
    end();
    Object.assign(viewer.picked, { unsupported: false, numImageFrames: 40 });
    jest.advanceTimersByTime(5000);
    expect(viewer.run).toHaveBeenCalledTimes(1);
    expect(viewer.hide).toHaveBeenCalledWith(LOADING);
  });

  it('picked with the priors off already (one dragged in), or compared again since, it goes as ever', async () => {
    const viewer = fakeViewer();
    end();
    const pick = viewer.pick();
    // (its pane is no prior's any more once another is the case's)
    ended.is = true;
    await pick;
    expect(viewer.run).toHaveBeenCalledTimes(1);
    const came = deferred<void>();
    mockCreateDisplaySets.mockImplementation(() => came.promise);
    const next = viewer.pick(P1, P2);
    end();
    ended.is = false;
    came.resolve();
    await next;
    expect(viewer.run).toHaveBeenCalledTimes(2);
  });
});

describe('selectPrior: a pick the case has moved on from', () => {
  it('writes no roles and does not re-hang when its display sets arrive after a switch to B; the next pick is taken', async () => {
    const viewer = fakeViewer();
    const createdP2 = deferred<void>();
    mockCreateDisplaySets.mockImplementation(() => createdP2.promise);
    const pickOnA = viewer.pick();
    expect(viewer.show).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Loading selected prior…' })
    );

    viewer.switchToB();
    createdP2.resolve();
    await pickOnA;

    expect(getPriorUIDs()).toEqual([PB]); // B's roles, not A's pick written over them
    expect(viewer.run).not.toHaveBeenCalled();
    expect(viewer.hide).toHaveBeenCalledWith(LOADING);
    dropped('display sets');
    jest.advanceTimersByTime(30000);
    expect(viewer.run).not.toHaveBeenCalled();

    // The pick released the switcher: a pick on B goes through.
    mockCreateDisplaySets.mockResolvedValue(undefined);
    await viewer.pick(P2, PB);
    expect(getPriorUIDs()).toEqual([P2]);
    expect(viewer.run).toHaveBeenCalledTimes(1);
    expect(viewer.run.mock.calls[0][0].activeStudy).toBe(mockStudies[B]);
  });

  it('does not write when only the generation moved (right after a switch the protocol still holds A active)', async () => {
    const viewer = fakeViewer();
    const createdP2 = deferred<void>();
    mockCreateDisplaySets.mockImplementation(() => createdP2.promise);
    const pickOnA = viewer.pick();
    mockTrace.generation = 2;
    createdP2.resolve();
    await pickOnA;
    expect(getPriorUIDs()).toEqual([P1]);
    expect(viewer.run).not.toHaveBeenCalled();
  });

  it('does not write when only the active study moved (no trace in the document)', async () => {
    mockTrace.generation = null;
    const viewer = fakeViewer();
    const createdP2 = deferred<void>();
    mockCreateDisplaySets.mockImplementation(() => createdP2.promise);
    const pickOnA = viewer.pick();
    viewer.state.active = B;
    createdP2.resolve();
    await pickOnA;
    expect(getPriorUIDs()).toEqual([P1]);
    expect(viewer.run).not.toHaveBeenCalled();
    dropped('display sets');
  });

  it('stops its re-hang poll once the case moved on, and dismisses its indicator', async () => {
    const viewer = fakeViewer({ pickedMatchable: false }); // P2's series still half-loaded shells
    await viewer.pick();
    expect(viewer.run).toHaveBeenCalledTimes(1); // the first hang, while A was the case
    expect(viewer.hide).not.toHaveBeenCalled(); // the poll holds the indicator

    viewer.switchToB();
    viewer.picked.numImageFrames = 40; // P2 would now be matchable …
    viewer.picked.unsupported = false;
    jest.advanceTimersByTime(750);
    expect(viewer.run).toHaveBeenCalledTimes(1); // … but A is not the case any more
    expect(getPriorUIDs()).toEqual([PB]);
    expect(viewer.hide).toHaveBeenCalledWith(LOADING);
    dropped('re-hang poll');
    jest.advanceTimersByTime(30000);
    expect(viewer.run).toHaveBeenCalledTimes(1);
    expect(viewer.show).not.toHaveBeenCalledWith(expect.objectContaining({ message: NOT_HUNG }));
  });

  it('does not judge B’s grid for A’s pick: no “no viewport for it” notice after a switch', async () => {
    const viewer = fakeViewer();
    await viewer.pick(); // hung on A; the check is due 1.5 s later
    viewer.switchToB({ publishRolesOfB: false }); // B's load still in flight: P2 still the prior
    jest.advanceTimersByTime(1500);
    expect(viewer.show).not.toHaveBeenCalledWith(expect.objectContaining({ message: NOT_HUNG }));
  });

  it('still says so on the case itself when the pick hangs nowhere', async () => {
    const viewer = fakeViewer();
    await viewer.pick();
    viewer.state.shown = [`ds-${A}`]; // the protocol found no viewport for P2
    jest.advanceTimersByTime(1500);
    expect(viewer.show).toHaveBeenCalledWith(expect.objectContaining({ message: NOT_HUNG }));
  });

  it('does not report the previous case’s failure as the new one’s', async () => {
    const viewer = fakeViewer();
    const createdP2 = deferred<void>();
    mockCreateDisplaySets.mockImplementation(() =>
      createdP2.promise.then(() => {
        throw new Error('P2 failed to load');
      })
    );
    const pickOnA = viewer.pick();
    viewer.switchToB();
    createdP2.resolve();
    await pickOnA;
    expect(viewer.hide).toHaveBeenCalledWith(LOADING);
    expect(viewer.show).not.toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Could not load the selected prior.' })
    );
    expect(getPriorUIDs()).toEqual([PB]);
  });
});

describe('selectPrior: the mode exit (pinCase endCase)', () => {
  it('releases a pick whose display sets never arrive: its indicator goes at once, and the next case takes a pick', async () => {
    const viewer = fakeViewer();
    mockCreateDisplaySets.mockImplementation(() => new Promise(() => undefined)); // stuck
    void viewer.pick();
    expect(viewer.show).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Loading selected prior…' })
    );

    endCase(); // A's mode exit
    expect(viewer.hide).toHaveBeenCalledWith(LOADING);
    expect(getPriorUIDs()).toEqual([]); // the roles went with A

    viewer.switchToB();
    mockCreateDisplaySets.mockReset().mockResolvedValue(undefined);
    await viewer.pick(P2, PB);
    expect(mockCreateDisplaySets).toHaveBeenCalledTimes(1); // `switching` was reset
    expect(getPriorUIDs()).toEqual([P2]);
    expect(viewer.run.mock.calls.at(-1)[0].activeStudy).toBe(mockStudies[B]);
  });

  it('writes nothing when a pick in flight at the exit resolves before the next case begins', async () => {
    const viewer = fakeViewer();
    const createdP2 = deferred<void>();
    mockCreateDisplaySets.mockImplementation(() => createdP2.promise);
    const pickOnA = viewer.pick();
    endCase(); // generation and active study unchanged yet
    createdP2.resolve();
    await pickOnA;
    expect(getPriorUIDs()).toEqual([]);
    expect(viewer.run).not.toHaveBeenCalled();
    // Its one request was made at the click; nothing after its await.
    expect(mockCreateDisplaySets).toHaveBeenCalledTimes(1);
    dropped('display sets');
  });

  it('hides the “no viewport for it” advisory still on screen when the case ends', async () => {
    const viewer = fakeViewer();
    await viewer.pick();
    viewer.state.shown = [`ds-${A}`]; // the protocol found no viewport for P2
    jest.advanceTimersByTime(1500);
    expect(viewer.show).toHaveBeenCalledWith(expect.objectContaining({ message: NOT_HUNG }));
    const advisory = viewer.show.mock.results.at(-1)?.value;

    endCase();
    expect(viewer.hide).toHaveBeenCalledWith(advisory);
  });
});

/** Milestone 19 (F108): a finding compared with a prior that the layout does not hang. */
describe('while a finding is compared', () => {
  afterEach(() => setComparedSwitch(null));

  it('its prior is shown as one, and no layout is hung by it', () => {
    setComparedPrior(P2);
    expect(getShownRole(P2, A)).toBe('prior');
    expect(getStudyRole(P2, A)).toBeUndefined();
    expect(getShownRole(P1, A)).toBe('prior');
    expect(getShownRole(A, A)).toBe('current');
    setComparedPrior(null);
    expect(getShownRole(P2, A)).toBeUndefined();
    setComparedPrior(P2);
    clearComparisonRoles();
    expect(getShownRole(P2, A)).toBeUndefined();
  });

  it("another prior picked on its pane is the comparison's: the layout keeps its own", () => {
    const viewer = fakeViewer();
    const taken = jest.fn(() => true);
    configurePriorSwitching(viewer.managers);
    setComparedSwitch(taken);
    requestPriorSwitch({ studyInstanceUID: P2, replaceUID: P1 });
    expect(taken).toHaveBeenCalledWith(P2);
    expect(getPriorUIDs()).toEqual([P1]);
    expect(viewer.run).not.toHaveBeenCalled();
    // none on screen: the layout's prior changes, as before
    taken.mockReturnValue(false);
    requestPriorSwitch({ studyInstanceUID: P2, replaceUID: P1 });
    expect(mockCreateDisplaySets).toHaveBeenCalled();
  });

  it("asks for a study's series without hanging anything", async () => {
    const viewer = fakeViewer();
    configurePriorSwitching(viewer.managers);
    await loadStudySeries(P2);
    expect(mockCreateDisplaySets).toHaveBeenCalledWith({}, expect.anything(), P2, false);
    expect(viewer.run).not.toHaveBeenCalled();
    expect(getPriorUIDs()).toEqual([P1]);
  });

  it('a study it is loading is asked for once; picked as the layout’s prior meanwhile, that waits for all of it', async () => {
    const viewer = fakeViewer();
    configurePriorSwitching(viewer.managers);
    mockCreateDisplaySets.mockClear();
    const all = deferred<unknown[]>();
    mockCreateDisplaySets.mockReturnValue(all.promise);
    const turns = async () => {
      for (let i = 0; i < 12; i++) {
        await Promise.resolve();
      }
    };
    const [first, second] = [loadStudySeries(P2), loadStudySeries(P2)];
    requestPriorSwitch({ studyInstanceUID: P2, replaceUID: P1 });
    await turns();
    expect(mockCreateDisplaySets).toHaveBeenCalledTimes(1);
    expect(viewer.run).not.toHaveBeenCalled();
    all.resolve([]);
    expect(await Promise.all([first, second])).toEqual([true, true]);
    await turns();
    expect(getPriorUIDs()).toEqual([P2]);
    expect(viewer.run).toHaveBeenCalled();
    // (over: the next asks anew)
    void loadStudySeries(P2);
    expect(mockCreateDisplaySets).toHaveBeenCalledTimes(2);
  });
});
