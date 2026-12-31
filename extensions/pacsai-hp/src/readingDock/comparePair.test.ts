/**
 * Rev 11 milestone 19, PR 1 (F108): two studies beside each other for one finding, over fake services.
 * Everything here is invented.
 */
jest.mock('@ohif/core', () => ({ classes: { ImageSet: class {} } }));

import {
  COMPARE_LINK,
  endCompared,
  forgetLinks,
  goesAlone,
  linkMarkOf,
  offerLinks,
  pressLink,
  setLinkHost,
  type Pane,
} from '../sync/paneLink';
import { setMetadataReader } from '../sync/stackPlaces';
import { COMPARE_PANES } from './compareModel';
import { createComparePair } from './comparePair';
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
  /** Numbered from the other end. */
  upwards?: boolean;
  /** No instance says where it is (an ultrasound). */
  placeless?: boolean;
  side?: 'L' | 'R';
  /** One instance of this many frames. */
  frames?: number;
  /** Goes over the same levels so many times (a dynamic); begins with a picture taken across them (a planning one). */
  passes?: number;
  stray?: boolean;
}
const series = (study: string, number: number, o: SeriesOptions) => {
  const { n, step = 3, orientation = AXIAL, kernel = 'B30f', exam = 'CT ABDOMEN' } = o;
  const uid = `${study}.${number}`;
  const level = (i: number) => (o.stray ? (i ? 1 - i : 400) : -(i % (n / (o.passes ?? 1))));
  const instances = Array.from({ length: n }, (_, i) => ({
    SOPInstanceUID: `${uid}.${i + 1}`,
    SeriesInstanceUID: uid,
    InstanceNumber: i + 1,
    imageId: `wadors:/studies/${study}/series/${uid}/instances/${uid}.${i + 1}/frames/1`,
    ...(o.side ? { Laterality: o.side } : {}),
    ...(o.placeless
      ? {}
      : {
          ImageOrientationPatient: orientation,
          ImagePositionPatient:
            orientation === AXIAL
              ? [0, 0, (o.upwards ? i - n : level(i)) * step]
              : [0, i * step, 0],
        }),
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
    numImageFrames: o.frames ?? n,
    unsupported: o.unsupported === true,
    isAllInOne: o.allInOne === true,
    images: instances,
    instances,
  };
};
type Series = ReturnType<typeof series>;
const idsOf = (d: Series): string[] =>
  d.instances.length === 1
    ? Array.from(
        { length: d.numImageFrames },
        (_, k) => `${d.instances[0].imageId.slice(0, -1)}${k + 1}`
      )
    : d.instances.map(i => i.imageId);

function fakeViewer(sets: Series[], shown: Record<string, { ds: string; index: number }>) {
  const views = new Map<
    string,
    { index: number; target?: number; voiRange?: { lower: number; upper: number } }
  >();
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
        const [was, seen] = [state.viewports as Map<string, any>, new Map(views)];
        state.viewports = new Map(
          viewports.map(x => [
            x.viewportOptions.viewportId,
            { ...x, viewportId: x.viewportOptions.viewportId },
          ])
        );
        state.activeViewportId = o.activeViewportId;
        views.clear();
        // (as OHIF does: a pane whose series and options are the same by value is not set up again)
        const same = (x: any, y: any) =>
          !!y &&
          [(z: any) => z.displaySetInstanceUIDs, (z: any) => z.displaySetOptions].every(
            of => JSON.stringify(of(x)) === JSON.stringify(of(y))
          );
        viewports.forEach(x => {
          const id = x.viewportOptions.viewportId;
          views.set(
            id,
            same(x, was.get(id))
              ? (seen.get(id) as { index: number })
              : { index: x.viewportOptions.initialImageOptions.index }
          );
        });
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
              getImageIds: () => idsOf(ds),
              getCurrentImageIdIndex: () => view.index,
              // (cornerstone's: an old one after a jump that was no roll)
              getTargetImageIdIndex: () => view.target ?? view.index,
              getCurrentImageId: () => idsOf(ds)[view.index],
              // (as a roll: a stack moved by its index alone keeps its scroll bar and its next roll behind)
              setImageIdIndex: () => {
                throw new Error('not by its index');
              },
              setViewReference: ({ referencedImageId }: { referencedImageId: string }) => {
                view.index = idsOf(ds).indexOf(referencedImageId);
                view.target = undefined;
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
  const load = jest.fn(async () => false);
  // the studies all of whose series have come
  const come = new Set([A, P]);
  // (whether a pair's own panes are on screen; whether a tool is in use)
  const turn = { over: false, free: true, hung: 0 };
  const pair = createComparePair(() => services as never, window, {
    load,
    loaded: study => come.has(study),
  });
  const image = (d: Series, i: number): ViewerImage => ({
    studyInstanceUid: d.StudyInstanceUID,
    seriesInstanceUid: d.SeriesInstanceUID,
    sopInstanceUid: d.instances[i].SOPInstanceUID,
    frame: 1,
    seriesNumber: d.SeriesNumber,
    instanceNumber: i + 1,
  });
  interface Asks {
    finding?: ViewerImage | null;
    onScreen?: ViewerImage | null;
    priorStudy?: string;
    named?: ViewerImage | null;
  }
  /** Asked for; what is given may change while it is on its way. */
  const show = async (asks: Asks = {}, wanted: () => boolean = () => true) => {
    let ended = false;
    const done = pair.show(
      {
        study: A,
        finding: () => asks.finding ?? null,
        onScreen: () => asks.onScreen ?? null,
        priorStudy: asks.priorStudy ?? P,
        named: () => asks.named ?? null,
      },
      {
        wanted,
        free: () => turn.free,
        onHang: () => {
          const { over } = turn;
          Object.assign(turn, { over: true, hung: turn.hung + 1 });
          return over;
        },
      }
    );
    void done.then(() => (ended = true));
    for (let i = 0; i < 1600 && !ended; i++) {
      await jest.advanceTimersByTimeAsync(50);
    }
    return done;
  };
  const at = (id: string) => {
    const vp = state.viewports.get(id);
    return vp ? [vp.displaySetInstanceUIDs?.[0], views.get(id)?.index] : null;
  };
  return { services, state, layouts, views, pair, load, come, turn, image, show, at };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());
/** (the test build takes no await inside a for...of) */
const inTurn = async <T>(list: readonly T[], run: (one: T) => Promise<void>) => {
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
    const shown = await f.show({ finding: f.image(axial, 30) });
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
    await f.show({ finding: f.image(coronal, 10) });
    expect(f.at(TODAY)).toEqual([coronal.displaySetInstanceUID, 10]);
    expect(f.at(PRIOR)).toEqual([priorCoronal.displaySetInstanceUID, 10]);
  });

  it('takes the first image asked for that is here: the finding’s own, else the one on screen', async () => {
    const f = fakeViewer(ALL, OPEN);
    const gone = { ...f.image(axial, 4), sopInstanceUid: '9.9.9', seriesInstanceUid: '9.9' };
    await f.show({ finding: gone, onScreen: f.image(axial, 12) });
    expect(f.at(TODAY)).toEqual([axial.displaySetInstanceUID, 12]);
  });

  it("opens on the image the prior's record names, whatever its series", async () => {
    const f = fakeViewer(ALL, OPEN);
    const shown = await f.show({ finding: f.image(axial, 30), named: f.image(priorBone, 7) });
    expect(shown.exact).toBe(true);
    expect(f.at(PRIOR)).toEqual([priorBone.displaySetInstanceUID, 7]);
  });

  it("opens both with today's window, for a CT series of the same kind alone", async () => {
    const f = fakeViewer(ALL, OPEN);
    f.views.get('vp-0')!.voiRange = { lower: -20, upper: 180 };
    await f.show({ finding: f.image(axial, 30) });
    const voi = f.layouts[0].viewports.map(x => x.displaySetOptions[0].voi);
    expect(voi[0]).toEqual({ windowWidth: 201, windowCenter: 80.5 });
    expect(voi[1]).toEqual(voi[0]);
    const g = fakeViewer([axial, priorBone], OPEN);
    g.views.get('vp-0')!.voiRange = { lower: -20, upper: 180 };
    await g.show({ finding: g.image(axial, 30) });
    expect(g.layouts[0].viewports.map(x => !!x.displaySetOptions[0].voi)).toEqual([true, false]);
  });

  it("keeps each pane's view under a name of its own, a new one at each hang", async () => {
    const f = fakeViewer(ALL, OPEN);
    await f.show({ finding: f.image(axial, 30) });
    await f.show({ finding: f.image(coronal, 5) });
    const names = f.layouts.flatMap(l =>
      l.viewports.map(x => x.viewportOptions.presentationIds.positionPresentationId)
    );
    expect(new Set(names).size).toBe(4);
  });

  it('beside another prior, today’s pane stays as it is: its slice, its window, whatever the reader did in it', async () => {
    const other = series('1.2.840.1.3', 1, { n: 30, step: 5 });
    const f = fakeViewer([...ALL, other], OPEN);
    f.come.add('1.2.840.1.3');
    await f.show({ finding: f.image(axial, 30) });
    const todays = Object.assign(f.views.get(TODAY)!, {
      index: 44,
      voiRange: { lower: 5, upper: 95 },
    });
    await f.show({ onScreen: f.image(axial, 44), priorStudy: '1.2.840.1.3' });
    expect(f.views.get(TODAY)).toBe(todays);
    expect(todays).toEqual({ index: 44, voiRange: { lower: 5, upper: 95 } });
    // the other opens at that level, in the window today's has now, under a name of its own
    expect(f.at(PRIOR)).toEqual([other.displaySetInstanceUID, 22]);
    const [first, second] = f.layouts.map(l => l.viewports[1]);
    expect(second.displaySetOptions[0].voi).toEqual({ windowWidth: 91, windowCenter: 50.5 });
    expect(second.viewportOptions.presentationIds).not.toEqual(
      first.viewportOptions.presentationIds
    );
  });

  it('for another finding on the same two series, moves the slices and hangs nothing again', async () => {
    const f = fakeViewer(ALL, OPEN);
    await f.show({ finding: f.image(axial, 30) });
    await f.show({ finding: f.image(axial, 59) });
    expect(f.layouts).toHaveLength(1);
    expect([f.at(TODAY)?.[1], f.at(PRIOR)?.[1]]).toEqual([59, 35]);
  });

  it('asked for again after the CT findings took today elsewhere, goes to the finding’s image', async () => {
    const f = fakeViewer(ALL, OPEN);
    await f.show({ finding: f.image(axial, 30) });
    Object.assign(f.views.get(TODAY)!, { index: 20, target: 30 });
    await f.show({ finding: f.image(axial, 30) });
    expect([f.at(TODAY)?.[1], f.at(PRIOR)?.[1]]).toEqual([30, 18]);
  });

  it('for one whose image nobody knows, leaves the two where the reader has lined them up', async () => {
    const f = fakeViewer(ALL, OPEN);
    await f.show({ finding: f.image(axial, 30) });
    [f.views.get(TODAY)!.index, f.views.get(PRIOR)!.index] = [40, 31];
    expect(await f.show({ onScreen: f.image(axial, 40) })).toMatchObject({ still: true });
    expect([f.at(TODAY)?.[1], f.at(PRIOR)?.[1]]).toEqual([40, 31]);
    // (its words come later with the image that report's record names: the prior's pane was not rolled since)
    expect(f.pair.toNamed(f.image(priorAxial, 21))).toMatchObject({ exact: true, still: false });
  });

  it('is put up anew after a Return, whatever the grid still tells of the panes that went', async () => {
    const f = fakeViewer(ALL, OPEN);
    await f.show({ finding: f.image(axial, 30) });
    f.turn.over = false;
    await f.show({ finding: f.image(axial, 30) });
    expect(f.layouts).toHaveLength(2);
  });

  it('goes up only once a measurement half drawn is finished', async () => {
    const f = fakeViewer(ALL, OPEN);
    f.turn.free = false;
    setTimeout(() => {
      expect(f.layouts).toHaveLength(0);
      f.turn.free = true;
    }, 3000);
    expect((await f.show({ finding: f.image(axial, 30) })).state).toBe('up');
  });

  it('opens each pane once: one the reader rolls while the other’s images come is not pulled back', async () => {
    const f = fakeViewer(ALL, OPEN);
    const { getCornerstoneViewport } = f.services.cornerstoneViewportService;
    let there = false;
    f.services.cornerstoneViewportService.getCornerstoneViewport = id =>
      id === PRIOR && !there ? null : getCornerstoneViewport(id);
    setTimeout(() => (f.views.get(TODAY)!.index = 41), 900);
    setTimeout(() => (there = true), 2000);
    await f.show({ finding: f.image(axial, 30) });
    expect([f.at(TODAY)?.[1], f.at(PRIOR)?.[1]]).toEqual([41, 18]);
  });
});

