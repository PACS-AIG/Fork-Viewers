/**
 * RS-36: the anatomy layers' state, outside React (the pane's Anatomy tab
 * renders it through `subscribe` / `getSnapshot`, and the viewport overlay
 * draws from `renderSetFor`).
 *
 *   - `enter(study)` reads the study's anatomy artifact. A study without one
 *     (404) has no Anatomy tab; a refused or failed read says why there.
 *   - Each series' labelmaps are then read one at a time, the shown tasks
 *     first: the file's sha256 against the document's, the NIfTI header's
 *     shape, voxel type and affine against the series' grid (to 0.001 mm, as
 *     the reading system checks them), and each label's voxel count against
 *     the document's. A labelmap that fails any check is refused with the
 *     reason and draws nothing.
 *   - The layer settings: on or off, opacity, fill or outline (the reader's
 *     own, kept in this browser); each task and each structure shown or
 *     hidden (per study). Body cavities start hidden: they contain the organs.
 *   - A labelmap's display surfaces (1.17) are read only when the pane's 3D
 *     view opens for its series, one file at a time, each checked as a
 *     labelmap is (its sha256, then its size, points and triangles:
 *     anatomySurfaces). They follow the same colours and toggles.
 *   - Selecting a structure shows it and asks the navigator (the overlay) to
 *     bring its largest slice into a viewport, aiming at a point inside it.
 *     While it is selected (or pointed at in the table) it is drawn in the
 *     spotlight: every other label at a quarter of its strength, and its name
 *     on the images (the overlay). Selecting it again clears it.
 *   - A structure's volume is shown only when its mapping is measurement
 *     eligible (FINAL_SPEC §2.3): the document's (contract 1.13) when it gives
 *     one, else its voxels x |det(affine)|; "at least" when the document says
 *     it is a lower bound. Its slice extent and its concept record's checks
 *     (1.13) come with it when the document has them.
 *
 * Shown by default, every task but the body cavities, with all its
 * structures coloured: WeiWei's interim decision for Roy (24 Nov 2026, through
 * the run session: the pane is to show "what we can do by our software, more
 * on the visual side"). It departs from FINAL_SPEC §2.16, which has a layer
 * control "with only the owning structure coloured by default".
 *
 * Nothing here names the study by UID: the harness state uses references.
 */
import { RsRefused } from '../rsContract';
import { RsHttpError } from '../rsClient';
import { isVertebra, labelColor, spinalLevel, vertebraColor, type Rgb } from './anatomyColors';
import {
  phraseOf,
  WHOLE_MASK_MEDIAN,
  type RsAnatomy,
  type RsAnatomyGrid,
  type RsAnatomyLabel,
  type RsAnatomyLabelmap,
  type RsAnatomySeries,
  type RsSkullMidline,
} from './anatomyContract';
import {
  affineDifference,
  applyPoint,
  indexFromLps,
  lpsFromIndex,
  voxelVolumeMm3,
  type GridFit,
  type Mat4,
  type Vec3,
} from './anatomyGeometry';
import { buildLayer, type AnatomyLayerData, type Yielder } from './anatomyLayer';
import { labelsAt, packColor, type RenderLayer } from './anatomyRender';
import { isGzip, NiftiError, parseNifti, unpackNifti, type Gunzip } from './nifti';
import { decodeSurfaces, type SurfaceMesh, type SurfaceStatus } from './anatomySurfaces';
import { familyTitle, finiteCount, RADIOMICS_FAMILIES, studyFileRef } from './radiomicsView';

export type AnatomyPhase = 'idle' | 'loading' | 'ready' | 'none' | 'refused' | 'failed';
export type AnatomyStyle = 'fill' | 'outline';

export interface AnatomySettings {
  enabled: boolean;
  /** 0.1 .. 1 */
  opacity: number;
  style: AnatomyStyle;
  /** The skull's midline plane on a head series' views (where the document has one). */
  midline: boolean;
  /** The 3D view's vascular look: vessels solid and glossy, bones solid, the rest see-through. */
  vessels3d: boolean;
  /** The 3D view on a light background (a printed atlas's), else the viewer's dark one. */
  light3d: boolean;
}

export const DEFAULT_SETTINGS: AnatomySettings = {
  enabled: true,
  opacity: 0.35,
  style: 'fill',
  midline: true,
  vessels3d: false,
  light3d: false,
};
/** The other labels' strength while one structure is in the spotlight. */
export const SPOTLIGHT_DIM = 0.25;
/** The reading system checks a labelmap's affine to this (mm); so does the viewer. */
export const AFFINE_TOLERANCE_MM = 1e-3;

export interface AnatomyStructure {
  /** `<series>/<task>/<value>` */
  key: string;
  series: number;
  task: string;
  value: number;
  /** The document's display phrase. */
  name: string;
  rawClass: string | null;
  color: Rgb;
  visible: boolean;
  /** The document's voxel count. */
  voxels: number;
  /**
   * Whether its mapping allows a measurement (§2.3). Without it the structure is
   * drawn and named only: no volume, attenuation or research features (invariant 8).
   */
  eligible: boolean;
  /** Only for a measurement-eligible structure (§2.3); null otherwise. */
  volume: AnatomyVolume | null;
  /** How many slices it spans (null until known), and whether it runs past the scan's first or last slice. */
  extent: { slices: number; atLeast: boolean; mm: number } | null;
  /** 1.13: how many connected parts it has. */
  components: number | null;
  /** 1.13: what its concept record's checks found wrong, each a sentence for display. */
  warnings: string[];
  /** 1.13: its volume lies outside the record's band. */
  outOfBand: boolean;
  /** 1.14: its whole-mask median and interquartile range (HU), for a measurement-eligible structure the run measured. */
  attenuation: AnatomyAttenuation | null;
  /** 1.15: its research features (radiomics), grouped by class: never a finding or a measurement. */
  radiomics: AnatomyRadiomics | null;
  /** Its centroid's height (patient superior, mm), once its labelmap is read. */
  superior: number | null;
  /** Its first and last slice (index), once its labelmap is read. */
  slices: [number, number] | null;
}

export interface AnatomyRadiomics {
  featureSet: string;
  engine: string | null;
  /** computed, disabled or not_computed. */
  state: string;
  reason: string;
  /** By class, in pyradiomics' usual order; each feature as pyradiomics names it, with its value or null. */
  groups: Array<{ cls: string; title: string; features: Array<[string, number | null]> }>;
  /** How many of its features have a finite value (the row's chip). */
  finite: number;
}

