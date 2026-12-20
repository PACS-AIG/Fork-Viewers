import { act, fireEvent } from '@testing-library/react';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { createHash } from 'crypto';
import { gunzipSync, gzipSync } from 'zlib';
import type { RsController, RsSnapshot } from '../rsController';
import { createRsHost } from '../rsHost';
import { makeEvidence, makeInbox, makeReport, makeVersions } from '../testDocs';
import type { SceneLook, SceneVolumeLook, SurfaceScene } from './anatomy3dScene';
import {
  CONTAINER_OPACITY,
  OTHERS_OPACITY,
  VASCULAR_OTHERS_OPACITY,
  anatomy3dHarness,
  looksFor,
  setSceneFactory,
  setVolumeSource,
  surfaceStatusLine,
  vascularLooksFor,
  volumeLooksFor,
  wrapsOthers,
  type SceneFactory,
} from './Anatomy3DView';
import type { DisplayVolume, VolumePreset } from './anatomyVolume';
import { createVolumeSource, type VolumeSourceDeps } from './anatomyVolumeSource';
import { Anatomy3DViewport } from './Anatomy3DViewport';
import { createAnatomy3dCell, type Anatomy3dCell } from './anatomy3dCell';
import { readAnatomy } from './anatomyContract';
import {
  createAnatomyStore,
  type AnatomyClient,
  type AnatomySnapshot,
  type AnatomyTask,
} from './anatomyStore';
import { overlayRect, surfacesOffered } from './AnatomyTab';
import {
  AFFINE,
  CAVITIES,
  GRID,
  ORGANS,
  SERIES,
  STUDY,
  VERTEBRAE,
  fakeViewerServices,
  gridImages,
  makeAnatomyDoc,
  makeNifti,
  makeSurfaces,
} from './anatomyTestData';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flush = async (n = 30) => {
  for (let i = 0; i < n; i++) {
    await new Promise(r => setTimeout(r, 0));
  }
};
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

function fakeController() {
  let state: RsSnapshot = {
    phase: 'ready',
    reason: null,
    docs: {
      report: makeReport(),
      versions: makeVersions(),
      inbox: makeInbox(),
      evidence: makeEvidence(),
    },
    selection: null,
    copilotOpen: false,
    tab: 'draft',
    collapsed: false,
    busy: false,
    notice: null,
    canRetry: false,
  };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<RsSnapshot>) => {
    state = { ...state, ...patch };
    listeners.forEach(l => l());
  };
  const c = {
    getSnapshot: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    setTab: jest.fn((tab: RsSnapshot['tab']) => set({ tab })),
    offerTab: jest.fn((tab: RsSnapshot['tab']) => set({ tab })),
    setCollapsed: jest.fn((collapsed: boolean) => set({ collapsed })),
    toggleCopilot: jest.fn(() => true),
    closeCopilot: jest.fn(),
    select: jest.fn(),
    moveSelection: jest.fn(),
    dismissNotice: jest.fn(),
    harnessState: () => ({}),
  };
  return c as unknown as RsController & typeof c;
}

/** The study's anatomy, with surfaces for the organs and the body cavities unless `plain`. */
function store(plain = false) {
  const base: Record<string, number[]> = {
    trunk_cavities: CAVITIES,
    total: ORGANS,
    vertebrae_pp: VERTEBRAE,
  };
  const surfaces: Record<string, ReturnType<typeof makeSurfaces>> = plain
    ? {}
    : {
        total: makeSurfaces('total', [
          { value: 1, centre: [-4, -4, 16] },
          { value: 2, centre: [4, 4, 19], size: 2 },
        ]),
        trunk_cavities: makeSurfaces('trunk_cavities', [
          { value: 1, centre: [0, 0, 20], size: 10 },
        ]),
      };
  const files: Record<string, Uint8Array> = {};
  const raw = makeAnatomyDoc();
  for (const lm of raw.series[0].labelmaps as Array<{
    task: string;
    sha256: string;
    labels: Array<{ value: number; surface?: unknown }>;
    surfaces?: unknown;
    surfacesWithheld?: string;
  }>) {
    const f = new Uint8Array(
      gzipSync(makeNifti({ dims: [GRID.nx, GRID.ny, GRID.nz], data: base[lm.task], sform: AFFINE }))
    );
    files[`0.${lm.task}.labels.nii.gz`] = f;
    lm.sha256 = sha(f);
    const fx = surfaces[lm.task];
    if (fx) {
      const gz = new Uint8Array(gzipSync(fx.bytes));
      files[`0.${lm.task}.surfaces.bin.gz`] = gz;
      lm.surfaces = fx.describe(sha(gz));
      lm.labels.forEach(l => (l.surface = fx.index[l.value]));
    } else if (!plain) {
      lm.surfacesWithheld = 'no surface below 8 voxels';
    }
  }
  return createAnatomyStore({
    client: {
      anatomy: (async () => readAnatomy(raw, 'clinical')) as AnatomyClient['anatomy'],
      anatomyFile: async (_s: string, b: string) => files[b],
    },
    digest: async b => sha(b),
    gunzip: async b => new Uint8Array(gunzipSync(b)),
    studyRef: () => 'ref',
  });
}

/** The pane in a report column on the window's right (the dock's place), 400 px wide below a 48 px header. */
function mount(
  controller: RsController,
  anatomy: ReturnType<typeof createAnatomyStore>,
  anatomy3dCell: Anatomy3dCell | null = null
) {
  const column = document.createElement('section');
  document.body.append(column);
  column.getBoundingClientRect = () =>
    ({
      height: 720,
      width: 400,
      top: 48,
      left: 624,
      right: 1024,
      bottom: 768,
      x: 624,
      y: 48,
      toJSON() {},
    }) as DOMRect;
  let host: ReturnType<typeof createRsHost> | null = null;
  act(() => {
    host = createRsHost({
      win: window,
      column,
      controller,
      anatomy,
      anatomy3dCell,
      setInset: () => {},
      review: true,
    });
  });
  return { column, destroy: () => act(() => host?.destroy()) };
}

