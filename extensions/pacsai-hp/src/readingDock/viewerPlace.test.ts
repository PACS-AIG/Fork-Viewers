/**
 * F58's images place, put back (viewerPlace.restore). Milestone 7 (8 Nov):
 * Arrange's Cancel from a 1×3 preview back to 1×2 found the zoom left wrong —
 * the viewport still settling when the held view was applied, and the check
 * after it looking at the slice and window only. The check now compares the
 * zoom and pan too, and a later one puts back the zoom and pan alone, only
 * while the slice and window are still the held ones.
 */
import { isPlacedByCode } from '../sync/placedByCode';
import {
  createViewerPlace,
  spacingOf,
  VIEW_LATE_SETTLE_MS,
  VIEW_SETTLE_MS,
  type ViewerImage,
} from './viewerPlace';

/**
 * Rev 11 milestone 25, PR 6 (F61's selection message, F87): what the reader is
 * looking at, for the report: the active viewport's study, series and image,
 * the measurement selected, today's study or a prior. Identifiers only.
 */
import { sopInstanceOf } from './viewerPlace';

type View = {
  idx: number;
  zoom: number;
  pan: [number, number];
  voi: { lower: number; upper: number };
};

function fakeViewer(initial: View) {
  const view: View = {
    ...initial,
    pan: [...initial.pan] as [number, number],
    voi: { ...initial.voi },
  };
  const presentations: Array<{ zoom: number; pan: [number, number] }> = [];
  const cs = {
    getViewReference: () => ({ sliceIndex: view.idx }),
    setViewReference: (ref: { sliceIndex: number }) => {
      view.idx = ref.sliceIndex;
    },
    getViewPresentation: () => ({ zoom: view.zoom, pan: [...view.pan], rotation: 0 }),
    setViewPresentation: (p: { zoom: number; pan: [number, number] }) => {
      presentations.push({ zoom: p.zoom, pan: [...p.pan] as [number, number] });
      view.zoom = p.zoom;
      view.pan = [...p.pan] as [number, number];
    },
    getProperties: () => ({ voiRange: { ...view.voi } }),
    setProperties: (p: { voiRange: { lower: number; upper: number } }) => {
      view.voi = { ...p.voiRange };
    },
    getCurrentImageIdIndex: () => view.idx,
    getCurrentImageId: () => 'img',
    getImageIds: () => Array.from({ length: 200 }, (_, i) => `image:${i}`),
    render: () => undefined,
  };
  const grid = {
    layout: { numRows: 1, numCols: 2 },
    viewports: new Map([
      ['vp-0', { viewportId: 'vp-0', positionId: '0-0', displaySetInstanceUIDs: ['ds-1'] }],
    ]),
    activeViewportId: 'vp-0',
  };
  const services = {
    viewportGridService: {
      getState: () => grid,
      setLayout: jest.fn(),
      getLayoutOptionsFromState: () => [],
      getDisplaySetsUIDsForViewport: () => ['ds-1'],
      setActiveViewportId: jest.fn(),
    },
    cornerstoneViewportService: { getCornerstoneViewport: () => cs },
    displaySetService: {
      getDisplaySetByUID: () => ({ displaySetInstanceUID: 'ds-1', SeriesNumber: 4 }),
      getActiveDisplaySets: () => [],
    },
  };
  return { view, presentations, place: createViewerPlace(() => services as never, window) };
}

const HELD: View = { idx: 98, zoom: 1.4, pan: [3, -2], voi: { lower: -200, upper: 300 } };

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

/** Runs a restore to its end, letting the given step happen at a time after it starts. */
async function restoreWith(f: ReturnType<typeof fakeViewer>, at: number, step: () => void) {
  const held = f.place.capture();
  // The preview changed the view; the restore starts from there.
  Object.assign(f.view, { idx: 10, zoom: 0.5, pan: [0, 0], voi: { lower: 0, upper: 80 } });
  const done = f.place.restore(held!);
  let elapsed = 0;
  let stepped = false;
  const total = VIEW_SETTLE_MS + VIEW_LATE_SETTLE_MS + 50;
  while (elapsed < total) {
    if (!stepped && elapsed >= at) {
      step();
      stepped = true;
    }
    await jest.advanceTimersByTimeAsync(50);
    elapsed += 50;
  }
  await done;
}

describe('F58: putting the held view back (zoom and pan, milestone 7)', () => {
  it('puts back slice, window, zoom and pan', async () => {
    const f = fakeViewer(HELD);
    await restoreWith(f, 0, () => undefined);
    expect(f.view).toEqual(HELD);
  });

  it('a zoom undone before the first check is put back by it, before the later one', async () => {
    const f = fakeViewer(HELD);
    const held = f.place.capture();
    Object.assign(f.view, { idx: 10, zoom: 0.5, pan: [0, 0], voi: { lower: 0, upper: 80 } });
    const done = f.place.restore(held!);
    await jest.advanceTimersByTimeAsync(VIEW_SETTLE_MS - 100);
    f.view.zoom = 0.37;
    await jest.advanceTimersByTimeAsync(150);
    // Past the first check, well before the later one.
    expect(f.view.zoom).toBe(1.4);
    await jest.advanceTimersByTimeAsync(VIEW_LATE_SETTLE_MS + 100);
    await done;
    expect(f.view).toEqual(HELD);
  });

  it('a zoom undone after the first check is put back by the later one', async () => {
    const f = fakeViewer(HELD);
    await restoreWith(f, VIEW_SETTLE_MS + 200, () => {
      f.view.zoom = 0.37;
      f.view.pan = [0, 0];
    });
    expect(f.view.zoom).toBe(1.4);
    expect(f.view.pan).toEqual([3, -2]);
  });

  // Milestone 16: the panes' scroll syncs would take an image put back for the reader's scroll
  it("an image put back is told to the scroll syncs as not the reader's", async () => {
    const f = fakeViewer(HELD);
    jest.advanceTimersByTime(5000); // past what the tests above put back
    const image = (at: number) => `image:${at}`;
    expect(isPlacedByCode('vp-0', image(HELD.idx))).toBe(false);
    await restoreWith(f, 0, () => undefined);
    expect(isPlacedByCode('vp-0', image(HELD.idx))).toBe(true);
    expect(isPlacedByCode('vp-0', image(HELD.idx + 1))).toBe(false);
  });

  it('the later check leaves a reader who scrolled since alone', async () => {
    const f = fakeViewer(HELD);
    await restoreWith(f, VIEW_SETTLE_MS + 200, () => {
      f.view.idx = 120;
      f.view.zoom = 2.0;
    });
    expect(f.view.idx).toBe(120);
    expect(f.view.zoom).toBe(2.0);
  });
});

