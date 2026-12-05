/**
 * RS-36 (ct-analysis-system D-386): reads a series' images for the 3D view's
 * volume and builds it (anatomyVolume), once per series for every 3D view on
 * the page: the Anatomy tab's and the grid's cell share it.
 *
 * Only when a reader asks for the volume (the 3D view's Volume switch), never
 * when a study opens: a thin series is hundreds of megabytes. The images come
 * through the viewer's own loader (the session hands in cornerstone's, which
 * fetches them after the stacks' own: volumeLoader, D-387), asked for in slice
 * order a few ahead of the one being laid, so only that window is in flight;
 * an image the stacks have read already comes from their cache.
 *
 * The images must lie on the series' labelmap grid as the anatomy layers'
 * do (placeSlices); a series that does not is refused with why, and so is a
 * tilted one. The reader's look (preset, table, shadows) is kept in this
 * browser.
 *
 * No window, React, OHIF or vtk.js here: the session hands in what it needs.
 */
import type { ImageGeometry } from './anatomyGeometry';
import {
  BODY_WINDOW_ABOVE_HU,
  MAX_TEXTURE_DIM,
  VOXEL_BUDGET,
  blockMeans,
  bodyBlocks,
  bodyWindow,
  createZResampler,
  displayGeometry,
  findTable,
  gridAxes,
  growInPlane,
  parsePreset,
  placeSlices,
  planDisplay,
  readLook,
  setTableShown,
  VOLUME_PRESETS,
  type DisplayVolume,
  type ParsedPreset,
  type VolumePreset,
  type VolumeGrid,
  type VolumeLook,
  type VolumeState,
} from './anatomyVolume';

/** An image as the viewer read it. */
export interface LoadedImage {
  rows: number;
  columns: number;
  /** Its stored values, row by row; HU = value x slope + intercept. */
  pixels: ArrayLike<number>;
  slope: number;
  intercept: number;
}

export interface VolumeSourceDeps {
  /** The image ids of a series (its display set's), or null when the viewer has none. */
  imageIdsFor(seriesUID: string): string[] | null;
  /** An image's plane, or null while the viewer does not know it. */
  planeOf(imageId: string): ImageGeometry | null;
  /** Reads an image; null when it was given up (isCancelled) before it was read. */
  loadImage(imageId: string, isCancelled: () => boolean): Promise<LoadedImage | null>;
  /** Hands the page back for a moment between slices. */
  yieldNow?: () => Promise<void>;
  /** The reader's look, kept in this browser. */
  storage?: { get(): string | null; set(value: string): void } | null;
  /** How many images are asked for beyond the one being laid. */
  ahead?: number;
  /** The voxel budget (tests: small). */
  budget?: number;
  /** Cornerstone's CT presets (its VIEWPORT_PRESETS): the 3D view offers those of VOLUME_PRESETS it has. */
  presets?: VolumePreset[];
}

export interface VolumeSource {
  /** A series' volume: idle until opened. */
  state(seriesUID: string): VolumeState;
  /** Read and build a series' volume, unless read or being read (a failed one is read again). */
  open(seriesUID: string, grid: VolumeGrid, maxDim?: number): void;
  look(): VolumeLook;
  setLook(patch: Partial<VolumeLook>): void;
  /** The presets on offer, in VOLUME_PRESETS' order: those the viewer has and that read. */
  presets(): Array<{ name: string; label: string }>;
  /** A preset's numbers, or null when the viewer has no such preset. */
  preset(name: string): ParsedPreset | null;
  subscribe(listener: () => void): () => void;
  /** Bumps on every change, for React. */
  version(): number;
  /** Another study: every volume dropped, every read given up. */
  clear(): void;
  harnessState(): Record<string, unknown>;
}

/** Images asked for beyond the one being laid. */
export const AHEAD = 8;
/** A series not opened: one object, so a view's effects do not see a new one at every render. */
const IDLE: VolumeState = { status: 'idle' };

