/**
 * Rev 11 milestone 19, PR 3 (31 Dec 2026; docs/12 §6, B31): the comparison the layouts open with, ended in one press
 * on the prior's pane, and on again in one more.
 *
 * A case with a prior opens beside it, on every page that has a pair. Taken off, it is as Arrange's "Current only" for
 * this case has it: the prior has no part in any page and stays loaded, nothing is stored, and the next case opens as
 * ever. What the reader is at stays, both ways: the page put up is one that shows that series, in the place of the layout
 * and at the window it was in where one does (a series dragged into the pane too), and OHIF opens a series on the image
 * and the zoom that are stored of it. Compare goes back to the page the comparison was ended on; and at a series no page
 * compares (a film's second view) it puts the prior's like it beside it.
 *
 * Only on a page of a protocol. A grid the reader made is theirs to change, and "Compare this finding" has its Return.
 */
import { DicomMetadataStore } from '@ohif/core';
import { useToggleOneUpViewportGridStore } from '@ohif/extension-default';
import {
  getBrowsingMode,
  previewBrowsingMode,
  subscribeBrowsingMode,
} from '../allinone/browsingMode';
import {
  getAvailablePriors,
  getPriorUIDs,
  getStudyRole,
  subscribeAvailablePriors,
  type PriorOption,
} from '../priors/roleRegistry';
import { COMPARE_PANES } from '../readingDock/compareModel';
import {
  readingComparePair,
  readingViewerPlace,
  readingViewerServices,
} from '../readingDock/session';
import type { HeldViewport } from '../readingDock/viewerPlace';
import letGoOfTool from '../utils/letGoOfTool';
import { protocolKind } from './arrangeModel';
import { loadedCase, runProtocolOver, type ArrangeHanging } from './arrangeSession';
import { latchInteraction } from './lateArrivals';
import { markCaseChoice } from './presetStore';

/** What a pane offers: to end the comparison (the prior's), or to have it again. */
export type ComparisonMark = 'end' | 'again';

/** A series' place in a layout: the selector that finds it, the how manieth of its finds it is, and the layout's own options
 *  for it, a window among them. */
interface Place {
  id?: string;
  matchedDisplaySetsIndex?: number;
  options?: Record<string, unknown>;
}
interface GridPane {
  viewportId: string;
  displaySetInstanceUIDs?: string[];
  displaySetOptions?: Array<Place | undefined>;
  viewportOptions?: { presentationIds?: { lutPresentationId?: string } };
}
interface Grid {
  viewports: Map<string, GridPane>;
  activeViewportId?: string | null;
  isHangingProtocolLayout?: boolean;
}
type Events = {
  subscribe?: (event: string, callback: () => void) => { unsubscribe?: () => void } | undefined;
  EVENTS?: Record<string, string>;
};
type Shown = { displaySetInstanceUID?: string; displaySetOptions?: Place };
type Hanging = Omit<ArrangeHanging, 'getActiveProtocol'> & {
  getActiveProtocol: () => ReturnType<ArrangeHanging['getActiveProtocol']> & {
    viewportMatchDetails?: ReadonlyMap<string, { displaySetsInfo: Shown[] }>;
  };
  shownByStage?: (loaded?: {
    studies?: unknown[];
    displaySets: unknown[];
  }) => Array<Shown[] | null>;
};
type Loaded = { displaySetInstanceUID?: string; StudyInstanceUID?: string };

const service = <T>(name: string): T | undefined =>
  readingViewerServices()?.[name] as T | undefined;
const hanging = () => service<Hanging>('hangingProtocolService') ?? null;
const grid = () => service<{ getState?: () => Grid }>('viewportGridService')?.getState?.() ?? null;
const loaded = (): Loaded[] =>
  service<{ getActiveDisplaySets?: () => Loaded[] }>(
    'displaySetService'
  )?.getActiveDisplaySets?.() ?? [];

/** What a protocol is run over. */
const CASE = {
  hanging,
  displaySets: loaded,
  getStudy: (uid: string) => DicomMetadataStore.getStudy(uid),
};

