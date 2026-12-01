/**
 * RS-36: the reading system's anatomy artifact (output contract 1.10), as the
 * CT analysis pane reads it.
 *
 * Per series with a TotalSegmentator run, the document gives the series' native
 * grid (its shape and the affine from (column, row, slice) indices to RAS
 * millimetres in the series' frame of reference) and one labelmap per task: a
 * NIfTI-1 file with gzip, and the labels it holds. They are display and
 * navigation layers. The viewer never loads them into OHIF's segmentation
 * state, so they never reach the segmentation panel or a SEG export, and it
 * draws only the labels a document lists (the unnamed proposals are counted,
 * never drawn).
 *
 * Only the fields the pane uses are typed here, and a reader of an older minor
 * ignores fields it does not know. A series whose entry is malformed is kept
 * with the reason and draws nothing: a series never shows part of its set.
 *
 * Contract 1.17 (D-345) adds, per labelmap, one file of its labels' display
 * surfaces (or why the run made none), and per label where its surface lies
 * in it (anatomySurfaces): for the pane's 3D view only. A malformed one is
 * left out with the reason; the labelmap still draws.
 *
 * Contract 1.15 (D-342) adds, on the same labels, their radiomics: research
 * features (radiomics_v1, `use` "research"), shown only as such, never as a
 * finding, a measurement or report content (D-277: no stability gate passed;
 * invariant 19: clinical display is a separate gate).
 *
 * Contract 1.14 (D-341) adds, for a measurement-eligible label the run
 * measured, its attenuation: the whole-mask median and interquartile range in
 * HU, read on the original CT over every voxel of the mask (its feature
 * bundle's id comes with it; the pane does not use it).
 *
 * Contract 1.13 (the reading system's D-340) adds per-label numbers: the
 * volume of a measurement-eligible structure (and whether it is only a lower
 * bound), its slice extent, whether it reaches the scanned volume's edge, and
 * its concept record's checks. Dev serves 1.10-shaped labels until then, so
 * every one of these is optional, and one that is malformed is left out
 * rather than refusing the series.
 *
 * Each series' patient frame (D-288) carries, on a head or face protocol, the
 * skull's mid-sagittal plane: a point and a unit normal to the patient's left,
 * in DICOM patient (LPS) mm, the viewer's world, never through the grid's RAS
 * affine. The pane draws it only when its source is the skull and it is
 * available; an unavailable one keeps its reason, and the spine's trace a body
 * protocol publishes under the same key is no plane (`midline` null).
 *
 * Pure: no window, React or OHIF here.
 */
import { checkDocument, type RsEnvelope, type RsMode } from '../rsContract';
import { det3, type Mat4, type Vec3 } from './anatomyGeometry';
import {
  readSurfaceIndex,
  readSurfaces,
  type RsAnatomySurfaceIndex,
  type RsAnatomySurfaces,
} from './anatomySurfaces';

export const ANATOMY_ARTIFACT = 'anatomy';

/** A labelmap's path under its study (`anatomy/<n>.<task>.labels.nii.gz`); group 1 is its file name. */
export const LABELMAP_FILE = /^anatomy\/([0-9]{1,4}\.[a-z0-9_]{1,64}\.labels\.nii\.gz)$/;
const TASK = /^[a-z0-9_]{1,64}$/;
const SHA256 = /^[0-9a-f]{64}$/;
/** A DICOM UID's characters (never shown, only matched against the viewer's series). */
const UID = /^[0-9.]{1,64}$/;
/** The largest grid side the viewer takes. */
export const MAX_GRID_SIDE = 4096;

export type LabelmapDatatype = 'uint8' | 'uint16';

