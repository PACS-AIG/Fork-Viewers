/**
 * Rev 11 milestone 19, PR 1 (F108): two studies beside each other for one finding, over fake services.
 * Everything here is invented.
 */
jest.mock('@ohif/core', () => ({ classes: { ImageSet: class {} } }));

import { COMPARE_PANES } from './compareModel';
import { createComparePair, type PairAsk } from './comparePair';
import type { ViewerImage } from './viewerPlace';

const [TODAY, PRIOR] = COMPARE_PANES;
const A = '1.2.840.1.1';
const P = '1.2.840.1.2';
const AXIAL = [1, 0, 0, 0, 1, 0];
const CORONAL = [1, 0, 0, 0, 0, -1];

interface SeriesOptions {
  n: number;
  step?: number;
  orientation?: number[];
  kernel?: string;
  exam?: string;
  modality?: string;
  description?: string;
  unsupported?: boolean;
  allInOne?: boolean;
}
const series = (study: string, number: number, o: SeriesOptions) => {
  const { n, step = 3, orientation = AXIAL, kernel = 'B30f', exam = 'CT ABDOMEN' } = o;
  const uid = `${study}.${number}`;
  const instances = Array.from({ length: n }, (_, i) => ({
    SOPInstanceUID: `${uid}.${i + 1}`,
    SeriesInstanceUID: uid,
    InstanceNumber: i + 1,
    imageId: `wadors:/studies/${study}/series/${uid}/instances/${uid}.${i + 1}/frames/1`,
    ImageOrientationPatient: orientation,
    ImagePositionPatient: orientation === AXIAL ? [0, 0, -i * step] : [0, i * step, 0],
    SliceThickness: step,
    ConvolutionKernel: kernel,
    StudyDescription: exam,
  }));
  return {
    displaySetInstanceUID: `ds-${uid}`,
    StudyInstanceUID: study,
    SeriesInstanceUID: uid,
    SeriesNumber: number,
    SeriesDescription: o.description ?? '',
    Modality: o.modality ?? 'CT',
    numImageFrames: n,
    unsupported: o.unsupported === true,
    isAllInOne: o.allInOne === true,
    images: instances,
    instances,
  };
};
type Series = ReturnType<typeof series>;

function fakeViewer(sets: Series[], shown: Record<string, { ds: string; index: number }>) {
  const views = new Map<string, { index: number; voiRange?: { lower: number; upper: number } }>();
  const state = {
    layout: { numRows: 1, numCols: Object.keys(shown).length },
    viewports: new Map(
      Object.entries(shown).map(([viewportId, { ds, index }]) => {
        views.set(viewportId, { index });
        return [viewportId, { viewportId, displaySetInstanceUIDs: [ds], viewportOptions: {} }];
      })
    ),
    activeViewportId: Object.keys(shown)[0],
  };
  const layouts: Array<{
    viewports: Array<Record<string, any>>;
    isHangingProtocolLayout: boolean;
  }> = [];
  const services = {
    viewportGridService: {
      getState: () => state,
      setActiveViewportId: jest.fn((id: string) => {
        state.activeViewportId = id;
      }),
      setLayout: jest.fn(async (o: Record<string, any>) => {
        const viewports = [0, 1].map(i => o.findOrCreateViewport(i, `${i}-0`));
        layouts.push({ viewports, isHangingProtocolLayout: o.isHangingProtocolLayout });
        state.layout = { numRows: o.numRows, numCols: o.numCols };
        state.viewports = new Map(viewports.map(x => [x.viewportOptions.viewportId, x]));
        state.activeViewportId = o.activeViewportId;
        views.clear();
        viewports.forEach(x =>
          views.set(x.viewportOptions.viewportId, {
            index: x.viewportOptions.initialImageOptions.index,
          })
        );
      }),
      getLayoutOptionsFromState: () => [],
    },
    cornerstoneViewportService: {
      getCornerstoneViewport: (id: string) => {
        const view = views.get(id);
        const ds = sets.find(
          d => d.displaySetInstanceUID === state.viewports.get(id)?.displaySetInstanceUIDs?.[0]
        );
        return view && ds
          ? {
              getImageIds: () => ds.instances.map(i => i.imageId),
              getCurrentImageIdIndex: () => view.index,
              getCurrentImageId: () => ds.instances[view.index]?.imageId,
              setImageIdIndex: (i: number) => {
                view.index = i;
              },
              getProperties: () => ({ voiRange: view.voiRange }),
              render: () => undefined,
            }
          : null;
      },
    },
    displaySetService: {
      getActiveDisplaySets: () => sets,
      getDisplaySetByUID: (uid: string) => sets.find(d => d.displaySetInstanceUID === uid),
    },
  };
  const load = jest.fn(async () => undefined as unknown);
  const pair = createComparePair(() => services as never, window, load);
  const image = (d: Series, i: number): ViewerImage => ({
    studyInstanceUid: d.StudyInstanceUID,
    seriesInstanceUid: d.SeriesInstanceUID,
    sopInstanceUid: d.instances[i].SOPInstanceUID,
    frame: 1,
    seriesNumber: d.SeriesNumber,
    instanceNumber: i + 1,
  });
  const show = async (over: Partial<PairAsk> = {}, wanted: () => boolean = () => true) => {
    let ended = false;
    const done = pair.show({ study: A, today: [], priorStudy: P, prior: null, ...over }, wanted);
    void done.then(() => (ended = true));
    for (let i = 0; i < 400 && !ended; i++) {
      await jest.advanceTimersByTimeAsync(50);
    }
    return done;
  };
  const at = (id: string) => {
    const vp = state.viewports.get(id);
    return vp ? [vp.displaySetInstanceUIDs?.[0], views.get(id)?.index] : null;
  };
  return { services, state, layouts, views, pair, load, image, show, at };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());