/** The display sets loaded of the case's priors. */
function ofPriors(): ReadonlySet<string | undefined> {
  const today = hanging()?.getState?.()?.activeStudyUID;
  return new Set(
    loaded()
      .filter(d => getStudyRole(d.StudyInstanceUID, today) === 'prior')
      .map(d => d.displaySetInstanceUID)
  );
}
const shows = (pane: GridPane, sets: ReadonlySet<string | undefined>): boolean =>
  (pane.displaySetInstanceUIDs ?? []).some(uid => sets.has(uid));

/** Whether the case's layouts leave its prior out: the way back from it is wanted. */
function isLeftOut(): boolean {
  const kind = protocolKind(hanging()?.getState?.()?.protocolId);
  // (the all-in-one alone has a page with the prior and one without)
  return kind === 'allinone' || (kind === 'compare' && getBrowsingMode() === 'current');
}

/** The panes of the case's own pages now; null: a grid the reader made, series picked by hand, or the two of a finding's
 *  comparison over the page (that one has its Return). */
function pagePanes(): GridPane[] | null {
  const now = grid();
  const isOwn =
    !!now?.isHangingProtocolLayout &&
    protocolKind(hanging()?.getState?.()?.protocolId) !== 'manual' &&
    !COMPARE_PANES.some(id => now.viewports.has(id));
  return isOwn ? [...now.viewports.values()] : null;
}
/** For another prior picked before, whose series come now (priors/selectPrior.ts): how many times the reader has ended the
 *  comparison, and whether it is so now. */
let timesEnded = 0;
export const comparisonEnded = {
  times: (): number => timesEnded,
  isSo: (): boolean => {
    const [panes, priors] = [pagePanes(), ofPriors()];
    return isLeftOut() && !!panes && !panes.some(pane => shows(pane, priors));
  },
};

let offered = false;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(listener => listener());

/** The report's app offers it, or no longer. */
export function offerComparison(on: boolean): void {
  if (on !== offered) {
    offered = on;
    changed();
  }
}

/** What stands on this pane now. The way back is on one alone, the active one: Compare is of the series the reader is at. */
export function comparisonMarkOf(viewportId: string): ComparisonMark | null {
  const panes = offered ? pagePanes() : null;
  const pane = panes?.find(it => it.viewportId === viewportId);
  if (!panes || !pane) {
    return null;
  }
  const priors = ofPriors();
  if (panes.some(it => shows(it, priors))) {
    return shows(pane, priors) ? 'end' : null;
  }
  return priors.size && isLeftOut() && grid()?.activeViewportId === viewportId ? 'again' : null;
}

/** The all-in-one alone is on: it has one page with the prior, and one without. */
export const isAllInOneAlone = (): boolean =>
  protocolKind(hanging()?.getState?.()?.protocolId) === 'allinone';

/** The prior that would come back, where it is one alone. */
export function comparisonPrior(): PriorOption | null {
  const priors = getPriorUIDs();
  return priors.length === 1
    ? (getAvailablePriors().find(({ uid }) => uid === priors[0]) ?? null)
    : null;
}

/** Today's pane the reader is at: the active one, else the first; where the prior's was made large, as it stood before. */
function todaysPane(): GridPane | null {
  const priors = ofPriors();
  const among = (from: Grid | null | undefined): GridPane | null => {
    const panes = [...(from?.viewports.values() ?? [])].filter(
      pane => pane.displaySetInstanceUIDs?.length && !shows(pane, priors)
    );
    return panes.find(pane => pane.viewportId === from?.activeViewportId) ?? panes[0] ?? null;
  };
  const before = useToggleOneUpViewportGridStore.getState().toggleOneUpViewportGridStore;
  return among(grid()) ?? among(before as Grid | null);
}

type Range = { lower: number; upper: number };
type Viewports = {
  getCornerstoneViewport?: (
    viewportId: string
  ) => { getProperties?: () => { voiRange?: Range } } | null | undefined;
  getViewportInfo?: (
    viewportId: string
  ) => { getPresentationIds?: () => { lutPresentationId?: string } | null | undefined } | undefined;
  storePresentation?: (pane: { viewportId: string }) => void;
  takeWindowAlong?: (pane: GridPane, place: Place | undefined) => void;
};
/** OHIF stores how a series stands in a pane as the pane goes. One that stays, for a page with other options, would open it
 *  as it stood before the reader worked on it: so all of them are stored first. */