/** Stand-in scenes: what each was given, and whether it was let go. */
function fakeScenes(webgl = true, webgl2 = true) {
  const made: Array<{
    container: HTMLElement;
    meshes: Map<string, number>;
    looks: Map<string, SceneLook>;
    resets: number;
    disposed: boolean;
    volume: DisplayVolume | null;
    volumeRevision: number;
    volumeLook: SceneVolumeLook | null;
    volumeLooks: number;
    volumeVisible: boolean;
    light: boolean;
  }> = [];
  const factory: SceneFactory = async container => {
    if (!webgl) {
      return null;
    }
    const rec = {
      container,
      meshes: new Map<string, number>(),
      looks: new Map<string, SceneLook>(),
      resets: 0,
      disposed: false,
      volume: null as DisplayVolume | null,
      volumeRevision: -1,
      volumeLook: null as SceneVolumeLook | null,
      volumeLooks: 0,
      volumeVisible: false,
      light: false,
    };
    made.push(rec);
    const scene: SurfaceScene = {
      addMeshes: ms =>
        ms.forEach(m => rec.meshes.has(m.key) || rec.meshes.set(m.key, m.triangles.length / 3)),
      setLooks: ls => ls.forEach(l => rec.looks.set(l.key, l)),
      setVolume: v => {
        rec.volume = v;
        rec.volumeRevision = v ? v.revision : -1;
      },
      setVolumeLook: l => {
        rec.volumeLook = l;
        rec.volumeLooks++;
      },
      setVolumeVisible: v => (rec.volumeVisible = v),
      volumeLimits: () => ({ webgl2, maxDim: webgl2 ? 2048 : 0 }),
      setBackground: light => (rec.light = light),
      resetView: () => rec.resets++,
      resize: () => {},
      dispose: () => (rec.disposed = true),
      stats: () => {
        const shown = [...rec.looks.values()].filter(l => l.visible && rec.meshes.has(l.key));
        return {
          actors: rec.meshes.size,
          visibleActors: shown.length,
          seeThroughActors: shown.filter(l => l.opacity < 1).length,
          glossyActors: shown.filter(l => l.gloss).length,
          triangles: [...rec.meshes.values()].reduce((n, t) => n + t, 0),
          visibleTriangles: shown.reduce((n, l) => n + (rec.meshes.get(l.key) ?? 0), 0),
          background: rec.light ? ('light' as const) : ('dark' as const),
          volume: rec.volume
            ? {
                visible: rec.volumeVisible,
                dims: rec.volume.plan.dims,
                revision: rec.volumeRevision,
                preset: rec.volumeLook?.preset.name ?? null,
                mip: Boolean(rec.volumeLook?.preset.mip),
                shadows: Boolean(rec.volumeLook?.shadows),
              }
            : null,
        };
      },
    };
    return scene;
  };
  return { made, factory };
}

const look = (rec: { looks: Map<string, SceneLook> }, key: string) => {
  const l = rec.looks.get(key);
  return l ? [l.visible, l.opacity] : null;
};

afterEach(() => {
  setSceneFactory(null);
  setVolumeSource(null);
  document.body.innerHTML = '';
});