/** Milestone 19 (F108, "an exact Return"): what did not come back until then. */
describe('a held place, exactly as it was (milestone 19)', () => {
  const flush = async (ms = VIEW_SETTLE_MS + VIEW_LATE_SETTLE_MS + 50) => {
    for (let at = 0; at < ms; at += 50) {
      await jest.advanceTimersByTimeAsync(50);
    }
  };
  function viewer(
    hanging = { now: jest.fn(() => 'page 2'), back: jest.fn(() => false), forget: jest.fn() },
    panes = 1
  ) {
    const made: string[] = [];
    const paneOf = () => {
      const view = { idx: 7, zoom: 1.4, pan: [3, -2], invert: true, flip: [true, false] };
      return { view, cs: csOf(view) };
    };
    const csOf = (view: {
      idx: number;
      zoom: number;
      pan: number[];
      invert: boolean;
      flip: boolean[];
    }) => ({
      element: document.createElement('div') as Element,
      getCurrentImageId: () => 'img',
      getCurrentImageIdIndex: () => view.idx,
      getViewReference: () => ({ at: view.idx }),
      setViewReference: (r: { at: number }) => {
        view.idx = r.at;
      },
      getCamera: () => ({ flipHorizontal: view.flip[0], flipVertical: view.flip[1] }),
      // (turning an image over moves it, as cornerstone does)
      setCamera: (c: { flipHorizontal: boolean; flipVertical: boolean }) => {
        view.flip = [c.flipHorizontal, c.flipVertical];
        view.pan = [-view.pan[0], view.pan[1]];
        made.push('flip');
      },
      getViewPresentation: () => ({ zoom: view.zoom, pan: [...view.pan], rotation: 0 }),
      setViewPresentation: (p: { zoom: number; pan: number[] }) => {
        view.zoom = p.zoom;
        view.pan = [...p.pan];
        made.push('zoom');
      },
      getProperties: () => ({ voiRange: { lower: 0, upper: 80 }, invert: view.invert }),
      setProperties: (p: { invert?: boolean }) => {
        view.invert = p.invert === true;
      },
      getRenderingEngine: () => ({ id: 'engine' }),
      render: () => undefined,
    });
    const all = Array.from({ length: panes }, paneOf);
    const [{ view }] = all;
    const links = [
      { id: 'layout-scroll', type: 'pacsaiscroll' },
      { id: 'layout-own', type: 'voi' },
      { id: 'VOI_SYNC_CT', type: 'voi' },
    ];
    const grid = {
      layout: { numRows: 1, numCols: panes },
      viewports: new Map(
        all.map((_, i) => [
          `vp-${i}`,
          {
            viewportId: `vp-${i}`,
            positionId: `${i}-0`,
            displaySetInstanceUIDs: ['ds-1'],
            viewportOptions: { syncGroups: [{ type: 'voi', id: 'layout-own' }] },
          },
        ])
      ),
      activeViewportId: 'vp-0',
    };
    const setLayout = jest.fn();
    const services = {
      viewportGridService: {
        getState: () => grid,
        setLayout,
        getLayoutOptionsFromState: () => [],
        getDisplaySetsUIDsForViewport: () => ['ds-1'],
        setActiveViewportId: jest.fn(),
      },
      cornerstoneViewportService: {
        getCornerstoneViewport: (id: string) => all[Number(id.slice(3))]?.cs,
      },
      displaySetService: {
        getDisplaySetByUID: () => ({ displaySetInstanceUID: 'ds-1' }),
        getActiveDisplaySets: () => [],
      },
      syncGroupService: {
        getSynchronizersForViewport: () =>
          links.map(l => ({ ...l, hasSourceViewport: () => true, hasTargetViewport: () => true })),
        getSynchronizerType: (l: unknown) => (l as { type: string }).type,
        addViewportToSyncGroup: jest.fn((_: string, __: string, l: (typeof links)[number]) => {
          links.push(l);
        }),
        removeViewportFromSyncGroup: jest.fn((_: string, __: string, id: string) => {
          links.splice(
            links.findIndex(l => l.id === id),
            1
          );
        }),
      },
    };
    return {
      all,
      view,
      made,
      links,
      setLayout,
      services,
      hanging,
      place: createViewerPlace(() => services as never, window, hanging),
    };
  }

  it('turned over and inverted, as each pane was: turned first, since that moves the image', async () => {
    const f = viewer();
    const held = f.place.capture();
    Object.assign(f.view, { pan: [0, 0], invert: false, flip: [false, true] });
    void f.place.restore(held!);
    await flush();
    expect(f.view).toMatchObject({ pan: [3, -2], invert: true, flip: [true, false] });
    expect(f.made.slice(0, 2)).toEqual(['flip', 'zoom']);
  });

  it("the links the reader had turned on, and none they turned on since; the layout's own are its own", async () => {
    const f = viewer();
    const held = f.place.capture();
    expect(held?.viewports[0].links.map(l => l.id)).toEqual(['VOI_SYNC_CT']);
    f.links.splice(2, 1, { id: 'VOI_SYNC_MR', type: 'voi' });
    void f.place.restore(held!);
    await flush();
    expect(f.links.map(l => l.id)).toEqual(['layout-scroll', 'layout-own', 'VOI_SYNC_CT']);
  });

  it('and again where the pane was set up once more after that, which drops them', async () => {
    const f = viewer();
    const held = f.place.capture();
    void f.place.restore(held!);
    await jest.advanceTimersByTimeAsync(20);
    f.links.splice(2, 1);
    await flush();
    expect(f.links.map(l => l.id)).toContain('VOI_SYNC_CT');
  });

  it('the layout itself: where that hung a page again, the held grid goes over it', async () => {
    const f = viewer();
    const held = f.place.capture();
    void f.place.restore(held!);
    await flush();
    expect(f.hanging.back).toHaveBeenCalledWith('page 2');
    expect(f.setLayout).not.toHaveBeenCalled();
    f.hanging.back.mockReturnValue(true);
    void f.place.restore(held!);
    await flush();
    expect(f.setLayout).toHaveBeenCalledTimes(1);
  });

  it('stops where the reader has gone on: nothing is put back over what they do next', async () => {
    const f = viewer();
    const held = f.place.capture();
    let wanted = true;
    void f.place.restore(held!, () => wanted);
    await jest.advanceTimersByTimeAsync(10);
    wanted = false;
    Object.assign(f.view, { zoom: 9, idx: 1 });
    await flush();
    expect(f.view).toMatchObject({ zoom: 9, idx: 1 });
  });

  it('a roll, a press or a viewer key meanwhile is the reader’s: it is not put back a moment later', async () => {
    document.body.innerHTML = '<div data-cy="viewport-grid"><canvas></canvas></div>';
    const canvas = document.querySelector('canvas') as HTMLElement;
    const f = viewer();
    const held = f.place.capture();
    void f.place.restore(held!);
    await jest.advanceTimersByTimeAsync(150);
    canvas.dispatchEvent(new Event('wheel', { bubbles: true }));
    Object.assign(f.view, { idx: 11, zoom: 2 });
    await flush();
    expect(f.view).toMatchObject({ idx: 11, zoom: 2 });
    // (the next one listens anew)
    void f.place.restore(held!);
    await flush();
    expect(f.view).toMatchObject({ idx: 7, zoom: 1.4 });
    document.body.innerHTML = '';
  });

  it('and theirs alone: a pane beside it that OHIF sets up late still gets its zoom and its links', async () => {
    document.body.innerHTML = '<div data-cy="viewport-grid"></div>';
    const f = viewer(undefined, 2);
    const [mine, other] = f.all;
    f.all.forEach(p => document.body.firstElementChild?.append(p.cs.element));
    const held = f.place.capture();
    void f.place.restore(held!);
    await jest.advanceTimersByTimeAsync(150);
    mine.cs.element.dispatchEvent(new Event('wheel', { bubbles: true }));
    Object.assign(mine.view, { idx: 11, zoom: 2 });
    Object.assign(other.view, { zoom: 0.8, pan: [0, 0] });
    f.links.splice(2, 1);
    await flush();
    expect(mine.view).toMatchObject({ idx: 11, zoom: 2 });
    expect(other.view).toMatchObject({ idx: 7, zoom: 1.4, pan: [3, -2] });
    expect(f.links.map(l => l.id)).toContain('VOI_SYNC_CT');
    // one whose slice followed the pane they work in is not pulled back
    void f.place.restore(held!);
    await jest.advanceTimersByTimeAsync(150);
    mine.cs.element.dispatchEvent(new Event('wheel', { bubbles: true }));
    f.all.forEach(p => (p.view.idx = 12));
    await flush();
    expect(f.all.map(p => p.view.idx)).toEqual([12, 12]);
    document.body.innerHTML = '';
  });

  it('over a layout just put up, which the grid does not tell of yet: the held one goes up again', async () => {
    const f = viewer();
    const held = f.place.capture();
    void f.place.restore(held!, () => true, true);
    await flush();
    expect(f.setLayout).toHaveBeenCalledTimes(1);
  });

  it('forgets panes in the grids the viewer remembers, the held one in their place', () => {
    const f = viewer();
    const held = f.place.capture();
    f.place.forget(['a', 'b'], held);
    expect(f.hanging.forget).toHaveBeenCalledWith(['a', 'b'], held?.grid);
  });
});