describe('the series of a prior that is as one of today’s, for a page of the two (PR 3)', () => {
  const likeOf = (sets: Series[], today: Series, studies = [P]) => {
    const v = fakeViewer(sets, { v: { ds: today.displaySetInstanceUID, index: 0 } });
    const pair = createComparePair(() => v.services as never, window, {
      load: async () => true,
      loaded: () => true,
    });
    return pair.likeOf(today.displaySetInstanceUID, studies);
  };
  const film = (study: string, n: number, view: string, exam = 'XR CHEST 2 VIEWS') => {
    const d = series(study, n, { n: 1, modality: 'CR', placeless: true, exam });
    d.instances.forEach(i => Object.assign(i, view ? { ViewPosition: view } : {}));
    return d;
  };

  it('of its plane and kind, the nearest in thickness', () => {
    const today = series(A, 1, { n: 40 });
    const [cor, lung, thin, like] = [
      series(P, 1, { n: 40, orientation: CORONAL }),
      series(P, 2, { n: 40, kernel: 'B70f' }),
      series(P, 3, { n: 200, step: 1 }),
      series(P, 4, { n: 30, step: 4 }),
    ];
    expect(likeOf([today, cor, lung, thin, like], today)).toBe(like.displaySetInstanceUID);
    expect(likeOf([today, cor, lung], today)).toBeNull();
    expect(likeOf([today, thin], today, [])).toBeNull();
  });

  it('a film’s own view; where the views are not named, the one with its place among them', () => {
    const named = [film(A, 1, 'PA'), film(A, 2, 'LL'), film(P, 1, 'LL'), film(P, 2, 'PA')];
    expect(likeOf(named, named[1])).toBe(named[2].displaySetInstanceUID);
    const bare = [film(A, 1, ''), film(A, 2, ''), film(P, 1, ''), film(P, 2, '')];
    expect(bare.slice(0, 2).map(d => likeOf(bare, d))).toEqual(
      bare.slice(2).map(d => d.displaySetInstanceUID)
    );
    expect(likeOf(bare.slice(0, 3), bare[1])).toBe(bare[2].displaySetInstanceUID);
  });

  it('one whose view is not named may be it; one that is named otherwise is not', () => {
    const films = [film(A, 1, 'PA'), film(A, 2, 'LL'), film(P, 1, 'PA'), film(P, 2, '')];
    expect(likeOf(films, films[1])).toBe(films[3].displaySetInstanceUID);
  });

  it('never of the other side, nor of another part of the body, nor of another modality', () => {
    const plain = series(A, 1, { n: 40 });
    const mr = series(P, 1, { n: 40, modality: 'MR', exam: 'MR ABDOMEN' });
    expect(likeOf([plain, mr], plain)).toBeNull();
    const today = series(A, 1, { n: 40, side: 'L' });
    expect(likeOf([today, series(P, 1, { n: 40, side: 'R' })], today)).toBeNull();
    const chest = series(P, 1, { n: 40, exam: 'CT CHEST' });
    const abdomen = series(A, 1, { n: 40, exam: 'CT ABDOMEN' });
    expect(likeOf([abdomen, chest], abdomen)).toBeNull();
    // and nothing for one the viewer does not have
    expect(likeOf([abdomen], { ...abdomen, displaySetInstanceUID: 'gone' } as Series)).toBeNull();
  });
});