/** (the test build takes no await inside a for...of) */
const inTurn = async <T,>(list: readonly T[], run: (one: T) => Promise<void>) => {
  for (let i = 0; i < list.length; i++) {
    await run(list[i]);
  }
};

const axial = series(A, 1, { n: 60 });
const coronal = series(A, 2, { n: 40, orientation: CORONAL });
const priorAxial = series(P, 1, { n: 36, step: 5 });
const priorBone = series(P, 3, { n: 36, step: 5, kernel: 'B70f' });
const priorCoronal = series(P, 2, { n: 40, orientation: CORONAL });
const ALL = [axial, coronal, priorBone, priorCoronal, priorAxial];
const OPEN = { 'vp-0': { ds: `ds-${A}.1`, index: 30 }, 'vp-1': { ds: `ds-${P}.1`, index: 18 } };

describe('the two panes', () => {
  it("has today's image and the prior's like series at the same proportion, with no link", async () => {
    const f = fakeViewer(ALL, OPEN);
    const shown = await f.show({ today: [f.image(axial, 30)] });
    expect(shown).toMatchObject({ state: 'up', exact: false, reach: 'same' });
    expect(f.at(TODAY)).toEqual([axial.displaySetInstanceUID, 30]);
    expect(f.at(PRIOR)).toEqual([priorAxial.displaySetInstanceUID, 18]);
    expect(f.state.activeViewportId).toBe(TODAY);
    expect(f.layouts[0].viewports.map(x => x.viewportOptions.syncGroups)).toEqual([[], []]);
    // as a layout of the viewer's own, so that a series dragged there keeps the pane's ways
    expect(f.layouts[0].isHangingProtocolLayout).toBe(true);
    expect(f.pair.onScreen()).toBe(true);
    expect(f.load).not.toHaveBeenCalled();
  });

  it('follows the plane of the image the finding was said on, not of the first series', async () => {
    const f = fakeViewer(ALL, OPEN);
    await f.show({ today: [f.image(coronal, 10)] });
    expect(f.at(TODAY)).toEqual([coronal.displaySetInstanceUID, 10]);
    expect(f.at(PRIOR)).toEqual([priorCoronal.displaySetInstanceUID, 10]);
  });

  it('takes the first image asked for that is here: the finding’s own, else the one on screen', async () => {
    const f = fakeViewer(ALL, OPEN);
    const gone = { ...f.image(axial, 4), sopInstanceUid: '9.9.9', seriesInstanceUid: '9.9' };
    await f.show({ today: [gone, null, f.image(axial, 12)] });
    expect(f.at(TODAY)).toEqual([axial.displaySetInstanceUID, 12]);
  });

  it("opens on the image the prior's record names, whatever its series", async () => {
    const f = fakeViewer(ALL, OPEN);
    const shown = await f.show({ today: [f.image(axial, 30)], prior: f.image(priorBone, 7) });
    expect(shown.exact).toBe(true);
    expect(f.at(PRIOR)).toEqual([priorBone.displaySetInstanceUID, 7]);
  });

  it("opens both with today's window, for a CT series of the same kind alone", async () => {
    const f = fakeViewer(ALL, OPEN);
    f.views.get('vp-0')!.voiRange = { lower: -20, upper: 180 };
    await f.show({ today: [f.image(axial, 30)] });
    const voi = f.layouts[0].viewports.map(x => x.displaySetOptions[0].voi);
    expect(voi[0]).toEqual({ windowWidth: 201, windowCenter: 80.5 });
    expect(voi[1]).toEqual(voi[0]);
    const g = fakeViewer([axial, priorBone], OPEN);
    g.views.get('vp-0')!.voiRange = { lower: -20, upper: 180 };
    await g.show({ today: [g.image(axial, 30)] });
    expect(g.layouts[0].viewports.map(x => !!x.displaySetOptions[0].voi)).toEqual([true, false]);
  });

  it("keeps each pane's view under a name of its own, a new one at each hang", async () => {
    const f = fakeViewer(ALL, OPEN);
    await f.show({ today: [f.image(axial, 30)] });
    await f.show({ today: [f.image(coronal, 5)] });
    const names = f.layouts.flatMap(l =>
      l.viewports.map(x => x.viewportOptions.presentationIds.positionPresentationId)
    );
    expect(new Set(names).size).toBe(4);
  });

  it('for another finding on the same two series, moves the slices and hangs nothing again', async () => {
    const f = fakeViewer(ALL, OPEN);
    await f.show({ today: [f.image(axial, 30)] });
    await f.show({ today: [f.image(axial, 59)] });
    expect(f.layouts).toHaveLength(1);
    expect([f.at(TODAY)?.[1], f.at(PRIOR)?.[1]]).toEqual([59, 35]);
  });
});