describe("the Anatomy tab's 3D view (RS-36, contract 1.17)", () => {
  it('offers 3D only for a series with surfaces; draws them in the tab as the tab colours and switches them', async () => {
    const { made, factory } = fakeScenes();
    setSceneFactory(factory);
    const plain = store(true);
    const a = mount(fakeController(), plain);
    await act(async () => {
      plain.enter(STUDY);
      await flush();
    });
    expect(a.column.querySelector('[data-rs-anatomy]')).not.toBeNull();
    expect(a.column.querySelector('[data-rs-anatomy-3d-open]')).toBeNull();
    a.destroy();

    const s = store();
    const { column, destroy } = mount(fakeController(), s);
    await act(async () => {
      s.enter(STUDY);
      await flush();
    });
    const open = column.querySelector('[data-rs-anatomy-3d-open="0"]') as HTMLButtonElement;
    expect(open.textContent).toBe('3D');
    expect(open.getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      fireEvent.click(open);
      await flush();
    });
    expect(open.getAttribute('aria-pressed')).toBe('true');
    expect(column.querySelector('[data-rs-anatomy-3d="inline"]')).not.toBeNull();
    expect(made).toHaveLength(1);
    const scene = made[0];
    expect(column.contains(scene.container)).toBe(true);
    expect([...scene.meshes.entries()].sort()).toEqual([
      ['0/total/1', 4],
      ['0/total/2', 4],
      ['0/trunk_cavities/1', 4],
    ]);
    // The tab's colours; the body cavities hidden as their task is.
    const snap = s.getSnapshot();
    expect(scene.looks.get('0/total/1')?.color).toEqual(snap.structures['0/total/1'].color);
    expect(look(scene, '0/total/1')).toEqual([true, 1]);
    expect(look(scene, '0/total/2')).toEqual([true, 1]);
    expect(look(scene, '0/trunk_cavities/1')).toEqual([false, CONTAINER_OPACITY]);
    const status = () => column.querySelector('[data-rs-anatomy-3d-status]')?.textContent;
    expect(status()).toBe(
      '3 structures, 12 triangles · Vertebrae: no surfaces (no surface below 8 voxels)'
    );
    expect(anatomy3dHarness()).toMatchObject({
      open: true,
      enlarged: false,
      webgl: true,
      actors: 3,
      visibleActors: 2,
      triangles: 12,
      visibleTriangles: 8,
    });

    // The tab's switches, a structure's and a task's.
    act(() => {
      fireEvent.click(
        column.querySelector('[data-rs-structure="total/1"] input[type="checkbox"]')!
      );
    });
    expect(look(scene, '0/total/1')).toEqual([false, 1]);
    act(() => {
      fireEvent.click(column.querySelector('[data-rs-anatomy-task-toggle="trunk_cavities"]')!);
    });
    // Shown, a body cavity is see-through: it wraps the organs.
    expect(look(scene, '0/trunk_cavities/1')).toEqual([true, CONTAINER_OPACITY]);
    // The structure pointed at in the table stays solid, the others fade; a hidden one is never lit.
    act(() => {
      fireEvent.mouseEnter(column.querySelector('[data-rs-structure="total/2"]')!);
    });
    expect(look(scene, '0/total/2')).toEqual([true, 1]);
    expect(look(scene, '0/trunk_cavities/1')).toEqual([true, OTHERS_OPACITY]);
    act(() => {
      fireEvent.mouseLeave(column.querySelector('[data-rs-structure="total/2"]')!);
      fireEvent.mouseEnter(column.querySelector('[data-rs-structure="total/1"]')!);
    });
    expect(look(scene, '0/total/2')).toEqual([true, 1]);
    expect(look(scene, '0/trunk_cavities/1')).toEqual([true, CONTAINER_OPACITY]);
    // The cavity itself in the spotlight is solid.
    act(() => {
      fireEvent.mouseLeave(column.querySelector('[data-rs-structure="total/1"]')!);
    });
    act(() => {
      fireEvent.click(column.querySelector('[data-rs-anatomy-task="trunk_cavities"] .prs-fold')!);
    });
    act(() => {
      fireEvent.mouseEnter(column.querySelector('[data-rs-structure="trunk_cavities/1"]')!);
    });
    expect(look(scene, '0/trunk_cavities/1')).toEqual([true, 1]);
    expect(look(scene, '0/total/2')).toEqual([true, OTHERS_OPACITY]);

    act(() => {
      fireEvent.click(column.querySelector('[data-rs-anatomy-3d-reset]')!);
    });
    expect(scene.resets).toBe(1);
    // The 3D button again closes it and lets the scene go.
    act(() => {
      fireEvent.click(open);
    });
    expect(column.querySelector('[data-rs-anatomy-3d]')).toBeNull();
    expect(scene.disposed).toBe(true);
    expect(anatomy3dHarness()).toBeNull();
    destroy();
  });

  it("lets the picked-out structure go in 3D from the tab's Show all, enlarged too", async () => {
    const { made, factory } = fakeScenes();
    setSceneFactory(factory);
    const s = store();
    const { column, destroy } = mount(fakeController(), s);
    await act(async () => {
      s.enter(STUDY);
      await flush();
    });
    await act(async () => {
      fireEvent.click(column.querySelector('[data-rs-anatomy-3d-open="0"]')!);
      await flush();
    });
    const showAll = () =>
      column.querySelector('[data-rs-anatomy-show-all]') as HTMLButtonElement | null;
    const name = (k: string) =>
      column.querySelector(`[data-rs-structure="${k}"] .prs-structure`) as HTMLButtonElement;
    // The spleen's name clicked: picked out in 3D, the others faded; Show all brings them back.
    act(() => {
      fireEvent.click(name('total/2'));
    });
    expect(look(made[0], '0/total/1')).toEqual([true, OTHERS_OPACITY]);
    act(() => {
      fireEvent.click(showAll()!);
    });
    expect(s.getSnapshot().selected).toBeNull();
    expect(look(made[0], '0/total/1')).toEqual([true, 1]);
    expect(look(made[0], '0/total/2')).toEqual([true, 1]);
    // Enlarged, the view sits beside the pane: the tab's Show all reaches it, and it stays open.
    act(() => {
      fireEvent.click(name('total/2'));
    });
    await act(async () => {
      fireEvent.click(column.querySelector('[data-rs-anatomy-3d-enlarge]')!);
      await flush();
    });
    const big = made[1];
    expect(look(big, '0/total/1')).toEqual([true, OTHERS_OPACITY]);
    act(() => {
      fireEvent.click(showAll()!);
    });
    expect(look(big, '0/total/1')).toEqual([true, 1]);
    expect(document.querySelector('[data-rs-anatomy-3d-overlay]')).not.toBeNull();
    destroy();
  });

  it("enlarges over the images beside the report column, keeps the tab's switches at hand, and goes back with Esc", async () => {
    const { made, factory } = fakeScenes();
    setSceneFactory(factory);
    const s = store();
    const { column, destroy } = mount(fakeController(), s);
    await act(async () => {
      s.enter(STUDY);
      await flush();
    });
    await act(async () => {
      fireEvent.click(column.querySelector('[data-rs-anatomy-3d-open="0"]')!);
      await flush();
    });
    await act(async () => {
      fireEvent.click(column.querySelector('[data-rs-anatomy-3d-enlarge]')!);
      await flush();
    });
    const overlay = document.querySelector('[data-rs-anatomy-3d-overlay]') as HTMLElement;
    expect(overlay).not.toBeNull();
    expect(column.contains(overlay)).toBe(false);
    // Left of the column, as tall as it (jsdom's window is 1024 x 768).
    expect([
      overlay.style.left,
      overlay.style.top,
      overlay.style.width,
      overlay.style.height,
    ]).toEqual(['8px', '56px', '608px', '704px']);
    expect(overlay.querySelector('[data-rs-anatomy-3d="enlarged"]')).not.toBeNull();
    expect(column.querySelector('[data-rs-anatomy-3d-away]')).not.toBeNull();
    expect(column.querySelector('[data-rs-anatomy-3d="inline"]')).toBeNull();
    expect(made).toHaveLength(2);
    expect(made[0].disposed).toBe(true);
    const big = made[1];
    expect(overlay.contains(big.container)).toBe(true);
    expect(big.meshes.size).toBe(3);
    expect(document.activeElement?.textContent).toBe('Back to the pane');
    expect(anatomy3dHarness()).toMatchObject({ enlarged: true, actors: 3 });
    // The tab's switches reach it.
    act(() => {
      fireEvent.click(
        column.querySelector('[data-rs-structure="total/2"] input[type="checkbox"]')!
      );
    });
    expect(look(big, '0/total/2')).toEqual([false, 1]);
    // Esc in it goes back to the pane, and goes no further (OHIF's Esc, the spotlight's).
    const seen: string[] = [];
    const listen = (e: KeyboardEvent) => seen.push(e.key);
    document.addEventListener('keydown', listen);
    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      await flush();
    });
    document.removeEventListener('keydown', listen);
    expect(seen).toEqual([]);
    expect(document.querySelector('[data-rs-anatomy-3d-overlay]')).toBeNull();
    expect(big.disposed).toBe(true);
    expect(column.querySelector('[data-rs-anatomy-3d="inline"]')).not.toBeNull();
    expect(document.activeElement?.getAttribute('data-rs-anatomy-3d-enlarge')).toBe('');
    expect(made).toHaveLength(3);
    // Enlarged again, its × closes it altogether.
    await act(async () => {
      fireEvent.click(column.querySelector('[data-rs-anatomy-3d-enlarge]')!);
      await flush();
    });
    act(() => {
      fireEvent.click(
        document.querySelector('[data-rs-anatomy-3d-overlay] [data-rs-anatomy-3d-close]')!
      );
    });
    expect(document.querySelector('[data-rs-anatomy-3d-overlay]')).toBeNull();
    expect(column.querySelector('[data-rs-anatomy-3d]')).toBeNull();
    expect(column.querySelector('[data-rs-anatomy-3d-away]')).toBeNull();
    expect(made.every(m => m.disposed)).toBe(true);
    destroy();
  });

  it("puts the model in the viewer's grid while the cell is on: the 3D button works the cell, whose viewport draws it", async () => {
    const { made, factory } = fakeScenes();
    setSceneFactory(factory);
    const s = store();
    const v = fakeViewerServices({ numRows: 1, numCols: 1, ids: ['ax'] });
    let kept: string | null = null;
    const cell = createAnatomy3dCell({
      services: v.services,
      store: s,
      storage: { get: () => kept, set: value => (kept = value) },
      webgl: () => true,
      lookMs: 0,
    });
    const { column, destroy } = mount(fakeController(), s, cell);
    await act(async () => {
      s.enter(STUDY);
      cell.enter(STUDY);
      await flush();
    });
    // The surfaces are offered: the protocol's layout gains the cell.
    expect(v.layout()).toBe('1x2');
    const open = column.querySelector('[data-rs-anatomy-3d-open="0"]') as HTMLButtonElement;
    expect(open.hasAttribute('data-rs-anatomy-3d-grid')).toBe(true);
    expect(open.getAttribute('aria-pressed')).toBe('true');
    expect(open.title).toBe('Take the 3D model out of the viewports');
    // The 3D button takes it out (no view in the tab), and puts it back.
    await act(async () => {
      fireEvent.click(open);
      await flush();
    });
    expect(v.layout()).toBe('1x1');
    expect(open.getAttribute('aria-pressed')).toBe('false');
    expect(column.querySelector('[data-rs-anatomy-3d]')).toBeNull();
    await act(async () => {
      fireEvent.click(open);
      await flush();
    });
    expect(v.layout()).toBe('1x2');

    // The cell's viewport, as OHIF's grid mounts it in a pane beside an image's: the model, never the pane's.
    const page = document.createElement('div');
    document.body.append(page);
    const paneSaw: string[] = [];
    const root = createRoot(page);
    await act(async () => {
      root.render(
        <div data-cy="viewport-grid">
          <div data-pane="image" />
          <div
            data-pane="cell"
            onPointerDown={() => paneSaw.push('pointerdown')}
            onClick={() => paneSaw.push('click')}
            onDoubleClick={() => paneSaw.push('dblclick')}
            onWheel={() => paneSaw.push('wheel')}
          >
            <div>
              <div data-cy="viewport-pane">
                <Anatomy3DViewport />
              </div>
            </div>
          </div>
        </div>
      );
      await flush();
    });
    const ohifGrid = page.querySelector('[data-cy="viewport-grid"]') as HTMLElement;
    const imagePane = page.querySelector('[data-pane="image"]') as HTMLElement;
    const cellPane = page.querySelector('[data-pane="cell"]') as HTMLElement;
    const cellRoot = page.querySelector('[data-rs-anatomy-3d-cell]') as HTMLElement;
    const view = page.querySelector('[data-rs-anatomy-3d="viewport"]') as HTMLElement;
    expect(view).not.toBeNull();
    expect(made.at(-1)?.meshes.size).toBe(3);
    const scenes = made.length;
    expect(anatomy3dHarness()).toMatchObject({
      open: true,
      enlarged: false,
      where: 'viewport',
      webgl: true,
      actors: 3,
    });
    const inCell = page.querySelector('[data-rs-anatomy-3d-view]') as HTMLElement;
    fireEvent.pointerDown(inCell);
    fireEvent.click(inCell);
    fireEvent.wheel(inCell);
    expect(paneSaw).toEqual([]);
    const enlarge = view.querySelector('[data-rs-anatomy-3d-enlarge]') as HTMLButtonElement;
    const foot = view.querySelector('.prs-3d-foot') as HTMLElement;
    expect(enlarge.textContent).toBe('Enlarge');
    expect(enlarge.title).toBe('Over the whole grid (or double-click the model)');
    expect(foot.textContent).toBe(
      'Drag to turn, scroll to zoom, double-click to enlarge. Display surfaces only: never for measuring.'
    );
    const state = () => ({
      cell: cellRoot.getAttribute('data-rs-anatomy-3d-cell'),
      pane: cellPane.hasAttribute('data-rs-anatomy-3d-enlarged'),
      grid: ohifGrid.hasAttribute('data-rs-anatomy-3d-enlarged-grid'),
      button: enlarge.textContent,
    });
    const small = { cell: '', pane: false, grid: false, button: 'Enlarge' };
    const big = { cell: 'enlarged', pane: true, grid: true, button: 'Back to the grid' };
    const dbl = async (el: HTMLElement) =>
      act(async () => {
        fireEvent.doubleClick(el);
        await flush();
      });
    const click = async (el: HTMLElement) =>
      act(async () => {
        fireEvent.click(el);
        await flush();
      });

    // A double click on the model lays the cell over the whole grid, as a 2D viewport's does, though not OHIF's
    // one-up (the pane never hears of it): the same scene, its turn and zoom kept, and the keys on its button.
    await dbl(inCell);
    expect(state()).toEqual(big);
    expect(paneSaw).toEqual([]);
    expect(imagePane.hasAttribute('data-rs-anatomy-3d-enlarged')).toBe(false);
    expect(made.length).toBe(scenes);
    expect(made.at(-1)?.disposed).toBe(false);
    expect(anatomy3dHarness()).toMatchObject({ enlarged: true, where: 'viewport', webgl: true });
    expect(document.activeElement).toBe(enlarge);
    expect(enlarge.title).toBe('Back to its place in the grid (or double-click the model)');
    expect(foot.textContent).toBe(
      'Drag to turn, scroll to zoom, double-click to go back. Display surfaces only: never for measuring.'
    );
    // A double click on the bar is not the model's.
    await dbl(view.querySelector('[data-rs-anatomy-3d-status]') as HTMLElement);
    expect(state()).toEqual(big);
    // Esc lays it back, the keys on its button or on the page (a drag on the model leaves them there), and neither
    // OHIF's keys nor the spotlight's hear of it.
    const pageKeys: string[] = [];
    const onKey = (e: KeyboardEvent) => pageKeys.push(e.key);
    document.addEventListener('keydown', onKey);
    const esc = async (el: Element) =>
      act(async () => {
        fireEvent.keyDown(el, { key: 'Escape' });
        await flush();
      });
    await esc(enlarge);
    expect(state()).toEqual(small);
    await dbl(inCell);
    await esc(document.body);
    expect(state()).toEqual(small);
    expect(pageKeys).toEqual([]);
    // Not while the keys are in the report (a text field), a menu or a dialog: theirs.
    await dbl(inCell);
    const field = document.createElement('textarea');
    document.body.append(field);
    await esc(field);
    expect(state()).toEqual(big);
    expect(pageKeys).toEqual(['Escape']);
    // Nor when another took it first (the Copilot's Esc closes the Copilot).
    const first = (e: KeyboardEvent) => e.preventDefault();
    window.addEventListener('keydown', first, true);
    await act(async () => {
      fireEvent.click(enlarge);
      await flush();
    });
    await dbl(inCell);
    expect(state()).toEqual(big);
    await esc(document.body);
    expect(state()).toEqual(big);
    window.removeEventListener('keydown', first, true);
    await esc(document.body);
    expect(state()).toEqual(small);
    document.removeEventListener('keydown', onKey);
    // The button both ways; the double click back.
    await click(enlarge);
    expect(state()).toEqual(big);
    await click(enlarge);
    expect(state()).toEqual(small);
    await dbl(inCell);
    expect(state()).toEqual(big);
    await dbl(inCell);
    expect(state()).toEqual(small);
    expect(made.length).toBe(scenes);

    // Enlarged, its x takes the cell out of the grid; OHIF drops its pane, and the grid is as it was.
    await dbl(inCell);
    expect(state()).toEqual(big);
    const x = view.querySelector('[data-rs-anatomy-3d-close]') as HTMLButtonElement;
    expect(x.getAttribute('aria-label')).toBe('Take the 3D model out of the viewports');
    await click(x);
    expect(v.layout()).toBe('1x1');
    expect(cell.harnessState()).toMatchObject({ shown: false, out: true });
    act(() => root.unmount());
    expect(cellPane.hasAttribute('data-rs-anatomy-3d-enlarged')).toBe(false);
    expect(ohifGrid.hasAttribute('data-rs-anatomy-3d-enlarged-grid')).toBe(false);

    // Switched off: the 3D button opens the model in the tab, as before.
    await act(async () => {
      cell.setSetting(false);
      await flush();
    });
    expect(kept).toBe('off');
    expect(open.hasAttribute('data-rs-anatomy-3d-grid')).toBe(false);
    await act(async () => {
      fireEvent.click(open);
      await flush();
    });
    expect(column.querySelector('[data-rs-anatomy-3d="inline"]')).not.toBeNull();
    expect(v.layout()).toBe('1x1');
    destroy();
    cell.destroy();
  });

  it('draws the skull see-through, as a body cavity is, and solid in the spotlight', () => {
    const structure = (task: string, value: number, rawClass: string) => ({
      key: `0/${task}/${value}`,
      series: 0,
      task,
      value,
      name: rawClass,
      rawClass,
      color: [200, 180, 150],
      visible: true,
    });
    const snap = {
      series: [
        {
          index: 0,
          tasks: [
            { task: 'total', visible: true },
            { task: 'head_glands_cavities', visible: true },
          ],
        },
      ],
      structures: {
        '0/total/1': structure('total', 1, 'brain'),
        '0/total/2': structure('total', 2, 'skull'),
        '0/head_glands_cavities/1': structure('head_glands_cavities', 1, 'nasal_cavity'),
      },
      hovered: null,
      selected: null,
    } as unknown as AnatomySnapshot;
    const keys = ['0/total/1', '0/total/2', '0/head_glands_cavities/1'];
    const opacities = (s: AnatomySnapshot) => looksFor(s, 0, keys).map(l => l.opacity);
    // The skull see-through; the brain, and a head's cavity (not a body cavity), solid.
    expect(opacities(snap)).toEqual([1, CONTAINER_OPACITY, 1]);
    // The skull in the spotlight is solid, the others fade; another in it, the skull fades too.
    expect(opacities({ ...snap, selected: '0/total/2' })).toEqual([
      OTHERS_OPACITY,
      1,
      OTHERS_OPACITY,
    ]);
    expect(opacities({ ...snap, hovered: '0/total/1' })).toEqual([
      1,
      OTHERS_OPACITY,
      OTHERS_OPACITY,
    ]);
    expect(wrapsOthers({ rawClass: null, name: 'Skull' })).toBe(true);
    expect(wrapsOthers({ rawClass: 'skull_base', name: 'skull base' })).toBe(false);
  });

  it('draws the brain see-through while the ventricles inside it are shown, solid without them', () => {
    const structure = (task: string, value: number, rawClass: string) => ({
      key: `0/${task}/${value}`,
      series: 0,
      task,
      value,
      name: rawClass,
      rawClass,
      color: [200, 180, 150],
      visible: true,
    });
    const snapWith = (ventricles: boolean) =>
      ({
        series: [
          {
            index: 0,
            tasks: [
              { task: 'total', visible: true },
              { task: 'ventricle_parts', visible: ventricles },
            ],
          },
        ],
        structures: {
          '0/total/1': structure('total', 1, 'brain'),
          '0/total/2': structure('total', 2, 'skull'),
          '0/ventricle_parts/1': structure('ventricle_parts', 1, 'lateral_ventricle_left'),
        },
        hovered: null,
        selected: null,
      }) as unknown as AnatomySnapshot;
    const keys = ['0/total/1', '0/total/2', '0/ventricle_parts/1'];
    const opacities = (s: AnatomySnapshot) => looksFor(s, 0, keys).map(l => l.opacity);
    // The ventricles shown: the brain see-through as the skull is, the ventricles solid inside both.
    expect(opacities(snapWith(true))).toEqual([CONTAINER_OPACITY, CONTAINER_OPACITY, 1]);
    // Their task switched off: nothing in the brain to see, so it is solid again.
    expect(opacities(snapWith(false))).toEqual([1, CONTAINER_OPACITY, 1]);
    // A ventricle part in the spotlight: solid, the brain and the skull fade.
    expect(opacities({ ...snapWith(true), hovered: '0/ventricle_parts/1' })).toEqual([
      OTHERS_OPACITY,
      OTHERS_OPACITY,
      1,
    ]);
    expect(wrapsOthers({ rawClass: 'brain', name: 'brain' }, true)).toBe(true);
    expect(wrapsOthers({ rawClass: 'brain', name: 'brain' }, false)).toBe(false);
  });

  it('says so when the page draws no WebGL', async () => {
    const { factory } = fakeScenes(false);
    setSceneFactory(factory);
    const s = store();
    const { column, destroy } = mount(fakeController(), s);
    await act(async () => {
      s.enter(STUDY);
      await flush();
    });
    await act(async () => {
      fireEvent.click(column.querySelector('[data-rs-anatomy-3d-open="0"]')!);
      await flush();
    });
    expect(column.querySelector('[data-rs-anatomy-3d-status]')?.textContent).toBe(
      'The 3D view needs WebGL, which this browser does not give.'
    );
    expect((column.querySelector('[data-rs-anatomy-3d-reset]') as HTMLButtonElement).disabled).toBe(
      true
    );
    expect(anatomy3dHarness()).toMatchObject({ open: true, webgl: false });
    destroy();
  });

  it('says so when the 3D view could not be loaded, never blaming WebGL', async () => {
    setSceneFactory(async () => {
      throw new Error('Loading chunk 3103 failed.');
    });
    const s = store();
    const { column, destroy } = mount(fakeController(), s);
    await act(async () => {
      s.enter(STUDY);
      await flush();
    });
    await act(async () => {
      fireEvent.click(column.querySelector('[data-rs-anatomy-3d-open="0"]')!);
      await flush();
    });
    expect(column.querySelector('[data-rs-anatomy-3d-status]')?.textContent).toBe(
      'The 3D view could not be loaded: reload the page to try again.'
    );
    expect(anatomy3dHarness()).toMatchObject({ open: true, webgl: false, failed: true });
    destroy();
  });

  it('says what is being read, what was not drawn and why, and why none were made', () => {
    const task = (title: string, surfaces: Partial<AnatomyTask['surfaces']>): AnatomyTask => ({
      series: 0,
      task: title.toLowerCase(),
      title,
      visible: true,
      status: 'ready',
      reason: null,
      structures: [],
      surfaces: { status: 'none', reason: null, structures: 0, triangles: 0, ...surfaces },
    });
    expect(surfaceStatusLine([])).toBe('This series has no surfaces.');
    expect(
      surfaceStatusLine([
        task('Organs', { status: 'ready', structures: 20, triangles: 412345 }),
        task('Cavities', { status: 'loading' }),
      ])
    ).toBe('Reading the surfaces: 1 of 2 files');
    expect(
      surfaceStatusLine([
        task('Organs', { status: 'ready', structures: 20, triangles: 412345 }),
        task('Vertebrae', {
          status: 'refused',
          reason: 'the file is not the one the document names (sha256)',
        }),
        task('Cavities', { status: 'withheld', reason: 'containers get no surfaces' }),
        task('Body', { status: 'invalid', reason: 'its surfaces are not for display' }),
      ])
    ).toBe(
      '20 structures, 412,345 triangles · Vertebrae: not drawn, the file is not the one the document names (sha256) · Cavities: no surfaces (containers get no surfaces) · Body: not drawn, its surfaces are not for display'
    );
    expect(
      surfacesOffered({ tasks: [task('Organs', { status: 'withheld', reason: 'x' })] } as never)
    ).toBe(false);
    expect(
      surfacesOffered({ tasks: [task('Organs', { status: 'invalid', reason: 'x' })] } as never)
    ).toBe(true);
  });

  it('puts the enlarged view on the wider side of the report column, or over the whole window without room', () => {
    const win = { innerWidth: 1600, innerHeight: 900 };
    // The dock on the right.
    expect(overlayRect({ left: 1200, right: 1600, top: 60, bottom: 900 }, win)).toEqual({
      left: 8,
      top: 68,
      width: 1184,
      height: 824,
    });
    // On the left.
    expect(overlayRect({ left: 0, right: 400, top: 60, bottom: 900 }, win)).toEqual({
      left: 408,
      top: 68,
      width: 1184,
      height: 824,
    });
    // Too little room beside it, or too short.
    const whole = { left: 8, top: 8, width: 1584, height: 884 };
    expect(overlayRect({ left: 300, right: 1350, top: 60, bottom: 900 }, win)).toEqual(whole);
    expect(overlayRect({ left: 1200, right: 1600, top: 760, bottom: 900 }, win)).toEqual(whole);
  });
});

