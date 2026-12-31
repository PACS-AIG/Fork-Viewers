/**
 * Rev 11 milestone 19, PR 3 (31 Dec 2026; docs/12 §6, B31): the comparison the layouts open with, ended in one press
 * on the prior's pane, and on again in one more.
 *
 * A case with a prior opens beside it, on every page that has a pair. Taken off, it is as Arrange's "Current only" for
 * this case has it: the prior has no part in any page and stays loaded, nothing is stored, and the next case opens as
 * ever. What the reader is at stays: the page put up is the first that shows that series (a series dragged into the pane
 * too), and OHIF opens a series on the image, the zoom and the window that are stored of it.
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
import { readingViewerPlace, readingViewerServices } from '../readingDock/session';
import type { HeldViewport } from '../readingDock/viewerPlace';
import letGoOfTool from '../utils/letGoOfTool';
import { protocolKind } from './arrangeModel';
import { runProtocolOver, type ArrangeHanging } from './arrangeSession';
import { latchInteraction } from './lateArrivals';
import { markCaseChoice } from './presetStore';

/** What a pane offers: to end the comparison (the prior's), or to have it again. */
export type ComparisonMark = 'end' | 'again';

interface GridPane {
  viewportId: string;
  displaySetInstanceUIDs?: string[];
  /** As the protocol hung it: the selector that found each display set. */
  displaySetOptions?: Array<{ id?: string; matchedDisplaySetsIndex?: number } | undefined>;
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
type Shown = { id: string; displaySetInstanceUID: string };
type Hanging = ArrangeHanging & { shownByStage?: () => Array<Shown[] | null> };
type Loaded = { displaySetInstanceUID?: string; StudyInstanceUID?: string };

const service = <T>(name: string): T | undefined =>
  readingViewerServices()?.[name] as T | undefined;
const hanging = () => service<Hanging>('hangingProtocolService') ?? null;
const grid = () => service<{ getState?: () => Grid }>('viewportGridService')?.getState?.() ?? null;
const loaded = (): Loaded[] =>
  service<{ getActiveDisplaySets?: () => Loaded[] }>(
    'displaySetService'
  )?.getActiveDisplaySets?.() ?? [];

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
  const now = grid();
  if (!offered || !now?.isHangingProtocolLayout || !now.viewports.has(viewportId)) {
    return null;
  }
  if (protocolKind(hanging()?.getState?.()?.protocolId) === 'manual') {
    return null;
  }
  const panes = [...now.viewports.values()];
  // (the two of a finding's comparison, over the page: that one has its Return)
  if (COMPARE_PANES.some(id => now.viewports.has(id))) {
    return null;
  }
  const priors = ofPriors();
  if (panes.some(pane => shows(pane, priors))) {
    return shows(now.viewports.get(viewportId) as GridPane, priors) ? 'end' : null;
  }
  return priors.size && isLeftOut() && now.activeViewportId === viewportId ? 'again' : null;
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

/** OHIF stores how a series stands in a pane as the pane goes. One that stays, for a page with other options, would open it
 *  as it stood before the reader worked on it: so all of them are stored first. */
function storePlaces(): void {
  const viewports = service<{ storePresentation?: (pane: { viewportId: string }) => void }>(
    'cornerstoneViewportService'
  );
  for (const viewportId of grid()?.viewports.keys() ?? []) {
    try {
      viewports?.storePresentation?.({ viewportId });
    } catch (_) {
      /* (a pane that is not of images: there is nothing of it to store) */
    }
  }
}

/** OHIF stores the image, the zoom, the place and the window of a series, not how the reader had turned it: a picture that
 *  was turned, or turned over, is so again in the pane it is in now. Until the pages change once more. */
let turns = 0;
async function turnAgain(was: HeldViewport | undefined, withPrior: boolean): Promise<void> {
  const mine = ++turns;
  const isWanted = () => mine === turns;
  const view = was?.view;
  const { rotation } = (view?.presentation ?? {}) as { rotation?: number };
  if (!view || !(rotation || view.flipped.some(Boolean))) {
    return;
  }
  const [series] = was.displaySetInstanceUIDs;
  const place = readingViewerPlace();
  const until = Date.now() + 5000;
  // (the grid follows the page put up one render later)
  while (isWanted() && Date.now() < until) {
    await new Promise(done => window.setTimeout(done, 30));
    const [now, priors] = [place?.capture(), ofPriors()];
    const pane = now?.viewports.find(it => it.displaySetInstanceUIDs[0] === series);
    if (now && pane && now.viewports.some(it => shows(it, priors)) === withPrior) {
      const held = { ...now, viewports: [{ ...pane, view, links: [] }] };
      await place?.restore(held, isWanted);
      return;
    }
  }
}

const sayNoPageHasIt = (): void =>
  service<{ show?: (notice: Record<string, unknown>) => void }>('uiNotificationService')?.show?.({
    title: 'Comparison',
    message:
      'No page of this case can show the prior beside today’s (another modality or body part). ' +
      'Open it from the series list.',
    type: 'info',
    duration: 6000,
  });

/** The page of one pane that every protocol ends on: it takes any series (buildCompareProtocol.ts). */
const ANY_SERIES = 'anyCurrent';

/** The case's layouts with its prior, or without. True when they are up. */
export function compareLayouts(on: boolean): boolean {
  const hps = hanging();
  const now = hps?.getState?.();
  const kind = protocolKind(now?.protocolId);
  if (!hps || !now?.protocolId || kind === 'manual') {
    return false;
  }
  const { protocolId, activeStudyUID } = now;
  const was = getBrowsingMode();
  if (kind === 'compare') {
    // (which study is the prior, for a layout, goes by the mode: priors have no part in any with "current only")
    previewBrowsingMode(on ? 'append' : 'current');
  }
  const priors = ofPriors();
  const pages = (hps.shownByStage?.() ?? []).map(shown =>
    shown && shown.some(x => priors.has(x.displaySetInstanceUID)) === on ? shown : null
  );
  const page = (has: (shown: Shown) => boolean) => pages.findIndex(shown => shown?.some(has));
  const pane = todaysPane();
  const series = pane?.displaySetInstanceUIDs?.[0];
  const { id: selector, matchedDisplaySetsIndex: nth = 0 } = pane?.displaySetOptions?.[0] ?? {};
  const isSeries = (x: Shown) => x.displaySetInstanceUID === series;
  // The page that shows the series in the place it is in, else any that shows it. Where none does (the reader had dragged
  // it in, or it is only ever compared), it goes in that place on the page that has it, or has a page to itself.
  const own = [page(x => isSeries(x) && x.id === selector), page(isSeries)].find(at => at >= 0);
  const places = [
    { at: page(x => x.id === selector), place: `${selector}:${nth}` },
    { at: page(x => x.id === ANY_SERIES), place: `${ANY_SERIES}:0` },
  ];
  const instead = own === undefined && series ? places.find(({ at }) => at >= 0) : undefined;
  const stageIndex = own ?? instead?.at ?? page(() => true);
  if (stageIndex < 0) {
    previewBrowsingMode(was);
    if (on) {
      sayNoPageHasIt();
    }
    return false;
  }
  // (a line half drawn: its pane goes)
  letGoOfTool();
  storePlaces();
  const held = readingViewerPlace()?.capture();
  // The pane that has the series next is the active one, whichever was pressed.
  if (pane && grid()?.viewports.has(pane.viewportId)) {
    service<{ setActiveViewportId?: (viewportId: string) => void }>(
      'viewportGridService'
    )?.setActiveViewportId?.(pane.viewportId);
  }
  const isUp = runProtocolOver(
    { hanging, displaySets: loaded, getStudy: uid => DicomMetadataStore.getStudy(uid) },
    protocolId,
    stageIndex,
    instead ? { [`${activeStudyUID}:${instead.place}`]: series as string } : undefined
  );
  if (!isUp) {
    return false;
  }
  // One pane made large goes back to the grid it came from: that one is no longer the case's.
  useToggleOneUpViewportGridStore.getState().clearToggleOneUpViewportGridStore();
  // The reader's choice for this case, as Arrange's: no preset goes over it, and what arrives later waits for them.
  markCaseChoice();
  latchInteraction('arrange', { hung: true });
  void turnAgain(
    held?.viewports.find(it => it.viewportId === pane?.viewportId),
    on
  );
  changed();
  return true;
}

/** For the report's words: whether the page's comparison is on screen, or ended; and it ended, or on again. */
export type ComparisonAsk = 'now' | 'end' | 'again';
export type ComparisonState = 'on' | 'ended' | null;
export function askComparison(ask: ComparisonAsk): ComparisonState {
  const marks = [...(grid()?.viewports.keys() ?? [])].map(comparisonMarkOf);
  if (marks.includes('end')) {
    return ask === 'end' && compareLayouts(false) ? 'ended' : 'on';
  }
  if (marks.includes('again')) {
    return ask === 'again' && compareLayouts(true) ? 'on' : 'ended';
  }
  return null;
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