/** A label's research features, grouped by class (a class the tab does not know comes last, by name). */
export function radiomicsOf(label: RsAnatomyLabel): AnatomyRadiomics | null {
  const r = label.radiomics;
  if (!r) {
    return null;
  }
  const byClass = new Map<string, Array<[string, number | null]>>();
  for (const [key, value] of Object.entries(r.features)) {
    const cut = key.indexOf('_');
    const cls = key.slice(0, cut);
    if (!byClass.has(cls)) {
      byClass.set(cls, []);
    }
    byClass.get(cls)!.push([key.slice(cut + 1), value]);
  }
  const known = RADIOMICS_FAMILIES.map(([cls]) => cls);
  const order = [
    ...known.filter(cls => byClass.has(cls)),
    ...[...byClass.keys()].filter(cls => !known.includes(cls)).sort(),
  ];
  const groups = order.map(cls => ({
    cls,
    title: familyTitle(cls),
    features: byClass.get(cls)!,
  }));
  return {
    featureSet: r.featureSet,
    engine: r.engine,
    state: r.state,
    reason: r.reason,
    groups,
    finite: finiteCount(groups),
  };
}

export interface AnatomyAttenuation {
  median: number | null;
  iqr: number | null;
  supported: boolean;
  reasons: string[];
}

/** A label's attenuation for the tab's whole-mask column; another statistic is never shown there (invariant 9). */
export function attenuationOf(label: RsAnatomyLabel): AnatomyAttenuation | null {
  const a = label.attenuation;
  if (!a || a.statistic !== WHOLE_MASK_MEDIAN) {
    return null;
  }
  return { median: a.medianHU, iqr: a.iqrHU, supported: a.supported, reasons: a.reasons };
}

export interface AnatomyVolume {
  ml: number;
  /** Only a lower bound: the structure reaches the scanned volume's edge. */
  atLeast: boolean;
  /** The document's (1.13), or the viewer's voxels x |det(affine)|. */
  from: 'document' | 'voxels';
}

/** The checks a degraded mask can fail (the reading system's degradedBy ids), in words. */
const DEGRADED_BY: Record<string, string> = {
  volume_outside_band: 'its volume lies outside the expected band',
  component_count_not_expected: 'its number of parts is not the expected one',
  geometry_qc_failed: 'its geometry check failed',
};

const capitalized = (t: string): string => (t ? t[0].toUpperCase() + t.slice(1) : t);
const sentence = (t: string): string => (/[.!?]$/.test(t) ? t : `${t}.`);

/**
 * What a label's checks say is wrong (1.13), each a sentence for display: a
 * degraded mask with the checks it failed, and each relation found
 * inconsistent ("Adjacency: none of ... lies within 30 mm."). Consistent and
 * unevaluable relations are not shown.
 */
export function warningsOf(label: RsAnatomyLabel): string[] {
  const c = label.checks;
  if (!c) {
    return [];
  }
  const out: string[] = [];
  if (c.degraded) {
    const why = c.degradedBy.map(id => DEGRADED_BY[id] ?? phraseOf(id)).filter(Boolean);
    out.push(why.length ? `Degraded: ${why.join('; ')}.` : 'Degraded.');
  }
  for (const r of c.relations) {
    if (r.status === 'inconsistent') {
      const kind = capitalized(phraseOf(r.kind) || r.kind);
      out.push(
        sentence(r.reason ? `${kind}: ${r.reason}` : `${kind}: inconsistent with its record`)
      );
    }
  }
  return out;
}

/** A label's volume, when its mapping is measurement eligible. */
export function volumeOf(label: RsAnatomyLabel, voxelMm3: number): AnatomyVolume | null {
  if (!label.measurementEligible) {
    return null;
  }
  if (label.volumeMl !== null) {
    return { ml: label.volumeMl, atLeast: label.volumeLowerBound, from: 'document' };
  }
  return voxelMm3 > 0
    ? { ml: (label.voxels * voxelMm3) / 1000, atLeast: false, from: 'voxels' }
    : null;
}

/** A label's slice extent from the document (1.13), or null until the labelmap gives it. */
export function documentExtent(label: RsAnatomyLabel, sliceMm: number): AnatomyStructure['extent'] {
  const slices =
    label.slices ?? (label.indexBox ? label.indexBox[1][0] - label.indexBox[0][0] : null);
  if (!slices) {
    return null;
  }
  const atLeast = label.touchesVolumeEdge.some(e => e === 'first_slice' || e === 'last_slice');
  return { slices, atLeast, mm: slices * sliceMm };
}

export interface AnatomyTask {
  series: number;
  task: string;
  title: string;
  visible: boolean;
  status: 'waiting' | 'loading' | 'ready' | 'refused';
  reason: string | null;
  /** Structure keys: the document's order, then head to feet once read. */
  structures: string[];
  /** 1.17: its display surfaces for the 3D view, and how many structures and triangles they hold once read. */
  surfaces: { status: SurfaceStatus; reason: string | null; structures: number; triangles: number };
}

/** One structure's surface, for the 3D view. */
export interface AnatomySurfaceEntry {
  key: string;
  task: string;
  value: number;
  points: Float32Array;
  triangles: Uint32Array;
}

export interface AnatomySeriesView {
  index: number;
  /** "114 slices, 0.68 × 0.68 × 5 mm" (no UID). */
  description: string;
  withheld: string | null;
  unnamed: number;
  invalid: string | null;
  tasks: AnatomyTask[];
  /** How many other series of its acquisition carry its labelmap, resampled (the overlay counts them). */
  related: number;
  /** Its labelmap's slice spacing, mm, and whether its slices follow one another along the body. */
  sliceMm: number;
  alongBody: boolean;
  /** The skull's midline plane its frame carries (drawn when available), or null. */
  midline: RsSkullMidline | null;
}

export interface AnatomySnapshot {
  phase: AnatomyPhase;
  reason: string | null;
  series: AnatomySeriesView[];
  structures: Record<string, AnatomyStructure>;
  settings: AnatomySettings;
  selected: string | null;
  hovered: string | null;
  /** Things the reader should know (a refused file, a series not drawn). */
  notes: string[];
  /** Bumps whenever what is drawn changes. */
  revision: number;
}

/** What the overlay draws for one series. */
export interface AnatomyRenderSet {
  series: number;
  indexFromLps: Mat4;
  shape: [number, number, number];
  /** Visible layers, bottom first, and each one's task. */
  layers: RenderLayer[];
  tasks: string[];
  fillAlpha: number;
  edgeAlpha: number;
  highlight: { layer: number; value: number } | null;
  /** Every other label's strength while a structure is highlighted (SPOTLIGHT_DIM), else 1. */
  dim: number;
  /** The highlighted structure, for its name on the images. */
  focus: { key: string; name: string; color: Rgb } | null;
  revision: number;
}