export interface RsAnatomyLabel {
  /** The voxel value that holds it in its labelmap. */
  value: number;
  /**
   * The document's display phrase, or, where it gives none (null for some
   * concepts on dev: the vertebrae, the cavities, the hips), one made here
   * from its concept or class (phraseOf).
   */
  name: string;
  /** Whether the document gave the display phrase. */
  phraseGiven: boolean;
  concept: string | null;
  /** TotalSegmentator's own class name. */
  rawClass: string | null;
  voxels: number;
  /**
   * Whether its mapping allows a measurement (FINAL_SPEC §2.3: measurement
   * eligibility supports volumes and attenuation). Only these show a volume.
   */
  measurementEligible: boolean;
  /** 1.13: its volume in mL (continuous), for a measurement-eligible label. */
  volumeMl: number | null;
  /** 1.13: the volume is only a lower bound (the mask reaches the scanned volume's edge). */
  volumeLowerBound: boolean;
  /** 1.13: how many slices it spans. */
  slices: number | null;
  /** 1.13: its first index and one past its last, (slice, row, column) as grid.shape orders them. */
  indexBox: [[number, number, number], [number, number, number]] | null;
  /** 1.13: how many connected parts it has. */
  components: number | null;
  /** 1.13: the scanned volume's faces it reaches (first_slice, last_slice, first_row, ...). */
  touchesVolumeEdge: string[];
  /** 1.13: its concept record's checks, for an organ the record checks. */
  checks: RsAnatomyChecks | null;
  /** 1.14: its attenuation, for a measurement-eligible label the run measured. */
  attenuation: RsAnatomyAttenuation | null;
  /** 1.15: its research features, for a measurement-eligible label the run measured. */
  radiomics: RsAnatomyRadiomics | null;
  /** 1.17: where its display surface lies in its labelmap's surfaces file. */
  surface: RsAnatomySurfaceIndex | null;
}

export interface RsAnatomyRadiomics {
  /** Always "research": features of no validated use (only such are read). */
  use: 'research';
  /** E.g. "radiomics_v1". */
  featureSet: string;
  /** E.g. "pyradiomics 3.0.1" when computed, else null. */
  engine: string | null;
  /** computed, disabled or not_computed. */
  state: string;
  /** Why not computed ("" when computed). */
  reason: string;
  /** `<class>_<feature>` (pyradiomics' names) -> its unrounded value, or null where it gave none. */
  features: Record<string, number | null>;
}

/** A radiomics feature's key: its class, then pyradiomics' feature name. */
const FEATURE_KEY = /^[a-z0-9]{1,24}_[A-Za-z0-9]{1,64}$/;
/** The most features a label's radiomics may carry (radiomics_v1 has 80). */
const MAX_FEATURES = 500;

/** 1.15's radiomics, read leniently; none unless its use is "research" and it names its state. */
function readRadiomics(v: unknown): RsAnatomyRadiomics | null {
  if (!isObject(v) || v.use !== 'research') {
    return null;
  }
  const state = shortText(v.state, 32);
  if (!state) {
    return null;
  }
  const features: Record<string, number | null> = {};
  if (isObject(v.features)) {
    let n = 0;
    for (const [key, value] of Object.entries(v.features)) {
      if (n >= MAX_FEATURES) {
        break;
      }
      if (
        FEATURE_KEY.test(key) &&
        (value === null || (typeof value === 'number' && Number.isFinite(value)))
      ) {
        features[key] = value;
        n++;
      }
    }
  }
  return {
    use: 'research',
    featureSet: shortText(v.featureSet, 64) ?? 'radiomics',
    engine: shortText(v.engine, 64),
    state,
    reason: typeof v.reason === 'string' ? v.reason.trim().slice(0, 300) : '',
    features,
  };
}

export interface RsAnatomyAttenuation {
  /** Which statistic ("whole-mask median"): never the report's ROI median (invariant 9). */
  statistic: string;
  medianHU: number | null;
  /** The interquartile range. */
  iqrHU: number | null;
  supported: boolean;
  reasons: string[];
}

/** The statistic the Anatomy tab's attenuation column shows, and only it. */
export const WHOLE_MASK_MEDIAN = 'whole-mask median';

/** 1.14's attenuation, read leniently; none without its statistic, so a value is never shown unnamed. */
function readAttenuation(v: unknown): RsAnatomyAttenuation | null {
  if (!isObject(v)) {
    return null;
  }
  const statistic = shortText(v.statistic, 64);
  if (!statistic) {
    return null;
  }
  const hu = (x: unknown, least = -Infinity) =>
    typeof x === 'number' && Number.isFinite(x) && x >= least ? x : null;
  return {
    statistic,
    medianHU: hu(v.medianHU),
    iqrHU: hu(v.iqrHU, 0),
    supported: v.supported === true,
    reasons: Array.isArray(v.reasons)
      ? v.reasons.map(x => shortText(x, 200)).filter((x): x is string => Boolean(x))
      : [],
  };
}

