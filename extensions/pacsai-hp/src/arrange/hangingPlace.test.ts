/**
 * Rev 11 milestone 19, PR 1 (F108, "an exact Return"): the layout's half of a held place, over fake services and
 * the viewer's own stores. Everything here is invented.
 */
const mockServices: Record<string, unknown> = {};
jest.mock('@ohif/core', () => ({
  classes: { ImageSet: class {} },
  DicomMetadataStore: { getStudy: (uid: string) => ({ StudyInstanceUID: uid }) },
}));
jest.mock('@ohif/extension-default', () => {
  const store = <T extends object>(first: (set: (next: Partial<T>) => void) => T) => {
    let state = {} as T;
    const setState = (next: Partial<T>) => (state = { ...state, ...next });
    state = first(setState);
    return { getState: () => state, setState };
  };
  return {
    useToggleOneUpViewportGridStore: store<any>(set => ({
      toggleOneUpViewportGridStore: null,
      setToggleOneUpViewportGridStore: (v: unknown) => set({ toggleOneUpViewportGridStore: v }),
      clearToggleOneUpViewportGridStore: () => set({ toggleOneUpViewportGridStore: null }),
    })),
    useViewportGridStore: store<any>(set => ({
      viewportGridState: {},
      setViewportGridState(this: any, page: string, grid: unknown) {
        set({ viewportGridState: { ...mockPages(), [page]: grid } });
      },
    })),
    useViewportsByPositionStore: store<any>(() => ({ viewportsByPosition: {} })),
  };
});
jest.mock('../readingDock/session', () => ({ readingViewerServices: () => mockServices }));

import {
  useToggleOneUpViewportGridStore as oneUp,
  useViewportGridStore as pages,
  useViewportsByPositionStore as byPosition,
} from '@ohif/extension-default';
import { getBrowsingMode, previewBrowsingMode, storedBrowsingMode } from '../allinone/browsingMode';
import { getPriorUIDs, getSiblingUIDs, setComparisonRoles } from '../priors/roleRegistry';
import { COMPARE_LINK, forgetLinks, holdLinks, offerLinks, openCompared } from '../sync/paneLink';
import { hangingPlace } from './hangingPlace';

function mockPages(): Record<string, unknown> {
  return (pages as any).getState().viewportGridState;
}

const at = { protocolId: 'compareCT', stageIndex: 2, activeStudyUID: 'A' };
const run = jest.fn((_: unknown, protocolId: string, options: { stageIndex?: number }) => {
  Object.assign(at, { protocolId, stageIndex: options.stageIndex ?? 0 });
});
const grid = (...ids: string[]) => ({
  viewports: new Map(ids.map(id => [id, { viewportId: id }])),
});

beforeEach(() => {
  Object.assign(at, { protocolId: 'compareCT', stageIndex: 2, activeStudyUID: 'A' });
  Object.assign(mockServices, {
    hangingProtocolService: {
      getState: () => ({ ...at }),
      getActiveProtocol: () => ({ activeStudy: { StudyInstanceUID: at.activeStudyUID } }),
      run,
      studies: [],
    },
    displaySetService: { getActiveDisplaySets: () => [] },
  });
  run.mockClear();
  setComparisonRoles({ priors: ['P1'], siblings: [] });
  previewBrowsingMode('append');
  (oneUp as any).setState({ toggleOneUpViewportGridStore: null });
  (pages as any).setState({ viewportGridState: {} });
  (byPosition as any).setState({ viewportsByPosition: {} });
});

