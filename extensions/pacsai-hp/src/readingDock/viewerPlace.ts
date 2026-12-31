/**
 * Rev 11 milestone 6, approach C, F58 (29 Oct 2026): Hold / Back, the viewer's
 * half. What a held place keeps of the images, and putting it back, through
 * OHIF's own services:
 *
 *   - the grid: its layout and each position's viewport (series and options),
 *     kept and set back as OHIF's own one-up toggle keeps and restores them
 *     (`viewportGridService.setLayout` with each position's viewport);
 *   - each viewport's view, from cornerstone: its slice (the view reference),
 *     zoom, pan and rotation (the view presentation) and window/level (VOI),
 *     applied once the viewport shows its series again;
 *   - the active viewport.
 *
 * A series that is no longer in the study is not guessed at: its position
 * keeps the viewport it has now (or none, when that position is new), and the
 * caller names it. The study's series, by number, say what arrived meanwhile.
 * No patient data is kept or named.
 *
 * Rev 11 milestone 25, PR 6 (15 Nov 2026; F61's selection message, F87): what
 * the reader is looking at, for the report (`selection`): the active viewport's
 * study, series and image, the measurement selected (OHIF's measurement
 * service keeps it), and whether that study is the route's own or a prior.
 * Identifiers only, never patient data; readingDock.ts tells it to the island,
 * which takes it when the reader starts speaking and carries it with the words.
 *
 * Rev 11 milestone 16, PR 1 (24 Dec 2026; MEAS-01, U05): the line the reader has
 * measured (`line`), with its value, unit and its OWN image: `selection` pairs a
 * selected measurement with the image on screen, which after a scroll, or with a
 * prior's line still selected, is another one. `openImage` brings one exact image
 * on screen and says so only once it is there: OHIF's own jump to a measurement
 * stops on the series' first image when the series was not on screen, and lines do
 * not outlive the case's opening, so the image is found by itself. `findImage`
 * finds it again for a report that kept only the image's key (after a reload).
 *
 * Rev 11 milestone 16, PR 3 (26 Dec 2026; F63): `selection` also names today's image on
 * screen (`image`), with its own series and frame, for the finding the reader is saying.
 * With the prior's viewport active, turning the wheel over it is enough, it is the one in
 * today's viewport beside it. The all-in-one holds several series, so the image names its
 * own; a reformat (sagittal, coronal) shows no one image, and names none.
 *
 * Rev 11 milestone 19, PR 1 (28 Dec 2026; F108, "an exact Return"): a held place also has which layout
 * it was and whose prior it hung (`HangingPlace`, arrange/hangingPlace.ts), each pane's flip and
 * inversion, and the links the reader turned on, none of which came back. What the reader does on the
 * images while they are put back stands.
 * What puts two studies beside each other for one finding is comparePair.ts.
 */
import { classifyInteraction } from '../arrange/lateArrivals';
import { placedByCode } from '../sync/placedByCode';
import { seriesLabel, type SeriesSeen } from './placeModel';

interface GridViewport {
  viewportId: string;
  positionId?: string;
  displaySetInstanceUIDs?: string[];
  viewportOptions?: {
    syncGroups?: ReadonlyArray<string | { id?: string; type?: string }>;
    presentationIds?: unknown;
  };
  [k: string]: unknown;
}
interface GridState {
  layout: { numRows: number; numCols: number; [k: string]: unknown };
  viewports: Map<string, GridViewport>;
  activeViewportId: string | null;
  [k: string]: unknown;
}
interface VoiRange {
  lower: number;
  upper: number;
}
interface CsViewport {
  getViewReference?: () => unknown;
  setViewReference?: (ref: unknown) => void;
  getViewPresentation?: (selector?: unknown) => unknown;
  setViewPresentation?: (presentation: unknown) => void;
  getProperties?: () => { voiRange?: VoiRange; invert?: boolean } | undefined;
  setProperties?: (properties: unknown) => void;
  getCurrentImageIdIndex?: () => number;
  /** The slice a stack is on its way to. */
  getTargetImageIdIndex?: () => number;
  getCurrentImageId?: () => string | undefined;
  getImageIds?: () => string[];
  /** A stack viewport's (a volume one has none). */
  setImageIdIndex?: (index: number) => unknown;
  getCamera?: () =>
    | { viewPlaneNormal?: unknown; flipHorizontal?: boolean; flipVertical?: boolean }
    | undefined;
  setCamera?: (camera: { flipHorizontal?: boolean; flipVertical?: boolean }) => void;
  getRenderingEngine?: () => { id: string } | undefined;
  getDefaultActor?: () => unknown;
  getZoom?: () => number;
  render?: () => void;
  element?: Element;
}
export interface DisplaySetLike {
  displaySetInstanceUID: string;
  StudyInstanceUID?: string;
  SeriesNumber?: unknown;
  SeriesInstanceUID?: unknown;
  Modality?: unknown;
  images?: ReadonlyArray<InstanceLike | null | undefined>;
  /** Milestone 16: the same images, where a display set names them so. */
  instances?: ReadonlyArray<InstanceLike | null | undefined>;
}
/** An image as OHIF holds it, as far as this reads it. */
export interface InstanceLike {
  imageId?: unknown;
  SOPInstanceUID?: unknown;
  InstanceNumber?: unknown;
  /** Milestone 16: its own series (the all-in-one display set holds the images of several). */
  SeriesInstanceUID?: unknown;
  SeriesNumber?: unknown;
  Modality?: unknown;
  PixelSpacing?: unknown;
  ImagerPixelSpacing?: unknown;
  ImagePositionPatient?: unknown;
  ImageOrientationPatient?: unknown;
  FrameOfReferenceUID?: unknown;
}
/** A measurement as OHIF's service keeps it, as far as this reads it. */
interface MeasurementLike {
  uid?: unknown;
  isSelected?: unknown;
  isVisible?: unknown;
  toolName?: unknown;
  /** Where its ends lie, in the patient: a line's two, then those of the two-length tool's other line. */
  points?: unknown;
  /** Per target (an image or a volume): a line's length and unit; of the two-length tool the
   *  larger of its two (`length`) and the smaller (`width`). */
  data?: Record<
    string,
    { length?: unknown; width?: unknown; unit?: unknown } | null | undefined
  > | null;
  referenceStudyUID?: unknown;
  referenceSeriesUID?: unknown;
  SOPInstanceUID?: unknown;
  frameNumber?: unknown;
  displaySetInstanceUID?: unknown;
}
export interface ViewerServices {
  viewportGridService: {
    getState: () => GridState;
    setLayout: (options: Record<string, unknown>) => Promise<void> | void;
    getLayoutOptionsFromState: (state: GridState) => unknown;
    getDisplaySetsUIDsForViewport?: (viewportId: string) => string[] | undefined;
    setActiveViewportId: (viewportId: string) => void;
    /** Milestone 16: hangs series in viewports, as the series rail does. */
    setDisplaySetsForViewports?: (updates: unknown) => unknown;
  };
  /** Milestone 16: which viewports a series hung in one changes (the protocol's own rule). */
  hangingProtocolService?: {
    getViewportsRequireUpdate?: (viewportId: string, displaySetInstanceUID: string) => unknown;
  };
  cornerstoneViewportService: {
    getCornerstoneViewport: (viewportId: string) => CsViewport | null | undefined;
  };
  displaySetService: {
    getDisplaySetByUID: (uid: string) => DisplaySetLike | undefined;
    getActiveDisplaySets: () => DisplaySetLike[];
  };
  /** Milestone 25, PR 6: the measurement selected (OHIF keeps `isSelected` from cornerstone's selection). */
  measurementService?: {
    getMeasurements?: () => ReadonlyArray<MeasurementLike | null | undefined>;
  };
  /** Milestone 19: what links panes to each other. */
  syncGroupService?: {
    getSynchronizersForViewport: (viewportId: string) => ReadonlyArray<LinkLike>;
    getSynchronizerType: (link: LinkLike) => string | undefined;
    addViewportToSyncGroup: (viewportId: string, engineId: string, group: unknown) => void;
    removeViewportFromSyncGroup: (viewportId: string, engineId: string, id: string) => void;
  };
}
interface LinkLike {
  id: string;
  hasSourceViewport: (engineId: string, viewportId: string) => boolean;
  hasTargetViewport: (engineId: string, viewportId: string) => boolean;
}
/** Milestone 19: which layout is up, held with its images (arrange/hangingPlace.ts). */
export interface HangingPlace {
  now: () => unknown;
  /** Puts it back where it is no longer so. True when that has hung a layout again. */
  back: (held: unknown) => boolean;
  /** The viewer remembers grids to come back to: none of them with these panes, `was` in their place. */
  forget: (panes: readonly string[], was: unknown) => void;
}

