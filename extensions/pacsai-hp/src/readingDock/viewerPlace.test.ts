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
    expect(isPlacedByCode('vp-0', HELD.idx)).toBe(false);
    await restoreWith(f, 0, () => undefined);
    expect(isPlacedByCode('vp-0', HELD.idx)).toBe(true);
    expect(isPlacedByCode('vp-0', HELD.idx + 1)).toBe(false);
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

/**
 * Rev 11 milestone 25, PR 6 (F61's selection message, F87): what the reader is
 * looking at, for the report: the active viewport's study, series and image,
 * the measurement selected, today's study or a prior. Identifiers only.
 */
import { sopInstanceOf } from './viewerPlace';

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
    f.measure(f.sets[0], 2, { toolName: 'Bidirectional' });
    expect(f.place.line(ROUTE)).toBeNull();
    f.measure(f.sets[0], 2, { data: {} });
    expect(f.place.line(ROUTE)).toBeNull();
    f.measure(f.sets[0], 2, { SOPInstanceUID: undefined });
    expect(f.place.line(ROUTE)!.image).toMatchObject({
      sopInstanceUid: null,
      instanceNumber: null,
    });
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