describe('what is said of them', () => {
  it('another part of the body, by the exams’ own names', async () => {
    const chest = series(P, 1, { n: 60, exam: 'CT CHEST' });
    const f = fakeViewer([axial, chest], OPEN);
    expect((await f.show({ finding: f.image(axial, 3) })).reach).toBe('other-part');
  });
  it('and not of exams that overlap: another part only where they have none in common', async () => {
    const exams = [
      ['CT CHEST ABDOMEN PELVIS', 'CT ABDOMEN PELVIS', 'same'],
      ['CTA HEAD AND NECK', 'CTA NECK', 'same'],
      ['MRI CERVICAL SPINE', 'MRI LUMBAR SPINE', 'other-part'],
    ] as const;
    await inTurn(exams, async ([mine, theirs, reach]) => {
      const now = series(A, 1, { n: 60, exam: mine });
      const f = fakeViewer([now, series(P, 1, { n: 60, exam: theirs })], OPEN);
      expect((await f.show({ finding: f.image(now, 3) })).reach).toBe(reach);
      const [then, today] = [
        series(P, 1, { n: 60, exam: mine }),
        series(A, 1, { n: 60, exam: theirs }),
      ];
      const g = fakeViewer([today, then], OPEN);
      expect((await g.show({ finding: g.image(today, 3) })).reach).toBe(reach);
    });
  });
  it('another range, where one scan is under four fifths of the other', async () => {
    // today reaches 177 mm; 142 is 80 % of it
    const reaches = [
      [30, 'same'],
      [28, 'other-range'],
    ] as const;
    await inTurn(reaches, async ([n, reach]) => {
      const f = fakeViewer([axial, series(P, 1, { n, step: 5 })], OPEN);
      expect((await f.show({ finding: f.image(axial, 3) })).reach).toBe(reach);
    });
  });
});