/** Two of Cornerstone's presets, as its VIEWPORT_PRESETS give them. */
const PRESETS: VolumePreset[] = [
  {
    name: 'CT-AAA',
    gradientOpacity: '4 0 1 255 1',
    specularPower: '10',
    scalarOpacity:
      '12 -3024 0 143.556 0 166.222 0.686275 214.389 0.696078 419.736 0.833333 3071 0.803922',
    specular: '0.2',
    shade: '1',
    ambient: '0.1',
    colorTransfer:
      '24 -3024 0 0 0 143.556 0.615686 0.356863 0.184314 166.222 0.882353 0.603922 0.290196 214.389 1 1 1 419.736 1 0.937033 0.954531 3071 0.827451 0.658824 1',
    diffuse: '0.9',
    interpolation: '1',
  },
  {
    name: 'CT-Bone',
    gradientOpacity: '4 0 1 255 1',
    specularPower: '10',
    scalarOpacity: '8 -3024 0 -16.4458 0 641.385 0.715686 3071 0.705882',
    specular: '0.2',
    shade: '1',
    ambient: '0.1',
    colorTransfer:
      '16 -3024 0 0 0 -16.4458 0.729412 0.254902 0.301961 641.385 0.905882 0.815686 0.552941 3071 1 1 1',
    diffuse: '0.9',
    interpolation: '1',
  },
];

