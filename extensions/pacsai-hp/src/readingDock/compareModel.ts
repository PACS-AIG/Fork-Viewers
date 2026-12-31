/**
 * Rev 11 milestone 19, PR 1 (28 Dec 2026; F108, "Compare this finding"): the viewer's rules, pure.
 *
 * The report asks at a finding. It says what today's report and the prior's own say on it, and the images
 * they are known to have been said on (the app's compareFinding.ts). The viewer finds the like series of that
 * prior, puts the two beside each other (comparePair.ts) and the words under them (compareStrip.ts).
 *
 * Nobody has confirmed that the two places are the same, so the panes open unlinked, and what is known of the
 * level is said: the image the prior's own record names, else the level at which the reader has lined the two
 * exams up (PR 2, F110), else about the same level, else that the scans do not cover the same, or that nothing
 * tells it. Of how they opened, so that it stays true as the reader rolls. Never "matched" or "registered":
 * nothing is.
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
  /** The case whose finding it is. */
  studyInstanceUid: string;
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
  if (
    !isObject(v) ||
    typeof v.id !== 'string' ||
    !ID.test(v.id) ||
    !study ||
    v.studyInstanceUid !== study
  ) {
    return null;
  }
  const prior = readPrior(v.prior);
  if (!isObject(v.today) || !isObject(v.prior) || !prior || prior.studyInstanceUid === study) {
    return null;
  }
  return {
    id: v.id,
    studyInstanceUid: study,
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
  /** The side of the body it is of, 'L' or 'R', where it says one. */
  side: string | null;
  plane: string | null;
  /** What it is of its modality: a CT's kernel, an MR's weighting, a radiograph's view; '' unknown. */
  kind: string;
  thickness: number | null;
  /** How many images there are to roll through. */
  images: number;
}

/** An MR series' weighting, by its description; '' where it does not say. */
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

/** Two series that say they are of the two sides of the body. */
export const otherSide = (a: Pick<SeriesFacts, 'side'>, b: Pick<SeriesFacts, 'side'>): boolean =>
  !!a.side && !!b.side && a.side !== b.side;
/** How far apart two series are: by modality, side, plane, kind and thickness; last the fuller one. */
const apart = (today: SeriesFacts, f: SeriesFacts): number[] => [
  Number(f.modality !== today.modality),
  Number(otherSide(today, f)),
  Number(f.plane !== today.plane),
  Number(f.kind !== today.kind),
  today.thickness === null || f.thickness === null ? 0 : Math.abs(f.thickness - today.thickness),
  -f.images,
];
/** Whether no other series could be more like today's. */
export const asLikeAsCanBe = (today: SeriesFacts, f: SeriesFacts): boolean =>
  apart(today, f)
    .slice(0, -1)
    .every(v => v < 0.01);

/** Whether one stands beside the other as a page of the two exams has them: of one modality, not of the two sides, and in
 *  one plane and of one kind as far as both say. */
export const isAlike = (today: SeriesFacts, f: SeriesFacts): boolean =>
  today.modality === f.modality &&
  !otherSide(today, f) &&
  (today.plane === f.plane || !today.plane || !f.plane) &&
  (today.kind === f.kind || !today.kind || !f.kind);

/** The one of these most like today's: of its modality and side, in its plane, of its kind, as thick, the fullest. */
export function likest<S extends { facts: SeriesFacts }>(
  today: SeriesFacts,
  from: readonly S[]
): S | null {
  return (
    [...from].sort((a, b) => {
      const [x, y] = [apart(today, a.facts), apart(today, b.facts)];
      const at = x.findIndex((v, i) => Math.abs(v - y[i]) > 0.01);
      return at < 0 ? 0 : x[at] - y[at];
    })[0] ?? null
  );
}

/** The slice of a series as far down it as another is down its own (the scroll link's proportion). */
export const asFarDown = (index: number, of: number, inSeriesOf: number): number =>
  Math.min(
    inSeriesOf - 1,
    Math.max(0, Math.round((of > 1 ? index / (of - 1) : 0) * (inSeriesOf - 1)))
  );

/** Two scans of which one is shorter than this share of the other do not cover the same: the level by proportion was
 *  35 to 328 mm off in all three such dev pairs, at most 20 in the other 17 (28 Dec 2026). */