function storePlaces(): void {
  const viewports = service<Viewports>('cornerstoneViewportService');
  for (const viewportId of grid()?.viewports.keys() ?? []) {
    try {
      viewports?.storePresentation?.({ viewportId });
    } catch (_) {
      /* (a pane that is not of images: there is nothing of it to store) */
    }
  }
}
/** The window this pane is at is the one a series opens at in a place of the next page, whatever window the layout has for
 *  it there. */
const takeWindowAlong = (pane: GridPane, series: string, place: Place | undefined): void =>
  service<Viewports>('cornerstoneViewportService')?.takeWindowAlong?.(
    { ...pane, displaySetInstanceUIDs: [series] },
    place
  );

/** Whether the reader has turned a picture, or turned it over. (OHIF's own turn of a scan that lies a little aslant is a
 *  millionth of a degree.) */
function isTurned({ presentation, flipped }: NonNullable<HeldViewport['view']>): boolean {
  const { rotation = 0 } = (presentation ?? {}) as { rotation?: number };
  const turn = Math.abs(rotation % 360);
  return Math.min(turn, 360 - turn) > 0.01 || flipped.some(Boolean);
}
/** The pane of the page just hung that has a series in its place there. (The grid tells of it one render later.) */
function paneOf(series: string, place: Place | undefined): string | undefined {
  const panes = hanging()?.getActiveProtocol().viewportMatchDetails ?? [];
  return [...panes].find(
    ([, { displaySetsInfo }]) =>
      displaySetsInfo[0]?.displaySetInstanceUID === series &&
      isSamePlace(displaySetsInfo[0].displaySetOptions, place)
  )?.[0];
}
/** A picture the reader had turned is so again on its next page: OHIF keeps the image, the zoom, the place and the window
 *  of a series, not that. Until the pages change once more, by this or as the reader turns to another. */
let turns = 0;
async function turnAgain(
  viewportId: string | undefined,
  was: HeldViewport | undefined,
  before: Grid | null
): Promise<void> {
  const mine = ++turns;
  const view = was?.view;
  if (!viewportId || !view || !isTurned(view)) {
    return;
  }
  const page = hanging()?.getState?.()?.stageIndex;
  const isWanted = () => mine === turns && hanging()?.getState?.()?.stageIndex === page;
  /** The grid has followed, and the pane has taken its page in. (One that was on the page before as well shows that one
   *  until then: put on it, this would be stored as how the series stood there.) */
  const isUp = (): boolean => {
    const now = grid();
    const wanted = now === before ? null : now?.viewports.get(viewportId)?.viewportOptions;
    const info = service<Viewports>('cornerstoneViewportService')?.getViewportInfo?.(viewportId);
    const has = info?.getPresentationIds?.();
    return !!wanted && !!has && has.lutPresentationId === wanted.presentationIds?.lutPresentationId;
  };
  const until = Date.now() + 5000;
  while (!isUp()) {
    await new Promise(done => window.setTimeout(done, 30));
    if (!isWanted() || Date.now() > until) {
      return;
    }
  }
  const viewer = readingViewerPlace();
  const now = viewer?.capture();
  const pane = now?.viewports.find(it => it.viewportId === viewportId);
  if (now && pane) {
    // (the image is OHIF's: put back here too, it would be no roll of the reader's for a while)
    const turned = { ...view, reference: null, imageIndex: null } as HeldViewport['view'];
    const held = { ...now, viewports: [{ ...pane, view: turned, links: [] }] };
    await viewer?.restore(held, isWanted);
  }
}
const activate = (viewportId: string): void =>
  service<{ setActiveViewportId?: (viewportId: string) => void }>(
    'viewportGridService'
  )?.setActiveViewportId?.(viewportId);

const say = (message: string): void =>
  service<{ show?: (notice: Record<string, unknown>) => void }>('uiNotificationService')?.show?.({
    title: 'Comparison',
    message,
    type: 'info',
    duration: 6000,
  });