describe('the layout a place was held in', () => {
  it('is left alone while it is still up', () => {
    expect(hangingPlace.back(hangingPlace.now())).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('has how the exams were linked, put back with no layout hung again (PR 2, F110)', () => {
    offerLinks(true);
    openCompared('A', 'P1');
    const links = holdLinks();
    const held = hangingPlace.now();
    forgetLinks();
    expect(hangingPlace.back(held)).toBe(false);
    expect(holdLinks()).toBe(links);
    expect([...links.keys()][0]).toContain(COMPARE_LINK);
    offerLinks(false);
    forgetLinks();
  });

  it('is hung again at its page: after another page, another grid, another prior or another browsing mode', () => {
    const changes: Array<() => void> = [
      () => (at.stageIndex = 3),
      () => Object.assign(at, { protocolId: 'default', stageIndex: 0 }),
      () => setComparisonRoles({ priors: ['P2'], siblings: [] }),
      () => previewBrowsingMode('current'),
    ];
    changes.forEach(change => {
      const held = hangingPlace.now();
      change();
      expect(hangingPlace.back(held)).toBe(true);
      expect(run).toHaveBeenLastCalledWith(expect.anything(), 'compareCT', { stageIndex: 2 });
      expect(getPriorUIDs()).toEqual(['P1']);
      expect(getBrowsingMode()).toBe('append');
    });
    expect(run).toHaveBeenCalledTimes(4);
  });

  it('is put back in use, not stored: the mode the reader chose since stays theirs for the next case', () => {
    const stored = storedBrowsingMode();
    const held = hangingPlace.now();
    previewBrowsingMode('manual');
    hangingPlace.back(held);
    expect(storedBrowsingMode()).toBe(stored);
  });

  it("held before the case's prior was found: that prior is not taken off the pages", () => {
    setComparisonRoles({ priors: [], siblings: [] });
    const held = hangingPlace.now();
    setComparisonRoles({ priors: ['P1'], siblings: [] });
    at.stageIndex = 0;
    expect(hangingPlace.back(held)).toBe(false);
    expect(getPriorUIDs()).toEqual(['P1']);
    expect(run).not.toHaveBeenCalled();
  });

  it("nor the session's other studies, found since", () => {
    setComparisonRoles({ priors: [], siblings: [] });
    const held = hangingPlace.now();
    setComparisonRoles({ priors: [], siblings: ['C', 'T'] });
    expect(hangingPlace.back(held)).toBe(false);
    expect(getSiblingUIDs()).toEqual(['C', 'T']);
    expect(run).not.toHaveBeenCalled();
  });

  it("is not put over another study of the session: that one's layout stays", () => {
    const held = hangingPlace.now();
    Object.assign(at, { activeStudyUID: 'B', stageIndex: 0 });
    expect(hangingPlace.back(held)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('brings back the grid a double-click goes to from one pane made large', () => {
    (oneUp as any).setState({ toggleOneUpViewportGridStore: 'two panes' });
    const held = hangingPlace.now();
    (oneUp as any).setState({ toggleOneUpViewportGridStore: 'the pair' });
    hangingPlace.back(held);
    expect((oneUp as any).getState().toggleOneUpViewportGridStore).toBe('two panes');
  });
});

describe('panes that are gone', () => {
  it("are in none of the grids the viewer comes back to; the reader's own stands in", () => {
    const own = grid('vp-0', 'vp-1');
    const other = grid('vp-5');
    (pages as any).setState({
      viewportGridState: { 'A:compareCT:2': grid('pane-a', 'pane-b'), 'A:compareCT:4': other },
    });
    (oneUp as any).setState({ toggleOneUpViewportGridStore: grid('pane-a', 'pane-b') });
    (byPosition as any).setState({
      viewportsByPosition: { '0-0': { viewportId: 'vp-0' }, '1-0': { viewportId: 'pane-b' } },
    });
    hangingPlace.forget(['pane-a', 'pane-b'], own);
    expect(mockPages()).toEqual({ 'A:compareCT:2': own, 'A:compareCT:4': other });
    expect((oneUp as any).getState().toggleOneUpViewportGridStore).toBeNull();
    expect((byPosition as any).getState().viewportsByPosition).toEqual({
      '0-0': { viewportId: 'vp-0' },
    });
  });
});
