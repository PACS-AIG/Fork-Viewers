/**
 * Rev 11 milestone 19, PR 1 (28 Dec 2026; F108): two studies beside each other for one finding.
 *
 * The pair goes up through the grid alone: two panes of its own, each of which rolls alone. (PR 2, F110: with a
 * link of their own that opens apart, where the reader may link them: sync/paneLink.ts.) The layout, its page, the
 * browsing mode and the reader's presets are not touched, and the panes' views are kept under names of their own, so
 * the reader's come back as they were (viewerPlace.restore).
 */
import { isNonImageDisplaySet, isReadableSeries } from '../allinone/buildAllInOneDisplaySet';
import { getBodyPart, getModalityFamily, ofOtherParts } from '../priors/metadata';
import type { StudyLike } from '../priors/types';
import {
  COMPARE_LINK,
  isComparedLinked,
  couldLineUp,
  linedLevel,
  linksOffered,
  openCompared,
} from '../sync/paneLink';
import {
  courseOf as scanCourseOf,
  fromOtherEnd,
  oppositeWays,
  type Vec3,
} from '../sync/stackPlaces';
import { getImageKernel } from '../utils/getImageKernel';
import { getImagePlane } from '../utils/getImagePlane';
import {
  asFarDown,
  asLikeAsCanBe,
  isAlike,
  COMPARE_PANES,
  likest,
  otherSide,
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
const SIDES = [/(?<![a-z])(?:left|lt)(?![a-z])/i, /(?<![a-z])(?:right|rt)(?![a-z])/i];

/** What the pair is asked for. The images are asked again as it goes up: the prior may take its time, the reader rolls
 *  meanwhile, and that report's words come. */
export interface PairAsk {
  /** The case's study; the image of it the finding goes with, and the one the reader is on. */
  study: string;
  finding: () => ViewerImage | null;
  onScreen: () => ViewerImage | null;
  priorStudy: string;
  /** The image its report's record names for the words, where it names one. */
  named: () => ViewerImage | null;
}
/** What it is asked while it goes up. */
export interface PairTurn {
  /** Whether it is still wanted. */
  wanted: () => boolean;
  /** Whether the panes may change now: a measurement half drawn is finished first. (Its pane gone from under it, the
   *  tool would never let go, and the mouse would do nothing until the page was loaded again.) */
  free: () => boolean;
  /** Just before it goes up. True where the panes on screen are a pair's: they may stay. */
  onHang: () => boolean;
}

export interface ComparePair {
  /** Puts the two up; stops as soon as it is not wanted any more. */
  show: (ask: PairAsk, turn: PairTurn) => Promise<PairShown>;
  /** Whether either of its panes is on screen (one of them made large, too). */
  onScreen: () => boolean;
  /** Whether one of them shows another exam than these two, today's and the prior's (the reader has put another series
   *  there). */
  strayed: (exams: readonly [string, string]) => boolean;
  /** The prior's pane to the image its record names, the words having come after the pictures: not once the
   *  reader has rolled it. Null: left as it is. */
  toNamed: (image: ViewerImage) => PairShown | null;
  /** PR 3 (arrange/comparison.ts): of the series of these exams here, the one that is alike (isAlike), of the same part of
   *  the body, to stand beside this one of today's; of two as near, the one that has its place among them (a second
   *  view). Null: none. */
  likeOf: (series: string, studies: readonly string[]) => string | null;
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
  /** What was hung last, and the slice the prior's pane was put on. */
  let last: {
    studies: readonly [string, string];
    shown: PairShown;
    prior: DisplaySetLike;
    index: number;
  } | null = null;
  /** Studies all of whose series have come, as far as this asked for them; and those given up at so many of them,
   *  nothing more having come for a while. */
  const whole = new Set<string>();
  const givenUp = new Map<string, number>();
  const complete = (study: string) => whole.has(study) || studies.loaded(study);

  const csOf = (s: ViewerServices, viewportId: string) =>
    s.cornerstoneViewportService.getCornerstoneViewport(viewportId) ?? null;
  const setsOf = (s: ViewerServices, study: string): Series[] =>
    (s.displaySetService.getActiveDisplaySets() as Series[]).filter(
      d => d.StudyInstanceUID === study
    );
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

  /** The side of the body a series is of, as its images say it, else its exam's name (and its own, of a limb: of a
   *  chest, "left lateral" is how it was taken). */
  const sideOf = (d: DisplaySetLike): string | null => {
    const at = middle(d) as unknown as Record<string, unknown> | undefined;
    const tag = String(at?.ImageLaterality || at?.Laterality || '').toUpperCase();
    if (tag === 'L' || tag === 'R') {
      return tag;
    }
    const sideIn = (said: unknown) => {
      const [left, right] = SIDES.map(re => re.test(String(said ?? '')));
      return left === right ? null : left ? 'L' : 'R';
    };
    const limb = ['extremity', 'breast'].includes(getBodyPart(studyOf(d)));
    const own = (d as { SeriesDescription?: unknown }).SeriesDescription;
    return (limb ? sideIn(own) : null) ?? sideIn(at?.StudyDescription);
  };

  const factsOf = (d: DisplaySetLike, siblings: DisplaySetLike[]): SeriesFacts => {
    const at = middle(d) as unknown as Record<string, unknown>;
    const modality = getModalityFamily(studyOf(d)) ?? '';
    const said = String((d as { SeriesDescription?: unknown }).SeriesDescription ?? '');
    const thickness = Number(at?.SliceThickness);
    return {
      modality,
      side: sideOf(d),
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

  /** From a series' first image to its last, in the patient's space. Null: they do not say where they are, or do not
   *  go one way (the same levels again and again, a planning picture among them). */
  const courseOf = (d: DisplaySetLike): number[] | null => {
    const all = instancesOf(d);
    const end = all.length - 1;
    const from = planeOf(all[0]);
    if (end < 1 || !from) {
      return null;
    }
    const along = (i: number): number => {
      const at = planeOf(all[i]);
      return at ? from.normal.reduce((n, x, k) => n + x * (at.point[k] - from.point[k]), 0) : NaN;
    };
    const far = along(end);
    // (looked at in up to 17 places of it)
    const steps = Math.min(end, 16);
    const looks = Array.from({ length: steps + 1 }, (_, k) => Math.round((k * end) / steps));
    const goesOneWay = looks.every(i => Math.abs(along(i) / far - i / end) < 0.25);
    return goesOneWay ? from.normal.map(x => x * far) : null;
  };
  /** Where a series' images lie. */
  const placesIn = (d: DisplaySetLike) =>
    instancesOf(d).map(i => {
      const at = planeOf(i);
      return at && { normal: at.normal as unknown as Vec3, centre: at.point as unknown as Vec3 };
    });
  const reachBetween = (a: DisplaySetLike, b: DisplaySetLike): PairShown['reach'] => {
    if (ofOtherParts(studyOf(a), studyOf(b))) {
      return 'other-part';
    }
    if (otherSide({ side: sideOf(a) }, { side: sideOf(b) })) {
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
    const mine = placesIn(today);
    const course = scanCourseOf(mine);
    const turned = oppositeWays(course, scanCourseOf(placesIn(prior)));
    const from = turned ? fromOtherEnd(mine, at, course.way) : at;
    return asFarDown(from, rollOf(today).length, rollOf(prior).length);
  };
  /** The images of the two series, by the names their panes will have them by (one of many frames has one here). Null: not
   *  every one is named yet. */
  const stacksOf = (today: DisplaySetLike, prior: DisplaySetLike) => {
    const [own, ids] = [today, prior].map(d => instancesOf(d).map(i => String(i?.imageId ?? '')));
    return own.every(Boolean) && ids.every(Boolean) ? { own, ids } : null;
  };

  /** The slice a pane is on its way to, else on. */
  const sliceOf = (cs: NonNullable<ReturnType<typeof csOf>>) =>
    cs.getTargetImageIdIndex?.() ?? cs.getCurrentImageIdIndex?.();
  /** A pane to a slice, as a roll takes it there: its number, its scroll bar and the next roll go on from it. */
  const goTo = (cs: NonNullable<ReturnType<typeof csOf>>, d: DisplaySetLike, index: number) => {
    const image = rollOf(d)[index];
    const id = image && imageIdIn(cs, d, image as ViewerImage);
    // (where it is on its way to is an old slice after a jump that was no roll, as the CT findings' own)
    if (id && (sliceOf(cs) !== index || cs.getCurrentImageIdIndex?.() !== index)) {
      cs.setViewReference?.({ referencedImageId: id });
      cs.render?.();
    }
  };

  /** Today's series, and its slice to open on: the finding's own image, else the one the reader is on, else the middle
   *  of the fullest. */
  const todaysIn = (s: ViewerServices, ask: PairAsk) => {
    const mine = setsOf(s, ask.study);
    const here = (image: ViewerImage | null) => (image && holding(mine, image) ? image : null);
    const finding = here(ask.finding());
    const own = finding ?? here(ask.onScreen());
    const d =
      (own && holding(mine, own)) ??
      seriesOf(s, ask.study).sort((a, b) => instancesOf(b).length - instancesOf(a).length)[0];
    return d
      ? {
          d,
          facts: factsOf(d, mine),
          index: own ? indexIn(d, own) : Math.floor(rollOf(d).length / 2),
          /** It is to go there: else a pane that stays is where the reader has it. */
          moves: !!finding,
        }
      : null;
  };
  type Todays = NonNullable<ReturnType<typeof todaysIn>>;
  /** Whether nothing else of that exam could stand better beside today's, whatever is still to come. */
  const noneLiker = (today: Todays, d: Series, all: Series[]): boolean => {
    const [facts, reach] = [factsOf(d, all), reachBetween(today.d, d)];
    // (a radiograph has no level: its view says what it is)
    const same =
      reach === 'same' || (reach === 'unknown' && facts.modality === 'XR' && !!facts.kind);
    return same && asLikeAsCanBe(today.facts, facts);
  };

  /**
   * Waits for that exam's series: until one of them could not be more like today's (or holds the image named), else
   * until all have come, however long the archive takes. A list half here would have the coronal stand for an axial
   * still on its way, and an exam whose list waits behind today's images (28 Dec 2026, dev: 15 s and more) have none.
   */
  const cameIn = async (s: ViewerServices, ask: PairAsk, turn: PairTurn): Promise<void> => {
    const study = ask.priorStudy;
    let asked = !complete(study) || !seriesOf(s, study).length;
    if (asked) {
      const settled = (all?: unknown) => {
        asked = false;
        if (all === true) {
          whole.add(study);
        }
      };
      studies.load(study).then(settled, () => settled());
    }
    let [count, since] = [-1, 0];
    const enough = (): boolean => {
      const today = todaysIn(s, ask);
      if (!today) {
        return complete(ask.study);
      }
      const [all, here, named] = [setsOf(s, study), seriesOf(s, study), ask.named()];
      if (named ? holding(all, named) : here.some(d => noneLiker(today, d, all))) {
        return true;
      }
      if (complete(study)) {
        return here.length > 0 || !asked;
      }
      if (asked || here.length !== count) {
        [count, since] = [here.length, Date.now()];
      }
      // (a load that failed, or that another asked for, tells no end: then once nothing more has come for a while)
      if (!asked && Date.now() - since > VIEW_READY_MS) {
        givenUp.set(study, count);
      }
      return !asked && givenUp.get(study) === count;
    };
    while (turn.wanted() && !(enough() && turn.free())) {
      await sleep(win, 100);
    }
  };

  const show: ComparePair['show'] = async (ask, turn) => {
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
      await cameIn(s, ask, turn);
      const [today, priors] = [todaysIn(s, ask), seriesOf(s, ask.priorStudy)];
      if (!turn.wanted() || !today || !priors.length) {
        return nothing(today && complete(ask.priorStudy) ? 'none' : 'failed');
      }
      const all = setsOf(s, ask.priorStudy);
      const image = ask.named();
      const named = image && holding(all, image);
      const like = likest(
        today.facts,
        priors.map(d => ({ d, facts: factsOf(d, all) }))
      );
      const prior = named ?? (like as { d: Series }).d;
      const [theirs, stacks] = [factsOf(prior, all), stacksOf(today.d, prior)];
      // (where the reader has lined the two exams up in that plane, the prior's slice at today's)
      const lined = named || !stacks ? null : linedLevel(stacks.own, today.index, stacks.ids);
      // (as the panes go by it: of any kind of scan)
      const planes = [getImagePlane(today.d, setsOf(s, ask.study)), getImagePlane(prior, all)];
      const onePlane = !!planes[0] && planes[0] === planes[1];
      const links = linksOffered() && !!stacks && couldLineUp(stacks.own, stacks.ids, onePlane);
      const shown: PairShown = {
        state: 'up',
        exact: !!named,
        today: today.facts,
        prior: theirs,
        reach: reachBetween(today.d, prior),
        ...(lined ? { lined: lined.ended ? 'past' : 'at' } : {}),
        ...(links ? { links: true } : {}),
        partial: !complete(ask.priorStudy),
      };
      const index = named
        ? indexIn(prior, image as ViewerImage)
        : (lined?.index ?? levelIn(today.d, today.index, prior));
      const window = windowOn(s, today.d);
      const sameKind = today.facts.modality === 'CT' && today.facts.kind === shown.prior?.kind;
      const until = Date.now() + VIEW_READY_MS;
      // (a link the reader has made in it ends as a pane goes elsewhere, not where both stay as they are)
      const apart = () => {
        if (linksOffered()) {
          openCompared(ask.study, ask.priorStudy);
        }
      };
      const stays = await hang(
        s,
        [
          { d: today.d, index: today.index, window },
          { d: prior, index, window: sameKind ? window : null },
        ],
        turn.onHang(),
        apart
      );
      // each to its slice as soon as it is there, once: the reader may roll one while the other's images come. A pane
      // that stays is where the reader has it (the two lined up, too) unless there is an image to go to.
      const going = new Map<string, { d: DisplaySetLike; index: number }>();
      if (!stays.today || today.moves) {
        going.set(TODAY, today);
      }
      if (!stays.prior || !stays.today || today.moves || named) {
        going.set(PRIOR, { d: prior, index });
      }
      if (going.size) {
        apart();
      }
      const pane = going.has(PRIOR) ? null : csOf(s, PRIOR);
      shown.still = !going.size;
      last = {
        studies: [ask.study, ask.priorStudy],
        shown,
        prior,
        index: (pane && sliceOf(pane)) ?? index,
      };
      let hung = false;
      while (turn.wanted() && going.size) {
        const { viewports } = s.viewportGridService.getState();
        for (const [id, { d, index: to }] of going) {
          const cs = csOf(s, id);
          const has = viewports.get(id)?.displaySetInstanceUIDs?.[0];
          if (cs?.getCurrentImageId?.() && has === d.displaySetInstanceUID) {
            goTo(cs, d, to);
            going.delete(id);
          }
        }
        // (another layout took their place before their images came: it is over, as it would be after)
        if (!going.size || (hung && !onScreen())) {
          break;
        }
        hung ||= onScreen();
        if (Date.now() > until) {
          return nothing('failed');
        }
        await sleep(win, 30);
      }
      return shown;
    } catch (_) {
      return nothing('failed');
    }
  };

  /** The window today's series has on screen now: both panes open with it. */
  function windowOn(s: ViewerServices, today: DisplaySetLike) {
    for (const vp of s.viewportGridService.getState().viewports.values()) {
      const hung = (vp.displaySetInstanceUIDs ?? []).map(id =>
        s.displaySetService.getDisplaySetByUID(id)
      );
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

  /** Puts the panes up; where they go `over` a pair's own, one that has its series already stays as it is, with all the
   *  reader did in it. */
  async function hang(
    s: ViewerServices,
    panes: Array<{ d: DisplaySetLike; index: number; window: ReturnType<typeof windowOn> }>,
    over: boolean,
    apart: () => void
  ): Promise<{ today: boolean; prior: boolean }> {
    const grid = s.viewportGridService.getState();
    const stays = panes.map(({ d }, i) => {
      const has = over ? grid.viewports.get(COMPARE_PANES[i]) : undefined;
      return has?.displaySetInstanceUIDs?.[0] === d.displaySetInstanceUID ? has : null;
    });
    // the same two series again (another finding): the panes stay, their slices move
    if (grid.viewports.size === 2 && stays.every(Boolean)) {
      s.viewportGridService.setActiveViewportId(TODAY);
      return { today: true, prior: true };
    }
    apart();
    const n = ++hangs;
    const viewports = panes.map(({ d, index, window }, i) => {
      const id = `pacsai-compare-${n}-${i}`;
      if (stays[i]) {
        return { ...stays[i] };
      }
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
          syncGroups: linksOffered()
            ? [{ type: 'pacsaiscroll', id: COMPARE_LINK, source: true, target: true }]
            : [],
          initialImageOptions: { index },
          // the view each pane is left with is kept under its own name, not over the reader's
          presentationIds: {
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
    return { today: !!stays[0], prior: !!stays[1] };
  }

  const onScreen = (): boolean => {
    try {
      const viewports = services()?.viewportGridService.getState().viewports;
      return COMPARE_PANES.some(id => viewports?.has(id));
    } catch (_) {
      return false;
    }
  };

  const strayed: ComparePair['strayed'] = exams => {
    try {
      const s = services();
      const viewports = s?.viewportGridService.getState().viewports;
      return COMPARE_PANES.some((id, i) => {
        const uid = viewports?.get(id)?.displaySetInstanceUIDs?.[0];
        const study = uid && s?.displaySetService.getDisplaySetByUID(uid)?.StudyInstanceUID;
        return !!study && study !== exams[i];
      });
    } catch (_) {
      return false;
    }
  };

  const toNamed: ComparePair['toNamed'] = image => {
    const s = services();
    const cs = s && csOf(s, PRIOR);
    const index = last ? indexIn(last.prior, image) : -1;
    // (nor where the reader has rolled it, or has linked the two)
    const theirs = !!last && isComparedLinked(...last.studies);
    if (!cs || !last || index < 0 || sliceOf(cs) !== last.index || theirs) {
      return null;
    }
    goTo(cs, last.prior, index);
    last = { ...last, index, shown: { ...last.shown, exact: true, still: false } };
    return last.shown;
  };

  const likeOf: ComparePair['likeOf'] = (series, of) => {
    const s = services();
    const today = s?.displaySetService.getDisplaySetByUID(series)?.StudyInstanceUID;
    if (!s || !today) {
      return null;
    }
    const inStudy = (study: string) => {
      const all = setsOf(s, study);
      return seriesOf(s, study).map(d => ({ d, facts: factsOf(d, all) }));
    };
    const mine = inStudy(today);
    const me = mine.find(({ d }) => d.displaySetInstanceUID === series);
    if (!me) {
      return null;
    }
    const isAsMe = ({ facts }: (typeof mine)[number]) => isAlike(me.facts, facts);
    const nth = mine.filter(isAsMe).indexOf(me);
    const like = of
      .flatMap(inStudy)
      .filter(it => isAsMe(it) && reachBetween(me.d, it.d) !== 'other-part');
    const found = likest(me.facts, [...like.slice(nth, nth + 1), ...like]);
    return found?.d.displaySetInstanceUID ?? null;
  };

  return { show, onScreen, strayed, toNamed, likeOf };
}