/** A skull plane to draw on the views of its series and its frame of reference: for the overlay. */
export interface AnatomySkullPlane {
  series: number;
  /** A point on the plane and its unit normal (to the patient's left), LPS mm. */
  point: Vec3;
  normal: Vec3;
  /** Its series' grid, LPS to (column, row, slice) indices, and its shape (slices, rows, columns): the image a volume view clips the line to. */
  indexFromLps: Mat4 | null;
  shape: [number, number, number] | null;
}

/**
 * A number's measured line, from the study's evidence view (contract 1.11's
 * canonical line, D-293): drawn on the views of its series or its frame of
 * reference where it was measured, labelled ("2 mm R"). Keyed by its entry.
 */
export interface AnatomyLine {
  key: string;
  label: string;
  /** Its two ends, LPS mm. */
  ends: [Vec3, Vec3];
  seriesUID: string;
  frameOfReferenceUID: string;
  /** The instance both ends lie on, or null when the line crosses slices. */
  sopInstanceUID: string | null;
}

/** A navigator target's key for a measured line (its entry after it), apart from the structures'. */
export const LINE_TARGET = 'line:';

/** Where a selected structure is, or a measured line: for the navigator. */
export interface AnatomyTarget {
  key: string;
  seriesUID: string;
  /**
   * A point inside it on its largest slice (its largest piece's deepest
   * pixel there), in the viewer's world (LPS mm); a line's midpoint.
   */
  point: Vec3;
  /** A line's: its frame of reference (another series of it may show it) and its instance, when it has one. */
  frameOfReferenceUID?: string | null;
  instance?: string | null;
}

export interface AnatomyClient {
  anatomy(study: string): Promise<RsAnatomy>;
  anatomyFile(study: string, basename: string): Promise<Uint8Array>;
}

export interface AnatomyStoreDeps {
  client: AnatomyClient;
  /** SHA-256 as lowercase hex, or null where the page has no WebCrypto. */
  digest: ((bytes: Uint8Array) => Promise<string>) | null;
  gunzip: Gunzip | null;
  yieldNow?: Yielder;
  /** The reader's layer settings, kept in this browser. */
  storage?: { get(): string | null; set(value: string): void } | null;
  studyRef: (uid: string) => string;
}

export interface AnatomyStore {
  enter(study: string | null): void;
  leave(): void;
  getSnapshot(): AnatomySnapshot;
  subscribe(listener: () => void): () => void;
  setEnabled(enabled: boolean): void;
  setOpacity(opacity: number): void;
  setStyle(style: AnatomyStyle): void;
  /** The skull's midline on the views, on or off (kept with the other layer settings). */
  setMidline(on: boolean): void;
  /** The 3D view's vascular look, on or off (kept with the other layer settings). */
  setVessels3d(on: boolean): void;
  /** The 3D view's light background, on or off (kept with the other layer settings). */
  setLight3d(on: boolean): void;
  setTaskVisible(series: number, task: string, visible: boolean): void;
  setStructureVisible(key: string, visible: boolean): void;
  /**
   * Select a structure (null clears; the selected one again clears it too,
   * and what the pointer shows in the table with it): shows it and asks the
   * navigator to bring it into view.
   */
  select(key: string | null): void;
  /**
   * The overlay's, for a click on a structure in a view: selects it as `select`
   * does, but the views stay where they are (the reader is looking at it). The
   * selected one again changes nothing.
   */
  pick(key: string): void;
  /** The structure the reader points at in the table (null: none). */
  hover(key: string | null): void;
  /** The study's name for a file (the CT side's study ref, never the UID); null before a study. */
  studyFileRef(): Promise<string | null>;
  /** The overlay's: brings a target into a viewport; answers whether it could. */
  setNavigator(navigate: ((target: AnatomyTarget) => boolean) | null): void;
  /** The series index for a series UID, when it has drawable layers. */
  seriesOf(seriesUID: string): number | null;
  renderSetFor(seriesUID: string): AnatomyRenderSet | null;
  /**
   * The skull plane to draw on a view of this series: its own, else one of a
   * series with this frame of reference (invariant 21: the plane's frame
   * first); null while the midline is off or there is none.
   */
  skullPlaneFor(seriesUID: string, frameOfReferenceUID: string | null): AnatomySkullPlane | null;
  /** The study's measured lines (the session's, from the evidence view): replaces the last set. */
  setMeasuredLines(lines: AnatomyLine[]): void;
  /** The measured lines to draw on a view of this series: its own, and those of its frame of reference. */
  measuredLinesFor(seriesUID: string, frameOfReferenceUID: string | null): AnatomyLine[];
  /**
   * Bring an entry's measured line into view (its instance on a stack, its
   * midpoint on a volume), with the landing ring; opens nothing. Answers
   * whether it has a line and a navigator took it.
   */
  showMeasuredLine(key: string): boolean;
  /** The structures under a world point (LPS mm) of a series, topmost first. */
  structuresAt(seriesUID: string, world: Vec3): AnatomyStructure[];
  /** The overlay's verdict on a series' images against its grid. */
  reportFit(seriesUID: string, fit: GridFit): void;
  /** The series UIDs with drawable layers. */
  anatomySeries(): string[];
  /** The overlay's count of the other series of a labelmap series' acquisition (anatomyRelated). */
  reportRelated(seriesUID: string, related: number): void;
  /** Read a series' display surfaces (1.17), unless read or being read: for the 3D view. */
  openSurfaces(series: number): void;
  /** A series' surfaces read so far, structure by structure. */
  surfacesFor(series: number): AnatomySurfaceEntry[];
  /**
   * A series' UID and its labelmaps' grid (contract 1.10), for the 3D view's
   * volume (D-386); null when the document gives it none.
   */
  seriesGrid(series: number): { seriesUID: string; grid: RsAnatomyGrid } | null;
  harnessState(): Record<string, unknown>;
}

const TASK_TITLES: Array<[RegExp, string]> = [
  [/^total$/, 'Organs and structures'],
  [/vertebra/, 'Vertebrae'],
  [/cavit/, 'Body cavities'],
  [/^body$/, 'Body'],
];

