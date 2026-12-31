/**
 * Rev 11 milestone 6, approach C, phase 1: the reading dock. The radcopilot
 * mode's report column, divider and cover, and the one editor island mounted
 * in the column, all kept OUTSIDE OHIF's React tree: OHIF rebuilds its layout
 * on every route entry (Mode.tsx), and a case switch or a side-panel collapse
 * must never remount the report.
 *
 *   - The island mounts on the first route entry, whether or not images load
 *     (the report talks to the app, never to the viewer's data source).
 *   - An in-document study switch is `setCase`; a cover holds over the report
 *     until the island says it is ready on the route's study.
 *   - Images mode is `setVisibility(false)`, refused (or held as Both) until
 *     the report has told its microphone state, so a hidden report never
 *     dictates unseen with no indicator. The images under the report in Report
 *     mode are parked (installParkedSuspend listens through `onParkedChange`).
 *   - F4 is the microphone key (WeiWei, 17 Oct): on the whole page and in
 *     every mode it toggles the report's recognizer, as the header's
 *     microphone toggle does; a held F4 toggles once.
 *   - Leaving the mode takes the report off the screen at once (its
 *     recognizer stopped, the images unparked), settles it, then unmounts it.
 *     The viewer's error routes (a study not found) keep it, alone, and while
 *     a report is open the page asks before it unloads.
 *   - Phase 2 (the worklist's reading window): the dock answers the worklist
 *     that opened this window (readingChannel.ts). It advertises that it can
 *     open the next case in this page; a Read is then the viewer's
 *     in-document study switch, or, for a study on another gateway or a 13th
 *     case, a planned reload once the report is settled (no leave prompt);
 *     after Sign it relays `closeWindow`, so the worklist closes the window.
 *   - F55 (28 Oct 2026): with the report hidden (Images), one strip under the
 *     images, never over them (the images area gives it its height): Case
 *     linked, the report's case by accession and exam, the last sentence
 *     placed, the one thing to settle first, and Sign through the island (D5;
 *     Review and Show report bring the report back, as Both); after Sign, the
 *     island's offer of the next case. A spoken mode ("show images") is the
 *     island's `onModeRequest`, under setMode's own rules.
 *   - F72 (28 Oct 2026): where the island offers the next case after Sign
 *     (its line, Open / Skip; the island says so in `onSigned`), the window
 *     stays open and nothing is relayed. Open is the island's `onOpenCase`:
 *     the worklist is told first (`workspaceNextCase`, so the case this
 *     window shows stays the worklist's to know), then the case opens as a
 *     worklist Read would here. The offer's Worklist is the relay after Sign.
 *   - Milestone 16, PR 1 (24 Dec 2026; MEAS-01, U05): with the app's `measurementUse`
 *     on, the line the reader has measured is told to the report once it is finished,
 *     with its own image; the report asks for an image back (onOpenImage), and Return
 *     puts the reader where they were (onReturnFromImage).
 *   - Milestone 19, PR 2 (29 Dec 2026; F110): how today's images and a prior's roll together,
 *     said on the panes and the reader's to end or to make (sync/paneLink.ts): by the panes' own
 *     marks, the key of the report's list, or its words. While the app's `linkedScroll` is on.
 *   - Milestone 19, PR 1 (28 Dec 2026; F108): "Compare this finding". The report asks at a
 *     finding (its button, the words, or the key and the Images strip's button here, which ask
 *     it); the prior's like series goes up beside today's, each rolling alone (comparePair.ts),
 *     and both reports' words under them (compareStrip.ts). Return puts everything back as it
 *     was before the first one. The report's caret and microphone are never touched.
 *   - F58 (29 Oct 2026): Hold / Back. "Hold" (or "save place", Alt+H) keeps
 *     where the reader is: the images through viewerPlace.ts (the grid and each
 *     viewport's series and view), the report through the island's
 *     `holdPlace` (the caret's place), and the mode and share. "Back" (or
 *     "return to survey", Alt+B, the header's Back) puts them back, names a
 *     series no longer available instead of guessing, and says in one line
 *     what arrived meanwhile (placeModel.ts). One place per case.
 *   - Phase 2 (PR 4): the dock tells the island what the viewer shows (the
 *     route's study and the viewer's own signed-in user) at the mount, after
 *     each route entry and when the window comes back to the front; the
 *     island holds its microphone and Sign while either disagrees with its
 *     case (its identity gate).
 *
 * The layout comes from dockModel.ts (the app's rules); the island from
 * islandLoader.ts. The header's controls (ReadingControls.tsx) read the state
 * through `subscribe`/`getSnapshot`; the harness through the read-only
 * `window.__pacsaiReading`, which names studies by reference, never by UID.
 */
import { studyRefFor } from '@ohif/core/src/utils/attempt/attemptTrace';
import {
  DEFAULT_REPORT_RATIO,
  DEFAULT_WORKSPACE_MODE,
  keyboardReportRatio,
  ratioFromPointer,
  reportPercent,
  splitBounds,
  type PaneRole,
  type WorkspaceMode,
} from './readingLayout';
import {
  DOCK_KEYS,
  IMAGES_GONE_LINE_PX,
  READING_MODES,
  afterShown,
  dockCommandOf,
  dockKeysOf,
  dockView,
  isDictationState,
  keyWords,
  noticeText,
  type DictationState,
  type DockCommandId,
  type DockView,
  type NoticeLevel,
} from './dockModel';
import {
  handleSpeaksV1,
  type IslandHandleLike,
  type IslandLaunch,
  type IslandLoadFailure,
  type IslandLoadResult,
} from './islandLoader';
import {
  OPEN_CASE_ACTION,
  buildAdvert,
  buildCloseWindow,
  buildNextCase,
  caseOpenedAnswer,
  decideReadingCommand,
  isCaseGatewayAet,
  isCaseStudyUid,
  isChannelLaunch,
  mintDocumentId,
  readingRouteFor,
  screenCaseCommand,
  type OpenCaseCommand,
} from './readingChannel';
import {
  IMAGES_BOTTOM_VAR,
  STRIP_HEIGHT_PX,
  readStripState,
  stripSnapshot,
  stripView,
  type StripState,
} from './readingStrip';
import {
  NOTHING_HELD_LINE,
  arrivedSince,
  backLine,
  heldLine,
  reportReturnOf,
  type SeriesSeen,
} from './placeModel';
import type { HeldView, OpenedImage, ViewerImage, ViewerPlace } from './viewerPlace';
import { COMPARE_PANES, readCompared, type Compared, type PairShown } from './compareModel';
import type { ComparePair } from './comparePair';
import type { ComparisonAsk, ComparisonState } from '../arrange/comparison';
import type { LinkAnswer, LinkAsk } from '../sync/paneLink';
import { COMPARE_STRIP_PX, createCompareStrip } from './compareStrip';
export { IMAGES_BOTTOM_VAR } from './readingStrip';

/** Above the viewer's layout and its viewport overlays, below its dialogs and menus (z-50). */
export const DOCK_Z_INDEX = 40;
/** The CSS width the radcopilot layout gives OHIF's images area (ViewerLayout `contentWidth`). */
export const IMAGES_WIDTH_VAR = '--pacsai-reading-images-width';
export const SETTLE_BEFORE_UNMOUNT_MS = 10_000;
/** A planned reload waits this long at most for a Submit in flight (the island's own Submit wait). */
export const SUBMIT_BEFORE_RELOAD_MS = 15_000;
const SET_CASE_RETRY_MS = 200;
const SUBMITTING_RETRY_MS = 1000;
const MAX_NOTICES = 5;
/** F58: how long the header shows what Hold or Back did. */
export const PLACE_LINE_MS = 12_000;

export type DockPhase = 'loading' | 'mounted' | 'failed' | 'gone';
export type ParkedState = 'visible' | 'parked';

export interface DockNotice {
  code: string;
  level: NoticeLevel;
  text: string;
}

/** What the header's controls and the harness read. Studies as refs only. */
export interface ReadingDockSnapshot {
  phase: DockPhase;
  failure: IslandLoadFailure | null;
  failureDetail: string | null;
  build: string | null;
  routeStudyRef: string;
  islandCase: { studyRef: string; generation: number; state: string } | null;
  covered: boolean;
  coverText: string | null;
  requested: WorkspaceMode;
  mode: WorkspaceMode;
  fits: boolean;
  /** 22 Oct: the window cannot hold Images + Report (the narrow ladder's one
   *  pane, whatever was asked; 200 % zoom among them). The header's
   *  microphone keeps its toggle and notices then, its line in the toggle's title. */
  narrow: boolean;
  imagesHeld: boolean;
  reportPercent: number;
  viewerShown: boolean;
  dictation: DictationState | null;
  /** Shown while the report is hidden; cleared once the reader sees the report. */
  notices: DockNotice[];
  signed: boolean;
  /** F55: the Images strip (no report text, no study: readingStrip.ts stripSnapshot). */
  strip: ReturnType<typeof stripSnapshot>;
  stripCounts: {
    signs: number;
    reviews: number;
    shows: number;
    lineActions: number;
    modeRequests: number;
  };
  /** F56: layouts the island showed (and refused), and the reader's choices told to it. */
  layoutCounts: { restores: number; refusedRestores: number; told: number };
  /** F58: a place held for the open case, the header's line, and what the last
   *  Back did (counts and the report's section name only). */
  place: {
    held: boolean;
    line: string | null;
    busy: boolean;
    holds: number;
    backs: number;
    lastBack: {
      missing: number;
      arrived: number;
      caret: string | null;
      section: string | null;
      placedSince: number;
      waiting: number;
    } | null;
  };
  /** Milestone 19: the comparison on screen (its prior by reference, no words), and how many there were. */
  compare: {
    on: boolean;
    priorRef: string | null;
    state: PairShown['state'] | 'opening' | null;
    exact: boolean;
    asks: number;
    returns: number;
  };
  /** Milestone 19, PR 2: whether the panes' links are offered, how those on screen are, and how often asked here. */
  links: { on: boolean; state: 'linked' | 'apart' | null; asks: number };
  counts: { mounts: number; unmounts: number; setCases: number; refusedImages: number; settles: number; micKeys: number };
  /** Phase 2 (PR 3): "Report without images" opened from the cover. */
  reportOnlyOpens: number;
  /** Phase 2 (PR 4): what the island was last told the viewer shows (a study ref, whether a user is known). */
  identity: { studyRef: string; user: boolean; told: number } | null;
  /** Phase 2: the channel to the worklist that opened this window (no study UIDs). */
  channel: {
    documentId: string;
    /** A worklist this page may talk to opened it. */
    opener: boolean;
    casesInDocument: number;
    /** 'settling' while the report settles before a planned reload; 'go' once it loads. */
    plannedReload: 'no' | 'settling' | 'go';
    adverts: number;
    answers: { switched: number; focusOnly: number; reloads: number; refused: number };
    ignored: Record<string, number>;
    relays: number;
    /** F72: the next-case offer after Sign: cases signed with the offer up,
     *  its Opens taken, refused, and its Worklist relays. */
    offers: { signed: number; opens: number; refused: number; backs: number };
  };
}

/** Phase 2: what the dock needs to answer the worklist that opened its window. */
export interface ReadingChannelDeps {
  /** That worklist's window, when this page may talk to it (open, this origin); else null. */
  opener: () => Window | null;
  ownOrigin: string;
  /** The gateways this document's data sources were built for (its URL's, at its start). */
  documentGateways: () => readonly string[];
  /** The route this document was opened on (its path), for every case it shows. */
  openedPath: string | null;
  /** The viewer's in-document study switch to this address. */
  switchTo: (href: string) => void;
  /** A planned reload: this window loads this address. */
  loadNew: (href: string) => void;
  mintId?: () => string;
}