describe('what is said of them', () => {
  it('another part of the body, by the exams’ own names', async () => {
    const chest = series(P, 1, { n: 60, exam: 'CT CHEST' });
    const f = fakeViewer([axial, chest], OPEN);
    expect((await f.show({ today: [f.image(axial, 3)] })).reach).toBe('other-part');
  });
  it('another range, where one scan is under four fifths of the other', async () => {
    // today reaches 177 mm; 142 is 80 % of it
    const reaches = [
      [30, 'same'],
      [28, 'other-range'],
    ] as const;
    await inTurn(reaches, async ([n, reach]) => {
      const f = fakeViewer([axial, series(P, 1, { n, step: 5 })], OPEN);
      expect((await f.show({ today: [f.image(axial, 3)] })).reach).toBe(reach);
    });
  });
});

describe('a prior that is not here yet, or has nothing to show', () => {
  it('is asked for, and hung once its series are here', async () => {
    const sets = [axial];
    const f = fakeViewer(sets, { 'vp-0': OPEN['vp-0'] });
    f.load.mockImplementation(async () => {
      const shell = series(P, 1, { n: 36, step: 5, unsupported: true });
      sets.push(shell);
      setTimeout(() => (shell.unsupported = false), 700);
      return undefined;
    });
    const shown = await f.show({ today: [f.image(axial, 30)] });
    expect(f.load).toHaveBeenCalledWith(P);
    expect(shown.state).toBe('up');
    expect(f.at(PRIOR)).toEqual([`ds-${P}.1`, 18]);
  });
  it('says there are no images, and leaves the layout: none in the archive, a scout alone, or a report', async () => {
    const scout = series(P, 9, { n: 1, description: 'TOPOGRAM' });
    const report = series(P, 8, { n: 1, modality: 'SR' });
    await inTurn([[], [scout], [report]], async theirs => {
      const f = fakeViewer([axial, ...theirs], { 'vp-0': OPEN['vp-0'] });
      expect((await f.show({ today: [f.image(axial, 30)] })).state).toBe('none');
      expect(f.layouts).toHaveLength(0);
      expect(f.pair.onScreen()).toBe(false);
    });
  });
  it('hangs nothing once it is not wanted any more', async () => {
    const sets = [axial];
    const f = fakeViewer(sets, { 'vp-0': OPEN['vp-0'] });
    let wanted = true;
    f.load.mockImplementation(async () => {
      wanted = false;
      sets.push(priorAxial);
      return undefined;
    });
    await f.show({ today: [f.image(axial, 30)] }, () => wanted);
    expect(f.layouts).toHaveLength(0);
  });
});

describe('the words having come after the pictures', () => {
  it("takes the prior's pane to the image its record names, unless the reader has rolled it", async () => {
    const f = fakeViewer(ALL, OPEN);
    await f.show({ today: [f.image(axial, 30)] });
    expect(f.pair.toNamed(f.image(priorBone, 3))).toBeNull(); // (another series than the one hung)
    expect(f.pair.toNamed(f.image(priorAxial, 21))).toMatchObject({ exact: true });
    expect(f.at(PRIOR)?.[1]).toBe(21);
    const g = fakeViewer(ALL, OPEN);
    await g.show({ today: [g.image(axial, 30)] });
    g.views.get(PRIOR)!.index = 19;
    expect(g.pair.toNamed(g.image(priorAxial, 21))).toBeNull();
    expect(g.at(PRIOR)?.[1]).toBe(19);
  });
});