/** Milestone 25, PR 6 (F61, F87): what the reader is looking at, as the island takes it (`setSelection`). */
export interface ViewerSelection {
  studyInstanceUid: string;
  seriesInstanceUid: string | null;
  sopInstanceUid: string | null;
  /** The measurement selected (its annotation's id), or null. */
  measurement: string | null;
  /** The route's own study, or a prior of the same patient. */
  timepoint: 'current' | 'prior';
  /** Milestone 16, PR 3 (F63): today's image on screen, whichever viewport is active; null:
   *  none (a reformat, no image yet, no viewport showing today's study). */
  image: ViewerImage | null;
}

/** Milestone 16 (MEAS-01, U05): one image of the archive, as the island names it. */
export interface ViewerImage {
  studyInstanceUid: string;
  seriesInstanceUid: string;
  /** Null for a line drawn on a reformat, which lies on no one image. */
  sopInstanceUid: string | null;
  /** The frame of a multi-frame image, from 1 (1 for any other). */
  frame: number;
  /** The series and image as the reader knows them, where the archive numbers them. */
  seriesNumber: number | null;
  instanceNumber: number | null;
}

/**
 * Milestone 16 (MEAS-01): a line the reader has measured, as the island takes it
 * (`setMeasurement`). Facts only: what may be offered is the report's to say.
 */
export interface ViewerLine {
  /** Its annotation's id. */
  id: string;
  tool: 'Length' | 'Bidirectional';
  value: number;
  /**
   * PR 5 (F111): the length across it, in the same unit, once the reader has measured both: another
   * of their lines that crosses it on that image, or the two-length tool's other line. Null: none.
   */
  across: { id: string; value: number } | null;
  /** As the viewer labels it: "mm", "px", "cm US Region". */
  unit: string;
  /**
   * Where the image's scale comes from: its own Pixel Spacing; the detector's
   * (a radiograph: the patient is magnified on it); or none, where a pixel
   * stands for no length and the label says "px".
   */
  spacing: 'image' | 'detector' | 'none';
  modality: string | null;
  /** The image the line was drawn on, never the one on screen. */
  image: ViewerImage;
  timepoint: 'current' | 'prior';
}

/** Milestone 16 (U05): what came of asking for an image. */
export type OpenedImage = 'shown' | 'gone' | 'failed';

/** A DICOM UID as the island takes one (digits and dots, at most 64). */
const DICOM_UID = /^[0-9]+(\.[0-9]+)*$/;
const uidOf = (v: unknown): string | null =>
  typeof v === 'string' && v.length >= 1 && v.length <= 64 && DICOM_UID.test(v) ? v : null;
/** A measurement id as the island takes one (an annotation's UUID). */
const MEASUREMENT_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** The image's SOP instance: the display set's image with this imageId, else
 *  the instance a DICOMweb (wadors) or WADO-URI imageId names; null otherwise. */
export function sopInstanceOf(imageId: unknown, images?: DisplaySetLike['images']): string | null {
  if (typeof imageId !== 'string' || !imageId) {
    return null;
  }
  const image = images?.find(i => i?.imageId === imageId);
  const own = uidOf(image?.SOPInstanceUID);
  if (own) {
    return own;
  }
  const m =
    imageId.match(/\/instances\/([0-9.]+)(?:\/|$)/) ?? imageId.match(/[?&]objectUID=([0-9.]+)/);
  return m ? uidOf(m[1]) : null;
}

// ---- milestone 16: an image and its scale -------------------------------------------------
export const instancesOf = (ds: DisplaySetLike | undefined) => ds?.instances ?? ds?.images ?? [];
const wholeNumber = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 ? n : null;
};
/** Two positive numbers (a spacing), or null. */
const spacingPair = (v: unknown): [number, number] | null => {
  const list = Array.isArray(v) ? v.map(Number) : [];
  return list.length >= 2 && list[0] > 0 && list[1] > 0 ? [list[0], list[1]] : null;
};
/** Where an image's scale comes from (ViewerLine.spacing). */
export function spacingOf(image: InstanceLike | null | undefined): ViewerLine['spacing'] {
  const own = spacingPair(image?.PixelSpacing);
  const detector = spacingPair(image?.ImagerPixelSpacing);
  if (own && !(detector && own[0] === detector[0] && own[1] === detector[1])) {
    return 'image';
  }
  return own || detector ? 'detector' : 'none';
}
const vector = (v: unknown, n: number): number[] | null => {
  const list =
    Array.isArray(v) || ArrayBuffer.isView(v) ? Array.from(v as ArrayLike<unknown>, Number) : [];
  return list.length >= n && list.slice(0, n).every(Number.isFinite) ? list.slice(0, n) : null;
};
type Ends = readonly [readonly number[], readonly number[]];
/** The two ends of a line among a measurement's points (`from`: of its first line, or its second). */
const endsOf = (m: MeasurementLike, from: 0 | 2 = 0): Ends | null => {
  const points = Array.isArray(m.points) ? m.points : [];
  const [a, b] = [vector(points[from], 3), vector(points[from + 1], 3)];
  return a && b ? [a, b] : null;
};
const along = ([a, b]: Ends): number[] => b.map((x, i) => x - a[i]);
const dot = (a: readonly number[], b: readonly number[]): number =>
  a.reduce((sum, x, i) => sum + x * b[i], 0);