export function taskTitle(task: string): string {
  for (const [pattern, title] of TASK_TITLES) {
    if (pattern.test(task)) {
      return title;
    }
  }
  const words = task.replace(/_/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : task;
}

/** A structure's display phrase as the pane and the hover show it (its first letter capital). */
export const displayName = (name: string): string =>
  name ? name[0].toUpperCase() + name.slice(1) : name;

/**
 * Tasks that contain others (the body's cavities) start hidden and sit at the
 * bottom. Not a head's glands and cavities (WeiWei, 26 Nov 2026): specific
 * structures, drawn and listed like any others.
 */
export const isContainerTask = (task: string): boolean =>
  /^(trunk_cavities|body_cavities|body)$/.test(task);

export function readSettings(raw: string | null | undefined): AnatomySettings {
  try {
    const v = raw ? (JSON.parse(raw) as Partial<AnatomySettings>) : null;
    if (!v || typeof v !== 'object') {
      return { ...DEFAULT_SETTINGS };
    }
    return {
      enabled: typeof v.enabled === 'boolean' ? v.enabled : DEFAULT_SETTINGS.enabled,
      opacity:
        typeof v.opacity === 'number' && Number.isFinite(v.opacity)
          ? clampOpacity(v.opacity)
          : DEFAULT_SETTINGS.opacity,
      style: v.style === 'outline' || v.style === 'fill' ? v.style : DEFAULT_SETTINGS.style,
      midline: typeof v.midline === 'boolean' ? v.midline : DEFAULT_SETTINGS.midline,
      vessels3d: typeof v.vessels3d === 'boolean' ? v.vessels3d : DEFAULT_SETTINGS.vessels3d,
      light3d: typeof v.light3d === 'boolean' ? v.light3d : DEFAULT_SETTINGS.light3d,
    };
  } catch (_) {
    return { ...DEFAULT_SETTINGS };
  }
}

export const clampOpacity = (x: number): number =>
  Math.max(0.1, Math.min(1, Math.round(x * 100) / 100));

/** The alphas a style and opacity draw with. */
export function alphasFor(settings: AnatomySettings): { fill: number; edge: number } {
  return settings.style === 'outline'
    ? { fill: 0, edge: Math.min(1, 0.45 + settings.opacity) }
    : { fill: settings.opacity, edge: Math.min(1, settings.opacity + 0.35) };
}

const hex = (bytes: ArrayBuffer): string =>
  [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');

/** SHA-256 through WebCrypto, or null where the page has none (not a secure context). */
export function webDigest(
  win: { crypto?: Crypto } | undefined
): ((b: Uint8Array) => Promise<string>) | null {
  const subtle = win?.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function') {
    return null;
  }
  return async bytes => hex(await subtle.digest('SHA-256', bytes));
}

export const formatMm = (n: number): string =>
  Math.abs(n - Math.round(n)) < 0.005 ? String(Math.round(n)) : n.toFixed(2).replace(/0$/, '');

/** The distance between two slices of a grid (its affine's slice column), mm. */
export const sliceSpacingOf = (a: Mat4): number => Math.hypot(a[0][2], a[1][2], a[2][2]);

/** Whether a grid's slices follow one another along the body (its slice column mostly head to feet). */
export const alongBodyOf = (a: Mat4): boolean => {
  const len = sliceSpacingOf(a);
  return len > 0 && Math.abs(a[2][2]) / len > 0.9;
};

function seriesDescription(s: RsAnatomySeries): string {
  if (!s.grid) {
    return 'no grid';
  }
  const a = s.grid.affineRAS;
  const len = (c: number) => Math.hypot(a[0][c], a[1][c], a[2][c]);
  return `${s.grid.shape[0]} slices, ${formatMm(len(0))} × ${formatMm(len(1))} × ${formatMm(len(2))} mm`;
}

interface LoadedLayer {
  data: AnatomyLayerData;
  colors: Uint32Array;
}

const INITIAL: AnatomySnapshot = {
  phase: 'idle',
  reason: null,
  series: [],
  structures: {},
  settings: { ...DEFAULT_SETTINGS },
  selected: null,
  hovered: null,
  notes: [],
  revision: 0,
};

export function createAnatomyStore(deps: AnatomyStoreDeps): AnatomyStore {
  const listeners = new Set<() => void>();
  let state: AnatomySnapshot = { ...INITIAL, settings: readSettings(deps.storage?.get()) };
  let study: string | null = null;
  let doc: RsAnatomy | null = null;
  let generation = 0;
  let navigate: ((target: AnatomyTarget) => boolean) | null = null;
  // The study's measured lines (the evidence view's, set by the session): not the anatomy
  // document's, so they outlive its reads and are drawn on a study without anatomy too.
  let lines: AnatomyLine[] = [];
  let linesKey = '';
  // `<series>/<task>` -> the loaded layer.
  const loaded = new Map<string, LoadedLayer>();
  const fits = new Map<string, GridFit>();
  // `<series UID>` -> how many other series of its acquisition the overlay found.
  const relatedCounts = new Map<string, number>();
  const counts = {
    reads: 0,
    files: 0,
    refusedFiles: 0,
    selections: 0,
    picks: 0,
    jumps: 0,
    jumpMisses: 0,
    surfaceFiles: 0,
    refusedSurfaces: 0,
    lineJumps: 0,
    lineMisses: 0,
  };
  // `<series>/<task>` -> its surfaces once read; the series whose surfaces are being read.
  const surfaceMeshes = new Map<string, SurfaceMesh[]>();
  const surfacesReading = new Set<number>();
  let renderCache: { revision: number; sets: Map<number, AnatomyRenderSet> } = {
    revision: -1,
    sets: new Map(),
  };

  const emit = () => listeners.forEach(l => l());
  const set = (patch: Partial<AnatomySnapshot>, drawn = true) => {
    state = { ...state, ...patch, revision: drawn ? state.revision + 1 : state.revision };
    emit();
  };

  const saveSettings = (settings: AnatomySettings) => {
    try {
      deps.storage?.set(JSON.stringify(settings));
    } catch (_) {
      /* a private window: the settings last as long as the page */
    }
  };

  const keyOf = (series: number, task: string, value: number) => `${series}/${task}/${value}`;
  const taskKey = (series: number, task: string) => `${series}/${task}`;

  function colorsFor(
    series: number,
    lm: RsAnatomyLabelmap,
    structures: Record<string, AnatomyStructure>
  ): Uint32Array {
    const colors = new Uint32Array(lm.datatype === 'uint8' ? 256 : 65536);
    for (const label of lm.labels) {
      const s = structures[keyOf(series, lm.task, label.value)];
      if (s?.visible) {
        colors[label.value] = packColor(s.color);
      }
    }
    return colors;
  }

  function refreshColors(
    series: number,
    task: string,
    structures: Record<string, AnatomyStructure>
  ) {
    const lm = doc?.series[series]?.labelmaps.find(l => l.task === task);
    const layer = loaded.get(taskKey(series, task));
    if (lm && layer) {
      layer.colors = colorsFor(series, lm, structures);
    }
  }

  function updateTask(
    series: number,
    task: string,
    patch: Partial<AnatomyTask>
  ): AnatomySeriesView[] {
    return state.series.map(s =>
      s.index !== series
        ? s
        : { ...s, tasks: s.tasks.map(t => (t.task === task ? { ...t, ...patch } : t)) }
    );
  }

  function addNote(note: string): string[] {
    return state.notes.includes(note) ? state.notes : [...state.notes, note];
  }

  /**
   * The series views with one series' count of other series carrying its
   * labelmap: none once its own images were found off its grid.
   */
  function withRelated(seriesUID: string): AnatomySeriesView[] {
    const index = doc ? doc.series.findIndex(s => s.seriesUID === seriesUID) : -1;
    const related = fits.get(seriesUID)?.fits === false ? 0 : (relatedCounts.get(seriesUID) ?? 0);
    return state.series.map(s =>
      s.index === index && s.related !== related ? { ...s, related } : s
    );
  }

  async function loadLabelmap(
    gen: number,
    uid: string,
    sIndex: number,
    s: RsAnatomySeries,
    lm: RsAnatomyLabelmap
  ) {
    const title = taskTitle(lm.task);
    const refuse = (why: string) => {
      counts.refusedFiles++;
      if (gen !== generation) {
        return;
      }
      set({
        series: updateTask(sIndex, lm.task, { status: 'refused', reason: why }),
        notes: addNote(`${title}: ${why}; not drawn.`),
      });
    };
    set({ series: updateTask(sIndex, lm.task, { status: 'loading' }) }, false);
    let bytes: Uint8Array;
    try {
      bytes = await deps.client.anatomyFile(uid, lm.basename);
      counts.files++;
    } catch (e) {
      return refuse(
        e instanceof RsHttpError
          ? `the labelmap could not be read (HTTP ${e.status})`
          : 'the labelmap could not be read'
      );
    }
    if (gen !== generation) {
      return;
    }
    if (deps.digest) {
      let sum: string;
      try {
        sum = await deps.digest(bytes);
      } catch (_) {
        return refuse('its checksum could not be computed');
      }
      if (sum !== lm.sha256) {
        return refuse('the file is not the one the document names (sha256)');
      }
    }
    const grid = s.grid;
    if (!grid) {
      return refuse('its series has no grid');
    }
    let volume;
    try {
      volume = parseNifti(await unpackNifti(bytes, deps.gunzip));
    } catch (e) {
      return refuse(e instanceof NiftiError ? e.message : 'the labelmap is not NIfTI-1');
    }
    const [slices, rows, columns] = grid.shape;
    if (volume.dims[0] !== columns || volume.dims[1] !== rows || volume.dims[2] !== slices) {
      return refuse("its size is not the series' grid");
    }
    if (volume.datatype !== lm.datatype) {
      return refuse(`its voxels are ${volume.datatype}, the document says ${lm.datatype}`);
    }
    if (!volume.sform) {
      return refuse('its header has no sform');
    }
    if (affineDifference(volume.sform, grid.affineRAS) > AFFINE_TOLERANCE_MM) {
      return refuse("its header's affine is not the series' grid");
    }
    let qformNote: string | null = null;
    if (volume.qform && affineDifference(volume.qform, grid.affineRAS) > AFFINE_TOLERANCE_MM) {
      qformNote = `${title}: the header's qform differs from its sform; drawn by the sform, as NIfTI prefers.`;
    }
    const data = await buildLayer(
      volume,
      lm.labels.map(l => l.value),
      deps.yieldNow
    );
    if (gen !== generation) {
      return;
    }
    const wrong = lm.labels.filter(l => (data.stats.get(l.value)?.voxels ?? 0) !== l.voxels);
    if (wrong.length) {
      return refuse(`${wrong.length} of its labels do not hold the voxels the document counts`);
    }
    const toWorld = lpsFromIndex(grid.affineRAS);
    const sliceMm = sliceSpacingOf(grid.affineRAS);
    const structures = { ...state.structures };
    for (const label of lm.labels) {
      const key = keyOf(sIndex, lm.task, label.value);
      const st = data.stats.get(label.value);
      if (structures[key] && st) {
        const slices = st.slices[1] - st.slices[0] + 1;
        structures[key] = {
          ...structures[key],
          superior: applyPoint(toWorld, st.centroid)[2],
          slices: st.slices,
          // The document's extent when it gives one (1.13), else the labelmap's own.
          extent: structures[key].extent ?? {
            slices,
            atLeast: st.slices[0] === 0 || st.slices[1] === grid.shape[0] - 1,
            mm: slices * sliceMm,
          },
        };
      }
    }
    const order = lm.labels
      .map(l => keyOf(sIndex, lm.task, l.value))
      .sort((a, b) => {
        const za = structures[a]?.superior ?? -Infinity;
        const zb = structures[b]?.superior ?? -Infinity;
        return zb - za || (structures[a]?.name ?? '').localeCompare(structures[b]?.name ?? '');
      });
    // A vertebra keeps the colour of its level down the spine (labelColor), so neighbours never share one, even
    // across tasks. One that names no level takes the next colour in its task's head-to-feet order instead.
    let rank = 0;
    for (const key of order) {
      const st = structures[key];
      if (st && isVertebra(st) && spinalLevel(st) === null) {
        structures[key] = { ...st, color: vertebraColor(rank++) };
      }
    }
    loaded.set(taskKey(sIndex, lm.task), { data, colors: colorsFor(sIndex, lm, structures) });
    let notes = state.notes;
    if (qformNote && !notes.includes(qformNote)) {
      notes = [...notes, qformNote];
    }
    if (data.stray > 0) {
      const strayNote = `${title}: ${data.stray} voxels hold a value the document does not name; not drawn.`;
      if (!notes.includes(strayNote)) {
        notes = [...notes, strayNote];
      }
    }
    set({
      structures,
      series: updateTask(sIndex, lm.task, { status: 'ready', reason: null, structures: order }),
      notes,
    });
  }

  /** One labelmap's surfaces: read, checked as a labelmap is, decoded; or refused with why. */
  async function loadSurfaces(gen: number, uid: string, sIndex: number, lm: RsAnatomyLabelmap) {
    const surfaces = lm.surfaces;
    if (!surfaces) {
      return;
    }
    const patch = (p: Partial<AnatomyTask['surfaces']>) => {
      const t = state.series[sIndex]?.tasks.find(x => x.task === lm.task);
      if (t) {
        set({ series: updateTask(sIndex, lm.task, { surfaces: { ...t.surfaces, ...p } }) }, false);
      }
    };
    const refuse = (why: string) => {
      counts.refusedSurfaces++;
      if (gen === generation) {
        patch({ status: 'refused', reason: why });
      }
    };
    patch({ status: 'loading', reason: null });
    let bytes: Uint8Array;
    try {
      bytes = await deps.client.anatomyFile(uid, surfaces.basename);
      counts.surfaceFiles++;
    } catch (e) {
      return refuse(
        e instanceof RsHttpError
          ? `the surfaces could not be read (HTTP ${e.status})`
          : 'the surfaces could not be read'
      );
    }
    if (gen !== generation) {
      return;
    }
    if (deps.digest) {
      let sum: string;
      try {
        sum = await deps.digest(bytes);
      } catch (_) {
        return refuse('their checksum could not be computed');
      }
      if (sum !== surfaces.sha256) {
        return refuse('the file is not the one the document names (sha256)');
      }
    }
    let raw = bytes;
    if (isGzip(bytes)) {
      if (!deps.gunzip) {
        return refuse('this browser cannot read gzip (no DecompressionStream)');
      }
      try {
        raw = await deps.gunzip(bytes);
      } catch (_) {
        return refuse('the surfaces are not a complete gzip file');
      }
    }
    if (gen !== generation) {
      return;
    }
    const meshes = decodeSurfaces(raw, surfaces, lm.labels);
    if (typeof meshes === 'string') {
      return refuse(meshes);
    }
    surfaceMeshes.set(taskKey(sIndex, lm.task), meshes);
    // The 3D view draws from the store: this tells it there is more.
    patch({
      status: 'ready',
      reason: null,
      structures: meshes.length,
      triangles: meshes.reduce((n, m) => n + m.triangles.length / 3, 0),
    });
  }

  async function readSurfacesOf(series: number) {
    const uid = study;
    const gen = generation;
    const view = state.series[series];
    const s = doc?.series[series];
    if (!uid || !view || !s || surfacesReading.has(series)) {
      return;
    }
    surfacesReading.add(series);
    try {
      // Shown tasks first, one file at a time.
      const waiting = [...view.tasks]
        .filter(t => t.surfaces.status === 'waiting')
        .sort((a, b) => Number(b.visible) - Number(a.visible));
      for (let n = 0; n < waiting.length; n++) {
        const lm = s.labelmaps.find(l => l.task === waiting[n].task);
        if (lm && gen === generation) {
          await loadSurfaces(gen, uid, series, lm);
        }
      }
    } finally {
      if (gen === generation) {
        surfacesReading.delete(series);
      }
    }
  }

  async function load(uid: string, gen: number) {
    counts.reads++;
    let anatomy: RsAnatomy;
    try {
      anatomy = await deps.client.anatomy(uid);
    } catch (e) {
      if (gen !== generation) {
        return;
      }
      if (e instanceof RsHttpError && e.status === 404) {
        set({ phase: 'none', reason: null });
      } else if (e instanceof RsRefused) {
        set({ phase: 'refused', reason: e.why });
      } else {
        set({
          phase: 'failed',
          reason:
            e instanceof RsHttpError
              ? `The anatomy could not be read (HTTP ${e.status}).`
              : 'The anatomy could not be read.',
        });
      }
      return;
    }
    if (gen !== generation) {
      return;
    }
    doc = anatomy;
    const structures: Record<string, AnatomyStructure> = {};
    const notes: string[] = [];
    const series: AnatomySeriesView[] = anatomy.series.map((s, index) => {
      const vox = s.grid ? voxelVolumeMm3(s.grid.affineRAS) : 0;
      const sliceMm = s.grid ? sliceSpacingOf(s.grid.affineRAS) : 0;
      if (s.invalid) {
        notes.push(`A series' anatomy is not drawn: ${s.invalid}.`);
      } else if (!s.labelmaps.length && s.withheld) {
        notes.push(`A series has no anatomy layers: ${s.withheld}.`);
      }
      const ordered = [...s.labelmaps].sort(
        (a, b) => Number(isContainerTask(a.task)) - Number(isContainerTask(b.task))
      );
      const tasks: AnatomyTask[] = s.invalid
        ? []
        : ordered.map(lm => {
            const visible = !isContainerTask(lm.task);
            for (const label of lm.labels) {
              const key = keyOf(index, lm.task, label.value);
              structures[key] = {
                key,
                series: index,
                task: lm.task,
                value: label.value,
                name: label.name,
                rawClass: label.rawClass,
                color: labelColor(label),
                visible: true,
                voxels: label.voxels,
                eligible: label.measurementEligible,
                volume: volumeOf(label, vox),
                extent: documentExtent(label, sliceMm),
                components: label.components,
                warnings: warningsOf(label),
                outOfBand: label.checks?.volumeInBand === false,
                attenuation: attenuationOf(label),
                radiomics: radiomicsOf(label),
                superior: null,
                slices: null,
              };
            }
            return {
              series: index,
              task: lm.task,
              title: taskTitle(lm.task),
              visible,
              status: 'waiting',
              reason: null,
              structures: lm.labels.map(l => keyOf(index, lm.task, l.value)),
              surfaces: lm.surfaces
                ? { status: 'waiting', reason: null, structures: 0, triangles: 0 }
                : lm.surfacesInvalid
                  ? { status: 'invalid', reason: lm.surfacesInvalid, structures: 0, triangles: 0 }
                  : lm.surfacesWithheld
                    ? {
                        status: 'withheld',
                        reason: lm.surfacesWithheld,
                        structures: 0,
                        triangles: 0,
                      }
                    : { status: 'none', reason: null, structures: 0, triangles: 0 },
            };
          });
      return {
        index,
        description: seriesDescription(s),
        withheld: s.withheld,
        unnamed: s.unnamed,
        invalid: s.invalid,
        tasks,
        related: 0,
        sliceMm,
        alongBody: s.grid ? alongBodyOf(s.grid.affineRAS) : false,
        midline: s.midline,
      };
    });
    const drawable = series.some(s => s.tasks.length > 0);
    set({ phase: drawable ? 'ready' : 'none', reason: null, series, structures, notes });
    if (!drawable) {
      return;
    }
    // Shown tasks first, so the default view appears soonest; one file at a time.
    const queue: Array<[number, RsAnatomyLabelmap]> = [];
    for (const view of series) {
      for (const t of view.tasks) {
        const lm = anatomy.series[view.index].labelmaps.find(l => l.task === t.task);
        if (lm) {
          queue.push([view.index, lm]);
        }
      }
    }
    queue.sort((a, b) => Number(isContainerTask(a[1].task)) - Number(isContainerTask(b[1].task)));
    // (An index loop: this build's regenerator takes no for-of around an await.)
    for (let n = 0; n < queue.length; n++) {
      if (gen !== generation) {
        return;
      }
      const [index, lm] = queue[n];
      await loadLabelmap(gen, uid, index, anatomy.series[index], lm);
    }
  }

  function reset() {
    generation++;
    doc = null;
    loaded.clear();
    surfaceMeshes.clear();
    surfacesReading.clear();
    fits.clear();
    relatedCounts.clear();
    renderCache = { revision: -1, sets: new Map() };
  }

  function findStructure(key: string | null): AnatomyStructure | null {
    return key ? (state.structures[key] ?? null) : null;
  }

  function seriesIndexOf(seriesUID: string): number | null {
    if (!doc || !seriesUID) {
      return null;
    }
    const index = doc.series.findIndex(s => s.seriesUID === seriesUID);
    if (index < 0) {
      return null;
    }
    const view = state.series[index];
    return view && view.tasks.some(t => t.status === 'ready') ? index : null;
  }

  function buildRenderSet(index: number): AnatomyRenderSet | null {
    const s = doc?.series[index];
    const view = state.series[index];
    if (!s || !s.grid || !view) {
      return null;
    }
    const toIndex = indexFromLps(s.grid.affineRAS);
    if (!toIndex) {
      return null;
    }
    const layers: RenderLayer[] = [];
    const tasks: string[] = [];
    // Bottom first: the cavities under the organs they contain, then the document's order.
    const order = [...view.tasks].sort(
      (a, b) => Number(isContainerTask(b.task)) - Number(isContainerTask(a.task))
    );
    for (const t of order) {
      const layer = loaded.get(taskKey(index, t.task));
      if (!t.visible || t.status !== 'ready' || !layer) {
        continue;
      }
      layers.push({
        data: layer.data.data,
        origin: layer.data.origin,
        size: layer.data.size,
        colors: layer.colors,
      });
      tasks.push(t.task);
    }
    const { fill, edge } = alphasFor(state.settings);
    const strong = findStructure(state.hovered ?? state.selected);
    const hlLayer = strong && strong.series === index ? tasks.indexOf(strong.task) : -1;
    const lit = hlLayer >= 0 && strong?.visible ? strong : null;
    return {
      series: index,
      indexFromLps: toIndex,
      shape: s.grid.shape,
      layers,
      tasks,
      fillAlpha: fill,
      edgeAlpha: edge,
      highlight: lit ? { layer: hlLayer, value: lit.value } : null,
      dim: lit ? SPOTLIGHT_DIM : 1,
      focus: lit ? { key: lit.key, name: displayName(lit.name), color: lit.color } : null,
      revision: state.revision,
    };
  }

  const store: AnatomyStore = {
    enter(next) {
      if (!next || (next === study && state.phase !== 'idle' && state.phase !== 'failed')) {
        return;
      }
      reset();
      study = next;
      state = {
        ...INITIAL,
        settings: state.settings,
        phase: 'loading',
        revision: state.revision + 1,
      };
      emit();
      void load(next, generation);
    },
    leave() {
      reset();
      study = null;
      state = { ...INITIAL, settings: state.settings, revision: state.revision + 1 };
      emit();
    },
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setEnabled(enabled) {
      if (enabled !== state.settings.enabled) {
        const settings = { ...state.settings, enabled };
        saveSettings(settings);
        set({ settings });
      }
    },
    setOpacity(opacity) {
      const value = clampOpacity(opacity);
      if (value !== state.settings.opacity) {
        const settings = { ...state.settings, opacity: value };
        saveSettings(settings);
        set({ settings });
      }
    },
    setStyle(style) {
      if (style !== state.settings.style && (style === 'fill' || style === 'outline')) {
        const settings = { ...state.settings, style };
        saveSettings(settings);
        set({ settings });
      }
    },
    setMidline(on) {
      if (typeof on === 'boolean' && on !== state.settings.midline) {
        const settings = { ...state.settings, midline: on };
        saveSettings(settings);
        set({ settings });
      }
    },
    setVessels3d(on) {
      if (typeof on === 'boolean' && on !== state.settings.vessels3d) {
        const settings = { ...state.settings, vessels3d: on };
        saveSettings(settings);
        set({ settings });
      }
    },
    setLight3d(on) {
      if (typeof on === 'boolean' && on !== state.settings.light3d) {
        const settings = { ...state.settings, light3d: on };
        saveSettings(settings);
        set({ settings });
      }
    },
    setTaskVisible(series, task, visible) {
      const t = state.series[series]?.tasks.find(x => x.task === task);
      if (t && t.visible !== visible) {
        set({ series: updateTask(series, task, { visible }) });
      }
    },
    setStructureVisible(key, visible) {
      const s = state.structures[key];
      if (!s || s.visible === visible) {
        return;
      }
      const structures = { ...state.structures, [key]: { ...s, visible } };
      refreshColors(s.series, s.task, structures);
      set({ structures });
    },
    select(key) {
      if (key === null || key === state.selected) {
        // Cleared: the row under the pointer (the one just clicked, most often) stops showing
        // its structure too, until the pointer moves to another row; else the clear would show
        // nothing.
        if (state.selected !== null || state.hovered !== null) {
          set({ selected: null, hovered: null });
        }
        return;
      }
      const s = state.structures[key];
      if (!s) {
        return;
      }
      counts.selections++;
      choose(s);
      const target = targetOf(s);
      if (target && navigate) {
        counts.jumps++;
        if (!navigate(target)) {
          counts.jumpMisses++;
        }
      }
    },
    pick(key) {
      const s = state.structures[key];
      if (!s || key === state.selected) {
        return;
      }
      counts.picks++;
      choose(s);
    },
    studyFileRef() {
      return study ? studyFileRef(study, { fallback: deps.studyRef }) : Promise.resolve(null);
    },
    hover(key) {
      const next = key && state.structures[key] ? key : null;
      if (next !== state.hovered) {
        set({ hovered: next });
      }
    },
    setNavigator(fn) {
      navigate = typeof fn === 'function' ? fn : null;
    },
    seriesOf: seriesIndexOf,
    renderSetFor(seriesUID) {
      const index = seriesIndexOf(seriesUID);
      if (index === null || !state.settings.enabled) {
        return null;
      }
      const fit = fits.get(seriesUID);
      if (fit && !fit.fits) {
        return null;
      }
      if (renderCache.revision !== state.revision) {
        renderCache = { revision: state.revision, sets: new Map() };
      }
      let rs = renderCache.sets.get(index);
      if (!rs) {
        rs = buildRenderSet(index) ?? undefined;
        if (rs) {
          renderCache.sets.set(index, rs);
        }
      }
      return rs ?? null;
    },
    setMeasuredLines(next) {
      const list = Array.isArray(next) ? next : [];
      const key = JSON.stringify(list.map(l => [l.key, l.label, l.ends, l.seriesUID]));
      if (key === linesKey) {
        return;
      }
      lines = list;
      linesKey = key;
      set({});
    },
    measuredLinesFor(seriesUID, frameOfReferenceUID) {
      return lines.filter(
        l =>
          l.seriesUID === seriesUID ||
          (frameOfReferenceUID !== null && l.frameOfReferenceUID === frameOfReferenceUID)
      );
    },
    showMeasuredLine(key) {
      const line = lines.find(l => l.key === key);
      if (!line) {
        return false;
      }
      const [a, b] = line.ends;
      counts.lineJumps++;
      // Without the overlay (no viewports yet) nothing can take it: a miss.
      const went = navigate
        ? navigate({
            key: `${LINE_TARGET}${line.key}`,
            seriesUID: line.seriesUID,
            point: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
            frameOfReferenceUID: line.frameOfReferenceUID,
            instance: line.sopInstanceUID,
          })
        : false;
      if (!went) {
        counts.lineMisses++;
      }
      return went;
    },
    skullPlaneFor(seriesUID, frameOfReferenceUID) {
      if (!doc || !state.settings.midline) {
        return null;
      }
      const drawable = doc.series
        .map((s, index) => ({ s, index }))
        .filter(({ s }) => s.midline?.available && s.midline.point && s.midline.normal);
      const found =
        drawable.find(({ s }) => s.seriesUID === seriesUID) ??
        (frameOfReferenceUID
          ? drawable.find(({ s }) => s.frameOfReferenceUID === frameOfReferenceUID)
          : undefined);
      if (!found) {
        return null;
      }
      const { s, index } = found;
      return {
        series: index,
        point: s.midline!.point!,
        normal: s.midline!.normal!,
        indexFromLps: s.grid ? indexFromLps(s.grid.affineRAS) : null,
        shape: s.grid ? s.grid.shape : null,
      };
    },
    structuresAt(seriesUID, world) {
      const rs = store.renderSetFor(seriesUID);
      if (!rs || !rs.layers.length) {
        return [];
      }
      const point = applyPoint(rs.indexFromLps, world);
      return labelsAt(rs.layers, point)
        .map(([layer, value]) => state.structures[keyOf(rs.series, rs.tasks[layer], value)])
        .filter((s): s is AnatomyStructure => Boolean(s));
    },
    reportFit(seriesUID, fit) {
      const before = fits.get(seriesUID);
      fits.set(seriesUID, fit);
      if (!fit.fits && (!before || before.fits)) {
        set({
          notes: addNote(
            `Not drawn on one series: ${fit.reason ?? "its images are not on the labelmap's grid"}.`
          ),
          series: withRelated(seriesUID),
        });
      }
    },
    anatomySeries() {
      return doc
        ? doc.series
            .filter((s, index) => seriesIndexOf(s.seriesUID) === index)
            .map(s => s.seriesUID)
        : [];
    },
    openSurfaces(series) {
      void readSurfacesOf(series);
    },
    surfacesFor(series) {
      const view = state.series[series];
      const out: AnatomySurfaceEntry[] = [];
      for (const t of view?.tasks ?? []) {
        for (const m of surfaceMeshes.get(taskKey(series, t.task)) ?? []) {
          out.push({
            key: keyOf(series, t.task, m.value),
            task: t.task,
            value: m.value,
            points: m.points,
            triangles: m.triangles,
          });
        }
      }
      return out;
    },
    seriesGrid(series) {
      const s = doc?.series[series];
      return s && s.grid && !s.invalid ? { seriesUID: s.seriesUID, grid: s.grid } : null;
    },
    reportRelated(seriesUID, related) {
      relatedCounts.set(seriesUID, Math.max(0, Math.floor(related)));
      const series = withRelated(seriesUID);
      if (series.some((s, n) => s !== state.series[n])) {
        set({ series }, false);
      }
    },
    harnessState() {
      const tasks = state.series.flatMap(s => s.tasks);
      const all = Object.values(state.structures);
      const sel = findStructure(state.selected);
      return {
        phase: state.phase,
        study: study ? deps.studyRef(study) : null,
        series: state.series.length,
        labelmaps: {
          ready: tasks.filter(t => t.status === 'ready').length,
          loading: tasks.filter(t => t.status === 'loading' || t.status === 'waiting').length,
          refused: tasks.filter(t => t.status === 'refused').length,
        },
        tasks: tasks.map(t => {
          const layer = loaded.get(taskKey(t.series, t.task));
          return {
            task: t.task,
            visible: t.visible,
            status: t.status,
            structures: t.structures.length,
            box: layer ? { origin: layer.data.origin, size: layer.data.size } : null,
            surfaces: {
              status: t.surfaces.status,
              structures: t.surfaces.structures,
              triangles: t.surfaces.triangles,
            },
          };
        }),
        related: state.series.map(s => s.related),
        structures: all.length,
        visibleStructures: all.filter(s => s.visible).length,
        eligible: all.filter(s => s.eligible).length,
        radiomics: all.filter(s => s.radiomics?.state === 'computed').length,
        settings: { ...state.settings },
        selected: sel ? `${sel.task}/${sel.value}` : null,
        selectedSlices: sel?.slices ?? null,
        spotlight: Boolean(findStructure(state.hovered ?? state.selected)?.visible),
        notes: state.notes.length,
        lines: lines.map(l => ({ key: l.key, label: l.label })),
        counts: { ...counts },
      };
    },
  };

  /** Selects a structure: shown, its task shown, the layers on (select and pick). */
  function choose(s: AnatomyStructure) {
    let structures = state.structures;
    if (!s.visible) {
      structures = { ...structures, [s.key]: { ...s, visible: true } };
      refreshColors(s.series, s.task, structures);
    }
    const settings = state.settings.enabled ? state.settings : { ...state.settings, enabled: true };
    if (settings !== state.settings) {
      saveSettings(settings);
    }
    const t = state.series[s.series]?.tasks.find(x => x.task === s.task);
    const series = t && !t.visible ? updateTask(s.series, s.task, { visible: true }) : state.series;
    set({ selected: s.key, structures, settings, series });
  }

  function targetOf(s: AnatomyStructure): AnatomyTarget | null {
    const series = doc?.series[s.series];
    const layer = loaded.get(taskKey(s.series, s.task));
    const st = layer?.data.stats.get(s.value);
    if (!series?.grid || !st) {
      return null;
    }
    return {
      key: s.key,
      seriesUID: series.seriesUID,
      point: applyPoint(lpsFromIndex(series.grid.affineRAS), st.bestPoint),
    };
  }

  return store;
}
