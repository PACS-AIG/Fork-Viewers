/**
 * Rev 11 milestone 19, PR 1 (28 Dec 2026; F108): two studies beside each other for one finding.
 *
 * The pair goes up through the grid alone: two panes of its own, with no link between them, so each rolls
 * alone. The layout, its page, the browsing mode and the reader's presets are not touched, and the panes'
 * views are kept under names of their own, so the reader's come back as they were (viewerPlace.restore).
 */
import { isNonImageDisplaySet, isReadableSeries } from '../allinone/buildAllInOneDisplaySet';
import { baseRegion, getBodyPart, getModalityFamily } from '../priors/metadata';
import type { StudyLike } from '../priors/types';
import { getImageKernel } from '../utils/getImageKernel';
import { getImagePlane } from '../utils/getImagePlane';
import {
  asFarDown,
  asLikeAsCanBe,
  COMPARE_PANES,
  likest,
  SAME_REACH,
  weightingOf,
  type PairShown,
  type SeriesFacts,
} from './compareModel';
import {
  imageIdIn,
  instancesOf,
  planeOf,
  sleep,
  VIEW_READY_MS,
  type DisplaySetLike,
  type ViewerImage,
  type ViewerServices,
} from './viewerPlace';

const [TODAY, PRIOR] = COMPARE_PANES;

export interface PairAsk {
  /** The case's study, and the image of it to open on: the first of these that is here. */
  study: string;
  today: ReadonlyArray<ViewerImage | null>;
  priorStudy: string;
  /** The image its report's record names for the words, where it names one. */
  prior: ViewerImage | null;
}

export interface ComparePair {
  /** Puts the two up; stops as soon as `stillWanted` says no. `onHang`, just before: whether that exam had to be
   *  waited for, and the reader may have gone on meanwhile. */
  show: (
    ask: PairAsk,
    stillWanted: () => boolean,
    onHang: (waited: boolean) => void
  ) => Promise<PairShown>;
  /** Whether either of its panes is on screen (one of them made large, too). */
  onScreen: () => boolean;
  /** Whether one of them shows another exam than it was hung with (the reader has put another series there). */
  strayed: () => boolean;
  /** The prior's pane to the image its record names, the words having come after the pictures: not once the
   *  reader has rolled it. Null: left as it is. */
  toNamed: (image: ViewerImage) => PairShown | null;
}

/** The studies of the archive, as this asks for them (priors/selectPrior.ts, OHIF's store). */
export interface StudyLoad {
  /** Asks for a study's series where none is here: true once all have come, false where it did not ask. */
  load: (study: string) => Promise<boolean>;
  /** All of its series have come. (Not told of a study without any.) */
  loaded: (study: string) => boolean;
}

type Series = DisplaySetLike & {
  isAllInOne?: boolean;
  unsupported?: boolean;
  numImageFrames?: number;
};

