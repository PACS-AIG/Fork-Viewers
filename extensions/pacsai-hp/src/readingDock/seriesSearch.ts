/**
 * Rev 11 milestone 19, PR 3 (31 Dec 2026; docs/12 §6, "series search: compact, conditional"): the series list's search,
 * and which series a reader's words are of.
 *
 * All of the words, in any order, in what the list and the panes say of a series: its description, number and modality,
 * and its plane, kernel and thickness, which many a description leaves out. The rail draws the box (measurement-tracking's
 * PanelStudyBrowserTracking); the radcopilot mode hands it this.
 */
import { getImageKernel } from '../utils/getImageKernel';
import { getImagePlane } from '../utils/getImagePlane';

/** A series as the rail lists it. */
export interface ListedSeries {
  displaySetInstanceUID: string;
  description?: unknown;
  seriesNumber?: unknown;
  modality?: unknown;
}
type SeriesLike = {
  displaySetInstanceUID?: string;
  StudyInstanceUID?: string;
  Modality?: unknown;
  SliceThickness?: unknown;
  isAllInOne?: boolean;
  instances?: ReadonlyArray<Record<string, unknown> | undefined>;
};

/** A list as long as this has the box: about what a reader's screen shows of it at once. */
export const LONG_LIST = 8;

/** A thickness is one word, "3 mm" as "3mm". */
const wordsIn = (text: unknown): string[] =>
  String(text ?? '')
    .toLowerCase()
    .replace(/(\d) +(?=mm\b)/g, '$1')
    .split(/[^\p{L}\p{N}.]+/u)
    .map(word => word.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean);

/** What the panes say of a series beyond its description: AXIAL, SOFT, 3mm. (The all-in-one is of several.) */
export function seenAs(series: SeriesLike | undefined, all: readonly SeriesLike[]): string {
  if (!series || series.isAllInOne) {
    return '';
  }
  const ofStudy = all.filter(it => it.StudyInstanceUID === series.StudyInstanceUID);
  const thick = Number(series.SliceThickness ?? series.instances?.[0]?.SliceThickness);
  return [
    getImagePlane(series, ofStudy),
    String(series.Modality).toUpperCase() === 'CT' ? getImageKernel(series) : null,
    ...(thick > 0 ? [`${+thick.toFixed(2)}mm`, `${thick.toFixed(1)}mm`] : []),
  ]
    .filter(Boolean)
    .join(' ');
}

/** Short words and numbers begin a word of it: "ax" is in "ax" and "axial", not in "thorax", and "3" in "3.0" and in the
 *  number 31, not in "13". A longer one may stand anywhere: "SAGT2", "cor" in "coronal". */
const BEGINS = /^(?:\p{L}{1,2}|[\d.]+\p{L}*)$/u;
const isIn = (word: string, words: readonly string[]): boolean =>
  words.some(it => (BEGINS.test(word) ? it.startsWith(word) : it.includes(word)));

/** The series the words are of; all of them, where there are none. ("s:12" is the number, as the list writes it.) */
export function findSeries<T extends ListedSeries>(
  query: string,
  listed: readonly T[],
  seen: (displaySetInstanceUID: string) => string = () => ''
): T[] {
  const wanted = wordsIn(query.replace(/\bs\s*:\s*(?=\d)/gi, ''));
  return listed.filter(it => {
    const words = [
      ...wordsIn(it.description),
      ...wordsIn(it.seriesNumber),
      ...wordsIn(it.modality),
      ...wordsIn(seen(it.displaySetInstanceUID)),
    ];
    return wanted.every(word => isIn(word, words));
  });
}

let offered = false;
const listeners = new Set<() => void>();
/** The report's app offers it, or no longer. */
export function offerSeriesSearch(on: boolean): void {
  if (on !== offered) {
    offered = on;
    listeners.forEach(listener => listener());
  }
}

export interface SeriesSearch {
  subscribe: (listener: () => void) => () => void;
  /** Whether a list this long has the box. */
  isFor: (listed: number) => boolean;
  isOffered: () => boolean;
  find: <T extends ListedSeries>(query: string, listed: readonly T[]) => T[];
  /** The focus back to what had it before the box. */
  giveBack: (to: HTMLElement) => void;
}
/** For the rail (the customization `studyBrowser.seriesSearch`), over the series the viewer holds. `focusReport`: the
 *  caret back into the report, by the report's own way. (The browser's puts it at the top first, and the report scrolls.) */
export const createSeriesSearch = (
  displaySets: () => readonly SeriesLike[],
  focusReport: () => unknown
): SeriesSearch => ({
  subscribe: listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  isOffered: () => offered,
  giveBack: to => {
    if (to.closest('.ProseMirror')) {
      focusReport();
    } else {
      to.focus({ preventScroll: true });
    }
  },
  isFor: listed => listed >= LONG_LIST,
  find: (query, listed) => {
    const all = displaySets();
    return findSeries(query, listed, uid =>
      seenAs(
        all.find(it => it.displaySetInstanceUID === uid),
        all
      )
    );
  },
});