/**
 * A volume source over the test grid's series, as the session makes it: its
 * images read at once (rows 0 to 3 a 40 HU body, row 4 air, row 5 a 100 HU
 * table), every read counted; `skip` leaves one slice without its image.
 */
function volumes(opts: { skip?: number; failFirst?: boolean } = {}) {
  const planes = gridImages();
  const ids = planes.map((_, k) => `wadors:image-${k}`);
  const read: number[] = [];
  let stored: string | null = null;
  const hu = (row: number) => (row === GRID.ny - 1 ? 100 : row === GRID.ny - 2 ? -1000 : 40);
  const deps: VolumeSourceDeps = {
    imageIdsFor: uid => (uid === SERIES ? ids.filter((_, k) => k !== opts.skip) : null),
    planeOf: id => planes[ids.indexOf(id)] ?? null,
    loadImage: async id => {
      read.push(ids.indexOf(id));
      if (opts.failFirst && read.length === 1) {
        throw new Error('the archive answered 503');
      }
      return {
        rows: GRID.ny,
        columns: GRID.nx,
        pixels: Uint16Array.from(
          { length: GRID.nx * GRID.ny },
          (_, n) => hu(Math.floor(n / GRID.nx)) + 1024
        ),
        slope: 1,
        intercept: -1024,
      };
    },
    storage: { get: () => stored, set: v => (stored = v) },
    presets: PRESETS,
  };
  return { source: createVolumeSource(deps), read, stored: () => stored };
}