export const SAME_REACH = 0.8;

// ---- what is said of it -------------------------------------------------------------------------

/** What the two panes show, as far as it is known. */
export interface PairShown {
  /** 'none': no images of that exam here; 'failed': they did not come up. */
  state: 'up' | 'none' | 'failed';
  /** The prior's pane opened on the very image its report's record names. */
  exact: boolean;
  today: SeriesFacts | null;
  prior: SeriesFacts | null;
  /** Another part of the body, the other side, or one scan much shorter than the other; 'unknown': nothing in the
   *  images tells their level (ultrasound, a radiograph, a clip). */
  reach: 'same' | 'other-part' | 'other-side' | 'other-range' | 'unknown';
  /** The reader has lined the two exams up in this plane: the prior opened there, or its scan ends before it. */
  lined?: 'at' | 'past';
  /** The reader may link the two panes (sync/paneLink.ts): their marks say so. */
  links?: boolean;
  /** Not all of that exam's series have come: what it does not have is not known. */
  partial?: boolean;
  /** Neither pane was moved for this finding: the two were up already, and no image is known for it. */
  still?: boolean;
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
const REACHES: Readonly<Record<PairShown['reach'], string>> = {
  same: 'Opened at about the same level.',
  'other-part': 'That exam is of another part of the body.',
  'other-side': 'That exam is of the other side.',
  'other-range': 'That scan covers another range.',
  unknown: 'Nothing in the images tells the level.',
};

const ROLL_IT = 'Roll the prior to line it up.';
const ROLL_AND_LINK = 'Roll the prior to line it up, then press Link here.';
const LINED: Readonly<Record<NonNullable<PairShown['lined']>, string>> = {
  at: 'Opened at the level you lined up.',
  past: 'That scan ends before the level you lined up.',
};
const STILL = 'Both stay where you have them: no image is known for this finding. Roll them to it.';

/** Why the images above a prior's words are not (yet) that exam's; null: they are. */
export const notYetWord = (shown: PairShown | null): string | null =>
  !shown ? 'opening' : { up: null, none: 'no images here', failed: 'not opened' }[shown.state];

/** What is known of the images, in a line. `strayed`: a pane shows another exam than it was opened with; `linkHere`: where
 *  the two can be linked, their marks say "Link here" now (not once they are linked, nor with one of them made large). */
export function placeLine(shown: PairShown | null, strayed = false, linkHere = true): string {
  if (!shown) {
    return 'Opening that exam…';
  }
  if (strayed) {
    return 'One of the two panes shows another exam now. Return, or compare again.';
  }
  if (shown.state === 'none') {
    return 'That exam has no images here to compare.';
  }
  if (shown.state === 'failed') {
    return 'The images did not come up. Return, then compare again.';
  }
  const { today, prior } = shown;
  if (shown.exact) {
    return 'Opened on the image that report’s record names for these words.';
  }
  if (shown.reach === 'other-part' || shown.reach === 'other-side') {
    return REACHES[shown.reach];
  }
  const none = (what: string) =>
    shown.partial ? `No ${what} series of that exam has come` : `That exam has no ${what} series`;
  if (!today || !prior || today.modality !== prior.modality) {
    return `${none(today?.modality ?? 'such')}: this is its ${prior?.modality ?? 'first'}.`;
  }
  if (today.plane && prior.plane && today.plane !== prior.plane) {
    return `${none(today.plane)}: this one is ${prior.plane}.`;
  }
  // (none of that kind in this plane: it may have one in another)
  const plane = today.plane ? `${today.plane} ` : '';
  const kind =
    today.kind && prior.kind && today.kind !== prior.kind
      ? `${none(`${plane}${kindOf(today)}`)}: this one is ${kindOf(prior)}.`
      : '';
  // (a single picture has no level, and nothing to roll)
  const rolls = prior.images > 1 || (!!shown.still && today.images > 1);
  const next = !shown.links ? ROLL_IT : linkHere ? ROLL_AND_LINK : '';
  const opened = shown.lined
    ? LINED[shown.lined]
    : [REACHES[shown.reach], next].filter(Boolean).join(' ');
  const level = !rolls ? '' : shown.still ? STILL : opened;
  return [kind, level].filter(Boolean).join(' ');
}