/** consistent, inconsistent or unevaluable (the contract types it as text: another status is kept, never shown). */
export type RelationStatus = string;

export interface RsAnatomyChecks {
  degraded: boolean;
  degradedBy: string[];
  /** Whether its volume lies in the record's band; null without a band or with only a lower bound. */
  volumeInBand: boolean | null;
  /** E.g. vertebral_level, laterality, adjacency; `reason` is a sentence fit for display. */
  relations: Array<{ kind: string; status: RelationStatus; reason: string | null }>;
}

const EDGES = ['first_slice', 'last_slice', 'first_row', 'last_row', 'first_column', 'last_column'];

const shortText = (v: unknown, most = 300): string | null =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, most) : null;

/** A 1.13 index box: two (slice, row, column) triples, each first index below its end. */
function readIndexBox(v: unknown): [[number, number, number], [number, number, number]] | null {
  if (!Array.isArray(v) || v.length !== 2) {
    return null;
  }
  const [a, b] = v;
  const triple = (t: unknown): t is [number, number, number] =>
    Array.isArray(t) && t.length === 3 && t.every(n => Number.isInteger(n) && n >= 0);
  if (!triple(a) || !triple(b) || a.some((n, i) => n >= b[i])) {
    return null;
  }
  return [
    [a[0], a[1], a[2]],
    [b[0], b[1], b[2]],
  ];
}

/** 1.13's checks, read leniently: what is malformed is left out. */
function readChecks(v: unknown): RsAnatomyChecks | null {
  if (!isObject(v)) {
    return null;
  }
  const relations: RsAnatomyChecks['relations'] = [];
  if (Array.isArray(v.relations)) {
    for (const r of v.relations) {
      if (!isObject(r)) {
        continue;
      }
      const kind = shortText(r.kind, 64);
      const status = shortText(r.status, 32);
      // The contract's reason defaults to an empty string.
      const reason = shortText(r.reason);
      if (kind && status) {
        relations.push({ kind, status, reason });
      }
    }
  }
  return {
    degraded: v.degraded === true,
    degradedBy: Array.isArray(v.degradedBy)
      ? v.degradedBy.map(x => shortText(x, 120)).filter((x): x is string => Boolean(x))
      : [],
    volumeInBand: typeof v.volumeInBand === 'boolean' ? v.volumeInBand : null,
    relations,
  };
}

/**
 * A readable phrase for a concept or class id, made at run time: `hip_left`
 * -> "left hip", `vertebrae_L1` -> "L1 vertebra", `abdominal_cavity` ->
 * "abdominal cavity". Empty for an id with no letters.
 */
export function phraseOf(id: string | null | undefined): string {
  if (typeof id !== 'string') {
    return '';
  }
  const level = /(?:^|_)vertebra(?:e)?_?([ctls]\d{1,2})$/i.exec(id.trim());
  if (level) {
    return `${level[1].toUpperCase()} vertebra`;
  }
  const words = id
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (!words.some(w => /[a-z]/.test(w))) {
    return '';
  }
  const sides = words.filter(w => w === 'left' || w === 'right');
  return [...sides, ...words.filter(w => w !== 'left' && w !== 'right')].join(' ');
}

export interface RsAnatomyLabelmap {
  task: string;
  /** As the document names it: `anatomy/<n>.<task>.labels.nii.gz`. */
  file: string;
  /** The file's name under `anatomy/`, for the route. */
  basename: string;
  sha256: string;
  datatype: LabelmapDatatype;
  labels: RsAnatomyLabel[];
  /** 1.17: its labels' display surfaces, one file (null: none). */
  surfaces: RsAnatomySurfaces | null;
  /** 1.17: why the run made none, as the document says. */
  surfacesWithheld: string | null;
  /** Why this viewer cannot draw its surfaces (malformed), or null: the labelmap itself still draws. */
  surfacesInvalid: string | null;
}