describe('the level, as far as the images tell it', () => {
  it('goes by where the scans begin, not by their numbers: one numbered from the other end', async () => {
    const f = fakeViewer([axial, series(P, 1, { n: 36, step: 5, upwards: true })], OPEN);
    const shown = await f.show({ finding: f.image(axial, 10) });
    expect(shown.reach).toBe('same');
    expect(f.at(PRIOR)?.[1]).toBe(29); // (36 - 1 - 6, as the like series numbered the same way opens on 6)
  });
  it('is not told by an ultrasound’s pictures, nor by a clip’s frames', async () => {
    const us = (study: string, n: number, frames?: number) =>
      series(study, 1, { n, placeless: true, modality: 'US', exam: 'US PROBE', frames });
    const pictures = us(A, 40);
    const f = fakeViewer([pictures, us(P, 30)], OPEN);
    expect((await f.show({ finding: f.image(pictures, 20) })).reach).toBe('unknown');
    const clip = us(A, 1, 40);
    const g = fakeViewer([clip, us(P, 1, 200)], OPEN);
    const shown = await g.show({ finding: { ...g.image(clip, 0), frame: 20 } });
    expect(shown).toMatchObject({
      reach: 'unknown',
      today: { images: 40 },
      prior: { images: 200 },
    });
    expect([g.at(TODAY)?.[1], g.at(PRIOR)?.[1]]).toEqual([19, 97]);
  });
  it('and the other side is said to be the other side', async () => {
    const knee = { n: 1, modality: 'DX', exam: 'XR KNEE', placeless: true } as const;
    const left = series(A, 1, { ...knee, side: 'L' });
    const f = fakeViewer([left, series(P, 1, { ...knee, side: 'R' })], OPEN);
    expect((await f.show({ finding: f.image(left, 0) })).reach).toBe('other-side');
    const g = fakeViewer([left, series(P, 1, { ...knee, side: 'L' })], OPEN);
    expect((await g.show({ finding: g.image(left, 0) })).reach).toBe('unknown');
  });
  it('where that exam has both sides, today’s is taken, whichever it lists first', async () => {
    const knee = { n: 1, modality: 'DX', exam: 'XR KNEES', placeless: true } as const;
    const left = series(A, 1, { ...knee, side: 'L' });
    const both = [series(P, 1, { ...knee, side: 'R' }), series(P, 2, { ...knee, side: 'L' })];
    const f = fakeViewer([left, ...both], OPEN);
    expect((await f.show({ finding: f.image(left, 0) })).reach).toBe('unknown');
    expect(f.at(PRIOR)?.[0]).toBe(`ds-${P}.2`);
  });
  it('by the exams’ names where the images do not say it; "left lateral" of a chest is no side', async () => {
    const mr = { n: 30, modality: 'MR' } as const;
    const left = series(A, 1, { ...mr, exam: 'MRI KNEE LEFT' });
    const f = fakeViewer([left, series(P, 1, { ...mr, exam: 'MRI KNEE RIGHT' })], OPEN);
    expect((await f.show({ finding: f.image(left, 3) })).reach).toBe('other-side');
    const film = { n: 1, modality: 'DX', exam: 'XR CHEST', placeless: true } as const;
    const lateral = series(A, 1, { ...film, description: 'LEFT LATERAL' });
    const g = fakeViewer([lateral, series(P, 1, { ...film, description: 'RIGHT LATERAL' })], OPEN);
    expect((await g.show({ finding: g.image(lateral, 0) })).reach).toBe('unknown');
  });
  it('is not told where a series does not go one way: a dynamic’s passes, a planning picture before it', async () => {
    const odd = [
      ...[2, 3, 4, 5].map(passes => series(P, 1, { n: 60, passes })),
      series(P, 1, { n: 60, stray: true }),
    ];
    await inTurn(odd, async theirs => {
      const f = fakeViewer([axial, theirs], OPEN);
      expect((await f.show({ finding: f.image(axial, 30) })).reach).toBe('unknown');
    });
  });
});