const NONE_COMPARED =
  'No page of this case can show the prior beside today’s (another modality or body part). ' +
  'Open it from the series list.';
const STILL_COMING =
  'The prior’s series are still on their way. Press Compare again in a few seconds.';
const NONE_ALIKE =
  'The prior has no series like this one. It is beside today’s again on the case’s other pages.';

/** The page of one pane that every protocol ends on: it takes any series (buildCompareProtocol.ts). */
const ANY_SERIES = 'anyCurrent';
/** The window a layout has for a place; '' where it has none. */
const windowOf = (place: Place | undefined): string =>
  place?.options?.voi ? JSON.stringify(place.options.voi) : '';
/** Whether that is the window seen. (OHIF's range of a width and a centre counts both its ends.) */
function isAtWindow(place: Place | undefined, seen: Range | undefined): boolean {
  const { windowWidth = 0, windowCenter = 0 } = (place?.options?.voi ?? {}) as Record<
    string,
    number
  >;
  const [lower, upper] = [windowCenter - windowWidth / 2, windowCenter + windowWidth / 2 - 1];
  return (
    !!seen && !!windowWidth && Math.abs(seen.lower - lower) < 1 && Math.abs(seen.upper - upper) < 1
  );
}
const isSamePlace = (a: Place | undefined, b: Place | undefined): boolean =>
  a?.id === b?.id &&
  (a?.matchedDisplaySetsIndex ?? 0) === (b?.matchedDisplaySetsIndex ?? 0) &&
  windowOf(a) === windowOf(b);

/** What stood beside each other as the comparison was ended, and on which page; and the place today's went to. Pressed at
 *  that series there, Compare has them back so. (One series may have a lung page and a soft tissue page: at another
 *  window of it, that window's page is the one.) */
interface Ended {
  page: string | undefined;
  series: string;
  beside: string | undefined;
  place: Place | undefined;
}
let endedOn: Ended | null = null;
/** The places of the prior's series that have had today's window. */
const wentAlong = new Set<string>();

/** Where the series the reader is at goes: the page, and its place there; and the prior's series beside it, where that is
 *  not the page's own. */
interface Goes {
  at: number;
  place: Place | undefined;
  prior?: string;
}
type Pages = ReadonlyArray<readonly Shown[] | null>;
/** Where the pages show the series: the first that has it at the window it is `seen` at, else at the window its layout has
 *  for it now (a page of one series at a lung window and a soft tissue one has both in one place), and in the place it is
 *  in; else at all. */
function whereShown(
  pages: Pages,
  series: string | undefined,
  now: Place | undefined,
  seen: Range | undefined
): Goes | null {
  const all = pages.flatMap((shown, at) =>
    (shown ?? [])
      .filter(x => x.displaySetInstanceUID === series)
      .map(({ displaySetOptions: place }) => ({
        at,
        place,
        like:
          4 * Number(isAtWindow(place, seen)) +
          2 * Number(windowOf(place) === windowOf(now)) +
          Number(place?.id === now?.id),
      }))
  );
  const best = Math.max(...all.map(x => x.like));
  return all.find(x => x.like === best) ?? null;
}