/** The long and the short length of one finding cross at this angle or more (the same length
 *  measured again lies along the first, at a smaller one), ... */
const ACROSS_FROM_DEGREES = 60;
/** ... away from the ends of both, by this share of each (two findings side by side only touch), ... */
const FROM_ITS_ENDS = 0.1;
/** ... and the short one is at least this share of the long, as in 97 % of the sizes readers sign
 *  (a lesion inside an organ measured on the same image is often less). */
const SHORTEST_SHARE = 0.2;
/** Whether one line of an image lies across another, as a finding's short length across its long one. */
function liesAcross(a: Ends, b: Ends): boolean {
  const [u, w, r] = [along(a), along(b), along([b[0], a[0]])];
  const [uu, uw, ww] = [dot(u, u), dot(u, w), dot(w, w)];
  if (
    Math.abs(uw) > Math.cos((ACROSS_FROM_DEGREES * Math.PI) / 180) * Math.sqrt(uu * ww) ||
    Math.min(uu, ww) < SHORTEST_SHARE ** 2 * Math.max(uu, ww)
  ) {
    return false;
  }
  // where they meet, along each of them (0 at its first end, 1 at its second; nowhere for one of no length)
  const d = uu * ww - uw * uw;
  const at = [(uw * dot(w, r) - ww * dot(u, r)) / d, (uu * dot(w, r) - uw * dot(u, r)) / d];
  return at.every(x => x >= FROM_ITS_ENDS && x <= 1 - FROM_ITS_ENDS);
}
/** The plane an image lies on: its normal and a point of it. */
export function planeOf(
  image: InstanceLike | null | undefined
): { normal: number[]; point: number[] } | null {
  const o = vector(image?.ImageOrientationPatient, 6);
  const point = vector(image?.ImagePositionPatient, 3);
  if (!o || !point) {
    return null;
  }
  const normal = [o[1] * o[5] - o[2] * o[4], o[2] * o[3] - o[0] * o[5], o[0] * o[4] - o[1] * o[3]];
  return { normal, point };
}
/** The frame an imageId names (WADO-RS `/frames/3`, WADO-URI `frame=3`), else 1. */
export const frameOf = (imageId: string): number =>
  Number(imageId.match(/\/frames\/(\d+)/)?.[1] ?? imageId.match(/[?&]frame=(\d+)/)?.[1] ?? 1);

export interface HeldViewport {
  viewportId: string;
  positionId: string | null;
  displaySetInstanceUIDs: string[];
  /** The series as the line names it ("series 4"). */
  series: string;
  view: {
    reference: unknown;
    presentation: unknown;
    voiRange: VoiRange | null;
    imageIndex: number | null;
    /** Milestone 19: turned over, side for side or top for bottom, and shown inverted. */
    flipped: readonly [boolean, boolean];
    inverted: boolean;
  } | null;
  /** Milestone 19: the links the reader turned on for it. */
  links: ReadonlyArray<{ id: string; type: string; source: boolean; target: boolean }>;
}

export interface HeldView {
  grid: GridState;
  viewports: HeldViewport[];
  /** Milestone 19: the layout it was (HangingPlace.now). */
  hanging: unknown;
}

export interface ViewerPlace {
  capture: () => HeldView | null;
  /** Milestone 25, PR 6: what the reader is looking at now (null: no image on
   *  screen, or no route study to say today's from a prior by). */
  selection: (routeStudyInstanceUid: string | null) => ViewerSelection | null;
  /** Milestone 16: the one line selected, with its own image (null: none, several, or not a line). */
  line: (routeStudyInstanceUid: string | null) => ViewerLine | null;
  /** Milestone 16, PR 5: to be called at every change of a measurement: it learns the lines the
   *  two-length tool laid itself, which `line` never tells as measured. */
  seeLines: () => void;
  /** Milestone 16: the route study's image `isImage` knows by its SOP instance UID, or null. */
  findImage: (
    routeStudyInstanceUid: string | null,
    isImage: (sopInstanceUid: string) => boolean
  ) => ViewerImage | null;
  /** Milestone 16: brings this image on screen: 'shown' once it is there, 'gone' when it is no longer
   *  here. It stops ('failed') as soon as `stillWanted` says no (Return pressed, another case). */
  openImage: (image: ViewerImage, stillWanted?: () => boolean) => Promise<OpenedImage>;
  /** Puts the held images back; the series that could not be (no longer in the study). Milestone 19: it stops as
   *  soon as `stillWanted` says no. `over`: the layout is put up even where the grid still reads as held (the
   *  viewer's own state follows a layout just put up one render later). */
  restore: (
    held: HeldView,
    stillWanted?: () => boolean,
    over?: boolean
  ) => Promise<{ missing: string[] }>;
  /** The study's series now (all studies' when none is named). */
  series: (studyInstanceUid: string | null) => SeriesSeen[];
  /** Milestone 19: no grid the viewer remembers has these panes any more; the held one stands in. */
  forget: (panes: readonly string[], held: HeldView | null) => void;
}

/** How long a viewport may take to show its series again before its view is left. */
export const VIEW_READY_MS = 15_000;
/** OHIF applies its own remembered view to a viewport that shows a series again;
 *  the held view is checked this long after, and applied again where it was undone. */
export const VIEW_SETTLE_MS = 400;
/**
 * Milestone 7 (8 Nov): a viewport whose grid changed (Arrange's Cancel from a
 * 1×3 preview back to 1×2) can still be resizing at the first check, and its
 * zoom then lands relative to the old size; or OHIF's remembered camera lands
 * later. Checked once more this long after the first: only the zoom and pan
 * are put back, and only while the slice and window are still the held ones
 * (a reader who has scrolled or windowed since is not pulled back).
 */
