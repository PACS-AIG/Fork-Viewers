/**
 * Rev 11 milestone 19, PR 1 (28 Dec 2026; F108, "Compare this finding"): the viewer's rules, pure.
 *
 * The report asks at a finding. It says what today's report and the prior's own say on it, and the images
 * they are known to have been said on (the app's compareFinding.ts). The viewer finds the like series of that
 * prior, puts the two beside each other (comparePair.ts) and the words under them (compareStrip.ts).
 *
 * Nobody has confirmed that the two places are the same, so the panes are not linked, and what is known of the
 * level is said: the image the prior's own record names, else about the same level, else that the scans do not
 * cover the same. Never "matched" or "registered": nothing is.
 */
import type { ViewerImage } from './viewerPlace';

/** The two panes, by their names in the grid. */
export const COMPARE_PANES = ['compare-today', 'compare-prior'] as const;

// ---- what the report asks -----------------------------------------------------------------------

/** What one report says on the finding, as it stands there. */
export interface ComparedText {
  section: string | null;
  /** What these words are ("closest words in its final report"), or why there are none. */
  note: string | null;
  words: string | null;
  /** One sentence of it, quoted; else a whole section's words. */
  quoted: boolean;
  /** Where its sizes stand in the words: from, to. */
  sizes: Array<[number, number]>;
}
export interface ComparedPrior {
  studyInstanceUid: string;
  /** As the reader reads it: "Jun 12, 2025", "CT ABDOMEN AND PELVIS". */
  date: string;
  exam: string;
}
export interface Compared {
  /** This comparison's own; told again with the same one, only its words are new. */
  id: string;
  today: ComparedText & { image: ViewerImage | null };
  prior: ComparedPrior & ComparedText & { image: ViewerImage | null; report: boolean };
  /** The other priors it can be compared with. */
  others: ComparedPrior[];
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.length <= max ? v : null;
const whole = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const UID = /^[0-9]+(\.[0-9]+)*$/;
const uid = (v: unknown): v is string => typeof v === 'string' && v.length <= 64 && UID.test(v);
const ID = /^[A-Za-z0-9._:-]{1,64}$/;

function readText(v: Record<string, unknown>): ComparedText {
  const words = text(v.words, 20_000);
  const sizes = (Array.isArray(v.sizes) ? v.sizes : []).filter(
    (s): s is [number, number] =>
      Array.isArray(s) && whole(s[0]) && whole(s[1]) && s[0] < s[1] && s[1] <= (words?.length ?? 0)
  );
  return {
    section: text(v.section, 120),
    note: text(v.note, 200),
    words,
    quoted: v.quoted === true,
    sizes: sizes.map(([from, to]) => [from, to]),
  };
}
function readImage(v: unknown, study: string | null): ViewerImage | null {
  if (!isObject(v) || !uid(v.studyInstanceUid) || !uid(v.seriesInstanceUid)) {
    return null;
  }
  if (!uid(v.sopInstanceUid) || !whole(v.frame) || v.frame < 1) {
    return null;
  }
  const number = (n: unknown) => (whole(n) ? n : null);
  return study !== null && v.studyInstanceUid !== study
    ? null
    : {
        studyInstanceUid: v.studyInstanceUid,
        seriesInstanceUid: v.seriesInstanceUid,
        sopInstanceUid: v.sopInstanceUid,
        frame: v.frame,
        seriesNumber: number(v.seriesNumber),
        instanceNumber: number(v.instanceNumber),
      };
}
function readPrior(v: unknown): ComparedPrior | null {
  return isObject(v) && uid(v.studyInstanceUid)
    ? {
        studyInstanceUid: v.studyInstanceUid,
        date: text(v.date, 40) ?? '',
        exam: text(v.exam, 200) ?? '',
      }
    : null;
}

/** What the report asked, when it is a comparison of this case; else null. */
export function readCompared(v: unknown, study: string | null): Compared | null {
  if (!isObject(v) || typeof v.id !== 'string' || !ID.test(v.id) || !study) {
    return null;
  }
  const prior = readPrior(v.prior);
  if (!isObject(v.today) || !isObject(v.prior) || !prior || prior.studyInstanceUid === study) {
    return null;
  }
  return {
    id: v.id,
    today: { ...readText(v.today), image: readImage(v.today.image, study) },
    prior: {
      ...prior,
      ...readText(v.prior),
      image: readImage(v.prior.image, prior.studyInstanceUid),
      report: v.prior.report === true,
    },
    others: (Array.isArray(v.others) ? v.others : []).flatMap(o => readPrior(o) ?? []).slice(0, 50),
  };
}

// ---- the like series ---------------------------------------------------------------------------

/** A series as far as another is like it. */
export interface SeriesFacts {
  modality: string;
  plane: string | null;
  /** What it is of its modality: a CT's kernel, an MR's weighting, a radiograph's view; '' unknown. */
  kind: string;
  thickness: number | null;
  images: number;
}

/** An MR series' weighting, by its description (as hpCompareMRBrain tells them). */
export function weightingOf(description: string): string {
  const said = description.toLowerCase();
  const has = (...words: string[]) => words.some(w => said.includes(w));
  if (has('flair', 'dark-fluid', 'dark_fluid', 'darkfluid')) {
    return 'flair';
  }
  if (has('stir', 'tirm')) {
    return 'stir';
  }
  if (has('adc')) {
    return 'adc';
  }
  if (has('dwi', 'diff', 'trace')) {
    return 'dwi';
  }
  if (has('swi', 'gre', 't2*', 'susc', 'hemo')) {
    return 'swi';
  }
  if (has('t2', 'haste')) {
    return 't2';
  }
  return has('t1', 'mprage', 'vibe', 'bravo') ? 't1' : '';
}

/** The one of these most like today's: of its modality, then in its plane, of its kind, as thick, the fullest. */
export function likest<S extends { facts: SeriesFacts }>(today: SeriesFacts, from: readonly S[]): S | null {
  const apart = ({ facts: f }: S): number[] => [
    Number(f.modality !== today.modality),
    Number(f.plane !== today.plane),
    Number(f.kind !== today.kind),
    today.thickness === null || f.thickness === null ? 0 : Math.abs(f.thickness - today.thickness),
    -f.images,
  ];
  return (
    [...from].sort((a, b) => {
      const [x, y] = [apart(a), apart(b)];
      const at = x.findIndex((v, i) => Math.abs(v - y[i]) > 0.01);
      return at < 0 ? 0 : x[at] - y[at];
    })[0] ?? null
  );
}

/** The slice of a series as far down it as another is down its own (the scroll link's proportion). */
export const asFarDown = (index: number, of: number, inSeriesOf: number): number =>
  Math.min(inSeriesOf - 1, Math.max(0, Math.round((of > 1 ? index / (of - 1) : 0) * (inSeriesOf - 1))));

/** Two scans of which one is shorter than this share of the other do not cover the same: the level by proportion was
 *  35 to 328 mm off in all three such dev pairs, at most 20 in the other 17 (28 Dec 2026). */
export const SAME_REACH = 0.8;

// ---- what is said of it -------------------------------------------------------------------------

/** What the two panes show, as far as it is known. */
export interface PairShown {
  /** 'none': no images of that exam here; 'failed': they did not come up. */
  state: 'up' | 'none' | 'failed';
  /** The prior's pane is on the very image its report's record names. */
  exact: boolean;
  today: SeriesFacts | null;
  prior: SeriesFacts | null;
  /** Another part of the body, or one scan much shorter than the other. */
  reach: 'same' | 'other-part' | 'other-range';
}

const KINDS: Readonly<Record<string, string>> = {
  soft: 'soft-tissue',
  lung: 'lung',
  bone: 'bone',
  flair: 'FLAIR',
  stir: 'STIR',
  adc: 'ADC',
  dwi: 'DWI',
  swi: 'SWI',
  t2: 'T2',
  t1: 'T1',
};
const kindOf = (f: SeriesFacts) => KINDS[f.kind] ?? f.kind;
const LINE_IT_UP = 'Roll the prior to line it up.';

/** What is known of the images, in a line. */
export function placeLine(shown: PairShown | null): string {
  if (!shown) {
    return 'Opening that exam…';
  }
  if (shown.state === 'none') {
    return 'That exam has no images here to compare.';
  }
  if (shown.state === 'failed') {
    return 'The images did not come up. Return, then compare again.';
  }
  const { today, prior } = shown;
  if (shown.exact) {
    return 'On the image that report’s record names for these words.';
  }
  if (!today || !prior || today.modality !== prior.modality) {
    return `That exam has no ${today?.modality ?? 'such'} series: this is its ${prior?.modality ?? 'first'}.`;
  }
  if (today.plane && prior.plane && today.plane !== prior.plane) {
    return `That exam has no ${today.plane} series: this one is ${prior.plane}.`;
  }
  const kind =
    today.kind && prior.kind && today.kind !== prior.kind
      ? `That exam has no ${kindOf(today)} series: this one is ${kindOf(prior)}. `
      : '';
  if (prior.images < 2) {
    return kind.trim();
  }
  if (shown.reach === 'other-part') {
    return `${kind}That exam is of another part of the body. ${LINE_IT_UP}`;
  }
  if (shown.reach === 'other-range') {
    return `${kind}That scan covers another range. ${LINE_IT_UP}`;
  }
  return `${kind}About the same level. ${LINE_IT_UP}`;
}