/** The study's 3D view open in the tab. */
async function openThreeD(s: ReturnType<typeof store>) {
  const mounted = mount(fakeController(), s);
  await act(async () => {
    s.enter(STUDY);
    await flush();
  });
  await act(async () => {
    fireEvent.click(mounted.column.querySelector('[data-rs-anatomy-3d-open="0"]')!);
    await flush();
  });
  const mode = (m: string) =>
    mounted.column.querySelector(`[data-rs-anatomy-3d-mode="${m}"]`) as HTMLButtonElement;
  const status = () => mounted.column.querySelector('[data-rs-anatomy-3d-status]')?.textContent;
  return { ...mounted, mode, status };
}

describe("the 3D view's volume (D-386)", () => {
  it("reads the series only when asked, draws it through the reader's preset, and the surfaces stand aside", async () => {
    const { made, factory } = fakeScenes();
    setSceneFactory(factory);
    const v = volumes();
    setVolumeSource(v.source);
    const s = store();
    const { column, destroy, mode, status } = await openThreeD(s);
    const scene = made[0];
    expect(mode('surfaces').getAttribute('aria-pressed')).toBe('true');
    expect(mode('volume').disabled).toBe(false);
    // Nothing is read until the reader asks for it.
    expect(v.read).toEqual([]);
    expect(column.querySelector('[data-rs-anatomy-3d-preset]')).toBeNull();
    expect(scene.volumeVisible).toBe(false);

    await act(async () => {
      fireEvent.click(mode('volume'));
      await flush();
    });
    expect(mode('volume').getAttribute('aria-pressed')).toBe('true');
    expect(v.read).toEqual([0, 1, 2, 3, 4]);
    expect(status()).toBe('Volume of 5 images at 2 × 2 × 3 mm');
    expect(scene.volume?.plan.dims).toEqual([GRID.nx, GRID.ny, GRID.nz]);
    expect(scene.volumeVisible).toBe(true);
    // Bone and vessels first (D-388).
    expect(scene.volumeLook?.preset.name).toBe('CT-AAA');
    expect(scene.volumeLook?.shadows).toBe(false);
    // The surfaces stand aside; the structure pointed at in the tab is drawn, solid, inside the volume.
    expect(look(scene, '0/total/1')).toEqual([false, 1]);
    expect(look(scene, '0/total/2')).toEqual([false, 1]);
    act(() => {
      fireEvent.mouseEnter(column.querySelector('[data-rs-structure="total/2"]')!);
    });
    expect(look(scene, '0/total/2')).toEqual([true, 1]);
    expect(look(scene, '0/total/1')).toEqual([false, 1]);
    act(() => {
      fireEvent.mouseLeave(column.querySelector('[data-rs-structure="total/2"]')!);
    });

    // The table: drawn as air until shown, in place (the scene told to draw it again).
    const table = column.querySelector('[data-rs-anatomy-3d-table]') as HTMLButtonElement;
    expect(table.getAttribute('aria-pressed')).toBe('false');
    const volume = scene.volume!;
    const tableVoxel = 4 * GRID.nx * GRID.ny + (GRID.ny - 1) * GRID.nx + 2;
    expect(volume.values[tableVoxel]).toBe(-1024);
    expect(volume.values[2]).toBe(40);
    act(() => {
      fireEvent.click(table);
    });
    expect(table.getAttribute('aria-pressed')).toBe('true');
    expect(volume.values[tableVoxel]).toBe(100);
    expect(scene.volumeRevision).toBe(1);

    // The preset and the soft shadows, kept in the browser.
    const given = scene.volumeLooks;
    act(() => {
      fireEvent.change(column.querySelector('[data-rs-anatomy-3d-preset]')!, {
        target: { value: 'CT-Bone' },
      });
    });
    expect(scene.volumeLook?.preset.name).toBe('CT-Bone');
    act(() => {
      fireEvent.click(column.querySelector('[data-rs-anatomy-3d-shadows]')!);
    });
    expect(scene.volumeLook?.shadows).toBe(true);
    expect(scene.volumeLooks).toBe(given + 2);
    expect(JSON.parse(v.stored()!)).toEqual({ preset: 'CT-Bone', table: true, shadows: true });
    expect(anatomy3dHarness()).toMatchObject({
      mode: 'volume',
      volume: { visible: true, dims: [8, 6, 5], preset: 'CT-Bone', shadows: true },
      volumeSource: {
        volumes: [{ status: 'ready', images: 5, table: { voxels: 40, hidden: false } }],
      },
    });
    expect(column.querySelector('.prs-3d-foot')?.textContent).toContain(
      'Display volume only: never for measuring.'
    );

    // Back to the surfaces: the volume hidden, the structures drawn as the tab shows them.
    act(() => {
      fireEvent.click(mode('surfaces'));
    });
    expect(scene.volumeVisible).toBe(false);
    expect(look(scene, '0/total/1')).toEqual([true, 1]);
    expect(column.querySelector('[data-rs-anatomy-3d-preset]')).toBeNull();
    expect(column.querySelector('.prs-3d-foot')?.textContent).toContain(
      'Display surfaces only: never for measuring.'
    );
    // Asked for again, nothing is read again.
    await act(async () => {
      fireEvent.click(mode('volume'));
      await flush();
    });
    expect(v.read).toEqual([0, 1, 2, 3, 4]);
    expect(scene.volumeVisible).toBe(true);
    destroy();
  });

  it('offers the volume only where it can be drawn, and says why not', async () => {
    // No source: the viewer has no images to read (a test page, no cornerstone).
    const first = fakeScenes();
    setSceneFactory(first.factory);
    const a = await openThreeD(store());
    expect(a.mode('volume').disabled).toBe(true);
    expect(a.mode('volume').title).toBe(
      "No volume: the viewer's images of this series are not at hand"
    );
    a.destroy();

    // WebGL without its 3D textures.
    const second = fakeScenes(true, false);
    setSceneFactory(second.factory);
    const v = volumes();
    setVolumeSource(v.source);
    const b = await openThreeD(store());
    expect(b.mode('volume').disabled).toBe(true);
    expect(b.mode('volume').title).toBe(
      'No volume: it needs WebGL 2, which this browser does not give'
    );
    expect(v.read).toEqual([]);
    b.destroy();
  });

  it('says why a series has no volume, and draws none', async () => {
    const { made, factory } = fakeScenes();
    setSceneFactory(factory);
    const v = volumes({ skip: 2 });
    setVolumeSource(v.source);
    const { destroy, mode, status } = await openThreeD(store());
    await act(async () => {
      fireEvent.click(mode('volume'));
      await flush();
    });
    expect(status()).toBe('No volume: 1 of its 5 slices have no image in the viewer.');
    expect(v.read).toEqual([]);
    expect(made[0].volume).toBeNull();
    expect(made[0].volumeVisible).toBe(false);
    destroy();
  });

  it('says when the series could not be read, and reads it again when the reader asks again', async () => {
    const { made, factory } = fakeScenes();
    setSceneFactory(factory);
    const v = volumes({ failFirst: true });
    setVolumeSource(v.source);
    const { destroy, mode, status } = await openThreeD(store());
    await act(async () => {
      fireEvent.click(mode('volume'));
      await flush();
    });
    expect(status()).toBe('The volume could not be read: an image could not be read.');
    expect(made[0].volumeVisible).toBe(false);
    await act(async () => {
      fireEvent.click(mode('surfaces'));
      fireEvent.click(mode('volume'));
      await flush();
    });
    expect(status()).toBe('Volume of 5 images at 2 × 2 × 3 mm');
    expect(made[0].volumeVisible).toBe(true);
    destroy();
  });

  it('draws only the structure in the spotlight inside the volume', () => {
    const snap = {
      series: [{ tasks: [{ task: 'total', visible: true }] }],
      structures: {
        a: { task: 'total', visible: true, color: [1, 2, 3], rawClass: 'liver', name: 'liver' },
        b: { task: 'total', visible: true, color: [4, 5, 6], rawClass: 'aorta', name: 'aorta' },
        c: { task: 'total', visible: false, color: [7, 8, 9], rawClass: 'spleen', name: 'spleen' },
      },
      hovered: null,
      selected: 'b',
    } as unknown as AnatomySnapshot;
    expect(
      volumeLooksFor(snap, 0, ['a', 'b', 'c']).map(l => [l.key, l.visible, l.opacity])
    ).toEqual([
      ['a', false, 1],
      ['b', true, 1],
      ['c', false, 1],
    ]);
    expect(
      volumeLooksFor({ ...snap, selected: 'c' }, 0, ['a', 'b', 'c']).every(l => !l.visible)
    ).toBe(true);
  });
});