export interface RsAnatomyGrid {
  /** (slices, rows, columns) */
  shape: [number, number, number];
  /** Row-major 4 x 4, from (column, row, slice) indices to RAS mm. */
  affineRAS: Mat4;
}

/** The pair check on a skull plane: whether paired landmarks agree with it (consistent, inconsistent, unevaluable). */
export interface RsMidlineCheck {
  status: string;
  reason: string | null;
}

/**
 * The skull's mid-sagittal plane on one series (frame.midline, source "skull").
 * Drawn only when available, with its point and unit normal (to the patient's
 * left, LPS mm); unavailable, it says why and draws nothing.
 */
export interface RsSkullMidline {
  available: boolean;
  point: Vec3 | null;
  normal: Vec3 | null;
  /** Why there is no plane to draw, as the document says (unavailable only). */
  reason: string | null;
  /** The plane's symmetry index, 0 to 1. */
  symmetry: number | null;
  /** How much of the skull's mirror image lies in the series, 0 to 1. */
  imagedFraction: number | null;
  /** How much skull the series shows, mL. */
  skullMl: number | null;
  check: RsMidlineCheck | null;
}

export interface RsAnatomySeries {
  seriesKey: string;
  seriesUID: string;
  frameOfReferenceUID: string | null;
  /** The skull's plane from the series' frame, or null (none, the spine's trace, or malformed). */
  midline: RsSkullMidline | null;
  grid: RsAnatomyGrid | null;
  labelmaps: RsAnatomyLabelmap[];
  /** Why the series has no labelmaps, as the document says. */
  withheld: string | null;
  /** How many unnamed proposals were left undrawn. */
  unnamed: number;
  /** Why the viewer cannot draw this series' entry (malformed), or null. */
  invalid: string | null;
}

export interface RsAnatomy extends RsEnvelope {
  series: RsAnatomySeries[];
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** A 4 x 4 of finite numbers whose last row is (0, 0, 0, 1) and whose 3 x 3 part is invertible. */
export function readAffine(v: unknown): Mat4 | null {
  if (!Array.isArray(v) || v.length !== 4) {
    return null;
  }
  const rows: number[][] = [];
  for (const row of v) {
    if (!Array.isArray(row) || row.length !== 4) {
      return null;
    }
    if (!row.every(x => typeof x === 'number' && Number.isFinite(x))) {
      return null;
    }
    rows.push(row.map(Number));
  }
  const last = rows[3];
  if (
    Math.abs(last[0]) > 1e-9 ||
    Math.abs(last[1]) > 1e-9 ||
    Math.abs(last[2]) > 1e-9 ||
    Math.abs(last[3] - 1) > 1e-9
  ) {
    return null;
  }
  if (!(Math.abs(det3(rows)) > 1e-9)) {
    return null;
  }
  return rows;
}

export function readGrid(v: unknown): RsAnatomyGrid | null | 'invalid' {
  if (v === null || v === undefined) {
    return null;
  }
  if (!isObject(v)) {
    return 'invalid';
  }
  const shape = v.shape;
  if (
    !Array.isArray(shape) ||
    shape.length !== 3 ||
    !shape.every(n => Number.isInteger(n) && n > 0 && n <= MAX_GRID_SIDE)
  ) {
    return 'invalid';
  }
  const affine = readAffine(v.affineRAS);
  if (!affine) {
    return 'invalid';
  }
  return { shape: [shape[0], shape[1], shape[2]], affineRAS: affine };
}

function readLabels(v: unknown, datatype: LabelmapDatatype): RsAnatomyLabel[] | string {
  if (!Array.isArray(v)) {
    return 'its labels are not a list';
  }
  const most = datatype === 'uint8' ? 255 : 65535;
  const seen = new Set<number>();
  const labels: RsAnatomyLabel[] = [];
  for (const raw of v) {
    if (!isObject(raw)) {
      return 'a label is not an object';
    }
    const value = raw.value;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > most) {
      return `a label's value is not 1 to ${most}`;
    }
    if (seen.has(value)) {
      return 'two labels share a value';
    }
    seen.add(value);
    const concept = typeof raw.concept === 'string' ? raw.concept : null;
    const rawClass = typeof raw.rawClass === 'string' ? raw.rawClass : null;
    const given = typeof raw.name === 'string' ? raw.name.trim().slice(0, 200) : '';
    const name = given || phraseOf(concept) || phraseOf(rawClass) || `label ${value}`;
    if (!isCount(raw.voxels)) {
      return "a label's voxel count is not a count";
    }
    const measurementEligible = raw.measurementEligible === true;
    const volumeMl =
      measurementEligible &&
      typeof raw.volumeMl === 'number' &&
      Number.isFinite(raw.volumeMl) &&
      raw.volumeMl >= 0
        ? raw.volumeMl
        : null;
    labels.push({
      value,
      name,
      phraseGiven: Boolean(given),
      concept,
      rawClass,
      voxels: raw.voxels,
      measurementEligible,
      volumeMl,
      volumeLowerBound: volumeMl !== null && raw.volumeLowerBound === true,
      slices: isCount(raw.slices) && raw.slices > 0 ? raw.slices : null,
      indexBox: readIndexBox(raw.indexBox),
      components: isCount(raw.components) && raw.components > 0 ? raw.components : null,
      touchesVolumeEdge: Array.isArray(raw.touchesVolumeEdge)
        ? EDGES.filter(e => (raw.touchesVolumeEdge as unknown[]).includes(e))
        : [],
      checks: readChecks(raw.checks),
      attenuation: measurementEligible ? readAttenuation(raw.attenuation) : null,
      radiomics: measurementEligible ? readRadiomics(raw.radiomics) : null,
      surface: readSurfaceIndex(raw.surface),
    });
  }
  return labels;
}

