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
  COMPARE_PANES,
  likest,
  SAME_REACH,
  weightingOf,
  type PairShown,
  type SeriesFacts,
} from './compareModel';
import {
  frameOf,
  instancesOf,
  planeOf,
  sopInstanceOf,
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
  /** Puts the two up; stops as soon as `stillWanted` says no. */
  show: (ask: PairAsk, stillWanted: () => boolean) => Promise<PairShown>;
  /** Whether either of its panes is on screen (one of them made large, too). */
  onScreen: () => boolean;
  /** The prior's pane to the image its record names, the words having come after the pictures: not once the
   *  reader has rolled it. Null: left as it is. */
  toNamed: (image: ViewerImage) => PairShown | null;
}

type Series = DisplaySetLike & { isAllInOne?: boolean; unsupported?: boolean };

export function createComparePair(
  services: () => ViewerServices | null,
  win: Window,
  /** Asks for a study's list of series; resolves once it is here (or cannot be). */
  load: (study: string) => Promise<unknown>
): ComparePair {
  /** Each hang of the pair keeps its panes' views under a name of its own. */
  let hangs = 0;
  /** What was hung last, and the slice the prior's pane was put on. */
  let last: { shown: PairShown; prior: DisplaySetLike; index: number } | null = null;

  const sleep = (ms: number) => new Promise<void>(resolve => win.setTimeout(resolve, ms));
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
      images: instancesOf(d).length,
    };
  };

  /** How far a series reaches along its slices, in millimetres (0: it does not say). */
  const reachOf = (d: DisplaySetLike): number => {
    const all = instancesOf(d);
    const [first, end] = [planeOf(all[0]), planeOf(all[all.length - 1])];
    return first && end
      ? Math.abs(first.normal.reduce((n, x, i) => n + x * (end.point[i] - first.point[i]), 0))
      : 0;
  };
  const reachBetween = (a: DisplaySetLike, b: DisplaySetLike): PairShown['reach'] => {
    const [x, y] = [a, b].map(d => baseRegion(getBodyPart(studyOf(d))));
    if (x !== 'unknown' && y !== 'unknown' && x !== y) {
      return 'other-part';
    }
    const [m, n] = [reachOf(a), reachOf(b)];
    return m && n && Math.min(m, n) < SAME_REACH * Math.max(m, n) ? 'other-range' : 'same';
  };

  const indexIn = (d: DisplaySetLike, image: ViewerImage): number =>
    instancesOf(d).findIndex(i => i?.SOPInstanceUID === image.sopInstanceUid);
  /** A pane to an image: by its place in the stack, then (a multi-frame image) by its frame. */
  const goTo = (
    cs: NonNullable<ReturnType<typeof csOf>>,
    d: DisplaySetLike,
    index: number,
    image: ViewerImage | null
  ): number => {
    const ids = cs.getImageIds?.() ?? [];
    const named = image
      ? ids.findIndex(
          id =>
            sopInstanceOf(id, instancesOf(d)) === image.sopInstanceUid && frameOf(id) === image.frame
        )
      : -1;
    const to = named >= 0 ? named : index;
    if (cs.getCurrentImageIdIndex?.() !== to) {
      cs.setImageIdIndex?.(to);
      cs.render?.();
    }
    return to;
  };

  const show: ComparePair['show'] = async (ask, stillWanted) => {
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
      const until = Date.now() + VIEW_READY_MS;
      // That exam's series, asked for if they are not here; one just listed is of no use yet.
      let priors = seriesOf(s, ask.priorStudy);
      if (!priors.length) {
        const listed = load(ask.priorStudy).then(
          () => true,
          () => true
        );
        let done = false;
        void listed.then(() => (done = true));
        while (!priors.length && stillWanted() && Date.now() < until) {
          await sleep(100);
          priors = seriesOf(s, ask.priorStudy);
          if (done && !priors.length && !setsOf(s, ask.priorStudy).some(d => d.unsupported)) {
            break;
          }
        }
      }
      if (!stillWanted()) {
        return nothing('failed');
      }
      const mine = setsOf(s, ask.study);
      const own = ask.today.find(image => image && holding(mine, image)) ?? null;
      const today =
        (own && holding(mine, own)) ??
        seriesOf(s, ask.study).sort((a, b) => instancesOf(b).length - instancesOf(a).length)[0];
      if (!priors.length || !today) {
        return nothing('none');
      }
      const all = setsOf(s, ask.priorStudy);
      const facts = factsOf(today, mine);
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
      const count = instancesOf(today).length;
      const at = own ? indexIn(today, own) : Math.floor(count / 2);
      const there = named
        ? indexIn(prior, ask.prior as ViewerImage)
        : asFarDown(at, count, instancesOf(prior).length);
      const window = windowOn(s, today);
      const sameKind = facts.modality === 'CT' && facts.kind === shown.prior?.kind;
      await hang(s, [
        { d: today, index: at, window },
        { d: prior, index: there, window: sameKind ? window : null },
      ]);
      const wanted = [
        { id: TODAY, d: today, index: at, image: own },
        { id: PRIOR, d: prior, index: there, image: named ? ask.prior : null },
      ];
      while (stillWanted()) {
        const up = wanted.every(({ id, d }) => {
          const hung = s.viewportGridService.getState().viewports.get(id)?.displaySetInstanceUIDs?.[0];
          return hung === d.displaySetInstanceUID && !!csOf(s, id)?.getCurrentImageId?.();
        });
        if (up) {
          const [, index] = wanted.map(({ id, d, index: i, image }) =>
            goTo(csOf(s, id) as NonNullable<ReturnType<typeof csOf>>, d, i, image)
          );
          last = { shown, prior, index };
          return shown;
        }
        if (Date.now() > until) {
          break;
        }
        await sleep(30);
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
    // the same two series again (another finding): the panes stay, their slices move
    const already =
      grid.viewports.size === 2 &&
      panes.every(
        ({ d }, i) =>
          grid.viewports.get(COMPARE_PANES[i])?.displaySetInstanceUIDs?.[0] === d.displaySetInstanceUID
      );
    if (already) {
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
          // the view each pane is left with is kept under its own name, never over the reader's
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
  }

  const onScreen = (): boolean => {
    try {
      const viewports = services()?.viewportGridService.getState().viewports;
      return COMPARE_PANES.some(id => viewports?.has(id));
    } catch (_) {
      return false;
    }
  };

  const toNamed: ComparePair['toNamed'] = image => {
    const s = services();
    const cs = s && csOf(s, PRIOR);
    if (!s || !cs || !last || cs.getCurrentImageIdIndex?.() !== last.index) {
      return null;
    }
    if (indexIn(last.prior, image) < 0) {
      return null;
    }
    const index = goTo(cs, last.prior, indexIn(last.prior, image), image);
    last = { ...last, index, shown: { ...last.shown, exact: true } };
    return last.shown;
  };

  return { show, onScreen, toNamed };
}
