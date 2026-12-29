/**
 * Rev 11 milestone 6, approach C, phase 1: what the reading dock shows, from
 * what the reader chose and what the report has said. Pure (no window, DOM or
 * OHIF): readingDock.ts applies it, dockModel.test.ts pins it.
 *
 * The dock is the viewer's report column (the editor island mounted in it),
 * the divider and the cover, kept outside OHIF's React tree so OHIF's layout
 * rebuilds never touch them. The images area below the viewer's header is
 * narrowed to the width the layout rules give it; the header stays whole.
 */
import {
  DIVIDER_PX,
  MIN_REPORT_PX,
  frameWidthPx,
  resolveLayout,
  splitAllowed,
  type Layout,
  type PaneRole,
  type WorkspaceMode,
} from './readingLayout';

/** The viewer's header, as measured (ui-next Header: one 48 px row). ViewerLayout
 *  sizes what is below it as calc(100vh - 52px), 4 px short of the window; the
 *  report column starts where that area starts and runs to the window's foot. */
export const VIEWER_HEADER_PX = 48;
/** The line that says the images are not shown, once the viewer left its route on an error. */
export const IMAGES_GONE_LINE_PX = 32;

/** The control's order, words and default keys (Alt+1/2/3, radcopilot's own hotkeys). */
export const READING_MODES: ReadonlyArray<{ value: WorkspaceMode; label: string; keys: string[] }> = [
  { value: 'images', label: 'Images', keys: ['alt+1'] },
  { value: 'both', label: 'Both', keys: ['alt+2'] },
  { value: 'report', label: 'Report', keys: ['alt+3'] },
];

/** The microphone key (WeiWei, 17 Oct: F4, PowerScribe's dictation on/off).
 *  The dock owns it on the whole page, in every mode; radcopilot's hotkeys
 *  list it for OHIF's shortcut sheet. */
export const READING_MIC_KEY = { label: 'Microphone on/off', keys: ['f4'], code: 'F4' } as const;

/** Is this keydown the microphone key? Plain F4 only: Alt+F4 and Ctrl+F4 belong
 *  to the system and the browser. A held key repeats its keydown; the caller
 *  toggles on the first one only. */
export const isMicKey = (
  e: Pick<KeyboardEvent, 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>
): boolean =>
  e.code === READING_MIC_KEY.code && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;

/**
 * Rev 11 milestone 25, PR 6 (F05: one definition per command). The dock's own
 * commands, by the ids of the report's command list (the app's
 * commandCatalog.ts), which the island hands over (`commands()`): the dock
 * reads its keys from that list once the report is up. Until then, or from an
 * island without the list, these, which are the same keys.
 */
export type DockCommandId =
  | 'mode-images'
  | 'mode-both'
  | 'mode-report'
  | 'hold'
  | 'back'
  | 'microphone'
  | 'compare'
  | 'link';
const DOCK_COMMAND_IDS: readonly DockCommandId[] = [
  'mode-images',
  'mode-both',
  'mode-report',
  'hold',
  'back',
  'microphone',
  'compare',
  'link',
];
export const DOCK_KEYS: Readonly<Record<DockCommandId, readonly string[]>> = Object.freeze({
  'mode-images': READING_MODES[0].keys,
  'mode-both': READING_MODES[1].keys,
  'mode-report': READING_MODES[2].keys,
  // F58: Hold and Back
  hold: ['alt+h'],
  back: ['alt+b'],
  microphone: READING_MIC_KEY.keys,
  // Milestone 19 (F108): none of its own, so that a report without Compare leaves the key alone
  compare: [],
  // PR 2 (F110): nor without linked scrolling
  link: [],
});

/** A key in the list's form ("alt+h", "f4"): modifiers in one order, then the key. */
const LIST_KEY = /^(?:(?:ctrl|alt|shift|meta)\+)*(?:[a-z0-9]|f[0-9]{1,2})$/;

/** The dock's keys from the island's command list: each of the dock's commands
 *  that the list gives to the viewer, with keys in the list's form; any other
 *  keeps its own. */