export interface ReadingDockDeps {
  win: Window;
  load: () => Promise<IslandLoadResult>;
  /** True for a path of the radcopilot route (with or without a data source segment). */
  isReadingPath: (pathname: string) => boolean;
  /** True for the viewer's error routes, where the report stays on its own. */
  isErrorPath: (pathname: string) => boolean;
  /** The app's own sign-in pop-up (/auth/popup), when the flags say there is no app session. */
  openAppSignIn?: () => Window | null;
  /** Phase 2: the channel to the worklist that opened this window (none: no channel). */
  channel?: ReadingChannelDeps;
  /** Phase 2 (PR 3): "Report without images": the app's report-only page for this case. */
  openReportOnly?: (studyInstanceUid: string, launch?: IslandLaunch) => Window | null;
  /** Phase 2 (PR 4): the viewer's own signed-in user (its OpenID subject), or null. */
  viewerUser?: () => string | null;
  /**
   * 21 Oct: whether the viewer's user is the app's (the reading window signed in
   * with the app's sign-in; the platform's utils/appSignIn), not its own.
   */
  viewerUserIsApp?: () => boolean;
  /** 21 Oct: the app's sign-out (./appSignOut); true once it answered. */
  signOutOfApp?: () => Promise<boolean>;
  /** F58: the viewer's half of a held place (./viewerPlace); none: the images are not held.
   *  Milestone 25, PR 6: also what the reader is looking at (its `selection`), told to the island. */
  viewerPlace?: ViewerPlace;
  /** Milestone 19 (F108): the two panes of a comparison (./comparePair); none: nothing is compared here. */
  comparePair?: ComparePair;
  /** Milestone 19: the prior compared, for its label and its mark in the series list (null: none). */
  comparedPrior?: (studyInstanceUid: string | null) => void;
  /** Milestone 19: a comparison is over and the images are back: what waited for that may go on. */
  compareEnded?: () => void;
  /** Milestone 19, PR 2 (F110): how today's images and a prior's roll together (sync/paneLink.ts). `offer`: the panes say
   *  so, and the reader may end it or make it. `ask` answers null where no two exams are on screen to link, `already`
   *  where they are as asked, `lined` where they are from where the reader lined them up, and `about` where they cannot
   *  be. `watch`: told as any of it changes; ends with what it returns. */
  paneLinks?: {
    offer: (on: boolean) => void;
    ask: (ask: LinkAsk) => LinkAnswer | null;
    now: () => 'linked' | 'apart' | null;
    watch: (listener: () => void) => () => void;
  };
  /** Milestone 19, PR 3: the viewer's small controls (End compare on the prior's pane, the series list's search): shown
   *  while `offer`ed. */
  chrome?: {
    offer: (on: boolean) => void;
    /** The comparison the case's pages open with (arrange/comparison.ts): how it is, and ended, or on again. */
    comparison: (ask: ComparisonAsk) => ComparisonState;
  };
  /** Milestone 25, PR 6 (F05): the viewer's own hotkeys as OHIF has them now (label and
   *  keys), told to the island for the report's sign-key clash refusal. */
  viewerHotkeys?: () => ReadonlyArray<{ label: string; keys: readonly string[] }>;
  /** Milestone 16, PR 1: true while a tool is being used on the images (a line being
   *  drawn, click then click included, or one of its ends moved): it is not finished. */
  toolBusy?: () => boolean;
  /** Milestone 19: gives up a line half drawn. Its pane gone from under it, the mouse would do nothing any more. */
  letGoOfTool?: () => void;
  /**
   * 21 Oct: after Logout. Signed out: the window closes, else the app's sign-in
   * page; not signed out (no answer): the app's own sign-out page, which asks.
   */
  leaveAfterSignOut?: (signedOut: boolean) => void;
}

/** F56: whose a change of layout is: the reader's (remembered) or the dock's and report's own (not). */
export type LayoutBy = 'reader' | 'system';

/** 18 Oct 2026: an item the dock offers the viewer's gear menu (radcopilot passes them to OHIF's header). */
export interface ReadingMenuOption {
  title: string;
  icon: string;
  onClick: () => void;
}

export interface ReadingDock {
  /** A route entry for this study (onModeInit and onModeEnter call it; idempotent). */
  enter: (studyInstanceUid: string | null, launch?: IslandLaunch) => void;
  /** The mode's run ended (onModeExit): a case switch, an error route, or leaving the mode. */
  routeLeft: () => void;
  /** Refused (false) for Images while the report's microphone state is unknown.
   *  F56: `by` 'reader' (the default: the header's control, the mode keys) is
   *  told to the island, which remembers it; 'system' is not. */
  setMode: (mode: WorkspaceMode, by?: LayoutBy) => boolean;
  setReportRatio: (ratio: number) => void;
  /** F58: hold the reader's place (the images, the report's caret, the mode). */
  holdPlace: () => boolean;
  /** F58: back to the held place; false when nothing is held for the open case. */
  backToPlace: () => Promise<boolean>;
  /** The header's toggle: start or stop the report's recognizer. */
  toggleDictation: () => boolean;
  /** Milestone 25, PR 6 (F61, F87): what the reader is looking at may have changed
   *  (the active viewport, its image, the measurement selected): told to the
   *  island when it did, at most once a SELECTION_EVERY_MS. */
  selectionChanged: () => void;
  /** Milestone 16, PR 1 (MEAS-01): a line may have been drawn, changed, picked or
   *  deleted: told to the island once it is finished, while the app takes lines. */
  lineChanged: () => void;
  /** Milestone 19 (F108): a pair is on screen or on its way, or the images are on their way back from one. */
  comparing: () => boolean;
  /** Milestone 19: the comparison on screen with this prior instead; false when there is none. */
  comparePrior: (studyInstanceUid: string) => boolean;
  /** The caret back to the report (after a viewer control). */
  focusReport: () => boolean;
  /** The viewer's gear menu: the report's settings and its quiet_workspace
   *  switch, once the report is up and only as far as the island has them. */
  menuOptions: () => ReadingMenuOption[];
  /** Milestone 7 (Arrange): the layout in use, the reader's mode and the report's share. */
  layoutNow: () => { mode: WorkspaceMode; reportRatio: number };
  /** Milestone 7: the report shares this window can take (null: no split fits). */
  splitBoundsNow: () => { min: number; max: number } | null;
  /**
   * Milestone 7 (Arrange's Preview): show a layout without telling the island,
   * so nothing is remembered; the layout before the first preview is held.
   * Refused (false) as setMode refuses Images, or once the dock is gone.
   */
  previewLayout: (layout: { mode?: WorkspaceMode; reportRatio?: number }) => boolean;
  /**
   * Milestone 7: the preview ends. Applied: the reader's choice, told to the
   * island (remembered as every layout the reader chooses, decision 4).
   * Cancelled: the held layout comes back, nothing told.
   */
  endLayoutPreview: (apply: boolean) => void;
  /** F56's layout items, for Arrange's Workspace group (null: the island cannot remember layouts). */
  layoutMenu: () => { modality: string | null; ownLayout: boolean } | null;
  /** F56's actions, at once: save as the Saved default, reset to it, a modality's own layout on/off. */
  layoutAction: (action: 'save' | 'reset' | 'own-on' | 'own-off') => boolean;
  /**
   * 21 Oct: the viewer's Logout, taken (true) when the viewer holds the app's
   * sign-in: the report settles (its draft saved while the session still takes
   * it), the app signs out (which ends the Keycloak session too), and the window
   * leaves. False when the viewer's user is its own: OHIF's /logout, as before.
   */
  logout: () => boolean;
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => ReadingDockSnapshot;
  isGone: () => boolean;
  /** Leave now: settle, unmount, take the dock away. */
  destroy: () => Promise<void>;
  /** RS-36: the report column, for the CT reading system's pane at its top (readingSystem/rsHost.tsx). */
  reportColumn: () => HTMLElement;
  /** RS-36: that pane's height: the island and its cover start this far below the column's top. */
  setReadingSystemInset: (px: number) => void;
}

// ---- the parked state, relayed across docks ----------------------------------
// installParkedSuspend is installed once per document, and a dock is made again
// after a leave; this relay is the one subscription it holds.
const parkedListeners = new Set<(state: ParkedState) => void>();
let parkedNow: ParkedState = 'visible';
function publishParked(state: ParkedState): void {
  if (state === parkedNow) {
    return;
  }
  parkedNow = state;
  parkedListeners.forEach(listener => listener(state));
}
/** For installParkedSuspend: told 'parked' at once when parked, then every change. */
export function onParkedChange(listener: (state: ParkedState) => void): () => void {
  parkedListeners.add(listener);
  if (parkedNow === 'parked') {
    listener('parked');
  }
  return () => parkedListeners.delete(listener);
}

const MODE_BY_COMMAND: Partial<Record<DockCommandId, WorkspaceMode>> = {
  'mode-images': 'images',
  'mode-both': 'both',
  'mode-report': 'report',
};
/** Milestone 25, PR 6: the viewer's selection is told at most once this often
 *  (a stack scrolled tells on every image), and once more after the last change. */
export const SELECTION_EVERY_MS = 100;
/** Milestone 16, PR 1: a line is told this long after it changed, and looked at again
 *  this often while the reader is still drawing it. */
export const LINE_SETTLE_MS = 120;

/** Milestone 19: Compare asked for before the report can say what of. */
export const NOTHING_TO_COMPARE_LINE = 'Nothing to compare yet: the report is not open';
/** Milestone 19, PR 3: the pages' comparison asked to end, or to be on again, from the command search, where it cannot. */
const COMPARISON_LINES: Readonly<Record<'on' | 'ended' | 'none', string>> = {
  on: 'The prior stands beside today’s already',
  ended: 'The prior is off the pages already. Press Compare to have it back',
  none: 'No page of the prior beside today’s is on screen',
};
/** Milestone 19, PR 2: a link asked for where there is none to end or make, where it is as asked already, and in one breath
 *  with a comparison, whose panes are not there yet to be lined up. */
export const NOTHING_TO_LINK_LINE = 'Nothing to link: no earlier scan beside today’s can roll with it';
export const LINKED_ALREADY_LINE = 'Linked already. To line them up, hold Alt and roll one';
export const LINED_ALREADY_LINE =
  'Linked already, where you lined them up. Press Reset to undo that';
export const LINKED_ABOUT_LINE = 'Linked already, at about the same level';
export const ROLLS_ALONE_LINE = 'Not linked: each rolls alone already';
export const LINK_ONCE_UP_LINE = 'Each will roll alone: line them up, then say “link the images”';
/** Milestone 19: an exam the viewer lists and the report does not. */
export const NOT_IN_REPORT_LINE = 'That exam is not among the report’s earlier exams';

/** Where the reader was, to come back to. `shown`: the mode they were taken to. */
interface WayBack {
  study: string;
  view: HeldView | null;
  mode: WorkspaceMode;
  fallback: PaneRole | null;
  shown: WorkspaceMode;
}
/** Milestone 19: a comparison, from the press to Return. */
interface Comparing {
  study: string;
  ask: Compared;
  /** Where the reader was before the first of them. */
  place: WayBack;
  /** The images are still the reader's own: that exam is on its way, or has none here. */
  own: boolean;
  /** And before an image the report opened in it. */
  away: WayBack | null;
  shown: PairShown | null;
}

const COVER_LOADING = 'Opening the report…';
const COVER_SWITCHING = 'Opening the report for this study…';
const COVER_SUBMITTING = 'Finishing the signature on the previous case…';
const COVER_RELOADING = 'Saving the report, then opening the next case…';

const FAILURE_TEXT: Record<IslandLoadFailure, string> = {
  APP_SIGNED_OUT: 'Sign in to PACS AI to open the report here.',
  FLAGS_UNREADABLE: 'The report could not be opened here: PACS AI did not answer.',
  VIEWER_HOST_OFF: 'The report is not offered in the viewer on this server. Open it from the worklist.',
  ISLAND_LOAD_FAILED: 'The report could not be loaded here. Open it from the worklist.',
  ISLAND_VERSION_MISMATCH: 'This viewer and PACS AI disagree on the report version. Open the report from the worklist.',
};