/** The case's layouts with its prior, or without. True when they are up. */
export function compareLayouts(on: boolean): boolean {
  const hps = hanging();
  const now = hps?.getState?.();
  const kind = protocolKind(now?.protocolId);
  if (!hps || !now?.protocolId || kind === 'manual') {
    return false;
  }
  const { protocolId, activeStudyUID, stageIndex } = now;
  const was = getBrowsingMode();
  if (kind === 'compare') {
    // (which study is the prior, for a layout, goes by the mode: priors have no part in any with "current only")
    previewBrowsingMode(on ? 'append' : 'current');
  }
  const priors = ofPriors();
  const isPrior = (x: Shown) => priors.has(x.displaySetInstanceUID);
  const pages = hps.shownByStage?.(loadedCase(CASE)) ?? [];
  const compared: Pages = pages.map(shown => (shown?.some(isPrior) ? shown : null));
  const alone: Pages = pages.map(shown => (shown?.some(isPrior) ? null : shown));
  const nameOf = (at: number | undefined) =>
    at === undefined ? undefined : hps.getActiveProtocol?.().protocol?.stages?.[at]?.id;
  const pane = todaysPane();
  const series = pane?.displaySetInstanceUIDs?.[0];
  const place = pane?.displaySetOptions?.[0];
  const seen = pane
    ? service<Viewports>('cornerstoneViewportService')
        ?.getCornerstoneViewport?.(pane.viewportId)
        ?.getProperties?.()?.voiRange
    : undefined;

  /** The first page of the two that is so, with this series of the prior's on it. */
  const pageOfTwo = (
    is: (mine: Place | undefined, at: number) => boolean,
    prior: string | undefined
  ): Goes | null => {
    const mine = compared.map(shown => shown?.find(x => !isPrior(x))?.displaySetOptions);
    const at = mine.findIndex((there, i) => !!there && is(there, i));
    return at < 0 ? null : { at, place: mine[at], prior };
  };
  /** The two as they stood, on the page it was ended on. */
  const asTheyStood = (): Goes | null => {
    const kept = endedOn?.series === series && isSamePlace(place, endedOn?.place) ? endedOn : null;
    const prior = priors.has(kept?.beside) ? kept?.beside : undefined;
    return kept && pageOfTwo((_, at) => nameOf(at) === kept.page, prior);
  };
  /** At a series no page compares: the prior's like it, on a page at that window, else on one of that place, else on the
   *  first. */
  const withItsLike = (): Goes | null => {
    const like = series && readingComparePair()?.likeOf(series, getPriorUIDs());
    return like
      ? (pageOfTwo(mine => !!windowOf(place) && windowOf(mine) === windowOf(place), like) ??
          pageOfTwo(mine => mine?.id === place?.id, like) ??
          pageOfTwo(() => true, like))
      : null;
  };
  const first = (of: Pages): Goes | null => {
    const at = of.findIndex(shown => !!shown?.length);
    return at < 0 ? null : { at, place: of[at]?.[0].displaySetOptions };
  };
  /** A series no page of today's alone has (the reader had dragged it in): in that place on a page that has it, or on the
   *  page of any series. */
  const inPlace = (): Goes | null => {
    const find = (id: string | undefined): Goes | null => {
      const has = (x: Shown) => x.displaySetOptions?.id === id;
      const at = alone.findIndex(shown => shown?.some(has));
      return at < 0 ? null : { at, place: alone[at]?.find(has)?.displaySetOptions };
    };
    return find(place?.id) ?? find(ANY_SERIES);
  };
  /** By itself: on the page the reader is on, where that is one of today's alone. */
  const byItself = (): Goes | null =>
    whereShown(
      alone.map((shown, at) => (at === stageIndex ? shown : null)),
      series,
      place,
      seen
    ) ??
    whereShown(alone, series, place, seen) ??
    inPlace();

  const stood = on ? asTheyStood() : null;
  const goesOn = () => stood ?? whereShown(compared, series, place, seen) ?? withItsLike();
  let goes = !series ? first(on ? compared : alone) : on ? goesOn() : (byItself() ?? first(alone));
  if (!goes) {
    const isComing = getPriorUIDs().some(uid => {
      const study = DicomMetadataStore.getStudy(uid) as { isLoaded?: boolean } | undefined;
      return study?.isLoaded !== true;
    });
    // (the prior is on the pages again, and what the reader is at stays)
    goes = on && !isComing && first(compared) ? byItself() : null;
    if (on) {
      say(goes ? NONE_ALIKE : isComing ? STILL_COMING : NONE_COMPARED);
    }
  }
  if (!goes) {
    previewBrowsingMode(was);
    return false;
  }
  const there = compared[goes.at]?.find(isPrior);
  const beside = goes.prior ?? there?.displaySetInstanceUID;
  // (a line half drawn: its pane goes)
  letGoOfTool();
  storePlaces();
  if (pane && series) {
    takeWindowAlong(pane, series, goes.place);
    // (at another window of the series than that page's the prior is at the reader's too, and in that place from then on:
    // it would be at that one still, beside today's at the page's own; but not where the two are as they stood)
    const spot = there?.displaySetOptions;
    const its = [beside, spot?.id, windowOf(spot)].join();
    const isOther = !!windowOf(goes.place) && windowOf(goes.place) !== windowOf(place);
    if (beside && (isOther || wentAlong.has(its)) && goes !== stood) {
      wentAlong.add(its);
      takeWindowAlong(pane, beside, spot);
    }
  }
  const [held, before] = [readingViewerPlace()?.capture(), grid()];
  const theirs = [...(before?.viewports.values() ?? [])].find(it => shows(it, priors));
  const page = nameOf(stageIndex);
  // (each in its place there, whichever series the page would find for it)
  const inPlaces = [
    { at: goes.place, uid: series },
    { at: there?.displaySetOptions, uid: goes.prior },
  ].flatMap(({ at, uid }) =>
    at?.id && uid ? [[`${activeStudyUID}:${at.id}:${at.matchedDisplaySetsIndex ?? 0}`, uid]] : []
  );
  if (!runProtocolOver(CASE, protocolId, goes.at, Object.fromEntries(inPlaces))) {
    return false;
  }
  // The pane that has the series is the active one, from the page's own render on. (OHIF has the first that shows it, of
  // the three windows of a head too; and any later this would go over a click of the reader's on another.)
  const at = series ? paneOf(series, goes.place) : undefined;
  if (at) {
    activate(at);
  }
  if (!on) {
    timesEnded++;
    endedOn = series
      ? { page, series, beside: theirs?.displaySetInstanceUIDs?.[0], place: goes.place }
      : null;
  }
  // One pane made large goes back to the grid it came from: that one is no longer the case's.
  useToggleOneUpViewportGridStore.getState().clearToggleOneUpViewportGridStore();
  // The reader's choice for this case, as Arrange's: no preset goes over it, and what arrives later waits for them.
  markCaseChoice();
  latchInteraction('arrange', { hung: true });
  void turnAgain(
    at,
    held?.viewports.find(it => it.viewportId === pane?.viewportId),
    before
  );
  changed();
  return true;
}