export function dockKeysOf(commands: unknown): Record<DockCommandId, readonly string[]> {
  const out: Record<DockCommandId, readonly string[]> = { ...DOCK_KEYS };
  if (!Array.isArray(commands)) {
    return out;
  }
  for (const c of commands) {
    const o = c as { id?: unknown; by?: unknown; keys?: unknown } | null;
    if (!o || o.by !== 'viewer' || !DOCK_COMMAND_IDS.includes(o.id as DockCommandId)) {
      continue;
    }
    const keys = Array.isArray(o.keys)
      ? o.keys.filter((k): k is string => typeof k === 'string' && LIST_KEY.test(k))
      : [];
    if (keys.length) {
      out[o.id as DockCommandId] = keys;
    }
  }
  return out;
}

/** A keydown as the list writes keys: its physical key (the event's `code`, so
 *  Option+H on a Mac is "alt+h"), letters, digits of the main row and function
 *  keys only; null for anything else. */
export function keyOfEvent(
  e: Pick<KeyboardEvent, 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>
): string | null {
  const code = String(e.code ?? '');
  const m =
    code.match(/^Key([A-Z])$/) ?? code.match(/^Digit([0-9])$/) ?? code.match(/^(F[0-9]{1,2})$/);
  if (!m) {
    return null;
  }
  const mods = [
    e.ctrlKey && 'ctrl',
    e.altKey && 'alt',
    e.shiftKey && 'shift',
    e.metaKey && 'meta',
  ].filter(Boolean);
  return [...mods, m[1].toLowerCase()].join('+');
}

/** A key of the list as the reader reads it: "Alt+C". */
export const keyWords = (key: string): string =>
  key
    .split('+')
    .map(k => k.charAt(0).toUpperCase() + k.slice(1))
    .join('+');

/** Which of the dock's commands this keydown is, by these keys; null: none. */
export function dockCommandOf(
  e: Pick<KeyboardEvent, 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey'>,
  keys: Readonly<Record<DockCommandId, readonly string[]>>
): DockCommandId | null {
  const key = keyOfEvent(e);
  if (!key) {
    return null;
  }
  return DOCK_COMMAND_IDS.find(id => keys[id]?.includes(key)) ?? null;
}