function readLabelmap(v: unknown): RsAnatomyLabelmap | string {
  if (!isObject(v)) {
    return 'a labelmap is not an object';
  }
  const task = typeof v.task === 'string' ? v.task : '';
  if (!TASK.test(task)) {
    return 'a labelmap names no task';
  }
  const file = typeof v.file === 'string' ? v.file : '';
  const m = LABELMAP_FILE.exec(file);
  if (!m) {
    return `the ${task} labelmap's file is not anatomy/<n>.<task>.labels.nii.gz`;
  }
  const sha256 = typeof v.sha256 === 'string' ? v.sha256.toLowerCase() : '';
  if (!SHA256.test(sha256)) {
    return `the ${task} labelmap has no sha256`;
  }
  const datatype = v.datatype;
  if (datatype !== 'uint8' && datatype !== 'uint16') {
    return `the ${task} labelmap's datatype is not uint8 or uint16`;
  }
  const labels = readLabels(v.labels, datatype);
  if (typeof labels === 'string') {
    return `the ${task} labelmap: ${labels}`;
  }
  const surfaces = readSurfaces(v.surfaces);
  // Its surfaces are its own: the same <n>.<task> as its labelmap's file.
  const surfacesInvalid =
    typeof surfaces === 'string'
      ? surfaces
      : surfaces && surfaces.basename.split('.surfaces.')[0] !== m[1].split('.labels.')[0]
        ? 'its surfaces file is named for another labelmap'
        : null;
  return {
    task,
    file,
    basename: m[1],
    sha256,
    datatype,
    labels,
    surfaces: surfacesInvalid || typeof surfaces === 'string' ? null : surfaces,
    surfacesWithheld:
      typeof v.surfacesWithheld === 'string' && v.surfacesWithheld.trim()
        ? v.surfacesWithheld.trim().slice(0, 300)
        : null,
    surfacesInvalid,
  };
}