export function createComparePair(
  services: () => ViewerServices | null,
  win: Window,
  studies: StudyLoad
): ComparePair {
  /** Each hang of the pair keeps its panes' views under a name of its own. */
  let hangs = 0;
  /** What was hung last: its two exams, and the slice the prior's pane was put on. */
  let last: {
    shown: PairShown;
    exams: readonly string[];
    prior: DisplaySetLike;
    index: number;
  } | null = null;
  /** Studies all of whose series have come, as far as this asked for them; and those one of whose series could not
   *  be read, so that what came is all there is. */
  const whole = new Set<string>();
  const inPart = new Set<string>();
  const complete = (study: string) => whole.has(study) || studies.loaded(study);

  const csOf = (s: ViewerServices, viewportId: string) =>
    s.cornerstoneViewportService.getCornerstoneViewport(viewportId) ?? null;
  const setsOf = (s: ViewerServices, study: string): Series[] =>
    (s.displaySetService.getActiveDisplaySets() as Series[]).filter(d => d.StudyInstanceUID === study);
  const seriesOf = (s: ViewerServices, study: string): Series[] => {
    const images = setsOf(s, study).filter(
      d => !d.isAllInOne && !d.unsupported && !isNonImageDisplaySet(d) && instancesOf(d).length > 0
    );
    const readable = images.filter(isReadableSeries);
    // (an ultrasound's pictures are not a scroll, but they are what there is to compare)
    return readable.length ? readable : images.filter(d => d.Modality === 'US');
  };
  const holding = (sets: Series[], image: ViewerImage): Series | undefined =>
    sets.find(
      d => !d.isAllInOne && instancesOf(d).some(i => i?.SOPInstanceUID === image.sopInstanceUid)
    );
  const middle = (d: DisplaySetLike) => instancesOf(d)[Math.floor(instancesOf(d).length / 2)];
  const studyOf = (d: DisplaySetLike): StudyLike => ({
    ...(middle(d) as unknown as StudyLike),
    Modality: String(d.Modality ?? ''),
  });

  const factsOf = (d: DisplaySetLike, siblings: DisplaySetLike[]): SeriesFacts => {
    const at = middle(d) as unknown as Record<string, unknown>;
    const modality = getModalityFamily(studyOf(d)) ?? '';
    const said = String((d as { SeriesDescription?: unknown }).SeriesDescription ?? '');
    const thickness = Number(at?.SliceThickness);
    return {
      modality,
      plane: modality === 'CT' || modality === 'MR' ? (getImagePlane(d, siblings) ?? null) : null,
      kind:
        modality === 'CT'
          ? getImageKernel(d)
          : modality === 'MR'
            ? weightingOf(said)
            : String(at?.ViewPosition ?? ''),
      thickness: Number.isFinite(thickness) && thickness > 0 ? thickness : null,
      images: rollOf(d).length,
    };
  };

  /** A series' images as they roll: one of each instance, or the frames of its only one. */
  const rollOf = (d: DisplaySetLike): Array<Pick<ViewerImage, 'sopInstanceUid' | 'frame'>> => {
    const all = instancesOf(d);
    const frames = all.length === 1 ? Number((d as Series).numImageFrames) || 1 : 1;
    return all.flatMap(i =>
      Array.from({ length: frames }, (_, k) => ({
        sopInstanceUid: String(i?.SOPInstanceUID ?? ''),
        frame: k + 1,
      }))
    );
  };
  const indexIn = (d: DisplaySetLike, image: ViewerImage): number => {
    const roll = rollOf(d);
    const own = roll.findIndex(
      i => i.sopInstanceUid === image.sopInstanceUid && i.frame === image.frame
    );
    return own >= 0 ? own : roll.findIndex(i => i.sopInstanceUid === image.sopInstanceUid);
  };

  /** From a series' first image to its last, in the patient's space; null: they do not say where they are. */
  const courseOf = (d: DisplaySetLike): number[] | null => {
    const all = instancesOf(d);
    const [first, end] = [planeOf(all[0]), planeOf(all[all.length - 1])];
    if (all.length < 2 || !first || !end) {
      return null;
    }
    const far = first.normal.reduce((n, x, i) => n + x * (end.point[i] - first.point[i]), 0);
    return first.normal.map(x => x * far);
  };
  /** Whether two series are numbered from opposite ends. */
  const opposite = (a: number[], b: number[]) =>
    a.reduce((n, x, i) => n + x * b[i], 0) < -0.5 * Math.hypot(...a) * Math.hypot(...b);
  const laterality = (d: DisplaySetLike): string | null => {
    const at = middle(d) as unknown as Record<string, unknown> | undefined;
    const side = String(at?.ImageLaterality || at?.Laterality || '').toUpperCase();
    return side === 'L' || side === 'R' ? side : null;
  };
  const reachBetween = (a: DisplaySetLike, b: DisplaySetLike): PairShown['reach'] => {
    const [x, y] = [a, b].map(d => baseRegion(getBodyPart(studyOf(d))));
    if (x !== 'unknown' && y !== 'unknown' && x !== y) {
      return 'other-part';
    }
    const [side, other] = [laterality(a), laterality(b)];
    if (side && other && side !== other) {
      return 'other-side';
    }
    const [mine, theirs] = [courseOf(a), courseOf(b)];
    if (!mine || !theirs) {
      return 'unknown';
    }
    const [m, n] = [Math.hypot(...mine), Math.hypot(...theirs)];
    return Math.min(m, n) < SAME_REACH * Math.max(m, n) ? 'other-range' : 'same';
  };
  /** The slice of the prior as far down it as today's is down its own, whichever end each is numbered from. */
  const levelIn = (today: DisplaySetLike, at: number, prior: DisplaySetLike): number => {
    const [mine, theirs] = [courseOf(today), courseOf(prior)];
    const of = rollOf(today).length;
    const from = mine && theirs && opposite(mine, theirs) ? of - 1 - at : at;
    return asFarDown(from, of, rollOf(prior).length);
  };

  /** The slice a pane is on its way to, else on. */
  const sliceOf = (cs: NonNullable<ReturnType<typeof csOf>>) =>
    cs.getTargetImageIdIndex?.() ?? cs.getCurrentImageIdIndex?.();
  /** A pane to a slice, as a roll takes it there: its number, its scroll bar and the next roll go on from it. */
  const goTo = (cs: NonNullable<ReturnType<typeof csOf>>, d: DisplaySetLike, index: number) => {
    const image = rollOf(d)[index];
    const id = image && imageIdIn(cs, d, image as ViewerImage);
    if (id && sliceOf(cs) !== index) {
      cs.setViewReference?.({ referencedImageId: id });
      cs.render?.();
    }
  };

  /**
   * That exam's series: at once where one of them is as like as can be (or holds the image named), else once all
   * have come, however long the archive takes. A list half here would have the coronal stand for an axial still on
   * its way, and an exam whose list waits behind today's images (28 Dec 2026, dev: 15 s and more) have none.
   */
  const priorSeries = async (
    s: ViewerServices,
    ask: PairAsk,
    today: SeriesFacts,
    stillWanted: () => boolean
  ): Promise<{ here: Series[]; waited: boolean }> => {
    const study = ask.priorStudy;
    let here = seriesOf(s, study);
    let asked = !here.length || !complete(study);
    if (asked) {
      const settled = (all?: unknown) => {
        asked = false;
        if (all === true) {
          whole.add(study);
        }
      };
      studies.load(study).then(settled, () => settled());
    }
    let [waited, count, since] = [false, -1, 0];
    const enough = (): boolean => {
      const all = setsOf(s, study);
      if (ask.prior ? holding(all, ask.prior) : here.some(d => asLikeAsCanBe(today, factsOf(d, all)))) {
        return true;
      }
      if (here.length !== count || asked) {
        [count, since] = [here.length, Date.now()];
      }
      if (complete(study) || inPart.has(study)) {
        return here.length > 0 || !asked;
      }
      // (a load that failed tells no end: then once nothing more has come for a while)
      if (!asked && Date.now() - since > VIEW_READY_MS) {
        inPart.add(study);
      }
      return inPart.has(study);
    };
    while (stillWanted() && !enough()) {
      waited = true;
      await sleep(win, 100);
      here = seriesOf(s, study);
    }
    return { here, waited };
  };

  const show: ComparePair['show'] = async (ask, stillWanted, onHang) => {
    const nothing = (state: 'none' | 'failed'): PairShown => ({
      state,
      exact: false,
      today: null,
      prior: null,
      reach: 'same',
    });
    const s = services();
    if (!s) {
      return nothing('failed');
    }
    try {
      const mine = setsOf(s, ask.study);
      const own = ask.today.find(image => image && holding(mine, image)) ?? null;
      const today =
        (own && holding(mine, own)) ??
        seriesOf(s, ask.study).sort((a, b) => instancesOf(b).length - instancesOf(a).length)[0];
      if (!today) {
        return nothing('failed');
      }
      const facts = factsOf(today, mine);
      const { here: priors, waited } = await priorSeries(s, ask, facts, stillWanted);
      if (!stillWanted() || !priors.length) {
        return nothing(complete(ask.priorStudy) ? 'none' : 'failed');
      }
      const all = setsOf(s, ask.priorStudy);
      const named = ask.prior && holding(all, ask.prior);
      const like = likest(
        facts,
        priors.map(d => ({ d, facts: factsOf(d, all) }))
      );
      const prior = named ?? (like as { d: Series }).d;
      const shown: PairShown = {
        state: 'up',
        exact: !!named,
        today: facts,
        prior: factsOf(prior, all),
        reach: reachBetween(today, prior),
      };
      const at = own ? indexIn(today, own) : Math.floor(rollOf(today).length / 2);
      const there = named ? indexIn(prior, ask.prior as ViewerImage) : levelIn(today, at, prior);
      const window = windowOn(s, today);
      const sameKind = facts.modality === 'CT' && facts.kind === shown.prior?.kind;
      onHang(waited);
      const until = Date.now() + VIEW_READY_MS;
      await hang(s, [
        { d: today, index: at, window },
        { d: prior, index: there, window: sameKind ? window : null },
      ]);
      last = { shown, exams: [ask.study, ask.priorStudy], prior, index: there };
      const wanted = [
        { id: TODAY, d: today, index: at },
        { id: PRIOR, d: prior, index: there },
      ];
      let hung = false;
      while (stillWanted()) {
        const up = wanted.every(({ id, d }) => {
          const has = s.viewportGridService.getState().viewports.get(id)?.displaySetInstanceUIDs?.[0];
          return has === d.displaySetInstanceUID && !!csOf(s, id)?.getCurrentImageId?.();
        });
        if (up) {
          wanted.forEach(({ id, d, index }) =>
            goTo(csOf(s, id) as NonNullable<ReturnType<typeof csOf>>, d, index)
          );
          return shown;
        }
        // (another layout took their place before their images came: it is over, as it would be after)
        if (hung && !onScreen()) {
          return shown;
        }
        hung ||= onScreen();
        if (Date.now() > until) {
          break;
        }
        await sleep(win, 30);
      }
      return nothing('failed');
    } catch (_) {
      return nothing('failed');
    }
  };

  /** The window today's series has on screen now: both panes open with it. */
  function windowOn(s: ViewerServices, today: DisplaySetLike) {
    for (const vp of s.viewportGridService.getState().viewports.values()) {
      const hung = (vp.displaySetInstanceUIDs ?? []).map(id => s.displaySetService.getDisplaySetByUID(id));
      const holds = hung.some(
        d =>
          d?.displaySetInstanceUID === today.displaySetInstanceUID ||
          // (the all-in-one has one window for a CT's series; an MR's have each their own)
          ((d as Series | undefined)?.isAllInOne &&
            d?.StudyInstanceUID === today.StudyInstanceUID &&
            today.Modality === 'CT')
      );
      const properties = holds ? csOf(s, vp.viewportId)?.getProperties?.() : null;
      const range = properties?.voiRange;
      if (range && Number.isFinite(range.lower) && Number.isFinite(range.upper)) {
        return { lower: range.lower, upper: range.upper, inverted: properties?.invert === true };
      }
    }
    return null;
  }

  async function hang(
    s: ViewerServices,
    panes: Array<{ d: DisplaySetLike; index: number; window: ReturnType<typeof windowOn> }>
  ): Promise<void> {
    const grid = s.viewportGridService.getState();
    const stays = panes.map(({ d }, i) => {
      const has = grid.viewports.get(COMPARE_PANES[i]);
      return has?.displaySetInstanceUIDs?.[0] === d.displaySetInstanceUID ? has : null;
    });
    // the same two series again (another finding): the panes stay, their slices move
    if (grid.viewports.size === 2 && stays.every(Boolean)) {
      s.viewportGridService.setActiveViewportId(TODAY);
      return;
    }
    const n = ++hangs;
    const viewports = panes.map(({ d, index, window }, i) => {
      const id = `pacsai-compare-${n}-${i}`;
      return {
        displaySetInstanceUIDs: [d.displaySetInstanceUID],
        displaySetOptions: [
          window
            ? {
                // (OHIF's centre and width of a range, both ends counted)
                voi: {
                  windowWidth: window.upper - window.lower + 1,
                  windowCenter: (window.lower + window.upper + 1) / 2,
                },
                voiInverted: window.inverted,
              }
            : {},
        ],
        viewportOptions: {
          viewportId: COMPARE_PANES[i],
          viewportType: 'stack',
          toolGroupId: 'default',
          allowUnmatchedView: true,
          syncGroups: [],
          initialImageOptions: { index },
          // the view each pane is left with is kept under its own name, not over the reader's; the one whose
          // series stays (another prior beside it) keeps its zoom, too
          presentationIds: stays[i]?.viewportOptions?.presentationIds ?? {
            positionPresentationId: id,
            lutPresentationId: id,
            segmentationPresentationId: id,
          },
        },
      };
    });
    await s.viewportGridService.setLayout({
      numRows: 1,
      numCols: 2,
      activeViewportId: TODAY,
      findOrCreateViewport: (position: number) => viewports[position],
      isHangingProtocolLayout: true,
    });
  }

  const onScreen = (): boolean => {
    try {
      const viewports = services()?.viewportGridService.getState().viewports;
      return COMPARE_PANES.some(id => viewports?.has(id));
    } catch (_) {
      return false;
    }
  };

  const strayed = (): boolean => {
    try {
      const s = services();
      const viewports = s?.viewportGridService.getState().viewports;
      return COMPARE_PANES.some((id, i) => {
        const uid = viewports?.get(id)?.displaySetInstanceUIDs?.[0];
        const study = uid && s?.displaySetService.getDisplaySetByUID(uid)?.StudyInstanceUID;
        return !!study && !!last && study !== last.exams[i];
      });
    } catch (_) {
      return false;
    }
  };

  const toNamed: ComparePair['toNamed'] = image => {
    const s = services();
    const cs = s && csOf(s, PRIOR);
    const index = last ? indexIn(last.prior, image) : -1;
    if (!cs || !last || index < 0 || sliceOf(cs) !== last.index) {
      return null;
    }
    goTo(cs, last.prior, index);
    last = { ...last, index, shown: { ...last.shown, exact: true } };
    return last.shown;
  };

  return { show, onScreen, strayed, toNamed };
}