describe('how the two roll together (PR 2, F110)', () => {
  // today 60 x 3 mm; the prior 36 x 5 mm, its space 20 mm lower for the same place
  const prior = series(P, 1, { n: 36, step: 5 });
  const all = [axial, prior];
  const find = (id: string) =>
    all.flatMap(d => d.instances).find(i => i.imageId === id) as Record<string, any> | undefined;
  /** The panes as they are, for the marks. */
  const seen = (f: ReturnType<typeof fakeViewer>) =>
    setLinkHost({
      panes: () =>
        [...f.services.viewportGridService.getState().viewports.values()].flatMap((v: any) =>
          (v.viewportOptions.syncGroups ?? []).map((g: any) => ({
            viewportId: v.viewportId,
            link: g.id,
            anyPlane: false,
          }))
        ),
      pane: id => {
        const [ds, index] = f.at(id) ?? [];
        const d = all.find(x => x.displaySetInstanceUID === ds);
        return d ? { viewportId: id, ids: idsOf(d), index: index as number } : null;
      },
      isPrior: study => study === P,
      isToday: study => study !== P,
      inOnePlane: () => false,
      about: (_, to) => to.index,
      send: () => undefined,
      rest: () => undefined,
    });
  const pane = (viewportId: string, d: Series, index: number) => ({
    viewportId,
    ids: idsOf(d),
    index,
  });
  beforeEach(() => {
    setMetadataReader((module, id) => {
      const i = find(id);
      return module === 'generalSeriesModule'
        ? {
            studyInstanceUID: i?.SeriesInstanceUID.startsWith(P) ? P : A,
            seriesInstanceUID: i?.SeriesInstanceUID,
          }
        : {
            frameOfReferenceUID: i?.SeriesInstanceUID.startsWith(P) ? 'SP' : 'SA',
            rowCosines: i?.ImageOrientationPatient.slice(0, 3),
            columnCosines: i?.ImageOrientationPatient.slice(3),
            imagePositionPatient: i?.ImagePositionPatient,
          };
    });
    offerLinks(true);
    forgetLinks();
  });
  afterEach(() => {
    offerLinks(false);
    forgetLinks();
  });

  /** On one of their pages, the prior rolled to an image by itself beside today's. */
  const linedUpOnAPage = (theirs: number, mine: number) => {
    const panes: Record<string, Pane> = {
      t: pane('t', axial, mine),
      p: pane('p', prior, theirs),
    };
    setLinkHost({
      panes: () => ['t', 'p'].map(viewportId => ({ viewportId, link: 'page', anyPlane: false })),
      pane: id => panes[id],
      isPrior: study => study === P,
      isToday: study => study !== P,
      inOnePlane: () => false,
      about: () => 0,
      send: () => undefined,
      rest: () => undefined,
    });
    goesAlone('p', theirs);
  };

  it('opens apart, with a link of its own, and says how to line the two up', async () => {
    const f = fakeViewer(all, OPEN);
    seen(f);
    expect(await f.show({ finding: f.image(axial, 30) })).toMatchObject({ links: true });
    expect(f.layouts[0].viewports.map(v => v.viewportOptions.syncGroups)).toEqual(
      [0, 1].map(() => [{ type: 'pacsaiscroll', id: COMPARE_LINK, source: true, target: true }])
    );
    expect([TODAY, PRIOR].map(linkMarkOf)).toEqual(['apart', 'apart']);
  });
  it('says nothing of it where the images do not say where they lie: two ultrasounds', async () => {
    const us = (study: string) => {
      const d = series(study, 9, { n: 20, modality: 'US' });
      for (const i of d.instances) {
        delete (i as { ImagePositionPatient?: unknown }).ImagePositionPatient;
      }
      return d;
    };
    const [mine, theirs] = [us(A), us(P)];
    const f = fakeViewer([mine, theirs], { 'vp-0': OPEN['vp-0'] });
    const shown = await f.show({ finding: f.image(mine, 5) });
    expect([shown.state, shown.reach]).toEqual(['up', 'unknown']);
    expect(shown).not.toHaveProperty('links');
  });
  it.each([
    [60, 'CT', true],
    [60, 'PT', true],
    [86, 'CT', undefined],
  ])(
    'of a head that lay turned by %s degrees (%s) it says so: %s',
    async (degrees, modality, links) => {
      const [sin, cos] = [Math.sin, Math.cos].map(f => f((degrees * Math.PI) / 180));
      const mine = series(A, 7, { n: 60, step: 3, description: 'HEAD AX', modality });
      const theirs = series(P, 7, { n: 36, step: 5, description: 'HEAD AX', modality });
      theirs.instances.forEach((i, k) =>
        Object.assign(i, {
          ImageOrientationPatient: [1, 0, 0, 0, cos, sin],
          ImagePositionPatient: [0, k * 5 * sin, -k * 5 * cos],
        })
      );
      all.push(mine, theirs);
      const f = fakeViewer([mine, theirs], { 'vp-0': OPEN['vp-0'] });
      const shown = await f.show({ finding: f.image(mine, 5) });
      all.splice(-2);
      expect(shown.links).toBe(links);
    }
  );
  it('linked by the reader before the words came, neither pane goes to the image they name', async () => {
    const f = fakeViewer(all, OPEN);
    seen(f);
    await f.show({ finding: f.image(axial, 30) });
    pressLink(PRIOR);
    const at = f.at(PRIOR)?.[1];
    expect(f.pair.toNamed(f.image(prior, 3))).toBeNull();
    expect(f.at(PRIOR)?.[1]).toBe(at);
    pressLink(PRIOR);
    expect(f.pair.toNamed(f.image(prior, 3))).toMatchObject({ exact: true });
  });
  it('is as it was where linked scrolling is off', async () => {
    offerLinks(false);
    const f = fakeViewer(all, OPEN);
    expect(await f.show({ finding: f.image(axial, 30) })).not.toHaveProperty('links');
    expect(f.layouts[0].viewports.map(v => v.viewportOptions.syncGroups)).toEqual([[], []]);
  });
  it('opens at the level the reader has lined the two exams up at, on their pages or in it', async () => {
    // on a page: today's 30th (-90 mm) beside the prior's 22nd (-110 mm)
    linedUpOnAPage(22, 30);
    const f = fakeViewer(all, OPEN);
    seen(f);
    expect(await f.show({ finding: f.image(axial, 30) })).toMatchObject({ lined: 'at' });
    expect(f.at(PRIOR)?.[1]).toBe(22);
    // in it, the reader makes it the 20th: another finding of the two goes by that, and they are apart again
    f.views.get(PRIOR)!.index = 20;
    pressLink(PRIOR);
    expect(linkMarkOf(PRIOR)).toBe('here');
    await f.show({ finding: f.image(axial, 45) });
    expect(f.at(PRIOR)?.[1]).toBe(29);
    expect(linkMarkOf(PRIOR)).toBe('apart');
    // one that moves neither leaves the link the reader made
    pressLink(PRIOR);
    await f.show({ onScreen: f.image(axial, 45) });
    expect(linkMarkOf(PRIOR)).toBe('here');
    // over, the page's own is what is known
    endCompared();
    f.turn.over = false;
    await f.show({ finding: f.image(axial, 30) });
    expect(f.at(PRIOR)?.[1]).toBe(22);
  });
  it('says so where that scan has ended before the level', async () => {
    linedUpOnAPage(35, 10);
    const f = fakeViewer(all, OPEN);
    expect(await f.show({ finding: f.image(axial, 50) })).toMatchObject({ lined: 'past' });
    expect(f.at(PRIOR)?.[1]).toBe(35);
  });
  it('goes to the very image that report’s record names, lined up or not', async () => {
    linedUpOnAPage(22, 30);
    const f = fakeViewer(all, OPEN);
    const shown = await f.show({ finding: f.image(axial, 30), named: f.image(prior, 7) });
    expect(shown).toMatchObject({ exact: true });
    expect(shown).not.toHaveProperty('lined');
    expect(f.at(PRIOR)?.[1]).toBe(7);
  });
});