describe("the reader's selection (milestone 25, PR 6)", () => {
  const ROUTE = '1.2.840.9.1';
  const PRIOR = '1.2.840.9.2';
  function fakeServices() {
    const state = {
      layout: { numRows: 1, numCols: 2 },
      viewports: new Map([
        ['vp-a', { viewportId: 'vp-a', displaySetInstanceUIDs: ['ds-a'] }],
        ['vp-b', { viewportId: 'vp-b', displaySetInstanceUIDs: ['ds-b'] }],
      ]),
      activeViewportId: 'vp-a' as string | null,
    };
    const imageIds: Record<string, string> = {
      'vp-a':
        'wadors:https://pacs.example/dicom-web/studies/1.2.840.9.1/series/1.2.840.9.1.4/instances/1.2.840.9.1.4.7/frames/1',
      'vp-b':
        'wadouri:https://pacs.example/wado?requestType=WADO&studyUID=1.2.840.9.2&objectUID=1.2.840.9.2.3.5',
    };
    const measurements: Array<{ uid: string; isSelected: boolean }> = [
      { uid: 'm-1', isSelected: false },
      { uid: '5e1c-a2', isSelected: false },
    ];
    const displaySets: Record<string, Record<string, unknown>> = {
      'ds-a': {
        displaySetInstanceUID: 'ds-a',
        StudyInstanceUID: ROUTE,
        SeriesInstanceUID: '1.2.840.9.1.4',
        PatientName: 'never told',
      },
      'ds-b': {
        displaySetInstanceUID: 'ds-b',
        StudyInstanceUID: PRIOR,
        SeriesInstanceUID: '1.2.840.9.2.3',
      },
    };
    const services = {
      viewportGridService: {
        getState: () => state,
        setLayout: () => undefined,
        getLayoutOptionsFromState: () => ({}),
        setActiveViewportId: (id: string) => {
          state.activeViewportId = id;
        },
      },
      cornerstoneViewportService: {
        getCornerstoneViewport: (id: string) => ({ getCurrentImageId: () => imageIds[id] }),
      },
      displaySetService: {
        getDisplaySetByUID: (uid: string) => displaySets[uid] as never,
        getActiveDisplaySets: () => [],
      },
      measurementService: { getMeasurements: () => measurements },
    };
    return { services, state, imageIds, measurements };
  }

  it("names today's image by its UIDs, then a prior's, with the measurement selected", () => {
    const f = fakeServices();
    const place = createViewerPlace(() => f.services as never, window);
    expect(place.selection(ROUTE)).toEqual({
      studyInstanceUid: ROUTE,
      seriesInstanceUid: '1.2.840.9.1.4',
      sopInstanceUid: '1.2.840.9.1.4.7',
      measurement: null,
      timepoint: 'current',
      image: null,
    });
    f.state.activeViewportId = 'vp-b';
    f.measurements[1].isSelected = true;
    expect(place.selection(ROUTE)).toEqual({
      studyInstanceUid: PRIOR,
      seriesInstanceUid: '1.2.840.9.2.3',
      sopInstanceUid: '1.2.840.9.2.3.5',
      measurement: '5e1c-a2',
      timepoint: 'prior',
      image: null,
    });
    expect(JSON.stringify(place.selection(ROUTE))).not.toContain('never told');
  });

  it('none without a route study, an active viewport, a series in it, or services; an unreadable image is null', () => {
    const f = fakeServices();
    const place = createViewerPlace(() => f.services as never, window);
    expect(place.selection(null)).toBeNull();
    f.state.activeViewportId = null;
    expect(place.selection(ROUTE)).toBeNull();
    f.state.activeViewportId = 'vp-a';
    f.imageIds['vp-a'] = 'blob:not-dicom';
    expect(place.selection(ROUTE)?.sopInstanceUid).toBeNull();
    expect(createViewerPlace(() => null, window).selection(ROUTE)).toBeNull();
  });

  /**
   * Milestone 16, PR 3 (F63): today's image on screen, for the finding the reader is saying,
   * whichever viewport is active. 'ds-all' holds the images of two series, as the all-in-one does.
   */
  describe("today's image on screen (milestone 16, PR 3)", () => {
    const S4 = '1.2.840.9.1.4';
    const S5 = '1.2.840.9.1.5';
    const instance = (series: string, n: number, over = {}) => ({
      SOPInstanceUID: `${series}.${n}`,
      InstanceNumber: n,
      SeriesInstanceUID: series,
      SeriesNumber: Number(series.split('.').pop()),
      ...over,
    });
    const at = (series: string, n: number, frame = 1) =>
      `wadors:https://pacs.example/dicom-web/studies/${ROUTE}/series/${series}/instances/${series}.${n}/frames/${frame}`;
    const image = (series: string, n: number, frame = 1) => ({
      studyInstanceUid: ROUTE,
      seriesInstanceUid: series,
      sopInstanceUid: `${series}.${n}`,
      frame,
      seriesNumber: Number(series.split('.').pop()),
      instanceNumber: n,
    });
    /** vp-a: today's all-in-one. vp-b: the prior. vp-c: today's series 5 alone. */
    function threePanes(own = {}) {
      const f = fakeServices();
      const sets: Record<string, Record<string, unknown>> = {
        'ds-all': {
          displaySetInstanceUID: 'ds-all',
          StudyInstanceUID: ROUTE,
          instances: [instance(S4, 7, own), instance(S5, 2, own)],
        },
        'ds-5': {
          displaySetInstanceUID: 'ds-5',
          StudyInstanceUID: ROUTE,
          SeriesInstanceUID: S5,
          SeriesNumber: 5,
          images: [instance(S5, 2), instance(S5, 3)],
        },
      };
      const before = f.services.displaySetService.getDisplaySetByUID;
      f.services.displaySetService.getDisplaySetByUID = (uid: string) =>
        (sets[uid] as never) ?? before(uid);
      f.services.displaySetService.getActiveDisplaySets = () => Object.values(sets) as never;
      f.state.viewports.set('vp-a', { viewportId: 'vp-a', displaySetInstanceUIDs: ['ds-all'] });
      f.state.viewports.set('vp-c', { viewportId: 'vp-c', displaySetInstanceUIDs: ['ds-5'] });
      f.imageIds['vp-a'] = at(S4, 7);
      f.imageIds['vp-c'] = at(S5, 3, 4);
      return { ...f, place: createViewerPlace(() => f.services as never, window) };
    }

    it('names its own series in the all-in-one, and the frame of a multi-frame image', () => {
      const f = threePanes();
      expect(f.place.selection(ROUTE)?.image).toEqual(image(S4, 7));
      f.imageIds['vp-a'] = at(S5, 2);
      expect(f.place.selection(ROUTE)?.image).toEqual(image(S5, 2));
      f.state.activeViewportId = 'vp-c';
      expect(f.place.selection(ROUTE)?.image).toEqual(image(S5, 3, 4));
    });

    it("with the prior's viewport active: the image in today's viewport, the one used last", () => {
      const f = threePanes();
      f.state.activeViewportId = 'vp-b';
      expect(f.place.selection(ROUTE)).toMatchObject({ timepoint: 'prior', image: image(S4, 7) });
      f.state.activeViewportId = 'vp-c';
      f.place.selection(ROUTE);
      f.state.activeViewportId = 'vp-b';
      expect(f.place.selection(ROUTE)).toMatchObject({
        timepoint: 'prior',
        image: image(S5, 3, 4),
      });
      // that viewport hung with the prior too: today's other one
      f.state.viewports.set('vp-c', { viewportId: 'vp-c', displaySetInstanceUIDs: ['ds-b'] });
      expect(f.place.selection(ROUTE)?.image).toEqual(image(S4, 7));
    });

    it("none on a reformat, whatever stands beside it, and none where no viewport shows today's study", () => {
      const f = threePanes();
      f.imageIds['vp-a'] = undefined as never;
      expect(f.place.selection(ROUTE)).toMatchObject({ timepoint: 'current', image: null });
      f.state.activeViewportId = 'vp-b';
      f.state.viewports.delete('vp-a');
      f.state.viewports.delete('vp-c');
      expect(f.place.selection(ROUTE)).toMatchObject({ timepoint: 'prior', image: null });
    });

    it('an image that does not name its series is found in the one that holds it', () => {
      const f = threePanes({ SeriesInstanceUID: undefined, SeriesNumber: undefined });
      f.imageIds['vp-a'] = at(S5, 2);
      expect(f.place.selection(ROUTE)?.image).toEqual(image(S5, 2));
    });
  });

  it("an image's SOP instance: the display set's own entry first, else the one its imageId names", () => {
    expect(sopInstanceOf('x:1', [{ imageId: 'x:1', SOPInstanceUID: '1.2.3' }])).toBe('1.2.3');
    expect(sopInstanceOf('wadors:/studies/1/series/2/instances/1.2.4/frames/1')).toBe('1.2.4');
    expect(sopInstanceOf('wadouri:/wado?objectUID=1.2.5&x=1')).toBe('1.2.5');
    expect(sopInstanceOf('wadors:/instances/1.2.x/frames/1')).toBeNull();
    expect(sopInstanceOf(null)).toBeNull();
  });
});