export const VIEW_LATE_SETTLE_MS = 800;

const sameList = (a: readonly string[] | undefined, b: readonly string[] | undefined): boolean =>
  !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);

const rangeOf = (r: VoiRange | undefined): VoiRange | null =>
  r && Number.isFinite(r.lower) && Number.isFinite(r.upper)
    ? { lower: r.lower, upper: r.upper }
    : null;

export const sleep = (win: Window, ms: number) =>
  new Promise<void>(resolve => win.setTimeout(resolve, ms));

const flippedOf = (cs: CsViewport): [boolean, boolean] => {
  const camera = cs.getCamera?.();
  return [camera?.flipHorizontal === true, camera?.flipVertical === true];
};

/** The imageId of an image among a viewport's own, or null. */
export const imageIdIn = (
  cs: CsViewport,
  ds: DisplaySetLike,
  image: ViewerImage
): string | null => {
  const own = instancesOf(ds).find(i => i?.SOPInstanceUID === image.sopInstanceUid)?.imageId;
  const ids = (cs.getImageIds?.() ?? []).filter(
    id => id === own || sopInstanceOf(id) === image.sopInstanceUid
  );
  return ids.find(id => frameOf(id) === image.frame) ?? (ids.length === 1 ? ids[0] : null);
};

/** The scroll links, which sync/initScrollSyncBinding.ts binds from the layout by itself. */
const SCROLL_LINKS = /^pacsai/;