/** How many unnamed proposals: a count, or the length of a list, or the sum of a map's counts. */
function readUnnamed(v: unknown): number {
  if (isCount(v)) {
    return v;
  }
  if (Array.isArray(v)) {
    return v.length;
  }
  if (isObject(v)) {
    return Object.values(v).reduce<number>((n, x) => n + (isCount(x) ? x : 0), 0);
  }
  return 0;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const finiteOrNull = (v: unknown): number | null => (finite(v) ? v : null);
const textOrNull = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null;

function readVec3(v: unknown): Vec3 | null {
  return Array.isArray(v) && v.length === 3 && v.every(finite) ? [v[0], v[1], v[2]] : null;
}

/**
 * The skull's plane from a series' frame (D-288), or null: no frame or
 * midline, another source (the spine's trace), or a malformed entry (an
 * available plane without a point and a normal of length). Never throws.
 */
export function readSkullMidline(frame: unknown): RsSkullMidline | null {
  const m = isObject(frame) ? frame.midline : undefined;
  if (!isObject(m) || m.source !== 'skull' || typeof m.available !== 'boolean') {
    return null;
  }
  const check =
    isObject(m.check) && typeof m.check.status === 'string' && m.check.status.trim()
      ? { status: m.check.status.trim(), reason: textOrNull(m.check.reason) }
      : null;
  const quality = {
    symmetry: finiteOrNull(m.symmetry),
    imagedFraction: finiteOrNull(m.imaged_fraction),
    skullMl: finiteOrNull(m.skull_ml),
    check,
  };
  if (!m.available) {
    return {
      available: false,
      point: null,
      normal: null,
      reason: textOrNull(m.reason) ?? 'no reason given',
      ...quality,
    };
  }
  const point = readVec3(m.point);
  const raw = readVec3(m.normal);
  const length = raw ? Math.hypot(raw[0], raw[1], raw[2]) : 0;
  if (!point || !raw || length < 1e-6) {
    return null;
  }
  const normal: Vec3 = [raw[0] / length, raw[1] / length, raw[2] / length];
  return { available: true, point, normal, reason: null, ...quality };
}

function readSeries(v: unknown): RsAnatomySeries | null {
  if (!isObject(v)) {
    return null;
  }
  const seriesUID = typeof v.seriesUID === 'string' ? v.seriesUID.trim() : '';
  const base: RsAnatomySeries = {
    seriesKey: typeof v.seriesKey === 'string' ? v.seriesKey : '',
    seriesUID,
    frameOfReferenceUID:
      typeof v.frameOfReferenceUID === 'string' && UID.test(v.frameOfReferenceUID)
        ? v.frameOfReferenceUID
        : null,
    midline: readSkullMidline(v.frame),
    grid: null,
    labelmaps: [],
    withheld:
      typeof v.labelmapsWithheld === 'string' && v.labelmapsWithheld.trim()
        ? v.labelmapsWithheld.trim()
        : null,
    unnamed: readUnnamed(v.unnamed),
    invalid: null,
  };
  if (!UID.test(seriesUID)) {
    return { ...base, invalid: 'it names no series' };
  }
  const grid = readGrid(v.grid);
  if (grid === 'invalid') {
    return { ...base, invalid: 'its grid is not a shape and an invertible affine' };
  }
  base.grid = grid;
  const raw = v.labelmaps;
  if (raw === undefined || raw === null) {
    return base;
  }
  if (!Array.isArray(raw)) {
    return { ...base, invalid: 'its labelmaps are not a list' };
  }
  const labelmaps: RsAnatomyLabelmap[] = [];
  const tasks = new Set<string>();
  for (const item of raw) {
    const lm = readLabelmap(item);
    if (typeof lm === 'string') {
      return { ...base, invalid: lm };
    }
    if (tasks.has(lm.task)) {
      return { ...base, invalid: `two labelmaps are both ${lm.task}` };
    }
    tasks.add(lm.task);
    labelmaps.push(lm);
  }
  if (labelmaps.length && !grid) {
    return { ...base, invalid: 'it has labelmaps but no grid' };
  }
  return { ...base, labelmaps };
}

/**
 * The anatomy document, checked against the contract's rules for a consumer
 * (this major, this viewer's mode, the artifact) and read into the pane's
 * shape. Throws RsRefused when the document itself is refused.
 */
export function readAnatomy(doc: unknown, mode: RsMode): RsAnatomy {
  const env = checkDocument<RsEnvelope & { series?: unknown }>(doc, ANATOMY_ARTIFACT, mode);
  const list = Array.isArray(env.series) ? env.series : [];
  const series: RsAnatomySeries[] = [];
  for (const item of list) {
    const s = readSeries(item);
    if (s) {
      series.push(s);
    }
  }
  return {
    contractVersion: env.contractVersion,
    artifact: env.artifact,
    snapshotId: env.snapshotId ?? null,
    studyUID: env.studyUID ?? null,
    bundleHash: env.bundleHash,
    mode: env.mode,
    series,
  };
}