const gridKey = (seriesUID: string, grid: VolumeGrid) =>
  `${seriesUID}|${grid.shape.join('x')}|${grid.affineRAS.flat().join(',')}`;

/** A read's images: asked for, answered and failed (counts, for the harness while it reads). */
interface Reads {
  asked: number;
  answered: number;
  failed: number;
}

interface Entry {
  key: string;
  token: object;
  state: VolumeState;
  reads: Reads;
}

export function createVolumeSource(deps: VolumeSourceDeps): VolumeSource {
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let ver = 0;
  let look = readLook(deps.storage?.get() ?? null);
  const yieldNow = deps.yieldNow ?? (() => Promise.resolve());
  const ahead = Math.max(1, deps.ahead ?? AHEAD);
  const budget = deps.budget ?? VOXEL_BUDGET;
  const parsed = new Map<string, ParsedPreset>();
  for (const p of deps.presets ?? []) {
    const read = parsePreset(p);
    if (read && VOLUME_PRESETS.some(v => v.name === read.name) && !parsed.has(read.name)) {
      parsed.set(read.name, read);
    }
  }
  const offered = VOLUME_PRESETS.filter(p => parsed.has(p.name));

  const bump = () => {
    ver++;
    listeners.forEach(l => l());
  };

  async function build(
    seriesUID: string,
    grid: VolumeGrid,
    maxDim: number,
    token: object,
    reads: Reads
  ) {
    const alive = () => entries.get(seriesUID)?.token === token;
    const set = (state: VolumeState) => {
      const e = entries.get(seriesUID);
      if (e && e.token === token) {
        e.state = state;
        bump();
      }
    };
    const axes = gridAxes(grid.affineRAS);
    if (!axes.square) {
      return set({ status: 'refused', reason: 'its slices are tilted' });
    }
    const ids = deps.imageIdsFor(seriesUID) ?? [];
    const placed = placeSlices(
      grid,
      ids.map(id => deps.planeOf(id))
    );
    if (!placed.ok) {
      return set({ status: 'refused', reason: placed.reason });
    }
    const [nK, nJ, nI] = grid.shape;
    const plan = planDisplay([nI, nJ, nK], axes.spacing, budget, maxDim);
    if (!plan.fits) {
      return set({ status: 'refused', reason: 'the series is too large to draw' });
    }
    const geometry = displayGeometry(axes, plan);
    const plane = plan.dims[0] * plan.dims[1];
    const values = new Int16Array(plan.voxels);
    const z = createZResampler({
      plane,
      slices: nK,
      upsample: plan.upsample,
      slab: plan.slab,
      out: values,
    });
    const blocks = bodyBlocks(nI, nJ);
    const blockPlane = blocks.across * blocks.down;
    const above = new Uint8Array(blockPlane * nK);
    const cancelled = () => !alive();
    const asked: Array<Promise<LoadedImage | null> | null> = new Array(nK).fill(null);
    const ask = (k: number) => {
      if (k < nK && !asked[k]) {
        const p = deps.loadImage(ids[placed.slot[k]], cancelled);
        reads.asked++;
        // Counted as it settles; awaited in order below, so a later one failing first is not left
        // unhandled meanwhile.
        p.then(
          () => void reads.answered++,
          () => void reads.failed++
        );
        asked[k] = p;
      }
    };
    for (let k = 0; k < Math.min(nK, ahead); k++) {
      ask(k);
    }
    set({ status: 'loading', read: 0, total: nK });
    for (let k = 0; k < nK; k++) {
      ask(k + ahead);
      let img: LoadedImage | null;
      try {
        img = await asked[k];
      } catch (_) {
        return set({ status: 'failed', reason: 'an image could not be read' });
      }
      asked[k] = null;
      if (!alive() || !img) {
        return;
      }
      if (img.rows !== nJ || img.columns !== nI || img.pixels.length < nI * nJ) {
        return set({ status: 'refused', reason: "an image does not cover its labelmap's slice" });
      }
      const slope = Number.isFinite(img.slope) ? img.slope : 1;
      const intercept = Number.isFinite(img.intercept) ? img.intercept : 0;
      z.push(
        blockMeans(
          img.pixels,
          slope,
          intercept,
          nI,
          nJ,
          placed.flipColumns,
          placed.flipRows,
          plan.inPlane,
          true
        ).values
      );
      const coarse = blockMeans(
        img.pixels,
        slope,
        intercept,
        nI,
        nJ,
        placed.flipColumns,
        placed.flipRows,
        blocks.factor,
        false
      ).values;
      const base = k * blockPlane;
      for (let q = 0; q < blockPlane; q++) {
        above[base + q] = coarse[q] > BODY_WINDOW_ABOVE_HU ? 1 : 0;
      }
      if (k === nK - 1 || k % 4 === 3) {
        set({ status: 'loading', read: k + 1, total: nK });
        await yieldNow();
        if (!alive()) {
          return;
        }
      }
    }
    z.finish();
    set({ status: 'building' });
    await yieldNow();
    if (!alive()) {
      return;
    }
    const body = growInPlane(
      bodyWindow(above, blocks.across, blocks.down, nK),
      blocks.across,
      blocks.down,
      nK
    );
    const table = findTable(values, plan, body, blocks, nK);
    setTableShown(values, table, look.table);
    const volume: DisplayVolume = {
      key: gridKey(seriesUID, grid),
      geometry,
      plan,
      values,
      table,
      revision: 0,
      images: nK,
      sliceMm: axes.spacing[2],
    };
    set({ status: 'ready', volume });
  }

  return {
    state(seriesUID) {
      return entries.get(seriesUID)?.state ?? IDLE;
    },
    open(seriesUID, grid, maxDim = MAX_TEXTURE_DIM) {
      const key = gridKey(seriesUID, grid);
      const known = entries.get(seriesUID);
      if (known && known.key === key && known.state.status !== 'failed') {
        return;
      }
      const token = {};
      const reads: Reads = { asked: 0, answered: 0, failed: 0 };
      entries.set(seriesUID, {
        key,
        token,
        state: { status: 'loading', read: 0, total: grid.shape[0] },
        reads,
      });
      bump();
      build(seriesUID, grid, maxDim, token, reads).catch(() => {
        const e = entries.get(seriesUID);
        if (e && e.token === token) {
          e.state = { status: 'failed', reason: 'the volume could not be built' };
          bump();
        }
      });
    },
    look: () => look,
    presets: () => offered,
    preset: name => parsed.get(name) ?? null,
    setLook(patch) {
      const next = readLook(JSON.stringify({ ...look, ...patch }));
      if (
        next.preset === look.preset &&
        next.table === look.table &&
        next.shadows === look.shadows
      ) {
        return;
      }
      const tableChanged = next.table !== look.table;
      look = next;
      try {
        deps.storage?.set(JSON.stringify(look));
      } catch (_) {
        /* a private window */
      }
      if (tableChanged) {
        entries.forEach(e => {
          if (
            e.state.status === 'ready' &&
            setTableShown(e.state.volume.values, e.state.volume.table, look.table)
          ) {
            e.state.volume.revision++;
          }
        });
      }
      bump();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => ver,
    clear() {
      if (!entries.size) {
        return;
      }
      entries.clear();
      bump();
    },
    harnessState() {
      return {
        look,
        budget,
        volumes: [...entries.values()].map(e => {
          const s = e.state;
          if (s.status !== 'ready') {
            return {
              status: s.status,
              ...(s.status === 'loading'
                ? { read: s.read, total: s.total, reads: { ...e.reads } }
                : {}),
            };
          }
          const v = s.volume;
          return {
            status: 'ready',
            images: v.images,
            dims: v.plan.dims,
            spacing: v.geometry.spacing.map(x => Math.round(x * 1000) / 1000),
            inPlane: v.plan.inPlane,
            upsample: v.plan.upsample,
            slab: v.plan.slab,
            table: { voxels: v.table.indices.length, hidden: v.table.hidden },
            revision: v.revision,
          };
        }),
      };
    },
  };
}