describe('what the reader does with the panes', () => {
  it('another exam put in one of them is noticed; another series of its own exam is not', async () => {
    const f = fakeViewer(ALL, OPEN);
    await f.show({ finding: f.image(axial, 30) });
    expect(f.pair.strayed([A, P])).toBe(false);
    f.state.viewports.get(PRIOR)!.displaySetInstanceUIDs = [priorCoronal.displaySetInstanceUID];
    expect(f.pair.strayed([A, P])).toBe(false);
    f.state.viewports.get(PRIOR)!.displaySetInstanceUIDs = [coronal.displaySetInstanceUID];
    expect(f.pair.strayed([A, P])).toBe(true);
  });
  it('another layout before their images came: it does not go on waiting for them', async () => {
    const f = fakeViewer(ALL, OPEN);
    f.services.cornerstoneViewportService.getCornerstoneViewport = () => null;
    const asked = Date.now();
    setTimeout(() => {
      f.state.viewports = new Map();
    }, 400);
    await f.show({ finding: f.image(axial, 30) });
    expect(Date.now() - asked).toBeLessThan(1000);
    expect(f.pair.onScreen()).toBe(false);
  });
});

describe('a prior that is not here yet, or has nothing to show', () => {
  /** A viewer whose prior comes series by series, each so many milliseconds after it is asked for; then all is told. */
  const comes = (
    later: Array<[number, Series]>,
    told: number | null,
    fails = false,
    flagged = true
  ) => {
    const sets = [axial];
    const f = fakeViewer(sets, { 'vp-0': OPEN['vp-0'] });
    f.come.delete(P);
    f.load.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          later.forEach(([ms, d]) => setTimeout(() => sets.push(d), ms));
          if (told !== null) {
            setTimeout(() => {
              if (!fails && flagged) {
                f.come.add(P);
              }
              if (fails) {
                reject(new Error('no'));
              } else {
                resolve(true);
              }
            }, told);
          }
        })
    );
    return f;
  };
  const coronal = series(P, 4, { n: 40, orientation: CORONAL });
  const thick = series(P, 1, { n: 36, step: 5 });

  it('is asked for, and hung once its series are here, however long the archive takes', async () => {
    const f = comes([[41_000, thick]], 41_000);
    const shown = await f.show({ finding: f.image(axial, 30) });
    expect(f.load).toHaveBeenCalledWith(P);
    expect(shown.state).toBe('up');
    expect(f.at(PRIOR)).toEqual([`ds-${P}.1`, 18]);
    expect(f.turn.hung).toBe(1);
  });
  it('is not taken by the first of its series to come: the axial, though the coronal was here before it', async () => {
    const f = comes(
      [
        [200, coronal],
        [1900, thick],
      ],
      2000
    );
    await f.show({ finding: f.image(axial, 30) });
    expect(f.at(PRIOR)?.[0]).toBe(`ds-${P}.1`);
  });
  it('is hung at once where nothing could be more like: the rest may still be on its way', async () => {
    const f = comes([[200, series(P, 1, { n: 56, step: 3 })]], null);
    const shown = await f.show({ finding: f.image(axial, 30) });
    expect(shown).toMatchObject({ state: 'up', partial: true });
  });
  it('is not taken by one as like that covers a part of it: the full one, though that comes last', async () => {
    const f = comes(
      [
        [200, series(P, 1, { n: 14 })],
        [2500, series(P, 2, { n: 60 })],
      ],
      null
    );
    await f.show({ finding: f.image(axial, 30) });
    expect(f.at(PRIOR)?.[0]).toBe(`ds-${P}.2`);
  });
  it('opens where the reader is by then, and on the image its record names, heard of meanwhile', async () => {
    const f = comes([[4000, thick]], 4000);
    const asks = { onScreen: f.image(axial, 30), named: null as ViewerImage | null };
    setTimeout(() => {
      asks.onScreen = f.image(axial, 53);
      asks.named = f.image(thick, 7);
    }, 2000);
    const shown = await f.show(asks);
    expect(shown.exact).toBe(true);
    expect([f.at(TODAY)?.[1], f.at(PRIOR)?.[1]]).toEqual([53, 7]);
  });
  it('waits for the series that holds the image its record names', async () => {
    const f = comes(
      [
        [200, series(P, 1, { n: 60, step: 3 })],
        [2500, coronal],
      ],
      6000
    );
    const shown = await f.show({ finding: f.image(axial, 30), named: f.image(coronal, 7) });
    expect(shown.exact).toBe(true);
    expect(f.at(PRIOR)).toEqual([`ds-${P}.4`, 7]);
  });
  it('of which the archive has nothing: said as soon as it says so', async () => {
    const f = comes([], 900, false, false);
    const at = Date.now();
    expect((await f.show({ finding: f.image(axial, 30) })).state).toBe('none');
    expect(Date.now() - at).toBeLessThan(1200);
  });
  it('that could not be read is not said to have no images; what of it came is shown, as a part of it', async () => {
    expect((await comes([], 500, true).show()).state).toBe('failed');
    const f = comes([[300, coronal]], 500, true);
    expect(await f.show({ finding: f.image(axial, 30) })).toMatchObject({
      state: 'up',
      partial: true,
    });
    // and the next finding does not wait for it again, unless more of it has come since
    f.load.mockImplementation(async () => false);
    const wait = async (i: number) => {
      const at = Date.now();
      await f.show({ finding: f.image(axial, i) });
      return Date.now() - at;
    };
    expect(await wait(12)).toBeLessThan(200);
    (f.services.displaySetService.getActiveDisplaySets() as Series[]).push(series(P, 5, { n: 9 }));
    expect(await wait(13)).toBeGreaterThan(14_000);
  });
  it('that failed and is asked for again is waited for as the first time', async () => {
    const f = comes([], 500, true);
    expect((await f.show({ finding: f.image(axial, 30) })).state).toBe('failed');
    const sets = f.services.displaySetService.getActiveDisplaySets() as Series[];
    f.load.mockImplementation(
      () =>
        new Promise(resolve => {
          setTimeout(() => sets.push(coronal), 300);
          setTimeout(() => sets.push(thick), 2500);
          setTimeout(() => resolve(true), 2600);
        })
    );
    await f.show({ finding: f.image(axial, 30) });
    expect(f.at(PRIOR)?.[0]).toBe(`ds-${P}.1`);
  });
  it('says there are no images, and leaves the layout: none in the archive, a scout alone, or a report', async () => {
    const scout = series(P, 9, { n: 1, description: 'TOPOGRAM' });
    const report = series(P, 8, { n: 1, modality: 'SR' });
    await inTurn([[], [scout], [report]], async theirs => {
      const f = fakeViewer([axial, ...theirs], { 'vp-0': OPEN['vp-0'] });
      expect((await f.show({ finding: f.image(axial, 30) })).state).toBe('none');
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
    await f.show({ finding: f.image(axial, 30) }, () => wanted);
    expect(f.layouts).toHaveLength(0);
  });
});

describe('the words having come after the pictures', () => {
  it("takes the prior's pane to the image its record names, unless the reader has rolled it", async () => {
    const f = fakeViewer(ALL, OPEN);
    await f.show({ finding: f.image(axial, 30) });
    expect(f.pair.toNamed(f.image(priorBone, 3))).toBeNull(); // (another series than the one hung)
    expect(f.pair.toNamed(f.image(priorAxial, 21))).toMatchObject({ exact: true });
    expect(f.at(PRIOR)?.[1]).toBe(21);
    const g = fakeViewer(ALL, OPEN);
    await g.show({ finding: g.image(axial, 30) });
    g.views.get(PRIOR)!.index = 19;
    expect(g.pair.toNamed(g.image(priorAxial, 21))).toBeNull();
    expect(g.at(PRIOR)?.[1]).toBe(19);
  });
});