/**
 * Rev 11 milestone 16, PR 1 (MEAS-01, U05): the line the reader has measured, told with
 * its own image whatever is on screen, and one exact image brought back on screen.
 * Invented studies only.
 */
describe('a measured line and its image (milestone 16, PR 1)', () => {
  const ROUTE = '1.2.840.9.1';
  const PRIOR = '1.2.840.9.2';
  const imageId = (series: string, n: number, frame = 1) =>
    `wadors:https://pacs.example/studies/${ROUTE}/series/${series}/instances/${series}.${n}/frames/${frame}`;
  const instance = (series: string, n: number, over = {}) => ({
    SOPInstanceUID: `${series}.${n}`,
    InstanceNumber: n,
    Modality: 'CT',
    PixelSpacing: [0.8, 0.8],
    ImagePositionPatient: [0, 0, n * 2],
    ImageOrientationPatient: [1, 0, 0, 0, 1, 0],
    FrameOfReferenceUID: '1.2.840.9.9',
    imageId: imageId(series, n),
    ...over,
  });
  const set = (study: string, n: number, over = {}) => {
    const series = `${study}.${n}`;
    return {
      displaySetInstanceUID: `ds-${series}`,
      StudyInstanceUID: study,
      SeriesInstanceUID: series,
      SeriesNumber: n,
      instances: [1, 2, 3, 4, 5].map(i => instance(series, i, over)),
    };
  };
  type Line = Record<string, unknown>;
  function viewer(options: { late?: number; volume?: number[]; drops?: number } = {}) {
    const sets = [set(ROUTE, 1), set(ROUTE, 2), set(PRIOR, 1)];
    const lines: Line[] = [];
    const cs = (uid: string) => {
      const ds = sets.find(d => d.displaySetInstanceUID === uid)!;
      const ids = ds.instances.map(i => i.imageId as string);
      let at = 0;
      let drops = options.drops ?? 0;
      return {
        ids,
        go: (n: number) => (at = n),
        getCurrentImageId: () => ids[at],
        getImageIds: () => ids,
        getDefaultActor: () => ({}),
        getCamera: () => ({ viewPlaneNormal: options.volume ?? [0, 0, -1] }),
        ...(options.volume ? {} : { setImageIdIndex: () => undefined }),
        setViewReference: jest.fn(
          (ref: { referencedImageId?: string; cameraFocalPoint?: number[] }) => {
            if (drops-- > 0) {
              return;
            }
            at = ref.referencedImageId
              ? ids.indexOf(ref.referencedImageId)
              : ds.instances.findIndex(
                  i => i.ImagePositionPatient[2] === ref.cameraFocalPoint?.[2]
                );
          }
        ),
        render: () => undefined,
      };
    };
    const state = {
      layout: { numRows: 1, numCols: 2 },
      viewports: new Map([
        ['a', { viewportId: 'a', displaySetInstanceUIDs: [sets[0].displaySetInstanceUID] }],
        ['b', { viewportId: 'b', displaySetInstanceUIDs: [sets[2].displaySetInstanceUID] }],
      ]),
      activeViewportId: 'a',
    };
    const shown: Record<string, ReturnType<typeof cs>> = {
      a: cs(sets[0].displaySetInstanceUID),
      b: cs(sets[2].displaySetInstanceUID),
    };
    const setDisplaySetsForViewports = jest.fn(
      (updates: Array<{ viewportId: string; displaySetInstanceUIDs: string[] }>) => {
        for (const u of updates) {
          state.viewports.get(u.viewportId)!.displaySetInstanceUIDs = u.displaySetInstanceUIDs;
          shown[u.viewportId] = cs(u.displaySetInstanceUIDs[0]);
          // OHIF's own remembered image, a moment after the series is hung
          if (options.late !== undefined) {
            const vp = shown[u.viewportId];
            setTimeout(() => vp.go(options.late!), 250);
          }
        }
      }
    );
    const services = {
      viewportGridService: {
        getState: () => state,
        setLayout: () => undefined,
        getLayoutOptionsFromState: () => ({}),
        setActiveViewportId: jest.fn((id: string) => {
          state.activeViewportId = id;
        }),
        setDisplaySetsForViewports,
      },
      cornerstoneViewportService: { getCornerstoneViewport: (id: string) => shown[id] },
      displaySetService: {
        getDisplaySetByUID: (uid: string) => sets.find(d => d.displaySetInstanceUID === uid),
        getActiveDisplaySets: () => sets,
      },
      measurementService: { getMeasurements: () => lines },
    };
    const measure = (ds: (typeof sets)[number], n: number, over: Line = {}) => {
      const line: Line = {
        uid: `line-${lines.length + 1}`,
        isSelected: true,
        toolName: 'Length',
        data: { 'imageId:x': { length: 45.108, unit: 'mm' } },
        referenceStudyUID: ds.StudyInstanceUID,
        referenceSeriesUID: ds.SeriesInstanceUID,
        SOPInstanceUID: `${ds.SeriesInstanceUID}.${n}`,
        frameNumber: 1,
        displaySetInstanceUID: ds.displaySetInstanceUID,
        ...over,
      };
      lines.forEach(l => (l.isSelected = false));
      lines.push(line);
      return line;
    };
    return {
      services,
      state,
      sets,
      shown,
      lines,
      measure,
      setDisplaySetsForViewports,
      place: createViewerPlace(() => services as never, window),
    };
  }
  const imageAt = (f: ReturnType<typeof viewer>, ds: number, n: number): ViewerImage => ({
    studyInstanceUid: f.sets[ds].StudyInstanceUID,
    seriesInstanceUid: f.sets[ds].SeriesInstanceUID,
    sopInstanceUid: `${f.sets[ds].SeriesInstanceUID}.${n}`,
    frame: 1,
    seriesNumber: f.sets[ds].SeriesNumber,
    instanceNumber: n,
  });
  const opened = async (
    f: ReturnType<typeof viewer>,
    image: ViewerImage,
    wanted?: () => boolean
  ) => {
    let answer: string | null = null;
    void f.place.openImage(image, wanted).then(a => (answer = a));
    for (let ms = 0; answer === null && ms < 20_000; ms += 50) {
      await jest.advanceTimersByTimeAsync(50);
    }
    return answer;
  };
  const on = (f: ReturnType<typeof viewer>, id: string) => f.shown[id].getCurrentImageId();

  it("tells the line's own image after a scroll and with another viewport active, never the one on screen", () => {
    const f = viewer();
    f.measure(f.sets[0], 5);
    f.shown.a.go(1);
    const want = {
      id: 'line-1',
      tool: 'Length',
      value: 45.108,
      across: null,
      unit: 'mm',
      spacing: 'image',
      modality: 'CT',
      image: imageAt(f, 0, 5),
      timepoint: 'current',
    };
    expect(f.place.line(ROUTE)).toEqual(want);
    f.state.activeViewportId = 'b';
    expect(f.place.line(ROUTE)).toEqual(want);
  });

  it("a prior's line is a prior's, whatever viewport is active; two equal lines are two", () => {
    const f = viewer();
    f.measure(f.sets[2], 2);
    f.state.activeViewportId = 'a';
    expect(f.place.line(ROUTE)).toMatchObject({ timepoint: 'prior', image: imageAt(f, 2, 2) });
    f.measure(f.sets[0], 2);
    const one = f.place.line(ROUTE);
    f.measure(f.sets[0], 4);
    const two = f.place.line(ROUTE);
    expect(one!.value).toBe(two!.value);
    expect([one!.id, one!.image.sopInstanceUid]).not.toEqual([two!.id, two!.image.sopInstanceUid]);
  });

  it('none for no line, several picked, another tool, or one with no length yet; a reformat has no image', () => {
    const f = viewer();
    expect(f.place.line(ROUTE)).toBeNull();
    f.measure(f.sets[0], 1);
    expect(f.place.line(null)).toBeNull();
    f.measure(f.sets[0], 2);
    f.lines[0].isSelected = true;
    expect(f.place.line(ROUTE)).toBeNull();
    f.measure(f.sets[0], 2, { toolName: 'EllipticalROI' });
    expect(f.place.line(ROUTE)).toBeNull();
    f.measure(f.sets[0], 2, { data: {} });
    expect(f.place.line(ROUTE)).toBeNull();
    f.measure(f.sets[0], 2, { SOPInstanceUID: undefined });
    expect(f.place.line(ROUTE)!.image).toMatchObject({
      sopInstanceUid: null,
      instanceNumber: null,
    });
  });

  // ---- two lengths of one finding (27 Dec 2026) --------------------------------------------
  type Point = [number, number];
  /** Points of an image, in mm on an oblique plane. */
  const ends = (...points: Point[]) =>
    points.map(([x, y]) => [x * 0.8 - y * 0.6, x * 0.6 + y * 0.8, 10 + x * 0]);
  const apart = ([a, b]: Point[]) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const drawn = (...line: [Point, Point]) => ({
    points: ends(...line),
    data: { 'imageId:x': { length: apart(line), unit: 'mm' } },
  });
  const LONG: [Point, Point] = [
    [0, 0],
    [40, 0],
  ];
  const SHORT: [Point, Point] = [
    [22, -9],
    [20, 9],
  ];
  const pick = (f: ReturnType<typeof viewer>, uid: string) =>
    f.lines.forEach(l => (l.isSelected = l.uid === uid));

  it('two lines across each other on one image are one size, whichever of them is picked', () => {
    const f = viewer();
    f.measure(f.sets[0], 5, drawn(...LONG));
    expect(f.place.line(ROUTE)).toMatchObject({ id: 'line-1', value: 40, across: null });
    f.measure(f.sets[0], 5, drawn(...SHORT));
    expect(f.place.line(ROUTE)).toMatchObject({
      id: 'line-2',
      tool: 'Length',
      value: apart(SHORT),
      across: { id: 'line-1', value: 40 },
    });
    pick(f, 'line-1');
    expect(f.place.line(ROUTE)).toMatchObject({
      value: 40,
      across: { id: 'line-2', value: apart(SHORT) },
    });
  });

  /** A line across the 40 mm one at `x`, `up` and `down` of it, leaning by `lean`. */
  const at = (x: number, up: number, down: number, lean = 0): [Point, Point] => [
    [x + lean, -up],
    [x - lean, down],
  ];
  it.each<[string, [Point, Point], Record<string, unknown>, boolean]>([
    ['off its middle and leaning', at(6, 9, 9, 2.5), {}, true],
    ['well off its own middle', at(20, 3, 15), {}, true],
    ['just over a fifth as long', at(20, 4.1, 4.1), {}, true],
    ['under a fifth as long: inside an organ, say', at(20, 3.9, 3.9), {}, false],
    ['more than five times as long', at(20, 101, 101), {}, false],
    ['near its end: beside it, say', at(3, 9, 9), {}, false],
    ['met near its own end', at(20, 1, 17), {}, false],
    ['the same length measured again', at(20, 1, 1, 21), {}, false],
    ['the same again, leaning 45 degrees', at(20, 14, 14, 14), {}, false],
    ['beside it, not touching', at(60, 9, 9), {}, false],
    ['ending short of it', at(20, -2, 20), {}, false],
    ['on another image', SHORT, { SOPInstanceUID: `${ROUTE}.1.4` }, false],
    ['on another frame of that image', SHORT, { frameNumber: 2 }, false],
    ['a hidden one', SHORT, { isVisible: false }, false],
    ['with another unit', SHORT, { data: { x: { length: 18, unit: 'px' } } }, false],
    ['not measured yet', SHORT, { data: {} }, false],
    ['of another tool', SHORT, { toolName: 'ArrowAnnotate' }, false],
    ['no line yet: both its ends at one point', at(20, 0, 0), {}, false],
  ])('a line %s', (_, line, over, across) => {
    const f = viewer();
    f.measure(f.sets[0], 5, { ...drawn(...line), ...over });
    f.measure(f.sets[0], 5, drawn(...LONG));
    expect(f.place.line(ROUTE)!.across).toEqual(
      across ? { id: 'line-1', value: apart(line) } : null
    );
  });

  it('of several across it, the newest; one with no image has none', () => {
    const f = viewer();
    f.measure(f.sets[0], 5, drawn([10, -9], [10, 9]));
    f.measure(f.sets[0], 5, drawn(...SHORT));
    f.measure(f.sets[0], 5, drawn(...LONG));
    expect(f.place.line(ROUTE)!.across!.id).toBe('line-2');
    f.lines.forEach(l => (l.SOPInstanceUID = undefined));
    expect(f.place.line(ROUTE)!.across).toBeNull();
  });

  /** The two-length tool as it measures: `length` the larger of its two lines, `width` the smaller. */
  const both = (long: [Point, Point], short: [Point, Point]) => {
    const mm = [apart(long), apart(short)].sort((a, b) => b - a);
    return {
      toolName: 'Bidirectional',
      points: ends(...long, ...short),
      data: { 'imageId:x': { length: mm[0], width: mm[1], unit: 'mm' } },
    };
  };
  /** The line it lays itself: across the middle, two thirds as long. */
  const LAID: [Point, Point] = [
    [20, -40 / 3],
    [20, 40 / 3],
  ];

  it('the two-length tool: the line it laid itself is never told, both are once the reader has set it', () => {
    const f = viewer();
    const m = f.measure(
      f.sets[0],
      5,
      both(
        [
          [0, 0],
          [0, 0],
        ],
        [
          [0, 0],
          [0, 0],
        ]
      )
    );
    const told = (long: [Point, Point], short: [Point, Point]) => {
      Object.assign(m, both(long, short));
      f.place.seeLines();
      const { value, across } = f.place.line(ROUTE)!;
      return [value, across && across.value].map(mm => mm && Math.round(mm * 10) / 10);
    };
    // begun (a hair long, its shape not yet exact), being drawn, then drawn
    for (const mm of [0.05, 0.06, 0.08]) {
      told(
        [
          [0, 0],
          [mm, 0],
        ],
        [
          [mm / 2, -mm / 3],
          [mm / 2, mm / 3 + 0.002],
        ]
      );
    }
    expect(
      told(
        [
          [0, 0],
          [30, 0],
        ],
        [
          [15, -10],
          [15, 10],
        ]
      )
    ).toEqual([30, null]);
    expect(told(LONG, LAID)).toEqual([40, null]);
    // the long line's end moved, then the whole: the laid line comes along, as long as it was
    expect(
      told(
        [
          [0, 0],
          [55, 0],
        ],
        LAID
      )
    ).toEqual([55, null]);
    expect(
      told(
        [
          [5, 9],
          [60, 9],
        ],
        [
          [25, 9 - 40 / 3],
          [25, 9 + 40 / 3],
        ]
      )
    ).toEqual([55, null]);
    // the long line drawn back until the tool's own is the longer: the reader's is the other
    expect(
      told(LAID, [
        [0, 0],
        [25, 0],
      ])
    ).toEqual([25, null]);
    // one end of the short line moved, then the other
    expect(
      told(LONG, [
        [20, -40 / 3],
        [20, 9],
      ])
    ).toEqual([40, 22.3]);
    expect(
      told(LONG, [
        [20, -8],
        [20, 9],
      ])
    ).toEqual([40, 17]);
    expect(f.place.line(ROUTE)).toMatchObject({
      tool: 'Bidirectional',
      across: { id: 'line-1', value: 17 },
    });
    // set longer than the first: they change places
    expect(
      told(
        [
          [20, -30],
          [20, 30],
        ],
        LONG
      )
    ).toEqual([60, 40]);
    // and undone
    expect(told(LONG, LAID)).toEqual([40, null]);
  });

  it('the two-length tool first seen when it was drawn: its longest until the other line is moved', () => {
    const f = viewer();
    const m = f.measure(f.sets[0], 5, both(LONG, SHORT));
    const told = () => f.place.line(ROUTE);
    // not learnt yet
    expect(told()).toMatchObject({ value: 40, across: null });
    f.place.seeLines();
    expect(told()).toMatchObject({ value: 40, across: null });
    const wider: [Point, Point] = [
      [0, 0],
      [44, 0],
    ];
    Object.assign(m, both(wider, SHORT));
    f.place.seeLines();
    expect(told()).toMatchObject({ value: 44, across: null });
    Object.assign(m, both(wider, LAID));
    f.place.seeLines();
    expect(told()).toMatchObject({ value: 44, across: { id: 'line-1', value: apart(LAID) } });
    // gone, then one with its id: learnt anew
    f.lines.splice(0, 1);
    f.place.seeLines();
    f.lines.push(m);
    f.place.seeLines();
    expect(told()!.across).toBeNull();
    // an ordinary line across it is another finding's, or none: the tool has its own
    f.measure(f.sets[0], 5, drawn(...SHORT));
    expect(f.place.line(ROUTE)!.across).toBeNull();
  });

  it("says where the image's scale comes from", () => {
    expect(spacingOf({ PixelSpacing: [0.8, 0.8] })).toBe('image');
    expect(spacingOf({ PixelSpacing: ['0.7', '0.7'], ImagerPixelSpacing: [0.9, 0.9] })).toBe(
      'image'
    );
    expect(spacingOf({ PixelSpacing: [0.15, 0.15], ImagerPixelSpacing: [0.15, 0.15] })).toBe(
      'detector'
    );
    expect(spacingOf({ ImagerPixelSpacing: [0.15, 0.15] })).toBe('detector');
    expect(spacingOf({})).toBe('none');
    expect(spacingOf({ PixelSpacing: [0, 0] })).toBe('none');
    expect(spacingOf(null)).toBe('none');
  });

  it("finds the route study's image by a key only the report knows, never a prior's", () => {
    const f = viewer();
    expect(f.place.findImage(ROUTE, sop => sop.endsWith('.2.4'))).toEqual(imageAt(f, 1, 4));
    expect(f.place.findImage(ROUTE, sop => sop === `${PRIOR}.1.2`)).toBeNull();
    expect(f.place.findImage(null, () => true)).toBeNull();
  });

  it('opens the image where its series is on screen, and activates that viewport', async () => {
    const f = viewer();
    f.state.activeViewportId = 'b';
    expect(await opened(f, imageAt(f, 0, 4))).toBe('shown');
    expect(on(f, 'a')).toBe(imageId(`${ROUTE}.1`, 4));
    expect(f.state.activeViewportId).toBe('a');
    expect(f.setDisplaySetsForViewports).not.toHaveBeenCalled();
  });

  it("hangs the series when it is not on screen, over this study's viewport and not the prior's", async () => {
    const f = viewer();
    f.state.activeViewportId = 'b';
    expect(await opened(f, imageAt(f, 1, 5))).toBe('shown');
    expect(on(f, 'a')).toBe(imageId(`${ROUTE}.2`, 5));
    expect(f.state.viewports.get('b')!.displaySetInstanceUIDs).toEqual([
      f.sets[2].displaySetInstanceUID,
    ]);
  });

  it('opens it in the all-in-one on screen, which holds the images of several series', async () => {
    const f = viewer();
    const all = {
      ...set(ROUTE, 9),
      SeriesInstanceUID: `${ROUTE}.all`,
      instances: [...f.sets[0].instances, ...f.sets[1].instances],
    };
    f.sets.push(all);
    f.setDisplaySetsForViewports([
      { viewportId: 'a', displaySetInstanceUIDs: [all.displaySetInstanceUID] },
    ]);
    f.setDisplaySetsForViewports.mockClear();
    expect(await opened(f, imageAt(f, 1, 4))).toBe('shown');
    expect(on(f, 'a')).toBe(imageId(`${ROUTE}.2`, 4));
    expect(f.setDisplaySetsForViewports).not.toHaveBeenCalled();
  });

  it("asks again when the viewport drops it, and when OHIF's remembered image lands over it", async () => {
    const f = viewer({ drops: 2, late: 0 });
    expect(await opened(f, imageAt(f, 1, 3))).toBe('shown');
    expect(on(f, 'a')).toBe(imageId(`${ROUTE}.2`, 3));
  });

  it("goes to the image's plane in a volume seen along its axis; not in one seen across it", async () => {
    const along = viewer({ volume: [0, 0, 1] });
    expect(await opened(along, imageAt(along, 0, 3))).toBe('shown');
    expect(on(along, 'a')).toBe(imageId(`${ROUTE}.1`, 3));
    const across = viewer({ volume: [1, 0, 0] });
    expect(await opened(across, imageAt(across, 0, 3))).toBe('failed');
  });

  it('says an image that is gone, and never shows another for it', async () => {
    const f = viewer();
    expect(await opened(f, { ...imageAt(f, 0, 3), sopInstanceUid: '1.2.3' })).toBe('gone');
    expect(await opened(f, { ...imageAt(f, 0, 3), seriesInstanceUid: '1.2.3' })).toBe('gone');
    expect(await opened(f, { ...imageAt(f, 0, 3), sopInstanceUid: null })).toBe('gone');
    expect(on(f, 'a')).toBe(imageId(`${ROUTE}.1`, 1));
  });

  it('stops as soon as it is no longer wanted', async () => {
    const f = viewer({ drops: 1000 });
    let wanted = true;
    setTimeout(() => (wanted = false), 400);
    expect(await opened(f, imageAt(f, 0, 4), () => wanted)).toBe('failed');
    const asked = f.shown.a.setViewReference.mock.calls.length;
    await jest.advanceTimersByTimeAsync(2000);
    expect(f.shown.a.setViewReference.mock.calls.length).toBe(asked);
  });
});