/** For the report's words: the case's pages compared, the prior on screen ('on') or on others of them ('away'), or that
 *  ended; and it ended, or on again. */
export type ComparisonAsk = 'now' | 'end' | 'again';
export type ComparisonState = 'on' | 'away' | 'ended' | null;
export function askComparison(ask: ComparisonAsk): ComparisonState {
  const now = (): ComparisonState => {
    const [panes, priors] = [offered ? pagePanes() : null, ofPriors()];
    if (!panes || !priors.size) {
      return null;
    }
    return panes.some(pane => shows(pane, priors)) ? 'on' : isLeftOut() ? 'ended' : 'away';
  };
  const is = now();
  if (is && ask === 'end' && is !== 'ended') {
    return compareLayouts(false) ? 'ended' : is;
  }
  if (is && ask === 'again' && is !== 'on') {
    return compareLayouts(true) ? 'on' : is;
  }
  return is;
}

export function pressComparison(viewportId: string): void {
  const mark = comparisonMarkOf(viewportId);
  if (mark) {
    compareLayouts(mark === 'again');
  }
}

let stops: Array<() => void> = [];
function watch(): void {
  const told = (name: string, event: string) => {
    const from = service<Events>(name);
    const subscription = from?.EVENTS?.[event] && from.subscribe?.(from.EVENTS[event], changed);
    return () => (subscription ? subscription.unsubscribe?.() : undefined);
  };
  stops = [
    told('viewportGridService', 'GRID_STATE_CHANGED'),
    // (Compare is on the active pane: a click on another tells of no change of the grid)
    told('viewportGridService', 'ACTIVE_VIEWPORT_ID_CHANGED'),
    told('hangingProtocolService', 'PROTOCOL_CHANGED'),
    told('displaySetService', 'DISPLAY_SETS_CHANGED'),
    subscribeBrowsingMode(changed),
    subscribeAvailablePriors(changed),
  ];
}
export function subscribeComparison(listener: () => void): () => void {
  if (!listeners.size) {
    watch();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      stops.splice(0).forEach(stop => stop());
    }
  };
}