export interface DockInput {
  /** The mode the reader chose. */
  requested: WorkspaceMode;
  /** The reader's divider, as chosen. */
  reportRatio: number;
  widthPx: number;
  heightPx: number;
  /** Both was shown just before (the ladder's hysteresis). */
  wasSplit: boolean;
  /** The last single pane the reader chose: where one pane goes when Both cannot fit. */
  fallback: PaneRole | null;
  /** The report has told its microphone state for the open case. */
  dictationKnown: boolean;
  /** False once the viewer left its route on an error (the study was not found): the report alone. */
  viewerShown: boolean;
  /** The images width last on screen; a parked images area keeps it. */
  lastVisibleImagesPx: number | null;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DockView {
  layout: Layout;
  /** What is shown. */
  mode: WorkspaceMode;
  /** Images (asked for, or the narrow ladder's one pane) is held back until the
   *  report's microphone state is known: a hidden report must never dictate
   *  unseen with no indicator. */
  imagesHeld: boolean;
  /** The width OHIF's images area keeps: never 0, a parked one keeps a real size. */
  imagesWidthPx: number;
  /** The report column; `shown` false: parked off screen at a real size. */
  column: Rect & { shown: boolean };
  divider: (Rect & { shown: true }) | { shown: false };
  /** The images are under the report (Report, or no viewer route): rendering pauses. */
  parked: boolean;
}

const px = (n: number): number => Math.max(0, Math.round(Number.isFinite(n) ? n : 0));

/** The width the report takes when Both shows at this width, else its floor. */
const splitReportPx = (layout: Layout, widthPx: number): number =>
  layout.splitImagesPx !== null ? widthPx - DIVIDER_PX - layout.splitImagesPx : MIN_REPORT_PX;

export function dockView(input: DockInput): DockView {
  const width = px(input.widthPx);
  const height = px(input.heightPx);

  if (!input.viewerShown) {
    const layout = resolveLayout({ requested: 'report', reportRatio: input.reportRatio, widthPx: width });
    const top = IMAGES_GONE_LINE_PX;
    return {
      layout,
      mode: 'report',
      imagesHeld: false,
      imagesWidthPx: frameWidthPx(layout, input.lastVisibleImagesPx, width),
      column: { left: 0, top, width, height: Math.max(0, height - top), shown: true },
      divider: { shown: false },
      parked: true,
    };
  }

  const allowSplit = splitAllowed(width, input.wasSplit);
  let layout = resolveLayout({
    requested: input.requested,
    reportRatio: input.reportRatio,
    widthPx: width,
    fallback: input.fallback,
    allowSplit,
  });
  let imagesHeld = false;
  if (layout.mode === 'images' && !input.dictationKnown) {
    imagesHeld = true;
    layout = resolveLayout({
      requested: 'both',
      reportRatio: input.reportRatio,
      widthPx: width,
      fallback: 'report',
      allowSplit,
    });
  }

  const top = VIEWER_HEADER_PX;
  const columnHeight = Math.max(0, height - top);
  const imagesWidthPx = frameWidthPx(layout, input.lastVisibleImagesPx, width);
  if (layout.mode === 'both') {
    return {
      layout,
      mode: 'both',
      imagesHeld,
      imagesWidthPx,
      column: { left: layout.imagesPx + DIVIDER_PX, top, width: layout.reportPx, height: columnHeight, shown: true },
      divider: { left: layout.imagesPx, top, width: DIVIDER_PX, height: columnHeight, shown: true },
      parked: false,
    };
  }
  if (layout.mode === 'report') {
    return {
      layout,
      mode: 'report',
      imagesHeld,
      imagesWidthPx,
      column: { left: 0, top, width, height: columnHeight, shown: true },
      divider: { shown: false },
      parked: true,
    };
  }
  // Images: the report is parked just off the window's right edge, at the
  // width Both would give it, inert (setVisibility(false)); dictation goes on.
  return {
    layout,
    mode: 'images',
    imagesHeld: false,
    imagesWidthPx,
    column: { left: width, top, width: splitReportPx(layout, width), height: columnHeight, shown: false },
    divider: { shown: false },
    parked: false,
  };
}

/** Where the next resolve starts from, once a view is on screen. */
export function afterShown(
  view: DockView,
  previous: { lastVisibleImagesPx: number | null }
): { wasSplit: boolean; lastVisibleImagesPx: number | null } {
  return {
    wasSplit: view.mode === 'both',
    lastVisibleImagesPx: view.layout.imagesPx > 0 ? view.layout.imagesPx : previous.lastVisibleImagesPx,
  };
}

// ---------------------------------------------------------------------------
// What the viewer says about a hidden report. The island tells codes only,
// never report text (pacsai.reportIsland v1, onNotice); the viewer's header
// shows a short line for each while the report is hidden.

export type NoticeLevel = 'warning' | 'error';

const NOTICE_TEXT: Record<string, string> = {
  AUTH_REQUIRED: 'Report: sign in to PACS AI again',
  USER_CHANGED: 'Report: another user signed in',
  CASE_UNAVAILABLE: 'Report: this case cannot be reported here',
  DRAFT_NOT_SAVED: 'Report: the draft is not saved',
  DRAFT_STOPPED: 'Report: saving the draft stopped',
  DRAFT_OTHER_READER: "Report: another reader's draft is waiting",
  DRAFT_RESTORED_CHANGED: 'Report: the draft came back; check it',
  DRAFT_CHECK_SECTIONS: 'Report: check where your words meet the draft',
  ISLAND_CSS_FAILED: "Report: its styles did not load",
  ISLAND_RENDER_FAILED: 'Report: it could not be shown',
};

/** The header's words for a notice code; an unknown code still says the report needs a look. */
export const noticeText = (code: string): string =>
  Object.prototype.hasOwnProperty.call(NOTICE_TEXT, code) ? NOTICE_TEXT[code] : 'Report: needs your attention';

// ---------------------------------------------------------------------------
// The report's microphone, as the viewer's header shows it (pacsai.reportIsland
// v1, onDictation: started, busy, available, pending).

export interface DictationState {
  started: boolean;
  busy: boolean;
  available: boolean;
  pending: number;
}

export const isDictationState = (v: unknown): v is DictationState =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as DictationState).started === 'boolean' &&
  typeof (v as DictationState).busy === 'boolean' &&
  typeof (v as DictationState).available === 'boolean' &&
  Number.isFinite((v as DictationState).pending);

/** The destination line beside the microphone in the header. */
export function micLine(state: DictationState | null): string {
  if (!state) {
    return 'Report microphone: waiting';
  }
  if (!state.available) {
    return 'Report microphone unavailable';
  }
  if (state.busy) {
    return state.started ? 'Stopping dictation…' : 'Starting dictation…';
  }
  const pending = state.pending > 0 ? ` · ${state.pending} to confirm` : '';
  return (state.started ? 'Dictating into the report' : 'Report microphone off') + pending;
}