export function createReadingDock(deps: ReadingDockDeps): ReadingDock {
  const { win } = deps;
  const doc = win.document;
  const root = doc.documentElement;

  // ---- state ------------------------------------------------------------------
  let phase: DockPhase = 'loading';
  let failure: IslandLoadFailure | null = null;
  let failureDetail: string | null = null;
  let build: string | null = null;
  let handle: IslandHandleLike | null = null;
  let routeStudy: string | null = null;
  let routeLaunch: IslandLaunch | undefined;
  /** The study the island was last asked to show. */
  let islandStudy: string | null = null;
  /** The case the island must say is ready before the cover drops (null generation: its first). */
  let expected: { study: string; generation: number | null } | null = null;
  let islandCase: { study: string; generation: number; state: string } | null = null;
  let submittingWait = false;
  let requested: WorkspaceMode = DEFAULT_WORKSPACE_MODE;
  let reportRatio = DEFAULT_REPORT_RATIO;
  let fallback: PaneRole | null = null;
  let shown = { wasSplit: true, lastVisibleImagesPx: null as number | null };
  let viewerShown = true;
  let dictation: DictationState | null = null;
  let notices: DockNotice[] = [];
  let signed = false;
  let islandVisible = true;
  let started = false;
  let gone = false;
  let leaveTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Watches the app's sign-in pop-up until it closes; ends with the dock. */
  let signInPoll: ReturnType<typeof setInterval> | null = null;
  /** 30 Oct: ends the dock's watch of the window's own route (see routeLeft). */
  let stopRouteWatch = () => {};
  const counts = { mounts: 0, unmounts: 0, setCases: 0, refusedImages: 0, settles: 0, micKeys: 0 };
  // Phase 2: the channel to the worklist that opened this window.
  const channel = deps.channel ?? null;
  let documentId = '';
  try {
    documentId = (channel?.mintId ?? mintDocumentId)();
  } catch (_) {
    documentId = '';
  }
  let casesInDocument = 1;
  let plannedReload: 'no' | 'settling' | 'go' = 'no';
  let reportOnlyOpens = 0;
  // Phase 2 (PR 4): what the island was last told the viewer shows.
  let toldIdentity: { study: string | null; user: string | null } | null = null;
  // Milestone 25, PR 6: the selection last told to the island, and the throttle's timer.
  let toldSelection: string | null = null;
  /** Whether the images were parked (the report alone) when the selection was told last. */
  let toldParked = false;
  let selectionTimer: ReturnType<Window['setTimeout']> | null = null;
  let selectionPending = false;
  // Milestone 16, PR 1: whether the app takes lines (its switch, at the load), the line
  // last told, the timer that waits for it to be finished, and where the reader was
  // before an image the report opened (one per case, apart from Hold's own place).
  let linesOn = false;
  // Milestone 19, PR 2 (F110): whether the app offers linked scrolling (its switch, at the load), and the asks here.
  let linksOn = false;
  let chromeOn = false;
  let linkAsks = 0;
  let toldLine: string | null = null;
  let lineTimer: ReturnType<Window['setTimeout']> | null = null;
  const ownImages: { away: WayBack | null } = { away: null };
  // The image asked for last (a Return, or a newer ask, ends the one before it), and a
  // return still settling, which would otherwise pull a newly opened image away.
  let imageAsk = 0;
  let returning: Promise<unknown> = Promise.resolve();
  let returningTo: WayBack | null = null;
  // Milestone 19 (F108): the comparison asked for last; what the report was told of it, and the strip of its panes;
  // those that are over, whose words may still come; and a Return from one under way.
  let comparing: Comparing | null = null;
  let toldCompare: string | null = null;
  let toldStrayed = false;
  let toldLinkHere = false;
  const overCompares = new Set<string>();
  let returningPair = false;
  const compareCounts = { asks: 0, returns: 0 };
  // Milestone 25, PR 6 (F05): the dock's own keys, as the report's command list gives them.
  let dockKeys: Readonly<Record<DockCommandId, readonly string[]>> = DOCK_KEYS;
  let identityTold = 0;
  const channelCounts = {
    adverts: 0,
    answers: { switched: 0, focusOnly: 0, reloads: 0, refused: 0 },
    ignored: {} as Record<string, number>,
    relays: 0,
    offers: { signed: 0, opens: 0, refused: 0, backs: 0 },
  };
  // F55: the Images strip, as the island last told it, and whether it shows.
  let strip: StripState | null = null;
  let stripShown = false;
  const stripCounts = { signs: 0, reviews: 0, shows: 0, lineActions: 0, modeRequests: 0 };
  const layoutCounts = { restores: 0, refusedRestores: 0, told: 0 };
  /** F56: the reader chose a layout since this case opened, so the layout the
   *  island remembered for the case no longer replaces it. */
  let readerChoseThisCase = false;
  /** F56: that choice has not reached the island yet (it was not up). */
  let choiceUntold = false;
  /** Milestone 7: the layout before Arrange's preview, while one is shown. */
  let layoutPreview: {
    requested: WorkspaceMode;
    reportRatio: number;
    fallback: PaneRole | null;
  } | null = null;
  /** F58: the place held for the open case. */
  let held: {
    study: string;
    view: HeldView | null;
    report: boolean;
    mode: WorkspaceMode;
    reportRatio: number;
    series: SeriesSeen[];
    comparing: Comparing | null;
  } | null = null;
  let placeLine: string | null = null;
  let placeLineTimer: number | null = null;
  let placeBusy = false;
  const placeCounts = { holds: 0, backs: 0 };
  let lastBack: ReadingDockSnapshot['place']['lastBack'] = null;
  let view: DockView | null = null;
  let snapshot: ReadingDockSnapshot;
  const listeners = new Set<() => void>();

  // ---- the nodes (outside OHIF's React root) -----------------------------------
  const column = doc.createElement('section');
  column.setAttribute('data-pacsai-reading-column', '');
  column.setAttribute('aria-label', 'Report');
  Object.assign(column.style, {
    position: 'fixed',
    zIndex: String(DOCK_Z_INDEX),
    boxSizing: 'border-box',
    overflow: 'hidden',
    background: '#050B14',
  });
  // RS-36: the island and the cover start below the CT reading system's pane
  // when the column holds one (setReadingSystemInset; 0 without it).
  const belowReadingSystem = { top: '0px', right: '0px', bottom: '0px', left: '0px' };
  const islandElement = doc.createElement('div');
  islandElement.setAttribute('data-pacsai-reading-island', '');
  Object.assign(islandElement.style, { position: 'absolute', ...belowReadingSystem });
  const cover = doc.createElement('div');
  cover.setAttribute('data-pacsai-reading-cover', '');
  cover.setAttribute('role', 'status');
  cover.setAttribute('aria-live', 'polite');
  Object.assign(cover.style, {
    position: 'absolute',
    ...belowReadingSystem,
    zIndex: '1',
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '24px',
    textAlign: 'center',
    background: '#0D1218',
    color: '#E8EEF5',
    font: '14px/20px system-ui, -apple-system, "Segoe UI", sans-serif',
  });
  const coverText = doc.createElement('div');
  coverText.setAttribute('data-pacsai-reading-cover-text', '');
  const coverAction = doc.createElement('button');
  coverAction.type = 'button';
  coverAction.setAttribute('data-pacsai-reading-cover-action', '');
  coverAction.hidden = true;
  Object.assign(coverAction.style, {
    padding: '6px 14px',
    borderRadius: '6px',
    border: '1px solid #8AB4F8',
    background: 'transparent',
    color: '#8AB4F8',
    cursor: 'pointer',
    font: 'inherit',
  });
  // Phase 2 (PR 3): when the report cannot be shown here, the report-only page.
  const coverReportOnly = doc.createElement('button');
  coverReportOnly.type = 'button';
  coverReportOnly.setAttribute('data-pacsai-reading-report-only', '');
  coverReportOnly.hidden = true;
  coverReportOnly.textContent = 'Report without images';
  Object.assign(coverReportOnly.style, {
    padding: '6px 14px',
    borderRadius: '6px',
    border: '1px solid #8AB4F8',
    background: 'transparent',
    color: '#8AB4F8',
    cursor: 'pointer',
    font: 'inherit',
  });
  cover.append(coverText, coverAction, coverReportOnly);
  column.append(islandElement, cover);

  const divider = doc.createElement('div');
  divider.setAttribute('data-pacsai-reading-divider', '');
  divider.setAttribute('role', 'separator');
  divider.setAttribute('aria-orientation', 'vertical');
  divider.setAttribute('aria-label', 'Report width');
  divider.tabIndex = 0;
  Object.assign(divider.style, {
    position: 'fixed',
    zIndex: String(DOCK_Z_INDEX),
    cursor: 'col-resize',
    background: '#1B2735',
    touchAction: 'none',
  });

  const goneLine = doc.createElement('div');
  goneLine.setAttribute('data-pacsai-reading-images-gone', '');
  goneLine.setAttribute('role', 'status');
  goneLine.textContent = 'The images for this study could not be shown. The report stays open.';
  Object.assign(goneLine.style, {
    position: 'fixed',
    left: '0',
    right: '0',
    top: '0',
    height: `${IMAGES_GONE_LINE_PX}px`,
    zIndex: String(DOCK_Z_INDEX),
    display: 'none',
    alignItems: 'center',
    padding: '0 12px',
    background: '#2E2413',
    color: '#F5C36B',
    font: '13px/18px system-ui, -apple-system, "Segoe UI", sans-serif',
  });

  // F55: the Images strip, under the images (the images area gives it its height).
  const stripEl = doc.createElement('div');
  stripEl.setAttribute('data-pacsai-reading-strip', '');
  stripEl.setAttribute('role', 'region');
  stripEl.setAttribute('aria-label', 'Report status');
  Object.assign(stripEl.style, {
    position: 'fixed',
    left: '0',
    bottom: '0',
    height: `${STRIP_HEIGHT_PX}px`,
    zIndex: String(DOCK_Z_INDEX),
    display: 'none',
    alignItems: 'center',
    gap: '12px',
    padding: '0 12px',
    boxSizing: 'border-box',
    background: '#0D1218',
    borderTop: '1px solid #1B2735',
    color: '#E8EEF5',
    font: '13px/18px system-ui, -apple-system, "Segoe UI", sans-serif',
    whiteSpace: 'nowrap',
  });
  const stripLink = doc.createElement('span');
  stripLink.setAttribute('data-pacsai-reading-strip-link', '');
  const stripCase = doc.createElement('span');
  stripCase.setAttribute('data-pacsai-reading-strip-case', '');
  Object.assign(stripCase.style, {
    color: '#A7B3C2',
    flex: '0 1 auto',
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  });
  const stripMain = doc.createElement('span');
  stripMain.setAttribute('data-pacsai-reading-strip-main', '');
  stripMain.setAttribute('aria-live', 'polite');
  Object.assign(stripMain.style, {
    flex: '1 1 auto',
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  });
  const stripBlocker = doc.createElement('span');
  stripBlocker.setAttribute('data-pacsai-reading-strip-blocker', '');
  Object.assign(stripBlocker.style, {
    color: '#F5C36B',
    flex: '0 1 auto',
    minWidth: '0',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  });
  const stripActions = doc.createElement('span');
  stripActions.setAttribute('data-pacsai-reading-strip-actions', '');
  Object.assign(stripActions.style, { display: 'flex', gap: '8px', flex: '0 0 auto' });
  stripEl.append(stripLink, stripCase, stripMain, stripBlocker, stripActions);
  // The strip's buttons are the reader's, never the viewer's hotkeys (its own
  // keys, F4 and Alt+1/2/3, are taken on the window first, in capture).
  for (const type of ['keydown', 'keyup', 'keypress']) {
    stripEl.addEventListener(type, (e: Event) => e.stopPropagation());
  }
  const renderStrip = () => {
    stripEl.style.display = stripShown ? 'flex' : 'none';
    if (!stripShown || !strip) {
      return;
    }
    const v = stripView(strip);
    stripLink.textContent = v.linkText
      ? `${strip.linked === 'linked' ? '✓' : '⚠'} ${v.linkText}`
      : '';
    stripLink.setAttribute('data-pacsai-reading-strip-link', strip.linked);
    stripLink.style.color = strip.linked === 'linked' ? '#8FD7B2' : '#FFADB6';
    stripLink.style.display = v.linkText ? '' : 'none';
    stripCase.textContent = v.caseText;
    stripCase.title = v.caseText;
    stripMain.textContent = v.mainText;
    stripMain.title = v.mainText;
    stripBlocker.textContent = v.blockerText;
    stripBlocker.style.display = v.blockerText ? '' : 'none';
    stripActions.replaceChildren(
      ...v.actions.map(a => {
        const b = doc.createElement('button');
        b.type = 'button';
        b.textContent = a.label;
        b.disabled = a.disabled;
        b.setAttribute('data-pacsai-reading-strip-action', a.id);
        Object.assign(b.style, {
          padding: '4px 12px',
          borderRadius: '6px',
          border: '1px solid #8AB4F8',
          background: a.primary ? '#8AB4F8' : 'transparent',
          color: a.primary ? '#0D1218' : '#8AB4F8',
          cursor: a.disabled ? 'default' : 'pointer',
          opacity: a.disabled ? '0.5' : '1',
          font: 'inherit',
          fontWeight: a.primary ? '600' : '400',
        });
        if (a.title) {
          b.title = a.title;
        }
        b.addEventListener('mousedown', e => e.preventDefault());
        b.addEventListener('click', () => onStripAction(a.id));
        return b;
      })
    );
  };

  // Milestone 19 (F108): both reports' words, under the two panes.
  const compareStrip = createCompareStrip(doc, {
    back: () => void returnFromCompare(),
    openReport: () => openComparedReport(),
    pickPrior: study => void askCompare(study),
  });
  compareStrip.el.style.zIndex = String(DOCK_Z_INDEX);
  const imagesGrid = () => doc.querySelector('[data-cy="viewport-grid"]');
  const alignCompare = () => {
    const box = imagesGrid()?.getBoundingClientRect();
    if (box?.width) {
      compareStrip.align(box.left, box.width);
    }
  };
  const gridWatch =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => alignCompare());

  // ---- the channel's window ------------------------------------------------------
  function openerNow(): Window | null {
    if (!channel) {
      return null;
    }
    try {
      return channel.opener();
    } catch (_) {
      return null;
    }
  }
  function postToOpener(message: unknown): boolean {
    const opener = openerNow();
    if (!opener || !channel) {
      return false;
    }
    try {
      opener.postMessage(message, channel.ownOrigin);
      return true;
    } catch (_) {
      return false;
    }
  }

  // ---- reading the state --------------------------------------------------------
  const widthNow = () => root.clientWidth || win.innerWidth;
  const heightNow = () => root.clientHeight || win.innerHeight;
  const dictationKnown = () => phase !== 'mounted' || dictation !== null;
  const covered = () => {
    if (phase !== 'mounted') {
      return true;
    }
    if (!routeStudy || islandStudy !== routeStudy || !expected || expected.study !== routeStudy) {
      return true;
    }
    if (!islandCase || islandCase.study !== routeStudy) {
      return true;
    }
    return expected.generation !== null && islandCase.generation !== expected.generation;
  };
  const coverLine = (): string | null => {
    if (phase === 'failed') {
      return FAILURE_TEXT[failure as IslandLoadFailure] ?? FAILURE_TEXT.ISLAND_LOAD_FAILED;
    }
    if (plannedReload !== 'no') {
      return COVER_RELOADING;
    }
    if (!covered()) {
      return null;
    }
    if (phase === 'loading' || counts.setCases === 0) {
      return COVER_LOADING;
    }
    return submittingWait ? COVER_SUBMITTING : COVER_SWITCHING;
  };

  const buildSnapshot = (): ReadingDockSnapshot => ({
    phase,
    failure,
    failureDetail,
    build,
    routeStudyRef: studyRefFor(routeStudy),
    islandCase: islandCase
      ? { studyRef: studyRefFor(islandCase.study), generation: islandCase.generation, state: islandCase.state }
      : null,
    covered: covered(),
    coverText: coverLine(),
    requested,
    mode: view?.mode ?? requested,
    fits: view?.layout.fits ?? true,
    narrow: view ? view.layout.splitImagesPx === null : false,
    imagesHeld: view?.imagesHeld ?? false,
    reportPercent: reportPercent(reportRatio),
    viewerShown,
    dictation: dictation ? { ...dictation } : null,
    notices: notices.map(n => ({ ...n })),
    signed,
    strip: stripSnapshot(strip, stripShown),
    stripCounts: { ...stripCounts },
    layoutCounts: { ...layoutCounts },
    place: {
      held: !!held && held.study === routeStudy,
      line: placeLine,
      busy: placeBusy,
      holds: placeCounts.holds,
      backs: placeCounts.backs,
      lastBack: lastBack ? { ...lastBack } : null,
    },
    compare: {
      on: compareUp(),
      priorRef: compareUp() && comparing ? studyRefFor(comparing.ask.prior.studyInstanceUid) : null,
      state: compareUp() && comparing ? (comparing.shown?.state ?? 'opening') : null,
      exact: compareUp() && comparing?.shown?.exact === true,
      ...compareCounts,
    },
    links: { on: linksOn, state: linksOn ? (deps.paneLinks?.now() ?? null) : null, asks: linkAsks },
    counts: { ...counts },
    reportOnlyOpens,
    identity: toldIdentity
      ? {
          studyRef: studyRefFor(toldIdentity.study),
          user: toldIdentity.user !== null,
          told: identityTold,
        }
      : null,
    channel: {
      documentId,
      opener: !!openerNow(),
      casesInDocument,
      plannedReload,
      adverts: channelCounts.adverts,
      answers: { ...channelCounts.answers },
      ignored: { ...channelCounts.ignored },
      relays: channelCounts.relays,
      offers: { ...channelCounts.offers },
    },
  });

  const notify = () => {
    snapshot = buildSnapshot();
    listeners.forEach(listener => listener());
  };

  // ---- applying it -----------------------------------------------------------------
  const place = (el: HTMLElement, r: { left: number; top: number; width: number; height: number }) => {
    el.style.left = `${r.left}px`;
    el.style.top = `${r.top}px`;
    el.style.width = `${r.width}px`;
    el.style.height = `${r.height}px`;
  };

  const apply = () => {
    if (gone) {
      return;
    }
    const width = widthNow();
    view = dockView({
      requested,
      reportRatio,
      widthPx: width,
      heightPx: heightNow(),
      wasSplit: shown.wasSplit,
      fallback,
      dictationKnown: dictationKnown(),
      viewerShown,
      lastVisibleImagesPx: shown.lastVisibleImagesPx,
    });
    shown = afterShown(view, shown);
    root.style.setProperty(IMAGES_WIDTH_VAR, `${view.imagesWidthPx}px`);
    // F55: the strip shows while the report is hidden (Images), the report up.
    stripShown = !!strip && phase === 'mounted' && viewerShown && !view.column.shown;
    const stripPx = stripShown ? STRIP_HEIGHT_PX : 0;
    // Milestone 19: a comparison's words, above it, while the images are on screen.
    followCompare();
    const compared =
      phase === 'mounted' && viewerShown && !view.parked && compareUp() ? comparing : null;
    const comparePx = compared ? COMPARE_STRIP_PX : 0;
    root.style.setProperty(IMAGES_BOTTOM_VAR, `${stripPx + comparePx}px`);
    stripEl.style.width = compareStrip.el.style.width = `${view.imagesWidthPx}px`;
    compareStrip.el.style.bottom = `${stripPx}px`;
    renderStrip();
    compareStrip.render(
      compared && {
        ask: compared.ask,
        shown: compared.shown,
        strayed: toldStrayed,
        linkHere: toldLinkHere,
        // (at another finding, the key compares that one)
        key: dockKeys.compare[0] && !strip?.compare ? keyWords(dockKeys.compare[0]) : null,
      }
    );
    gridWatch?.disconnect();
    const grid = compared ? imagesGrid() : null;
    if (grid) {
      gridWatch?.observe(grid);
      alignCompare();
    }

    place(column, view.column);
    (column as HTMLElement & { inert: boolean }).inert = !view.column.shown;
    column.setAttribute('aria-hidden', String(!view.column.shown));

    if (view.divider.shown) {
      divider.hidden = false;
      place(divider, view.divider);
      const bounds = splitBounds(width);
      divider.setAttribute('aria-valuenow', String(reportPercent(view.layout.reportRatio)));
      divider.setAttribute('aria-valuemin', String(bounds ? Math.round(bounds.min * 100) : 0));
      divider.setAttribute('aria-valuemax', String(bounds ? Math.round(bounds.max * 100) : 100));
      divider.setAttribute('aria-valuetext', `Report ${reportPercent(view.layout.reportRatio)} %`);
    } else {
      divider.hidden = true;
    }
    // (style.display, not `hidden`: an inline display wins over the attribute)
    goneLine.style.display = viewerShown ? 'none' : 'flex';

    const line = coverLine();
    cover.style.display = line === null ? 'none' : 'flex';
    coverText.textContent = line ?? '';
    coverAction.hidden = !(phase === 'failed' && failure === 'APP_SIGNED_OUT' && deps.openAppSignIn);
    coverAction.textContent = 'Sign in';
    // Any other reason the report cannot be shown here: it can still be
    // written on its own page (with no session, sign in first).
    coverReportOnly.hidden = !(
      phase === 'failed' &&
      failure !== 'APP_SIGNED_OUT' &&
      !!routeStudy &&
      !!deps.openReportOnly
    );

    if (handle && islandVisible !== view.column.shown) {
      islandVisible = view.column.shown;
      handle.setVisibility(islandVisible);
    }
    // Notices are for a hidden report: once it shows, the reader sees its own lines.
    if (view.column.shown && notices.length) {
      notices = [];
    }
    publishParked(view.parked ? 'parked' : 'visible');
    if (toldParked !== view.parked) {
      toldParked = view.parked;
      selectionChanged();
    }
    notify();
  };

  // ---- the island --------------------------------------------------------------------
  const onReady = (settled: unknown) => {
    const s = settled as { studyInstanceUid?: unknown; generation?: unknown; state?: unknown } | null;
    if (!s || typeof s.studyInstanceUid !== 'string' || typeof s.generation !== 'number') {
      return;
    }
    islandCase = { study: s.studyInstanceUid, generation: s.generation, state: String(s.state) };
    if (expected && expected.generation === null && expected.study === s.studyInstanceUid) {
      expected = { study: expected.study, generation: s.generation };
    }
    apply();
    // F56: a choice the island was not up to take is told now that its case is.
    if (choiceUntold) {
      tellLayout();
    }
  };
  const onSigned = (signal: unknown) => {
    const s = signal as { studyInstanceUid?: unknown; sessionId?: unknown } | null;
    // The case shown signed: by its launch when the route carries one (a case
    // switched away from as its Submit ended can report the next study).
    const ofShownCase = routeLaunch
      ? s?.sessionId === routeLaunch.attempt
      : s?.studyInstanceUid === islandStudy;
    if (s && ofShownCase) {
      signed = true;
      if (comparing) {
        void returnFromCompare();
      }
    }
    if (s && ofShownCase && (s as { offer?: unknown }).offer === true) {
      // F72: the island offers the next case in its line: the window stays
      // open, and the offer's Worklist is the relay when the reader wants it.
      channelCounts.offers.signed++;
    } else {
      // Phase 2: the relay after Sign; the worklist closes this window for the
      // case it shows and ignores any other.
      const relay = buildCloseWindow(s?.sessionId);
      if (relay && postToOpener(relay)) {
        channelCounts.relays++;
      }
    }
    if (submittingWait) {
      requestCase();
    }
    apply();
  };
  const onDictation = (status: unknown) => {
    dictation = isDictationState(status)
      ? { started: status.started, busy: status.busy, available: status.available, pending: status.pending }
      : null;
    apply();
  };
  const addNotice = (code: string, level: NoticeLevel) => {
    notices = [...notices.filter(n => n.code !== code), { code, level, text: noticeText(code) }].slice(-MAX_NOTICES);
  };
  const onNotice = (notice: unknown) => {
    const n = notice as { code?: unknown; level?: unknown } | null;
    if (!n || typeof n.code !== 'string' || !/^[A-Z0-9_]{1,64}$/.test(n.code)) {
      return;
    }
    if (view && view.column.shown) {
      return; // the report is on screen and shows its own line
    }
    addNotice(n.code, n.level === 'error' ? 'error' : 'warning');
    notify();
  };
  const onAuthRequired = () => onNotice({ code: 'AUTH_REQUIRED', level: 'warning' });
  // F55: the strip, as the island tells it (null: no report to show).
  const onReportStatus = (state: unknown) => {
    strip = readStripState(state);
    apply();
  };
  // F55: a spoken reading mode, under setMode's own rules (Images refused
  // until the report's microphone state is known). F56: a spoken one is the
  // reader's choice, remembered; the report's own request (Both, to show why a
  // Sign did not sign) is not.
  const onModeRequest = (mode: unknown, why?: unknown): boolean => {
    if (typeof mode !== 'string' || !READING_MODES.some(m => m.value === mode)) {
      return false;
    }
    stripCounts.modeRequests++;
    return setMode(mode as WorkspaceMode, why === 'spoken' ? 'reader' : 'system');
  };
  /** F55: the strip's buttons. Review and Show report bring the report back
   *  (Both; setMode gives it the caret); Sign is the island's, which signs
   *  only a revision the reader has seen and else asks for the report. */
  const onStripAction = (id: string) => {
    if (id === 'sign') {
      stripCounts.signs++;
      let answer: unknown = 'none';
      try {
        answer = handle?.sign?.() ?? 'none';
      } catch (_) {
        answer = 'none';
      }
      if (answer === 'review') {
        setMode('both', 'system');
      }
      notify();
      return;
    }
    if (id === 'compare') {
      askCompare();
      return;
    }
    if (id === 'review' || id === 'show') {
      if (id === 'review') {
        stripCounts.reviews++;
      } else {
        stripCounts.shows++;
      }
      // F56: the strip's steps bring the report back for this case only.
      setMode('both', 'system');
      return;
    }
    if (id.startsWith('line:')) {
      stripCounts.lineActions++;
      try {
        handle?.lineAction?.('NEXT_CASE', id.slice('line:'.length));
      } catch (_) {
        /* the island keeps its line */
      }
      notify();
    }
  };

  const requestCase = () => {
    if (retryTimer) {
      win.clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (!handle || gone || !routeStudy) {
      return;
    }
    const study = routeStudy;
    const answer = handle.setCase(study, routeLaunch);
    counts.setCases++;
    if (answer.ok) {
      submittingWait = false;
      if (!answer.sameCase) {
        islandStudy = study;
        expected = { study, generation: answer.generation };
        readerChoseThisCase = false;
        choiceUntold = false;
        // F58: a held place belongs to the case it was held in.
        held = null;
        lastBack = null;
        // Milestone 16: and the way back from an image to the case it was opened in.
        ownImages.away = null;
        // Milestone 19: and a comparison to its own.
        comparing = null;
        overCompares.clear();
        endReturn();
        islandCase = null;
        signed = false;
        notices = [];
      }
      apply();
      return;
    }
    if (answer.reason === 'not-ready') {
      retryTimer = win.setTimeout(requestCase, SET_CASE_RETRY_MS);
    } else if (answer.reason === 'submitting') {
      submittingWait = true;
      retryTimer = win.setTimeout(requestCase, SUBMITTING_RETRY_MS);
    } else {
      phase = 'failed';
      failure = 'ISLAND_LOAD_FAILED';
      failureDetail = `setCase: ${answer.reason}`;
    }
    apply();
  };

  const start = async () => {
    started = true;
    // The divider before the column: the Tab order follows the screen (images, divider, report).
    doc.body.append(divider, column, goneLine, stripEl, compareStrip.el);
    apply();
    let result: IslandLoadResult;
    try {
      result = await deps.load();
    } catch (e) {
      result = { ok: false, failure: 'ISLAND_LOAD_FAILED', detail: String((e as Error)?.message ?? e).slice(0, 120) };
    }
    if (gone) {
      return;
    }
    linesOn = result.ok === true && result.measurementUse === true;
    linksOn = result.ok === true && result.linkedScroll === true && !!deps.paneLinks;
    deps.paneLinks?.offer(linksOn);
    chromeOn = result.ok === true && result.viewerChrome === true && !!deps.chrome;
    deps.chrome?.offer(chromeOn);
    if (result.ok === false) {
      phase = 'failed';
      failure = result.failure;
      failureDetail = result.detail ?? null;
      apply();
      advertise();
      return;
    }
    build = result.build;
    const study = routeStudy;
    let h: unknown;
    try {
      h = result.module.mountReportEditor(islandElement, {
        studyInstanceUid: study,
        ...(routeLaunch ? { launch: routeLaunch } : {}),
        paneLayout: true,
        onReady,
        onSigned,
        onDictation,
        onNotice,
        onAuthRequired,
        // F55: the Images strip, and a spoken reading mode.
        onReportStatus,
        onModeRequest,
        // F56: the layout remembered for the case that opened.
        onLayout,
        // F58: a spoken "hold" or "back".
        onPlaceRequest,
        // Milestone 16: the exact image a size in the report was measured on, and back.
        ...(linesOn && deps.viewerPlace?.openImage
          ? { onFindImage: findImage, onOpenImage: openImage, onReturnFromImage: returnFromImage }
          : {}),
        // Milestone 19 (F108): the finding the report compares, and back.
        ...(deps.viewerPlace && deps.comparePair
          ? { onCompare: compare, onCompareEnd: returnFromCompare }
          : {}),
        // PR 2 (F110): "link the images" and "unlink the images".
        ...(linksOn ? { onLinkRequest: (ask: unknown) => askLinks(ask, true) } : {}),
        // PR 3: "end compare" and "compare again", of the pages' own.
        ...(chromeOn ? { onComparison: askComparison } : {}),
        // F72: only a window the worklist opened can offer the next case.
        ...(channel ? { onOpenCase: openCase, onBackToWorklist: backToWorklist } : {}),
      });
    } catch (e) {
      phase = 'failed';
      failure = 'ISLAND_LOAD_FAILED';
      failureDetail = String((e as Error)?.message ?? e).slice(0, 120);
      apply();
      advertise();
      return;
    }
    if (!handleSpeaksV1(h)) {
      try {
        (h as { unmount?: () => void } | null)?.unmount?.();
      } catch (_) {
        /* not ours to mend */
      }
      phase = 'failed';
      failure = 'ISLAND_VERSION_MISMATCH';
      failureDetail = 'the handle does not name pacsai.reportIsland v1';
      apply();
      advertise();
      return;
    }
    handle = h;
    counts.mounts++;
    phase = 'mounted';
    islandStudy = study;
    expected = study ? { study, generation: null } : null;
    islandVisible = true;
    apply();
    advertise();
    // F56: a layout the reader chose while the island loaded is theirs to keep.
    if (readerChoseThisCase) {
      tellLayout();
    }
    // The route moved on while the module loaded.
    if (routeStudy !== islandStudy) {
      requestCase();
    }
    tellIdentity();
    // Milestone 25, PR 6: the dock's keys from the report's list, the viewer's own
    // keys, and what the reader is looking at, for this island.
    readDockKeys();
    tellViewerKeys();
    toldSelection = null;
    tellSelection();
    toldLine = null;
    lineChanged();
  };

  // ---- phase 2 (PR 4): what the viewer shows, for the island's identity gate -------------
  function viewerUserNow(): string | null {
    try {
      const user = deps.viewerUser?.() ?? null;
      return typeof user === 'string' && user.length > 0 && user.length <= 128 ? user : null;
    } catch (_) {
      return null;
    }
  }
  /** Told after the island took the route's case, so a switch it makes is never a disagreement. */
  function tellIdentity(): void {
    if (!handle || gone || typeof handle.setViewerIdentity !== 'function') {
      return;
    }
    const next = { study: routeStudy, user: viewerUserNow() };
    if (toldIdentity && toldIdentity.study === next.study && toldIdentity.user === next.user) {
      return;
    }
    try {
      if (handle.setViewerIdentity({ studyInstanceUid: next.study, userSub: next.user })) {
        toldIdentity = next;
        identityTold++;
        notify();
      }
    } catch (_) {
      /* the island keeps the last identity it took */
    }
  }

  // ---- milestone 25, PR 6: what the reader is looking at, and the keys -------------------
  /** F61's selection message (F87): the active viewport's study, series and image,
   *  the measurement selected, today's study or a prior (identifiers only), told
   *  to the island when it changed; the report takes it when the reader starts
   *  speaking and carries it with the words. Not a reason to re-render the dock. */
  function tellSelection(): void {
    if (!handle || gone || typeof handle.setSelection !== 'function') {
      return;
    }
    let next: ReturnType<ViewerPlace['selection']> = null;
    try {
      next = deps.viewerPlace?.selection?.(routeStudy) ?? null;
    } catch (_) {
      next = null;
    }
    // Milestone 16, PR 3: with the report alone on screen no image is
    if (next && view?.parked) {
      next = { ...next, image: null };
    }
    const key = next ? JSON.stringify(next) : 'none';
    if (key === toldSelection) {
      return;
    }
    try {
      if (handle.setSelection(next)) {
        toldSelection = key;
      }
    } catch (_) {
      /* the island keeps the last selection it took */
    }
  }
  const selectionChanged = (): void => {
    if (gone) {
      return;
    }
    if (
      comparing &&
      ((compareUp() ? comparing.ask.id : null) !== toldCompare || pairStrayed() !== toldStrayed)
    ) {
      apply();
    }
    if (selectionTimer !== null) {
      selectionPending = true;
      return;
    }
    tellSelection();
    selectionTimer = win.setTimeout(() => {
      selectionTimer = null;
      if (selectionPending) {
        selectionPending = false;
        selectionChanged();
      }
    }, SELECTION_EVERY_MS);
  };
  // ---- milestone 16, PR 1: the line the reader has measured, and its image -------------------
  /** MEAS-01: the one line selected, once it is finished, with its own image; told when it
   *  changed. The report offers it beside a finding; nothing is written there until Use. */
  function tellLine(): void {
    if (!linesOn || !handle || gone || typeof handle.setMeasurement !== 'function') {
      return;
    }
    let next: ReturnType<ViewerPlace['line']> = null;
    try {
      next = deps.viewerPlace?.line?.(routeStudy) ?? null;
    } catch (_) {
      next = null;
    }
    const key = next ? JSON.stringify(next) : 'none';
    if (key === toldLine) {
      return;
    }
    try {
      if (handle.setMeasurement(next)) {
        toldLine = key;
      } else if (next && handle.setMeasurement(null)) {
        // An older report takes no line of the two-length tool: then it has none, not the one before.
        toldLine = 'none';
      }
    } catch (_) {
      /* the island keeps the last line it took */
    }
  }
  /** Waits for the line to be finished: a line can be drawn click then click, with no
   *  button held between, so the tool says when it is done, not the pointer. */
  function lineChanged(): void {
    try {
      // At once, and before the report is up too: what a tool laid itself is known by being seen.
      deps.viewerPlace?.seeLines?.();
    } catch (_) {
      /* then only its longest line is told */
    }
    if (gone || !linesOn || lineTimer !== null) {
      return;
    }
    lineTimer = win.setTimeout(() => {
      lineTimer = null;
      let busy = false;
      try {
        busy = deps.toolBusy?.() === true;
      } catch (_) {
        busy = false;
      }
      if (busy) {
        lineChanged();
      } else {
        tellLine();
      }
    }, LINE_SETTLE_MS);
  }
  /** The open case's image the report knows by its key (it keeps no UID across a reload). */
  const findImage = (isImage: unknown): ViewerImage | null =>
    gone || typeof isImage !== 'function'
      ? null
      : (deps.viewerPlace?.findImage?.(routeStudy, isImage as (sop: string) => boolean) ?? null);
  /** U05: an image of the open case, brought on screen exactly. The place the reader was
   *  before the first one is kept until they return or the case changes. */
  const openImage = async (value: unknown): Promise<OpenedImage> => {
    const image = (typeof value === 'object' && value !== null ? value : {}) as ViewerImage;
    const study = routeStudy;
    if (gone || !study || image.studyInstanceUid !== study || !deps.viewerPlace?.openImage) {
      return 'gone';
    }
    const ask = ++imageAsk;
    const wanted = () => ask === imageAsk && !gone && routeStudy === study;
    await returning;
    if (!wanted()) {
      return 'failed';
    }
    const from = compareUp() && comparing ? comparing : ownImages;
    if (from.away?.study !== study) {
      from.away = wayBack(study);
    }
    // (Images is refused until the report's microphone state is known: said, not opened out of sight.)
    const opened = bringImages(from.away)
      ? await deps.viewerPlace.openImage(image, wanted)
      : 'failed';
    if (opened !== 'shown' && wanted()) {
      void returnFromImage();
    }
    return opened;
  };
  /** Back to where the reader was: the images, and the report alone if it was. A mode the
   *  reader chose since stays. False when there is no way back in the open case. */
  const returnFromImage = async (): Promise<boolean> => {
    const from = compareUp() && comparing ? comparing : ownImages;
    const at = from.away;
    from.away = null;
    imageAsk++;
    if (gone || !at || at.study !== routeStudy) {
      return false;
    }
    await takeBack(at);
    return true;
  };
  const viewNow = (): HeldView | null => {
    try {
      return deps.viewerPlace?.capture() ?? null;
    } catch (_) {
      return null;
    }
  };
  /** Where the reader is now; or where a return still settling is taking them. */
  const wayBack = (study: string): WayBack => ({
    study,
    view: returningTo?.study === study ? returningTo.view : viewNow(),
    mode: requested,
    fallback,
    shown: requested,
  });
  /** The report covers the images: they come up beside it where both fit, else in its place. */
  const bringImages = (at: WayBack): boolean => {
    for (const mode of ['both', 'images'] as const) {
      if (view?.mode === 'report' && setMode(mode, 'system')) {
        at.shown = mode;
      }
    }
    return view?.mode !== 'report';
  };
  let returns = 0;
  /** A return still settling lets the images be. */
  const endReturn = () => {
    returns++;
    returningTo = null;
    returningPair = false;
  };
  /** Puts the images back. `over`: over a pair just put up, which the grid may not tell of yet. */
  const restoreView = async (at: WayBack, over = false): Promise<string[]> => {
    endReturn();
    const mine = returns;
    if (!at.view || !deps.viewerPlace) {
      return [];
    }
    [returningTo, returningPair] = [at, over];
    let missing: string[] = [];
    try {
      deps.letGoOfTool?.();
      missing = (await deps.viewerPlace.restore(at.view, () => mine === returns, over)).missing;
    } catch (_) {
      missing = []; // (the images stay)
    }
    if (mine === returns) {
      endReturn();
    }
    return missing;
  };
  const takeBack = async (at: WayBack, over = false): Promise<void> => {
    // The panes first, the images behind them. (Shown the images in the report's place, the
    // reader came back to the report by its mode: that is not another arrangement.)
    const cameBack = at.shown === 'images' && requested === 'report';
    if (at.shown !== at.mode && (requested === at.shown || cameBack)) {
      fallback = at.fallback;
      setMode(at.mode, 'system');
    }
    // (nothing to put back: a return before it still settles)
    if (at.view) {
      returning = restoreView(at, over);
    }
    await returning;
  };

  // ---- milestone 19, PR 1 (F108): this finding, beside the prior's -----------------------------
  /** Whether the comparison shows: while its panes do. A layout the reader chose since takes them off, and
   *  Arrange's Cancel brings them back. (With no images of that exam, its words stand alone.) */
  function compareUp(): boolean {
    return (
      !!comparing &&
      comparing.study === routeStudy &&
      (comparing.shown?.state !== 'up' || deps.comparePair?.onScreen() === true)
    );
  }
  const pairStrayed = (): boolean =>
    comparing?.shown?.state === 'up' &&
    deps.comparePair?.strayed([comparing.study, comparing.ask.prior.studyInstanceUid]) === true;
  /** Whether its panes' marks say "Link here". */
  const canLinkHere = (): boolean => linksOn && deps.paneLinks?.now() === 'apart';
  /** Tells the report and the series list which comparison is on screen, when that changed. */
  function followCompare(): void {
    const on = compareUp() ? comparing : null;
    const id = on?.ask.id ?? null;
    toldStrayed = !!on && pairStrayed();
    toldLinkHere = !!on && canLinkHere();
    if (id === toldCompare) {
      return;
    }
    toldCompare = id;
    deps.comparedPrior?.(on?.ask.prior.studyInstanceUid ?? null);
    try {
      handle?.setComparing?.(id);
    } catch (_) {
      /* the report keeps what it was told last */
    }
    if (!id && comparing) {
      // Its panes gone by another layout: that is where the reader reads on.
      deps.viewerPlace?.forget(COMPARE_PANES, comparing.place.view);
      deps.compareEnded?.();
    }
  }
  /** The report's answer to Compare: what to put up, its words again once they have come, or one line saying
   *  why there is nothing. */
  const compare = (value: unknown): boolean => {
    const line = (value as { line?: unknown } | null)?.line;
    if (typeof line === 'string' && line.length <= 160) {
      showPlaceLine(line);
      return true;
    }
    const ask = readCompared(value, routeStudy);
    if (gone || !ask || !routeStudy || !deps.comparePair) {
      return false;
    }
    if (comparing?.ask.id === ask.id) {
      comparing.ask = ask;
      toNamedImage(comparing);
      apply();
      return true;
    }
    if (overCompares.has(ask.id)) {
      return false; // (the words of one that is over)
    }
    compareCounts.asks++;
    imageAsk++;
    readDockKeys();
    const was = compareUp() ? comparing : null;
    // The same finding beside another prior: today's pane stays on the slice the reader has it on.
    const { words, section } = ask.today;
    const again =
      !!was && !was.own && was.ask.today.words === words && was.ask.today.section === section;
    endCompare();
    comparing = {
      study: routeStudy,
      ask,
      place: was?.place ?? wayBack(routeStudy),
      own: was?.own ?? true,
      away: was?.own ? was.away : null,
      shown: null,
    };
    apply();
    void hangPair(comparing, again);
    return true;
  };
  /** One that is over does not come back by its words. */
  const endCompare = (): void => {
    if (comparing) {
      overCompares.add(comparing.ask.id);
    }
    comparing = null;
  };
  /** Puts the pair of this comparison up. `again`: today's pane has the finding on it already. */
  const hangPair = async (now: Comparing, again: boolean): Promise<void> => {
    const wanted = () => comparing === now && !gone && routeStudy === now.study;
    const shown = bringImages(now.place)
      ? await deps.comparePair?.show(
          {
            study: now.study,
            finding: () => (again ? null : now.ask.today.image),
            onScreen: () => deps.viewerPlace?.selection(now.study)?.image ?? null,
            priorStudy: now.ask.prior.studyInstanceUid,
            named: () => now.ask.prior.image,
          },
          {
            wanted,
            free: () => deps.toolBusy?.() !== true,
            onHang: () => {
              const over = !now.own;
              // Where the reader is as the pair goes up: they may have read on while that exam came. (A return still
              // settling is let be until then: its images are whole while they wait.)
              if (now.own) {
                now.place.view = now.away?.view ?? wayBack(now.study).view;
              }
              endReturn();
              [now.own, now.away] = [false, null];
              return over;
            },
          }
        )
      : undefined;
    if (wanted()) {
      now.shown = shown ?? {
        state: 'failed',
        exact: false,
        today: null,
        prior: null,
        reach: 'same',
      };
      toNamedImage(now);
      apply();
    }
  };
  /** The image that report's record names, heard of once its words had come. */
  const toNamedImage = (now: Comparing): void => {
    const named = now.shown?.state === 'up' && !now.shown.exact ? now.ask.prior.image : null;
    now.shown = (named && deps.comparePair?.toNamed(named)) || now.shown;
  };
  /** Everything as it was before the first comparison: the images, and the report alone if it was. */
  const returnFromCompare = async (): Promise<boolean> => {
    const was = compareUp() ? comparing : null;
    if (!was || gone) {
      return false;
    }
    endCompare();
    imageAsk++;
    compareCounts.returns++;
    // The strip goes first: the images are put back into the room they had. (Images that were the reader's own
    // all along stay where they have gone on to.)
    apply();
    const back = was.own
      ? takeBack({ ...was.place, view: was.away?.view ?? null })
      : takeBack(was.place, true);
    deps.viewerPlace?.forget(COMPARE_PANES, was.place.view);
    await back;
    if (!comparing && !returningTo) {
      deps.compareEnded?.();
    }
    return true;
  };
  /** Another prior picked on a pane of the comparison is the comparison's, whether the report knows that exam or
   *  not; on the reader's own panes it is their layout's. */
  const comparePrior = (study: string): boolean => {
    if (!compareUp() || comparing?.own) {
      return false;
    }
    if (handle?.compareFinding?.(study) !== true) {
      showPlaceLine(NOT_IN_REPORT_LINE);
    }
    return true;
  };
  /** The key, the Images strip's button and another prior ask the report, which knows the finding. */
  const askCompare = (priorStudyInstanceUid?: string): boolean => {
    let asked = false;
    try {
      asked = handle?.compareFinding?.(priorStudyInstanceUid) === true;
    } catch (_) {
      asked = false;
    }
    if (!asked) {
      showPlaceLine(NOTHING_TO_COMPARE_LINE);
    }
    return asked;
  };
  /** That exam's own report, at the words: beside the images where both fit, else in their place. */
  const openComparedReport = (): void => {
    for (const mode of ['both', 'report'] as const) {
      if (comparing && view && !view.column.shown && setMode(mode, 'system')) {
        comparing.place.shown = mode;
      }
    }
    try {
      handle?.openComparedReport?.();
    } catch (_) {
      /* the words stay under the images */
    }
  };
  /** Milestone 19, PR 2 (F110): the link of the exams on screen, by its key or its words (`said`). */
  const askLinks = (ask: unknown, said = false): boolean => {
    if (gone || !linksOn || (ask !== 'link' && ask !== 'unlink' && ask !== 'toggle')) {
      return false;
    }
    linkAsks++;
    // ("compare this finding and link the images": of the two that are coming, not of the page they leave)
    if (said && comparing && !comparing.shown && compareUp()) {
      showPlaceLine(LINK_ONCE_UP_LINE);
      return true;
    }
    const now = deps.paneLinks?.ask(ask) ?? null;
    if (!now) {
      showPlaceLine(NOTHING_TO_LINK_LINE);
    } else if (now === 'already') {
      showPlaceLine(ask === 'unlink' ? ROLLS_ALONE_LINE : LINKED_ALREADY_LINE);
    } else if (now === 'lined') {
      showPlaceLine(LINED_ALREADY_LINE);
    } else if (now === 'about') {
      showPlaceLine(LINKED_ABOUT_LINE);
    }
    notify();
    return true;
  };
  /** Milestone 19, PR 3: the comparison the case's pages open with, by its words. */
  const askComparison = (ask: unknown): ComparisonState => {
    if (gone || !chromeOn || !deps.chrome || (ask !== 'now' && ask !== 'end' && ask !== 'again')) {
      return null;
    }
    const was = deps.chrome.comparison('now');
    if (ask === 'now') {
      return was;
    }
    // (it is so already, or there is none; where it cannot be had again now, the viewer says why)
    const isSo = was === (ask === 'end' ? 'ended' : 'on');
    if (was === null || isSo) {
      showPlaceLine(COMPARISON_LINES[was ?? 'none']);
      notify();
    }
    return deps.chrome.comparison(ask);
  };
  /** F05: the viewer's own hotkeys, so the report refuses a sign key one of them has. */
  function tellViewerKeys(): void {
    if (!handle || gone || typeof handle.setViewerKeys !== 'function') {
      return;
    }
    try {
      handle.setViewerKeys(deps.viewerHotkeys?.() ?? []);
    } catch (_) {
      /* the island keeps the keys it had */
    }
  }
  /** F05: the dock's own keys from the report's command list (one definition), else its own. */
  function readDockKeys(): void {
    try {
      dockKeys =
        handle && typeof handle.commands === 'function' ? dockKeysOf(handle.commands()) : DOCK_KEYS;
    } catch (_) {
      dockKeys = DOCK_KEYS;
    }
  }

  // ---- phase 2: the worklist's channel --------------------------------------------------
  /** The advertisement: this document, the launch of the case it shows, and
   *  whether it can open the next case in this page (mounted, no reload under way). */
  function advertise(): void {
    if (!channel || gone || !documentId) {
      return;
    }
    let message: unknown;
    try {
      message = buildAdvert({
        documentId,
        activeLaunch: routeLaunch ?? null,
        caseSwitch: phase === 'mounted' && plannedReload === 'no',
      });
    } catch (_) {
      return;
    }
    if (postToOpener(message)) {
      channelCounts.adverts++;
    }
  }
  const bumpIgnored = (why: string) => {
    channelCounts.ignored[why] = (channelCounts.ignored[why] ?? 0) + 1;
  };
  const answer = (command: OpenCaseCommand, verdict: Parameters<typeof caseOpenedAnswer>[2]) => {
    try {
      postToOpener(caseOpenedAnswer(command, documentId, verdict));
    } catch (_) {
      bumpIgnored('answer-failed');
    }
  };
  const waitMs = (ms: number) => new Promise<void>(resolve => win.setTimeout(resolve, ms));
  /**
   * A planned reload (another gateway, a 13th case): a Submit in flight ends
   * first, the recognizer stops, the report settles (its draft saved, at most
   * 10 s), and only then does this window load the case's address, with no
   * leave prompt.
   */
  const plannedReloadTo = async (href: string) => {
    plannedReload = 'settling';
    channelCounts.answers.reloads++;
    advertise();
    apply();
    const h = handle;
    if (h) {
      const until = Date.now() + SUBMIT_BEFORE_RELOAD_MS;
      const submitting = () => {
        try {
          return typeof h.isSubmitting === 'function' && h.isSubmitting() === true;
        } catch (_) {
          return false;
        }
      };
      while (!gone && submitting() && Date.now() < until) {
        await waitMs(250);
      }
      if (dictation?.started && !dictation.busy) {
        try {
          h.toggleDictation?.();
        } catch (_) {
          /* the reload stops it */
        }
      }
      counts.settles++;
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          h.settle(),
          new Promise(resolve => {
            timer = win.setTimeout(resolve, SETTLE_BEFORE_UNMOUNT_MS);
          }),
        ]);
      } catch (_) {
        /* the page's pagehide sends the draft with keepalive anyway */
      } finally {
        if (timer) {
          win.clearTimeout(timer);
        }
      }
    }
    if (gone) {
      return;
    }
    plannedReload = 'go';
    notify();
    channel?.loadNew(href);
  };
  /**
   * F72: Open on the case the island offered after Sign (claimed already by
   * the island where a worklist Read would claim it). The worklist hears it
   * first, so the case this window shows is still the one it knows; then the
   * case opens as a worklist Read would: the in-document switch, or a planned
   * reload for another gateway or a 13th case. False when it cannot be opened
   * here (the island says so and points to the worklist).
   */
  const openCase = (open: unknown): boolean => {
    const o = open as { studyInstanceUid?: unknown; gatewayAET?: unknown; launch?: unknown } | null;
    const refuse = () => {
      channelCounts.offers.refused++;
      notify();
      return false;
    };
    if (
      !channel ||
      gone ||
      !o ||
      !isCaseStudyUid(o.studyInstanceUid) ||
      !isCaseGatewayAet(o.gatewayAET) ||
      !isChannelLaunch(o.launch)
    ) {
      return refuse();
    }
    if (!documentId || plannedReload !== 'no') {
      return refuse();
    }
    const launch = { attempt: o.launch.attempt, attemptT0: o.launch.attemptT0 };
    const command: OpenCaseCommand = {
      action: OPEN_CASE_ACTION,
      requestId: documentId,
      studyInstanceUid: o.studyInstanceUid,
      attempt: launch.attempt,
      attemptT0: launch.attemptT0,
      gatewayAET: o.gatewayAET,
    };
    const decision = decideReadingCommand(command, {
      phase,
      routeStudy,
      caseState:
        islandCase && islandCase.study === routeStudy
          ? (islandCase.state as 'reportable' | 'unavailable')
          : null,
      documentGateways: channel.documentGateways(),
      casesInDocument,
    });
    if (decision.verdict !== 'switch' && decision.verdict !== 'reload') {
      return refuse();
    }
    const href = readingRouteFor({
      href: win.location.href,
      openedPath: channel.openedPath,
      studyInstanceUid: o.studyInstanceUid,
      gateways: decision.verdict === 'reload' ? [o.gatewayAET] : channel.documentGateways(),
      launch,
    });
    if (!href) {
      return refuse();
    }
    try {
      postToOpener(buildNextCase({ documentId, activeLaunch: launch }));
    } catch (_) {
      bumpIgnored('next-case-failed');
    }
    channelCounts.offers.opens++;
    if (decision.verdict === 'reload') {
      void plannedReloadTo(href);
      return true;
    }
    casesInDocument++;
    try {
      channel.switchTo(href);
    } catch (_) {
      bumpIgnored('switch-failed');
      return refuse();
    }
    notify();
    return true;
  };
  /** F72: the offer's Worklist: the relay after Sign, for the signed case. */
  const backToWorklist = (back: unknown): boolean => {
    const relay = buildCloseWindow((back as { sessionId?: unknown } | null)?.sessionId);
    const sent = !!relay && postToOpener(relay);
    if (sent) {
      channelCounts.relays++;
      channelCounts.offers.backs++;
    }
    notify();
    return sent;
  };

  const onMessage = (event: MessageEvent) => {
    if (!channel || gone) {
      return;
    }
    const opener = openerNow();
    const screen = screenCaseCommand(
      {
        fromOpener: !!opener && event.source === opener,
        openerOpen: !!opener && !opener.closed,
        origin: event.origin,
        data: event.data,
      },
      channel.ownOrigin
    );
    if (screen.kind === 'foreign') {
      return;
    }
    if (screen.kind === 'ignored') {
      bumpIgnored(screen.why);
      notify();
      return;
    }
    const command = screen.command;
    const launch = { attempt: command.attempt, attemptT0: command.attemptT0 };
    if (!documentId || plannedReload !== 'no') {
      // A reload is under way: the worklist's own replace supersedes it.
      channelCounts.answers.refused++;
      answer(command, { verdict: 'refuse', reason: 'reload' });
      notify();
      return;
    }
    const decision = decideReadingCommand(command, {
      phase,
      routeStudy,
      caseState:
        islandCase && islandCase.study === routeStudy
          ? (islandCase.state as 'reportable' | 'unavailable')
          : null,
      documentGateways: channel.documentGateways(),
      casesInDocument,
    });
    if (decision.verdict === 'focus-only') {
      if (!routeLaunch) {
        channelCounts.answers.refused++;
        answer(command, { verdict: 'refuse', reason: 'reload' });
      } else {
        channelCounts.answers.focusOnly++;
        answer(command, { verdict: 'focus-only', activeLaunch: routeLaunch });
        focusReport();
      }
      notify();
      return;
    }
    if (decision.verdict === 'refuse') {
      channelCounts.answers.refused++;
      answer(command, { verdict: 'refuse', reason: decision.reason });
      notify();
      return;
    }
    const href = readingRouteFor({
      href: win.location.href,
      openedPath: channel.openedPath,
      studyInstanceUid: command.studyInstanceUid,
      gateways:
        decision.verdict === 'reload' ? [command.gatewayAET as string] : channel.documentGateways(),
      launch,
    });
    if (!href) {
      channelCounts.answers.refused++;
      answer(command, { verdict: 'refuse', reason: 'reload' });
      notify();
      return;
    }
    answer(command, { verdict: 'accept', activeLaunch: launch });
    if (decision.verdict === 'reload') {
      void plannedReloadTo(href);
      return;
    }
    // The viewer's in-document switch: the route re-enters the mode for the
    // case (enter() below follows it with setCase, under the cover; a Submit
    // in flight is finished first there).
    channelCounts.answers.switched++;
    casesInDocument++;
    try {
      channel.switchTo(href);
    } catch (_) {
      bumpIgnored('switch-failed');
    }
    notify();
  };

  // ---- the reader's controls ----------------------------------------------------------
  const focusReport = (): boolean => {
    if (!handle || !view || !view.column.shown) {
      return false;
    }
    try {
      return handle.setFocus();
    } catch (_) {
      return false;
    }
  };
  // F56: the reader's own choice of layout goes to the island, which remembers
  // it for this display setup (and the case's modality, where it has its own).
  const tellLayout = () => {
    readerChoseThisCase = true;
    choiceUntold = true;
    const h = handle;
    if (!h || typeof h.layoutChanged !== 'function') {
      return;
    }
    try {
      if (h.layoutChanged({ mode: requested, reportRatio }) !== false) {
        layoutCounts.told++;
        choiceUntold = false;
      }
    } catch (_) {
      /* the layout stays as shown */
    }
    notify();
  };
  const setMode = (mode: WorkspaceMode, by: LayoutBy = 'reader'): boolean => {
    if (gone || !READING_MODES.some(m => m.value === mode)) {
      return false;
    }
    if (mode === 'images' && !dictationKnown()) {
      counts.refusedImages++;
      notify();
      return false;
    }
    const changed = requested !== mode;
    requested = mode;
    if (mode !== 'both') {
      fallback = mode;
    }
    // Milestone 7: the reader's own choice while Arrange previews a layout is
    // theirs; Arrange's Cancel no longer puts the held layout back over it.
    if (by === 'reader') {
      layoutPreview = null;
    }
    apply();
    if (mode !== 'images') {
      focusReport();
    }
    if (by === 'reader' && changed) {
      tellLayout();
    }
    return true;
  };
  // F56: the island shows the layout remembered for the case that opened
  // ('case'), refused once the reader has chosen one in this case, or the
  // reader's own Reset or own layout turned off ('reader'); neither is told
  // back. Images while the report's microphone state is unknown shows as Both
  // until it is known (dockView), and a drag in progress keeps the divider
  // under the reader's hand.
  const onLayout = (value: unknown, why?: unknown): boolean => {
    const v = (typeof value === 'object' && value !== null ? value : {}) as {
      mode?: unknown;
      reportRatio?: unknown;
    };
    const ratio = v.reportRatio;
    const usable =
      READING_MODES.some(m => m.value === v.mode) &&
      typeof ratio === 'number' &&
      Number.isFinite(ratio) &&
      ratio > 0 &&
      ratio < 1;
    const byReader = why === 'reader';
    if (
      gone ||
      !usable ||
      dragging !== null ||
      layoutPreview !== null ||
      (!byReader && readerChoseThisCase)
    ) {
      layoutCounts.refusedRestores++;
      notify();
      return false;
    }
    if (byReader) {
      readerChoseThisCase = true;
    }
    requested = v.mode as WorkspaceMode;
    if (requested !== 'both') {
      fallback = requested;
    }
    reportRatio = ratio as number;
    layoutCounts.restores++;
    apply();
    return true;
  };

  // ---- F58: Hold / Back ---------------------------------------------------------
  const showPlaceLine = (text: string) => {
    placeLine = text;
    if (placeLineTimer) {
      win.clearTimeout(placeLineTimer);
    }
    placeLineTimer = win.setTimeout(() => {
      placeLine = null;
      placeLineTimer = null;
      notify();
    }, PLACE_LINE_MS);
    notify();
  };
  /** Holds where the reader is: the images (the viewer's half), the report's
   *  caret (the island's), and the mode and share. One place per case: a new
   *  hold replaces it. */
  const holdPlace = (): boolean => {
    if (gone || !routeStudy) {
      return false;
    }
    let view: HeldView | null = null;
    try {
      view = deps.viewerPlace?.capture() ?? null;
    } catch (_) {
      view = null;
    }
    let report = false;
    try {
      report = handle?.holdPlace?.() === true;
    } catch (_) {
      report = false;
    }
    let series: SeriesSeen[] = [];
    try {
      series = deps.viewerPlace?.series(routeStudy) ?? [];
    } catch (_) {
      series = [];
    }
    held = {
      study: routeStudy,
      view,
      report,
      mode: requested,
      reportRatio,
      series,
      // (one whose exam is on its way over the reader's own images is not up yet: the place is theirs alone)
      comparing:
        compareUp() && comparing && (comparing.shown || !comparing.own)
          ? { ...comparing, place: { ...comparing.place } }
          : null,
    };
    placeCounts.holds++;
    showPlaceLine(heldLine(report ? { section: null } : null));
    return true;
  };
  /** Back to the held place: the mode and share (the dock's own change, not a
   *  new choice to remember), the images, then the report's caret; the line
   *  says what could not be put back and what arrived meanwhile. */
  const backToPlace = async (): Promise<boolean> => {
    if (gone || placeBusy) {
      return false;
    }
    const at = held;
    if (!at || at.study !== routeStudy) {
      // Milestone 19: "back" said in a comparison is the way out of it
      if (compareUp()) {
        return returnFromCompare();
      }
      showPlaceLine(NOTHING_HELD_LINE);
      return false;
    }
    placeBusy = true;
    placeCounts.backs++;
    // Milestone 19: the comparison held, or none (its panes come back with the images)
    imageAsk++;
    endReturn();
    const ended = comparing;
    endCompare();
    comparing = at.comparing && { ...at.comparing, shown: null };
    apply();
    try {
      if (at.mode !== requested) {
        setMode(at.mode, 'system');
      }
      if (at.reportRatio !== reportRatio) {
        reportRatio = at.reportRatio;
        apply();
      }
      const back = comparing;
      const { study, view: images, mode } = at;
      const over = !!ended && !ended.own;
      const missing = await restoreView({ study, view: images, mode, fallback, shown: mode }, over);
      if (back && comparing === back) {
        back.shown = at.comparing?.shown ?? null;
        apply();
        if (!back.shown) {
          void hangPair(back, true); // (held while its exam was on its way)
        }
      } else if (!comparing && ended) {
        deps.viewerPlace?.forget(COMPARE_PANES, images);
        deps.compareEnded?.();
      }
      if (gone || held !== at) {
        return false;
      }
      let report = null;
      if (at.report) {
        try {
          report = reportReturnOf(handle?.returnToPlace?.());
        } catch (_) {
          report = null;
        }
      }
      let now: SeriesSeen[] = [];
      try {
        now = deps.viewerPlace?.series(routeStudy) ?? [];
      } catch (_) {
        now = [];
      }
      const arrived = arrivedSince(at.series, now);
      lastBack = {
        missing: missing.length,
        arrived: arrived.length,
        caret: report?.caret ?? null,
        section: report?.section ?? null,
        placedSince: report?.placedSince ?? 0,
        waiting: report?.waiting ?? 0,
      };
      showPlaceLine(backLine({ missing, arrived, report }));
      return true;
    } finally {
      placeBusy = false;
      notify();
    }
  };
  // A spoken "hold" / "save place" or "back" / "return to survey" (the island's).
  const onPlaceRequest = (command: unknown): boolean => {
    if (command === 'hold') {
      return holdPlace();
    }
    if (command === 'back') {
      void backToPlace();
      return true;
    }
    return false;
  };
  const setReportRatio = (ratio: number) => {
    if (gone || !Number.isFinite(ratio) || ratio <= 0 || ratio >= 1) {
      return;
    }
    reportRatio = ratio;
    apply();
  };

  // ---- milestone 7: Arrange's Workspace group --------------------------------------
  const layoutNow = () => ({ mode: requested, reportRatio });
  const splitBoundsNow = () => splitBounds(widthNow());
  const previewLayout = (layout: { mode?: WorkspaceMode; reportRatio?: number }): boolean => {
    if (gone) {
      return false;
    }
    const mode = layout?.mode;
    const ratio = layout?.reportRatio;
    if (mode !== undefined && !READING_MODES.some(m => m.value === mode)) {
      return false;
    }
    if (ratio !== undefined && !(Number.isFinite(ratio) && ratio > 0 && ratio < 1)) {
      return false;
    }
    if (mode === 'images' && !dictationKnown()) {
      counts.refusedImages++;
      notify();
      return false;
    }
    if (!layoutPreview) {
      layoutPreview = { requested, reportRatio, fallback };
    }
    if (mode !== undefined) {
      requested = mode;
      if (mode !== 'both') {
        fallback = mode;
      }
    }
    if (ratio !== undefined) {
      reportRatio = ratio;
    }
    apply();
    return true;
  };
  const endLayoutPreview = (applyIt: boolean) => {
    const held = layoutPreview;
    if (!held || gone) {
      layoutPreview = null;
      return;
    }
    layoutPreview = null;
    if (applyIt) {
      if (held.requested !== requested || Math.abs(held.reportRatio - reportRatio) > 1e-9) {
        tellLayout();
      }
      return;
    }
    requested = held.requested;
    reportRatio = held.reportRatio;
    fallback = held.fallback;
    apply();
  };
  const islandLayoutMenu = (): { modality: string | null; ownLayout: boolean } | null => {
    const h = handle;
    if (gone || phase !== 'mounted' || !h) {
      return null;
    }
    if (typeof h.layoutMenu !== 'function' || typeof h.layoutAction !== 'function') {
      return null;
    }
    try {
      const v = h.layoutMenu();
      if (v && typeof v === 'object' && typeof v.ownLayout === 'boolean') {
        const modality =
          typeof v.modality === 'string' && /^[A-Z]{2,4}$/.test(v.modality) ? v.modality : null;
        return { modality, ownLayout: v.ownLayout };
      }
    } catch (_) {
      /* no items */
    }
    return null;
  };
  const layoutAction = (action: 'save' | 'reset' | 'own-on' | 'own-off'): boolean => {
    const h = handle;
    if (!islandLayoutMenu() || !h || typeof h.layoutAction !== 'function') {
      return false;
    }
    // A deliberate save or reset ends any preview: the layout on screen is the
    // one saved (or the Saved default replaces it).
    layoutPreview = null;
    let done = false;
    try {
      done = h.layoutAction(action, { mode: requested, reportRatio }) !== false;
    } catch (_) {
      done = false;
    }
    notify();
    return done;
  };
  const toggleDictation = (): boolean => {
    if (!handle || typeof handle.toggleDictation !== 'function') {
      return false;
    }
    try {
      return handle.toggleDictation() !== false;
    } catch (_) {
      return false;
    }
  };

  // ---- the viewer's gear menu (18 Oct) ----------------------------------------------
  // The report's own header row is folded away under quiet_workspace (D10), and
  // its settings open from the viewer's gear. v1's handle grew these within
  // version 1, so an older island offers neither, and nothing is listed.
  const menuOptions = (): ReadingMenuOption[] => {
    const h = handle;
    if (gone || phase !== 'mounted' || !h) {
      return [];
    }
    const out: ReadingMenuOption[] = [];
    if (typeof h.openReportSettings === 'function') {
      out.push({
        title: 'Report settings',
        icon: 'settings',
        onClick: () => {
          // The report's popups hide with it: from Images, the report comes back first.
          if (snapshot.mode === 'images') {
            setMode('both', 'system');
          }
          try {
            h.openReportSettings?.();
          } catch (_) {
            /* the report goes on */
          }
        },
      });
    }
    if (typeof h.quietWorkspace === 'function' && typeof h.setQuietWorkspace === 'function') {
      let on = false;
      try {
        on = h.quietWorkspace() === true;
      } catch (_) {
        on = false;
      }
      out.push({
        title: on ? 'Quiet report layout: on' : 'Quiet report layout: off',
        icon: 'settings',
        onClick: () => {
          try {
            h.setQuietWorkspace?.(!on);
          } catch (_) {
            /* the report goes on */
          }
        },
      });
    }
    // F55 PR 2 (29 Oct): the reader's sound cues, only where the app allows
    // them (the island answers null otherwise; an older island has no switch).
    if (typeof h.earcons === 'function' && typeof h.setEarcons === 'function') {
      let cues: boolean | null = null;
      try {
        const v = h.earcons();
        cues = typeof v === 'boolean' ? v : null;
      } catch (_) {
        cues = null;
      }
      if (cues !== null) {
        const on = cues;
        out.push({
          title: on ? 'Sound cues: on' : 'Sound cues: off',
          icon: 'settings',
          onClick: () => {
            try {
              h.setEarcons?.(!on);
            } catch (_) {
              /* the report goes on */
            }
          },
        });
      }
    }
    // F56's layout items (save as my default, reset to it, a modality's own
    // layout) moved to Arrange's Workspace group in milestone 7 (layoutMenu,
    // layoutAction): one home for the layout, as docs/12 §3 asks.
    return out;
  };

  // ---- the divider --------------------------------------------------------------------
  let dragging: number | null = null;
  /** F56: the share when the drag began; a drag that moved it is told at its end. */
  let dragFrom: number | null = null;
  divider.addEventListener('pointerdown', (e: PointerEvent) => {
    if (e.button !== 0) {
      return;
    }
    e.preventDefault();
    dragging = e.pointerId;
    dragFrom = reportRatio;
    try {
      divider.setPointerCapture(e.pointerId);
    } catch (_) {
      /* capture is a nicety */
    }
  });
  divider.addEventListener('pointermove', (e: PointerEvent) => {
    if (dragging !== e.pointerId) {
      return;
    }
    const r = ratioFromPointer(e.clientX, widthNow());
    if (r !== null) {
      setReportRatio(r);
    }
  });
  const endDrag = (e: PointerEvent) => {
    if (dragging !== e.pointerId) {
      return;
    }
    dragging = null;
    const moved = dragFrom !== null && dragFrom !== reportRatio;
    dragFrom = null;
    focusReport();
    if (moved) {
      tellLayout();
    }
  };
  divider.addEventListener('pointerup', endDrag);
  divider.addEventListener('pointercancel', endDrag);
  divider.addEventListener('keydown', (e: KeyboardEvent) => {
    const r = keyboardReportRatio(e.key, reportRatio, widthNow());
    if (r === null) {
      return;
    }
    // The viewer's page-wide hotkeys bind arrows too.
    e.preventDefault();
    e.stopPropagation();
    const before = reportRatio;
    setReportRatio(r);
    if (reportRatio !== before) {
      tellLayout();
    }
  });
  const stopSignInPoll = () => {
    if (signInPoll) {
      win.clearInterval(signInPoll);
      signInPoll = null;
    }
  };
  coverAction.addEventListener('click', () => {
    const popup = deps.openAppSignIn?.();
    if (!popup) {
      return;
    }
    // One poll, for the newest pop-up (the same named window on a second click).
    stopSignInPoll();
    signInPoll = win.setInterval(() => {
      if (!popup.closed) {
        return;
      }
      stopSignInPoll();
      if (!gone && phase === 'failed' && failure === 'APP_SIGNED_OUT') {
        phase = 'loading';
        failure = null;
        void retryLoad();
      }
    }, 500);
  });
  coverReportOnly.addEventListener('click', () => {
    if (!routeStudy || !deps.openReportOnly) {
      return;
    }
    if (deps.openReportOnly(routeStudy, routeLaunch)) {
      reportOnlyOpens++;
      notify();
    }
  });
  const retryLoad = async () => {
    column.remove();
    divider.remove();
    goneLine.remove();
    stripEl.remove();
    compareStrip.el.remove();
    await start();
  };

  // ---- page-wide listeners ---------------------------------------------------------------
  const onResize = () => apply();
  // Alt+1/2/3 from inside the report: the island stops its keys before the
  // viewer's hotkeys see them, so the mode keys are relayed from here. Outside
  // the report the viewer's own hotkeys (radcopilot's) run them.
  /** The report's dialogs and menus. */
  const inPopup = (target: EventTarget | null): boolean =>
    target instanceof Node &&
    (!!(target as Element).closest?.('[data-pacs-island-portal-host]') ||
      !!(target.parentElement?.closest?.('[data-pacs-island-portal-host]')));
  const inReport = (target: EventTarget | null): boolean =>
    (target instanceof Node && column.contains(target)) || inPopup(target);
  const onKeyDown = (e: KeyboardEvent) => {
    // Milestone 25, PR 6 (F05): the keys as the report's command list gives them. Milestone 19: read again at
    // a key with Alt, since the list has Compare's only once the report knows its switch.
    if (e.altKey) {
      readDockKeys();
    }
    const command = dockCommandOf(e, dockKeys);
    // Milestone 19 (F108): Compare, on the whole page; again at the same finding, back. In a dialog of the report the
    // key is the dialog's: the reader may be giving it to another command there.
    if (command === 'compare' && !inPopup(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) {
        askCompare();
      }
      return;
    }
    // PR 2 (F110): and the link of the exams on screen, ended or made.
    if (command === 'link' && linksOn && !inPopup(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) {
        askLinks('toggle');
      }
      return;
    }
    // F58: Alt+H holds the reader's place and Alt+B goes back to it, on the
    // whole page (a held key once).
    if (command === 'hold' || command === 'back') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) {
        if (command === 'hold') {
          holdPlace();
        } else {
          void backToPlace();
        }
      }
      return;
    }
    // The microphone key (F4) on the whole page and in every mode, as the
    // header's microphone toggle; a held key toggles once.
    if (command === 'microphone') {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) {
        counts.micKeys++;
        toggleDictation();
        notify();
      }
      return;
    }
    const mode = command ? MODE_BY_COMMAND[command] : undefined;
    if (!mode || !inReport(e.target)) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    setMode(mode);
  };
  // While a report is open the page asks before it goes (a reload, a sign-in
  // redirect, the window closing). The island's own pagehide saves its draft.
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    // A planned reload settled the report first (its draft saved).
    if (plannedReload === 'go') {
      return;
    }
    if (phase !== 'mounted' || signed || islandCase?.state !== 'reportable') {
      return;
    }
    e.preventDefault();
    e.returnValue = '';
  };
  win.addEventListener('resize', onResize);
  win.addEventListener('keydown', onKeyDown, true);
  win.addEventListener('beforeunload', onBeforeUnload);
  // PR 4: a sign-in in another window (the viewer's sign-in handoff) changes
  // the viewer's user without a route entry; the window coming back to the
  // front tells the island again.
  const onFront = () => {
    if (!doc.hidden) {
      tellIdentity();
    }
  };
  win.addEventListener('focus', onFront);
  doc.addEventListener('visibilitychange', onFront);
  if (channel) {
    win.addEventListener('message', onMessage);
  }
  // (what the strip says to do next goes by the panes' marks)
  const unwatchLinks = deps.paneLinks?.watch(() => {
    if (!gone && comparing && compareUp() && canLinkHere() !== toldLinkHere) {
      apply();
    }
  });

  // ---- the route ------------------------------------------------------------------------
  const enter = (studyInstanceUid: string | null, launch?: IslandLaunch) => {
    if (gone) {
      return;
    }
    if (leaveTimer) {
      win.clearTimeout(leaveTimer);
      leaveTimer = null;
    }
    const wasHidden = !viewerShown;
    viewerShown = true;
    const changed = studyInstanceUid !== routeStudy;
    if (changed) {
      routeStudy = studyInstanceUid;
      routeLaunch = launch;
    }
    if (!started) {
      void start();
      return;
    }
    if (changed && phase === 'mounted') {
      requestCase();
      // PR 4: once the island took the case (or refused it while a Submit
      // ends: then its gate holds the old case's microphone and Sign).
      tellIdentity();
      // Milestone 25, PR 6: today's study changed, so what is a prior did too.
      tellSelection();
      lineChanged();
      // The worklist's channel: this document now shows the new case's launch.
      advertise();
      return;
    }
    if (changed || wasHidden) {
      apply();
    }
  };

  /**
   * The start of a leave: the next route is on screen already, so nothing of
   * the report stays on it while the report settles (up to 10 s). The column
   * parks off the window at its size, inert, as in Images; the divider and the
   * images-gone line go; the images area loses its width rule; nothing is held
   * parked (the next mode's images render at once).
   */
  const leaveScreen = () => {
    column.style.left = `${widthNow()}px`;
    (column as HTMLElement & { inert: boolean }).inert = true;
    column.setAttribute('aria-hidden', 'true');
    divider.hidden = true;
    goneLine.style.display = 'none';
    root.style.removeProperty(IMAGES_WIDTH_VAR);
    // F55: the strip goes with the report; milestone 19: and a comparison.
    strip = null;
    stripShown = false;
    stripEl.style.display = 'none';
    comparing = null;
    followCompare();
    compareStrip.render(null);
    linksOn = false;
    deps.paneLinks?.offer(false);
    deps.chrome?.offer(false);
    gridWatch?.disconnect();
    root.style.removeProperty(IMAGES_BOTTOM_VAR);
    publishParked('visible');
  };

  const destroy = async () => {
    if (gone) {
      return;
    }
    gone = true;
    phase = 'gone';
    if (retryTimer) {
      win.clearTimeout(retryTimer);
    }
    if (leaveTimer) {
      win.clearTimeout(leaveTimer);
    }
    stopSignInPoll();
    stopRouteWatch();
    if (placeLineTimer) {
      win.clearTimeout(placeLineTimer);
    }
    if (selectionTimer !== null) {
      win.clearTimeout(selectionTimer);
      selectionTimer = null;
    }
    if (lineTimer !== null) {
      win.clearTimeout(lineTimer);
      lineTimer = null;
    }
    win.removeEventListener('resize', onResize);
    win.removeEventListener('keydown', onKeyDown, true);
    win.removeEventListener('beforeunload', onBeforeUnload);
    win.removeEventListener('focus', onFront);
    doc.removeEventListener('visibilitychange', onFront);
    win.removeEventListener('message', onMessage);
    unwatchLinks?.();
    leaveScreen();
    const h = handle;
    handle = null;
    if (h) {
      // A hidden report takes no more words: its recognizer stops first, by
      // the footer's own toggle, when the report says it is running (between
      // states, the unmount below stops it). Then its popups go too.
      if (dictation?.started && !dictation.busy) {
        try {
          h.toggleDictation?.();
        } catch (_) {
          /* the unmount stops it */
        }
      }
      try {
        h.setVisibility(false);
      } catch (_) {
        /* the column is off the window already */
      }
      counts.settles++;
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        await Promise.race([
          h.settle(),
          new Promise(resolve => {
            timer = win.setTimeout(resolve, SETTLE_BEFORE_UNMOUNT_MS);
          }),
        ]);
      } catch (_) {
        /* unmount sends the draft with keepalive anyway */
      } finally {
        if (timer) {
          win.clearTimeout(timer);
        }
      }
      try {
        h.unmount();
      } catch (_) {
        /* the page is going on without it */
      }
      counts.unmounts++;
    }
    column.remove();
    divider.remove();
    goneLine.remove();
    stripEl.remove();
    compareStrip.el.remove();
    root.style.removeProperty(IMAGES_BOTTOM_VAR);
    notify();
  };

  const routeLeft = () => {
    if (gone) {
      return;
    }
    if (leaveTimer) {
      win.clearTimeout(leaveTimer);
    }
    // After the router has moved: a case switch stays on the route (the next
    // entry follows), an error route keeps the report, anything else leaves.
    leaveTimer = win.setTimeout(() => {
      leaveTimer = null;
      const path = win.location.pathname;
      if (deps.isReadingPath(path)) {
        return;
      }
      if (deps.isErrorPath(path)) {
        viewerShown = false;
        apply();
        return;
      }
      void destroy();
    }, 0);
  };

  // 30 Oct (the acceptance, pass 2): OHIF calls onModeExit, and so routeLeft,
  // from the route's setup (setupRouteInit), which a route that never set up
  // never registers. With the app's session gone the mode never enters (the
  // dock, made at the route's first render, says Sign in), and a reader who
  // left that route kept the dock on the next one; signed in again, the report
  // opened there. So the dock also watches the window's own route: a path that
  // is no longer radcopilot's is a leave, however the router moved (the
  // Navigation API sees its pushes; popstate the back and forward moves).
  // routeLeft reads the path again and destroy runs once, so OHIF's own call
  // after this one changes nothing.
  let pathSeen = win.location.pathname;
  const onRouteMoved = () => {
    const path = win.location.pathname;
    if (path === pathSeen) {
      return;
    }
    pathSeen = path;
    if (!deps.isReadingPath(path)) {
      routeLeft();
    }
  };
  const navigation = (win as Window & { navigation?: EventTarget }).navigation;
  navigation?.addEventListener?.('currententrychange', onRouteMoved);
  win.addEventListener('popstate', onRouteMoved);
  stopRouteWatch = () => {
    navigation?.removeEventListener?.('currententrychange', onRouteMoved);
    win.removeEventListener('popstate', onRouteMoved);
  };

  // ---- 21 Oct: Logout with the app's sign-in -----------------------------------------
  let loggingOut = false;
  const logout = (): boolean => {
    if (!deps.signOutOfApp || !deps.viewerUserIsApp?.()) {
      return false;
    }
    if (loggingOut) {
      return true;
    }
    loggingOut = true;
    void (async () => {
      // The report first, under the settle's own bound: a draft saved after the
      // sign-out would be refused.
      const h = handle;
      if (h) {
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          await Promise.race([
            h.settle(),
            new Promise(resolve => {
              timer = win.setTimeout(resolve, SETTLE_BEFORE_UNMOUNT_MS);
            }),
          ]);
        } catch (_) {
          /* the unmount sends the draft with keepalive anyway */
        } finally {
          if (timer) {
            win.clearTimeout(timer);
          }
        }
      }
      let signedOut = false;
      try {
        signedOut = (await deps.signOutOfApp?.()) === true;
      } catch (_) {
        signedOut = false;
      }
      loggingOut = false;
      deps.leaveAfterSignOut?.(signedOut);
    })();
    return true;
  };

  snapshot = buildSnapshot();
  return {
    enter,
    routeLeft,
    setMode,
    setReportRatio,
    holdPlace,
    backToPlace,
    toggleDictation,
    selectionChanged,
    lineChanged,
    comparing: () => returningPair || (compareUp() && (!comparing?.own || !comparing.shown)),
    comparePrior,
    focusReport,
    menuOptions,
    layoutNow,
    splitBoundsNow,
    previewLayout,
    endLayoutPreview,
    layoutMenu: islandLayoutMenu,
    layoutAction,
    logout,
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    isGone: () => gone,
    destroy,
    reportColumn: () => column,
    setReadingSystemInset: (px: number) => {
      const top = `${Number.isFinite(px) && px > 0 ? Math.round(px) : 0}px`;
      islandElement.style.top = top;
      cover.style.top = top;
    },
  };
}

// ---- the route's paths ---------------------------------------------------------------------
/** radcopilot's route: …/radcopilot, or …/radcopilot/<data source>. */
export function isReadingPath(pathname: string): boolean {
  const segments = String(pathname).split('/').filter(Boolean);
  const i = segments.lastIndexOf('radcopilot');
  return i >= 0 && segments.length - i <= 2;
}
/** The viewer's error routes (a study or server not found). */
export function isErrorPath(pathname: string): boolean {
  const segments = String(pathname).split('/').filter(Boolean);
  return /^notfound/i.test(segments[segments.length - 1] ?? '');
}