describe("the 3D view's vascular look and light background (RS-36)", () => {
  it('draws vessels solid and glossy, bones solid, the rest see-through; the spotlight as ever', () => {
    const structure = (task: string, rawClass: string, name = rawClass) => ({
      task,
      rawClass,
      name,
      visible: true,
      color: [1, 2, 3],
    });
    const snap = {
      series: [
        {
          tasks: ['total', 'renal_arteries', 'vertebrae_pp', 'trunk_cavities'].map(task => ({
            task,
            visible: true,
          })),
        },
      ],
      structures: {
        aorta: structure('total', 'aorta'),
        renal: structure('renal_arteries', 'renal_arteries'),
        liver: structure('total', 'liver'),
        rib: structure('total', 'rib_left_4'),
        l1: structure('vertebrae_pp', 'vertebrae_L1', 'L1 vertebral body'),
        cavity: structure('trunk_cavities', 'abdominal_cavity'),
      },
      hovered: null,
      selected: null,
    } as unknown as AnatomySnapshot;
    const keys = ['aorta', 'renal', 'liver', 'rib', 'l1', 'cavity'];
    const looks = (s: AnatomySnapshot) =>
      Object.fromEntries(
        vascularLooksFor(s, 0, keys).map(l => [l.key, [l.opacity, Boolean(l.gloss)]])
      );
    expect(looks(snap)).toEqual({
      aorta: [1, true],
      renal: [1, true],
      liver: [VASCULAR_OTHERS_OPACITY, false],
      rib: [1, false],
      l1: [1, false],
      cavity: [VASCULAR_OTHERS_OPACITY, false],
    });
    // The spotlight: the liver solid, every other structure faded, a vessel still glossy.
    expect(looks({ ...snap, hovered: 'liver' })).toEqual({
      aorta: [OTHERS_OPACITY, true],
      renal: [OTHERS_OPACITY, true],
      liver: [1, false],
      rib: [OTHERS_OPACITY, false],
      l1: [OTHERS_OPACITY, false],
      cavity: [OTHERS_OPACITY, false],
    });
    // Outside the vascular look a vessel is glossy too, and an organ solid.
    expect(looksFor(snap, 0, ['aorta', 'liver']).map(l => [l.opacity, l.gloss])).toEqual([
      [1, true],
      [1, false],
    ]);
  });

  it('turns the look and the background on and off from the bar, kept with the layer settings', async () => {
    const { made, factory } = fakeScenes();
    setSceneFactory(factory);
    const s = store();
    const mounted = mount(fakeController(), s);
    await act(async () => {
      s.enter(STUDY);
      await flush();
    });
    await act(async () => {
      fireEvent.click(mounted.column.querySelector('[data-rs-anatomy-3d-open="0"]')!);
      await flush();
    });
    const scene = made[0];
    const vessels = mounted.column.querySelector(
      '[data-rs-anatomy-3d-vessels]'
    ) as HTMLButtonElement;
    const light = mounted.column.querySelector('[data-rs-anatomy-3d-light]') as HTMLButtonElement;
    expect(vessels.getAttribute('aria-pressed')).toBe('false');
    expect(look(scene, '0/total/1')).toEqual([true, 1]);
    act(() => {
      fireEvent.click(vessels);
    });
    expect(vessels.getAttribute('aria-pressed')).toBe('true');
    expect(s.getSnapshot().settings.vessels3d).toBe(true);
    // The liver and the spleen are no vessel or bone: see-through.
    expect(look(scene, '0/total/1')).toEqual([true, VASCULAR_OTHERS_OPACITY]);
    expect(look(scene, '0/total/2')).toEqual([true, VASCULAR_OTHERS_OPACITY]);
    expect(anatomy3dHarness()).toMatchObject({ vessels: true, seeThroughActors: 2 });
    expect(scene.light).toBe(false);
    act(() => {
      fireEvent.click(light);
    });
    expect(scene.light).toBe(true);
    expect(anatomy3dHarness()).toMatchObject({ light: true, background: 'light' });
    act(() => {
      fireEvent.click(vessels);
      fireEvent.click(light);
    });
    expect(look(scene, '0/total/1')).toEqual([true, 1]);
    expect(scene.light).toBe(false);
    mounted.destroy();
  });
});