export function createViewerPlace(
  services: () => ViewerServices | null,
  win: Window,
  hanging: HangingPlace | null = null
): ViewerPlace {
  const csOf = (s: ViewerServices, viewportId: string): CsViewport | null => {
    try {
      return s.cornerstoneViewportService.getCornerstoneViewport(viewportId) ?? null;
    } catch (_) {
      return null;
    }
  };

  const viewOf = (cs: CsViewport | null): HeldViewport['view'] => {
    if (!cs) {
      return null;
    }
    try {
      return {
        reference: cs.getViewReference?.() ?? null,
        presentation: cs.getViewPresentation?.({ zoom: true, pan: true, rotation: true }) ?? null,
        voiRange: rangeOf(cs.getProperties?.()?.voiRange),
        imageIndex:
          typeof cs.getCurrentImageIdIndex === 'function' ? cs.getCurrentImageIdIndex() : null,
        flipped: flippedOf(cs),
        inverted: cs.getProperties?.()?.invert === true,
      };
    } catch (_) {
      return null;
    }
  };

  /** Milestone 19: the links of a pane that are neither its layout's own nor the scroll links. */
  const linksOf = (s: ViewerServices, vp: GridViewport): HeldViewport['links'] => {
    const sync = s.syncGroupService;
    const engine = csOf(s, vp.viewportId)?.getRenderingEngine?.()?.id;
    if (!sync || !engine) {
      return [];
    }
    const own = (vp.viewportOptions?.syncGroups ?? []).map(g =>
      typeof g === 'string' ? g : (g.id ?? g.type)
    );
    try {
      return sync.getSynchronizersForViewport(vp.viewportId).flatMap(link => {
        const type = sync.getSynchronizerType(link);
        return !type || SCROLL_LINKS.test(type) || own.includes(link.id)
          ? []
          : [
              {
                id: link.id,
                type,
                source: link.hasSourceViewport(engine, vp.viewportId),
                target: link.hasTargetViewport(engine, vp.viewportId),
              },
            ];
      });
    } catch (_) {
      return [];
    }
  };
  /** Its links as held: those gone are made again, those since are ended. */
  const relink = (s: ViewerServices, held: HeldViewport): void => {
    const vp = s.viewportGridService.getState().viewports.get(held.viewportId);
    const engine = csOf(s, held.viewportId)?.getRenderingEngine?.()?.id;
    if (!vp || !engine) {
      return;
    }
    const now = linksOf(s, vp);
    try {
      for (const link of now.filter(l => !held.links.some(h => h.id === l.id))) {
        s.syncGroupService?.removeViewportFromSyncGroup(held.viewportId, engine, link.id);
      }
      for (const link of held.links.filter(h => !now.some(l => l.id === h.id))) {
        s.syncGroupService?.addViewportToSyncGroup(held.viewportId, engine, link);
      }
    } catch (_) {
      /* the panes are as held, not linked */
    }
  };

  const capture = (): HeldView | null => {
    const s = services();
    if (!s) {
      return null;
    }
    let state: GridState;
    try {
      state = s.viewportGridService.getState();
    } catch (_) {
      return null;
    }
    if (!state?.viewports || !state.layout) {
      return null;
    }
    const viewports: HeldViewport[] = [];
    for (const vp of state.viewports.values()) {
      const uids = [...(vp.displaySetInstanceUIDs ?? [])];
      let ds: DisplaySetLike | undefined;
      try {
        ds = uids[0] ? s.displaySetService.getDisplaySetByUID(uids[0]) : undefined;
      } catch (_) {
        ds = undefined;
      }
      viewports.push({
        viewportId: vp.viewportId,
        positionId: typeof vp.positionId === 'string' ? vp.positionId : null,
        displaySetInstanceUIDs: uids,
        series: seriesLabel(ds?.SeriesNumber),
        view: viewOf(csOf(s, vp.viewportId)),
        links: linksOf(s, vp),
      });
    }
    return {
      grid: { ...state, layout: { ...state.layout }, viewports: new Map(state.viewports) },
      viewports,
      hanging: hanging?.now() ?? null,
    };
  };

  const shows = (s: ViewerServices, v: HeldViewport): CsViewport | null => {
    let uids: string[] | undefined;
    try {
      uids = s.viewportGridService.getDisplaySetsUIDsForViewport?.(v.viewportId);
    } catch (_) {
      uids = undefined;
    }
    if (!sameList(uids, v.displaySetInstanceUIDs)) {
      return null;
    }
    const cs = csOf(s, v.viewportId);
    if (!cs) {
      return null;
    }
    try {
      const hasImage = !!cs.getCurrentImageId?.() || (cs.getImageIds?.()?.length ?? 0) > 0;
      return hasImage || !!cs.getDefaultActor?.() ? cs : null;
    } catch (_) {
      return null;
    }
  };

  const apply = (viewportId: string, cs: CsViewport, view: NonNullable<HeldViewport['view']>) => {
    try {
      if (view.reference && cs.setViewReference) {
        // Milestone 16: this pane's own image, not a scroll the panes' sync should follow.
        if (view.imageIndex !== null) {
          placedByCode(viewportId, cs.getImageIds?.()[view.imageIndex]);
        }
        cs.setViewReference(view.reference);
      }
    } catch (_) {
      /* the slice stays */
    }
    applyPresentation(cs, view);
    try {
      if (view.voiRange && cs.setProperties) {
        cs.setProperties({ voiRange: view.voiRange, invert: view.inverted });
      }
    } catch (_) {
      /* the window stays */
    }
    try {
      cs.render?.();
    } catch (_) {
      /* drawn at the next frame */
    }
  };

  /** Whether a viewport shows the held zoom and pan (rotation as held), as far as it can tell. */
  const showsPresentation = (cs: CsViewport, view: NonNullable<HeldViewport['view']>): boolean => {
    const held = view.presentation as { zoom?: unknown; pan?: unknown; rotation?: unknown } | null;
    if (!held || typeof cs.getViewPresentation !== 'function') {
      return true;
    }
    try {
      const now = cs.getViewPresentation({ zoom: true, pan: true, rotation: true }) as {
        zoom?: unknown;
        pan?: unknown;
        rotation?: unknown;
      } | null;
      if (!now) {
        return true;
      }
      const near = (a: unknown, b: unknown, tol: number) =>
        typeof a !== 'number' || typeof b !== 'number' || Math.abs(a - b) <= tol;
      const zoomOk = near(
        now.zoom,
        held.zoom,
        1e-3 * Math.max(1, Math.abs(Number(held.zoom) || 1))
      );
      const hp = Array.isArray(held.pan) ? held.pan : null;
      const np = Array.isArray(now.pan) ? now.pan : null;
      const panOk = !hp || !np || (near(np[0], hp[0], 1e-3) && near(np[1], hp[1], 1e-3));
      const flipOk = flippedOf(cs).every((side, i) => side === view.flipped[i]);
      return zoomOk && panOk && flipOk && near(now.rotation, held.rotation, 0.5);
    } catch (_) {
      return true;
    }
  };

  /** Whether a viewport shows the held slice and window, as far as it can tell. */
  const showsSliceAndWindow = (
    cs: CsViewport,
    view: NonNullable<HeldViewport['view']>
  ): boolean => {
    try {
      if (view.imageIndex !== null && typeof cs.getCurrentImageIdIndex === 'function') {
        if (cs.getCurrentImageIdIndex() !== view.imageIndex) {
          return false;
        }
      }
      const now = cs.getProperties?.();
      const voi = rangeOf(now?.voiRange);
      if (view.voiRange && voi) {
        return (
          voi.lower === view.voiRange.lower &&
          voi.upper === view.voiRange.upper &&
          (now?.invert === true) === view.inverted
        );
      }
      return true;
    } catch (_) {
      return true;
    }
  };

  /** Whether a viewport shows the held view: slice, window, zoom and pan (milestone 7: zoom and pan too). */
  const showsView = (cs: CsViewport, view: NonNullable<HeldViewport['view']>): boolean =>
    showsSliceAndWindow(cs, view) && showsPresentation(cs, view);

  /** The held zoom, pan and turn only (turned over first: that moves the image). */
  function applyPresentation(cs: CsViewport, view: NonNullable<HeldViewport['view']>): void {
    try {
      if (cs.setCamera && flippedOf(cs).some((side, i) => side !== view.flipped[i])) {
        cs.setCamera({ flipHorizontal: view.flipped[0], flipVertical: view.flipped[1] });
      }
      if (view.presentation && cs.setViewPresentation) {
        cs.setViewPresentation(view.presentation);
        cs.render?.();
      }
    } catch (_) {
      /* zoom and pan stay */
    }
  }

  const activate = (s: ViewerServices, viewportId: string | null | undefined) => {
    try {
      if (viewportId && s.viewportGridService.getState().viewports.has(viewportId)) {
        s.viewportGridService.setActiveViewportId(viewportId);
      }
    } catch (_) {
      /* the active viewport stays */
    }
  };

  const restore: ViewerPlace['restore'] = async (held, stillWanted = () => true, over = false) => {
    // Milestone 19: what the reader does on the images meanwhile stands: the later looks leave the pane they work in
    // alone, and every pane after a key or a control, which are of the whole viewer.
    const theirs = new Set<string>();
    const act = (e: Event) => {
      if (classifyInteraction(e) === null) {
        return;
      }
      const s = services();
      const at = held.viewports.filter(
        v => e.target instanceof Node && s && csOf(s, v.viewportId)?.element?.contains(e.target)
      );
      (at.length ? at : held.viewports).forEach(v => theirs.add(v.viewportId));
    };
    const ACTS = ['wheel', 'pointerdown', 'keydown'] as const;
    ACTS.forEach(type => win.addEventListener(type, act, { capture: true, passive: true }));
    try {
      return await putBack(held, stillWanted, over, theirs);
    } finally {
      ACTS.forEach(type => win.removeEventListener(type, act, { capture: true }));
    }
  };
  const putBack = async (
    held: HeldView,
    stillWanted: () => boolean,
    over: boolean,
    theirs: ReadonlySet<string>
  ): Promise<{ missing: string[] }> => {
    const s = services();
    if (!s) {
      return { missing: [] };
    }
    // Milestone 19: the layout it was, hung again where it is not; the held grid goes over it at once.
    let hungAgain = false;
    try {
      hungAgain = hanging?.back(held.hanging) === true;
    } catch (_) {
      hungAgain = false;
    }
    const missing = held.viewports.filter(v =>
      v.displaySetInstanceUIDs.some(uid => {
        try {
          return !s.displaySetService.getDisplaySetByUID(uid);
        } catch (_) {
          return true;
        }
      })
    );
    const missingIds = new Set(missing.map(v => v.viewportId));
    const now = s.viewportGridService.getState();
    const nowViewports = [...now.viewports.values()];
    const sameGrid =
      !hungAgain &&
      !over &&
      now.layout.numRows === held.grid.layout.numRows &&
      now.layout.numCols === held.grid.layout.numCols &&
      held.viewports.every(v => {
        if (missingIds.has(v.viewportId)) {
          return true;
        }
        const current = now.viewports.get(v.viewportId);
        return !!current && sameList(current.displaySetInstanceUIDs, v.displaySetInstanceUIDs);
      });
    if (!sameGrid) {
      const heldAt = new Map<string, GridViewport>();
      for (const vp of held.grid.viewports.values()) {
        if (typeof vp.positionId === 'string') {
          heldAt.set(vp.positionId, vp);
        }
      }
      // As OHIF's one-up toggle: each position gets its held viewport, but a
      // series no longer in the study keeps what is there now (or nothing).
      const findOrCreateViewport = (_position: number, positionId: string) => {
        const want = heldAt.get(positionId);
        const current = nowViewports.find(v => v.positionId === positionId);
        if (!want) {
          return current ?? {};
        }
        if (missingIds.has(want.viewportId)) {
          return current ?? { ...want, displaySetInstanceUIDs: [] };
        }
        return want;
      };
      await s.viewportGridService.setLayout({
        numRows: held.grid.layout.numRows,
        numCols: held.grid.layout.numCols,
        activeViewportId: held.grid.activeViewportId,
        layoutOptions: s.viewportGridService.getLayoutOptionsFromState(held.grid),
        findOrCreateViewport,
        isHangingProtocolLayout: true,
      });
    } else {
      // Milestone 16: at once, as the layout does it; at the end it came over a second
      // later, over a viewport the reader had picked meanwhile.
      activate(s, held.grid.activeViewportId);
    }
    const toApply = held.viewports.filter(v => !missingIds.has(v.viewportId) && v.view);
    const ready = new Map<string, CsViewport>();
    const until = Date.now() + VIEW_READY_MS;
    while (ready.size < toApply.length && Date.now() < until && stillWanted()) {
      for (const v of toApply) {
        if (!ready.has(v.viewportId)) {
          const cs = shows(s, v);
          if (cs) {
            ready.set(v.viewportId, cs);
            apply(v.viewportId, cs, v.view as NonNullable<HeldViewport['view']>);
            relink(s, v);
          }
        }
      }
      if (ready.size < toApply.length) {
        await sleep(win, 100);
      }
    }
    // OHIF's own remembered view can land after the held one: checked once more.
    const leftAlone = () => (stillWanted() ? toApply.filter(v => !theirs.has(v.viewportId)) : []);
    /** Its zoom and pan alone, where the slice and window are still the held ones. */
    const turnBack = (cs: CsViewport, view: NonNullable<HeldViewport['view']>) => {
      if (showsSliceAndWindow(cs, view) && !showsPresentation(cs, view)) {
        applyPresentation(cs, view);
      }
    };
    await sleep(win, VIEW_SETTLE_MS);
    for (const v of leftAlone()) {
      const cs = csOf(s, v.viewportId);
      const view = v.view as NonNullable<HeldViewport['view']>;
      if (cs && ready.has(v.viewportId) && !showsView(cs, view)) {
        if (theirs.size) {
          turnBack(cs, view); // (its slice may have followed the pane they work in)
        } else {
          apply(v.viewportId, cs, view);
        }
      }
      // (a pane OHIF set up again after its first look has lost the links put back)
      relink(s, v);
    }
    // Milestone 7: and once more, later, for the zoom and pan alone (a reader who
    // has scrolled or windowed since is not pulled back).
    await sleep(win, VIEW_LATE_SETTLE_MS);
    for (const v of leftAlone()) {
      const cs = csOf(s, v.viewportId);
      if (cs && ready.has(v.viewportId)) {
        turnBack(cs, v.view as NonNullable<HeldViewport['view']>);
      }
    }
    if (!sameGrid && stillWanted() && !theirs.size) {
      activate(s, held.grid.activeViewportId);
    }
    return { missing: missing.map(v => v.series) };
  };

  const series = (studyInstanceUid: string | null): SeriesSeen[] => {
    const s = services();
    if (!s) {
      return [];
    }
    try {
      return s.displaySetService
        .getActiveDisplaySets()
        .filter(ds => !studyInstanceUid || ds.StudyInstanceUID === studyInstanceUid)
        .map(ds => ({ uid: ds.displaySetInstanceUID, label: seriesLabel(ds.SeriesNumber) }));
    } catch (_) {
      return [];
    }
  };

  /** Milestone 16, PR 3 (F63): the viewport showing the route's study that the reader used last. */
  let todays: string | null = null;
  /** Today's image on screen (ViewerSelection.image): the active viewport's when it shows the
   *  route's study, else the one in the viewport that did last, else in the first that does. */
  const imageOnScreen = (
    s: ViewerServices,
    state: GridState,
    activeId: string,
    routeStudyInstanceUid: string
  ): ViewerImage | null => {
    const setOf = (id: string | null) =>
      (state.viewports.get(id ?? '')?.displaySetInstanceUIDs ?? [])
        .map(uid => s.displaySetService.getDisplaySetByUID(uid))
        .find(d => d?.StudyInstanceUID === routeStudyInstanceUid);
    const viewportId = [activeId, todays, ...state.viewports.keys()].find(id => !!setOf(id));
    if (!viewportId) {
      return null;
    }
    todays = viewportId;
    const ds = setOf(viewportId);
    let imageId: unknown = null;
    try {
      imageId = csOf(s, viewportId)?.getCurrentImageId?.() ?? null;
    } catch (_) {
      imageId = null;
    }
    const sop = sopInstanceOf(imageId, instancesOf(ds));
    const at = sop ? instancesOf(ds).find(i => i?.SOPInstanceUID === sop) : null;
    if (!sop || !at) {
      return null;
    }
    const frame = frameOf(String(imageId));
    const series = uidOf(at.SeriesInstanceUID) ?? uidOf(ds?.SeriesInstanceUID);
    if (series) {
      const named = { SeriesNumber: at.SeriesNumber ?? ds?.SeriesNumber } as DisplaySetLike;
      return imageOf(named, at, { study: routeStudyInstanceUid, series, sop, frame });
    }
    const own = findImage(routeStudyInstanceUid, uid => uid === sop);
    return own && { ...own, frame };
  };

  const selection = (routeStudyInstanceUid: string | null): ViewerSelection | null => {
    const s = services();
    if (!s || !routeStudyInstanceUid) {
      return null;
    }
    try {
      const state = s.viewportGridService.getState();
      const id = state?.activeViewportId;
      const vp = id ? state.viewports?.get(id) : undefined;
      const uid = vp?.displaySetInstanceUIDs?.[0];
      if (!id || !uid) {
        return null;
      }
      const ds = s.displaySetService.getDisplaySetByUID(uid);
      const study = uidOf(ds?.StudyInstanceUID);
      if (!ds || !study) {
        return null;
      }
      let imageId: unknown = null;
      try {
        imageId = csOf(s, id)?.getCurrentImageId?.() ?? null;
      } catch (_) {
        imageId = null;
      }
      let measurement: string | null = null;
      try {
        const selected = s.measurementService
          ?.getMeasurements?.()
          ?.find(m => m?.isSelected === true);
        measurement =
          typeof selected?.uid === 'string' && MEASUREMENT_ID.test(selected.uid)
            ? selected.uid
            : null;
      } catch (_) {
        measurement = null;
      }
      return {
        studyInstanceUid: study,
        seriesInstanceUid: uidOf(ds.SeriesInstanceUID),
        sopInstanceUid: sopInstanceOf(imageId, ds.images),
        measurement,
        timepoint: study === routeStudyInstanceUid ? 'current' : 'prior',
        image: imageOnScreen(s, state, id, routeStudyInstanceUid),
      };
    } catch (_) {
      return null;
    }
  };

  // ---- milestone 16, PR 1 ------------------------------------------------------------------

  const imageOf = (
    ds: DisplaySetLike | undefined,
    at: InstanceLike | null | undefined,
    ids: { study: string; series: string; sop: string | null; frame: number }
  ): ViewerImage => ({
    studyInstanceUid: ids.study,
    seriesInstanceUid: ids.series,
    sopInstanceUid: ids.sop,
    frame: ids.frame,
    seriesNumber: wholeNumber(ds?.SeriesNumber),
    instanceNumber: ids.sop ? wholeNumber(at?.InstanceNumber) : null,
  });

  const measurements = (): MeasurementLike[] =>
    (services()?.measurementService?.getMeasurements?.() ?? []).filter(
      (m): m is MeasurementLike => !!m
    );
  const idOf = (m: MeasurementLike): string | null =>
    typeof m.uid === 'string' && MEASUREMENT_ID.test(m.uid) ? m.uid : null;
  /** What OHIF measured of it, once it has. */
  const measuredOf = (m: MeasurementLike) => {
    const t = Object.values(m.data ?? {}).find(
      one => typeof one?.length === 'number' && Number.isFinite(one.length)
    );
    return t
      ? {
          length: t.length as number,
          width: typeof t.width === 'number' && Number.isFinite(t.width) ? t.width : null,
          unit: typeof t.unit === 'string' ? t.unit : '',
        }
      : null;
  };

  /**
   * PR 5 (F111): the two-length tool lays its second line itself, across the middle of the first at
   * two thirds of its length, and the image gives it a length nobody measured. It keeps that length
   * until the reader moves one of its ends, whatever becomes of the first; so it is known by it.
   * By the measurement's id: that length in mm, and whether the first line is drawn (from then on
   * two lengths that happen to be so are the reader's). One first seen when it was drawn already
   * counts as laid as it is then.
   */
  const laidByTool = new Map<string, { mm: number; drawn: boolean }>();
  /** The tool's two lines, longest first, as their ends lie. */
  const twoOf = (m: MeasurementLike): [number, number] | null => {
    const ends = [endsOf(m), endsOf(m, 2)];
    const [a, b] = ends.map(e => (e ? Math.sqrt(dot(along(e), along(e))) : 0));
    return a > 0 && b > 0 ? [Math.max(a, b), Math.min(a, b)] : null;
  };
  const seeLines = (): void => {
    const tools = measurements().filter(m => m.toolName === 'Bidirectional');
    const ids = new Set(tools.map(idOf));
    for (const id of [...laidByTool.keys()]) {
      if (!ids.has(id)) {
        laidByTool.delete(id);
      }
    }
    for (const m of tools) {
      const [id, two] = [idOf(m), twoOf(m)];
      const laid = id ? laidByTool.get(id) : undefined;
      if (!id || !two || laid?.drawn) {
        continue;
      }
      const drawing = Math.abs(two[1] - (two[0] * 2) / 3) < 0.01;
      if (drawing || !laid) {
        laidByTool.set(id, { mm: two[1], drawn: false });
      } else {
        laid.drawn = true;
      }
    }
  };
  /** What the reader has measured with it: both lengths, or the only one of the two that is theirs. */
  const measuredWithTool = (
    m: MeasurementLike,
    id: string,
    { length, width }: { length: number; width: number | null }
  ): Pick<ViewerLine, 'value' | 'across'> => {
    const [two, laid] = [twoOf(m), laidByTool.get(id)];
    const tools = two?.map(mm => !!laid && Math.abs(mm - laid.mm) < 0.02);
    if (width === null || !tools || !laid || tools[1]) {
      return { value: length, across: null };
    }
    return tools[0]
      ? { value: width, across: null }
      : { value: length, across: { id, value: width } };
  };
  /** The newest of the reader's other lines on that image that lies across this one. */
  const lineAcross = (m: MeasurementLike, unit: string): ViewerLine['across'] => {
    const ends = endsOf(m);
    const frame = (o: MeasurementLike) => wholeNumber(o.frameNumber) || 1;
    if (!ends || !uidOf(m.SOPInstanceUID)) {
      return null;
    }
    const others = measurements().flatMap(o => {
      const [id, theirs, measured] = [idOf(o), endsOf(o), measuredOf(o)];
      return o.toolName === 'Length' &&
        o.uid !== m.uid &&
        o.isVisible !== false &&
        o.SOPInstanceUID === m.SOPInstanceUID &&
        frame(o) === frame(m) &&
        id &&
        theirs &&
        measured?.unit === unit &&
        liesAcross(ends, theirs)
        ? [{ id, value: measured.length }]
        : [];
    });
    return others[others.length - 1] ?? null;
  };

  const line = (routeStudyInstanceUid: string | null): ViewerLine | null => {
    const s = services();
    if (!s || !routeStudyInstanceUid) {
      return null;
    }
    try {
      // Several picked at once: which of them is meant is not ours to say.
      const picked = measurements().filter(m => m.isSelected === true);
      const m = picked.length === 1 ? picked[0] : null;
      const study = uidOf(m?.referenceStudyUID);
      const series = uidOf(m?.referenceSeriesUID);
      const tool = m?.toolName;
      if (!m || (tool !== 'Length' && tool !== 'Bidirectional') || !study || !series) {
        return null;
      }
      const [id, measured] = [idOf(m), measuredOf(m)];
      if (!id || !measured) {
        return null;
      }
      const ds = s.displaySetService.getDisplaySetByUID(String(m.displaySetInstanceUID ?? ''));
      const sop = uidOf(m.SOPInstanceUID);
      const all = instancesOf(ds);
      const at = sop ? all.find(i => i?.SOPInstanceUID === sop) : all[0];
      const modality = at?.Modality ?? ds?.Modality;
      return {
        id,
        tool,
        ...(tool === 'Length'
          ? { value: measured.length, across: lineAcross(m, measured.unit) }
          : measuredWithTool(m, id, measured)),
        unit: measured.unit,
        spacing: spacingOf(at),
        modality: typeof modality === 'string' && modality ? modality : null,
        image: imageOf(ds, at, { study, series, sop, frame: wholeNumber(m.frameNumber) || 1 }),
        timepoint: study === routeStudyInstanceUid ? 'current' : 'prior',
      };
    } catch (_) {
      return null;
    }
  };

  const findImage: ViewerPlace['findImage'] = (routeStudyInstanceUid, isImage) => {
    const s = services();
    if (!s || !routeStudyInstanceUid) {
      return null;
    }
    try {
      for (const ds of s.displaySetService.getActiveDisplaySets()) {
        const series = uidOf(ds.SeriesInstanceUID);
        if (ds.StudyInstanceUID !== routeStudyInstanceUid || !series) {
          continue;
        }
        for (const at of instancesOf(ds)) {
          const sop = uidOf(at?.SOPInstanceUID);
          if (sop && isImage(sop)) {
            return imageOf(ds, at, { study: routeStudyInstanceUid, series, sop, frame: 1 });
          }
        }
      }
    } catch (_) {
      /* not found */
    }
    return null;
  };

  /** The reference that takes a viewport to an image: the image itself in a stack; in a volume
   *  seen along the image's own axis, its plane. Null where the viewport cannot show it. */
  const referenceFor = (
    cs: CsViewport,
    ds: DisplaySetLike,
    image: ViewerImage
  ): Record<string, unknown> | null => {
    const referencedImageId = imageIdIn(cs, ds, image);
    if (!referencedImageId) {
      return null;
    }
    if (typeof cs.setImageIdIndex === 'function') {
      return { referencedImageId };
    }
    const at = instancesOf(ds).find(i => i?.SOPInstanceUID === image.sopInstanceUid);
    const plane = planeOf(at);
    const seen = vector(cs.getCamera?.()?.viewPlaneNormal, 3);
    if (!plane || !seen) {
      return null;
    }
    const along = seen.reduce((sum, x, i) => sum + x * plane.normal[i], 0);
    return Math.abs(along) > 0.999
      ? {
          FrameOfReferenceUID: at?.FrameOfReferenceUID,
          viewPlaneNormal: seen,
          cameraFocalPoint: plane.point,
        }
      : null;
  };

  const openImage: ViewerPlace['openImage'] = async (image, stillWanted = () => true) => {
    const s = services();
    if (!s || !image.sopInstanceUid) {
      return 'gone';
    }
    let ds: DisplaySetLike | undefined;
    try {
      ds = s.displaySetService
        .getActiveDisplaySets()
        .find(
          d =>
            d.StudyInstanceUID === image.studyInstanceUid &&
            d.SeriesInstanceUID === image.seriesInstanceUid &&
            instancesOf(d).some(i => i?.SOPInstanceUID === image.sopInstanceUid)
        );
    } catch (_) {
      ds = undefined;
    }
    if (!ds) {
      return 'gone';
    }
    let set = ds;
    const uid = ds.displaySetInstanceUID;
    const until = Date.now() + VIEW_READY_MS;
    try {
      const state = s.viewportGridService.getState();
      const grid = [...state.viewports.values()];
      const active = state.activeViewportId;
      const pick = (list: GridViewport[]) =>
        list.find(v => v.viewportId === active) ?? list[0] ?? null;
      const canShow = (viewportId: string, from: DisplaySetLike) => {
        const cs = csOf(s, viewportId);
        return cs && referenceFor(cs, from, image) ? cs : null;
      };
      // What a viewport has on screen with the image in it: its series, or the study's
      // all-in-one, which holds the images of several.
      const setIn = (v: GridViewport): DisplaySetLike | undefined =>
        (v.displaySetInstanceUIDs ?? [])
          .map(id => s.displaySetService.getDisplaySetByUID(id))
          .find(
            d =>
              !!d &&
              d.StudyInstanceUID === image.studyInstanceUid &&
              instancesOf(d).some(i => i?.SOPInstanceUID === image.sopInstanceUid) &&
              !!canShow(v.viewportId, d)
          );
      // That viewport; else the series is hung in one showing this study (never over a
      // prior while one does), as the series rail hangs it.
      let target = pick(grid.filter(v => !!setIn(v)));
      const hung = !target;
      set = (target && setIn(target)) ?? set;
      if (!target) {
        const studyOf = (v: GridViewport) =>
          s.displaySetService.getDisplaySetByUID(v.displaySetInstanceUIDs?.[0] ?? '')
            ?.StudyInstanceUID;
        target = pick(grid.filter(v => studyOf(v) === image.studyInstanceUid)) ?? pick(grid);
        if (!target || !s.viewportGridService.setDisplaySetsForViewports) {
          return 'failed';
        }
        s.viewportGridService.setDisplaySetsForViewports(
          s.hangingProtocolService?.getViewportsRequireUpdate?.(target.viewportId, uid) ?? [
            { viewportId: target.viewportId, displaySetInstanceUIDs: [uid] },
          ]
        );
      }
      const { viewportId } = target;
      s.viewportGridService.setActiveViewportId(viewportId);
      const isThere = (): boolean => {
        const id = csOf(s, viewportId)?.getCurrentImageId?.();
        return (
          !!id &&
          sopInstanceOf(id, instancesOf(set)) === image.sopInstanceUid &&
          frameOf(id) === image.frame
        );
      };
      const go = () => {
        const cs = canShow(viewportId, set);
        const reference = cs && referenceFor(cs, set, image);
        if (cs && reference) {
          cs.setViewReference?.(reference);
          cs.render?.();
        }
      };
      const arrive = async (): Promise<boolean> => {
        for (let n = 0; stillWanted(); n++) {
          if (isThere()) {
            return true;
          }
          if (Date.now() > until) {
            return false;
          }
          // Asked again while the series is still being hung: a viewport not ready drops it.
          if (n % 5 === 0) {
            go();
          }
          await sleep(win, 60);
        }
        return false;
      };
      if (!(await arrive())) {
        return 'failed';
      }
      // OHIF puts its own remembered image over a series just hung, a moment later.
      const stays = async (after: number): Promise<boolean> => {
        await sleep(win, after);
        return arrive();
      };
      if (hung && !((await stays(VIEW_SETTLE_MS)) && (await stays(VIEW_LATE_SETTLE_MS)))) {
        return 'failed';
      }
      return 'shown';
    } catch (_) {
      return 'failed';
    }
  };

  const forget: ViewerPlace['forget'] = (panes, held) => {
    try {
      hanging?.forget(panes, held?.grid ?? null);
    } catch (_) {
      /* the viewer keeps what it remembers */
    }
  };

  return { capture, restore, series, selection, line, seeLines, findImage, openImage, forget };
}
