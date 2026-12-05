/**
 * RS-36: the Anatomy tab's 3D view: a series' display surfaces (contract
 * 1.17, D-345), like Slicer's 3D view of a segmentation.
 *
 *   - Opening it reads the series' surfaces (once; the store checks each
 *     file) and draws each structure as it arrives (anatomy3dScene, vtk.js).
 *   - The Anatomy tab's colours and toggles: a structure or a task hidden
 *     there is hidden here (the body cavities start hidden: they wrap
 *     everything; shown, they are see-through, CONTAINER_OPACITY, and so is
 *     the skull, which wraps the brain, and the brain while the ventricles,
 *     inside it, are shown). The
 *     structure in the spotlight (selected, or pointed at in the table) stays
 *     solid, every other one fades to OTHERS_OPACITY.
 *   - Front view, Enlarge (over the images, beside the pane, so the toggles
 *     stay at hand; in the viewer's grid, over the whole grid, as a double
 *     click on the model does: Anatomy3DViewport) and close.
 *   - Vessels (WeiWei, 6 Dec 2026, the vascular look): vessels solid and
 *     glossy, bones solid, everything else see-through, as an atlas draws a
 *     vascular map; and a light background. Both kept with the layer settings.
 *   - Surfaces or Volume (ct-analysis-system D-386, WeiWei, 5 Dec 2026): the
 *     series' own CT drawn as a volume, read only when the reader asks
 *     (anatomyVolumeSource), through a preset, the table hidden until asked
 *     for, soft shadows on request. In the volume the surfaces stand aside:
 *     the structure in the spotlight alone is drawn inside it.
 *
 * Display only: never a measurement, never in OHIF's segmentation panel or a
 * SEG, never written anywhere.
 */
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { SceneLook, SurfaceScene } from './anatomy3dScene';
import {
  isContainerTask,
  type AnatomySnapshot,
  type AnatomyStore,
  type AnatomyTask,
} from './anatomyStore';
import { isVertebra } from './anatomyColors';
import { isBoneClass, vesselKind } from './anatomyKinds';
import { DEFAULT_LOOK, volumeStatusLine, type VolumeState } from './anatomyVolume';
import type { VolumeSource } from './anatomyVolumeSource';

/** Makes the scene in a container (null: the page draws no WebGL). */
export type SceneFactory = (container: HTMLElement) => Promise<SurfaceScene | null>;

const vtkScene: SceneFactory = async container =>
  (await import('./anatomy3dScene')).createSurfaceScene(container);
let sceneFactory: SceneFactory = vtkScene;
/** Another way to make the scene (the unit tests' stand-in); null puts vtk.js back. */
export function setSceneFactory(factory: SceneFactory | null): void {
  sceneFactory = factory ?? vtkScene;
}

let volumeSource: VolumeSource | null = null;
/** The session's volume source (null: the page has none, so no volume is offered). */
export function setVolumeSource(source: VolumeSource | null): void {
  volumeSource = source;
}

/** Every other structure's opacity while one is in the spotlight. */
export const OTHERS_OPACITY = 0.15;
/** A structure that wraps others (a body cavity, the skull): see-through, so what it holds shows. */
export const CONTAINER_OPACITY = 0.3;
/** In the vascular look, every structure but a vessel or a bone. */
export const VASCULAR_OTHERS_OPACITY = 0.25;

/** The task of the ventricles' parts, which lie inside the brain. */
const VENTRICLES_TASK = 'ventricle_parts';

/**
 * A structure that wraps the others it is drawn with, though its task does not
 * (WeiWei, 26 Nov 2026): the skull, which hid the brain and the ventricles
 * from every side, and the brain while the ventricles are shown (with them
 * hidden there is nothing in it to see). See-through while nothing is in the
 * spotlight.
 */
export const wrapsOthers = (
  s: { rawClass: string | null; name: string },
  ventriclesShown = false
): boolean => {
  const kind = (s.rawClass ?? s.name).toLowerCase();
  return kind === 'skull' || (kind === 'brain' && ventriclesShown);
};

/** Each structure's look in 3D: the Anatomy tab's colours and toggles, and its spotlight. */
export function looksFor(snap: AnatomySnapshot, series: number, keys: string[]): SceneLook[] {
  const shownTasks = new Set(
    (snap.series[series]?.tasks ?? []).filter(t => t.visible).map(t => t.task)
  );
  const shown = (key: string) => {
    const s = snap.structures[key];
    return Boolean(s?.visible && shownTasks.has(s.task));
  };
  const lit = snap.hovered ?? snap.selected;
  const spot = lit && keys.includes(lit) && shown(lit) ? lit : null;
  const ventricles = shownTasks.has(VENTRICLES_TASK);
  return keys.map(key => {
    const s = snap.structures[key];
    return {
      key,
      visible: shown(key),
      color: s?.color ?? [200, 200, 200],
      opacity:
        spot && key !== spot
          ? OTHERS_OPACITY
          : !spot && s && (isContainerTask(s.task) || wrapsOthers(s, ventricles))
            ? CONTAINER_OPACITY
            : 1,
      // A vessel's surface is glossier, in every look.
      gloss: Boolean(s && vesselKind(s.rawClass)),
    };
  });
}

/**
 * The vascular look (WeiWei, 6 Dec 2026): vessels solid and glossy, bones
 * solid, every other structure see-through, so the vessels show through the
 * organs as an atlas's vascular map draws them. The structure in the spotlight
 * stays solid and the others fade, as in every look.
 */
export function vascularLooksFor(
  snap: AnatomySnapshot,
  series: number,
  keys: string[]
): SceneLook[] {
  const base = looksFor(snap, series, keys);
  const lit = snap.hovered ?? snap.selected;
  if (lit && base.some(l => l.key === lit && l.visible)) {
    return base;
  }
  return base.map(l => {
    const s = snap.structures[l.key];
    const solid = Boolean(
      s && (vesselKind(s.rawClass) || isBoneClass(s.rawClass) || isVertebra(s))
    );
    return { ...l, opacity: solid ? 1 : Math.min(l.opacity, VASCULAR_OTHERS_OPACITY) };
  });
}

/**
 * In the volume, the surfaces stand aside: only the structure in the spotlight
 * (as the tab shows it) is drawn, solid, inside the volume.
 */
export function volumeLooksFor(snap: AnatomySnapshot, series: number, keys: string[]): SceneLook[] {
  const lit = snap.hovered ?? snap.selected;
  return looksFor(snap, series, keys).map(l => ({
    ...l,
    visible: l.visible && l.key === lit,
    opacity: 1,
  }));
}

export type View3DMode = 'surfaces' | 'volume';

const noSubscribe = () => () => {};
const noVersion = () => 0;
/** No volume yet: one object, so the view's effects do not see a new one at every render. */
const IDLE: VolumeState = { status: 'idle' };

/** What the view says about its series' surfaces. */
export function surfaceStatusLine(tasks: AnatomyTask[]): string {
  const withFile = tasks.filter(
    t => t.surfaces.status !== 'none' && t.surfaces.status !== 'withheld'
  );
  const reading = withFile.filter(
    t => t.surfaces.status === 'waiting' || t.surfaces.status === 'loading'
  );
  const ready = withFile.filter(t => t.surfaces.status === 'ready');
  const parts: string[] = [];
  if (reading.length) {
    parts.push(`Reading the surfaces: ${ready.length} of ${withFile.length} files`);
  } else if (ready.length) {
    const structures = ready.reduce((n, t) => n + t.surfaces.structures, 0);
    const triangles = ready.reduce((n, t) => n + t.surfaces.triangles, 0);
    parts.push(`${structures} structures, ${triangles.toLocaleString('en-US')} triangles`);
  }
  for (const t of tasks) {
    if ((t.surfaces.status === 'refused' || t.surfaces.status === 'invalid') && t.surfaces.reason) {
      parts.push(`${t.title}: not drawn, ${t.surfaces.reason}`);
    } else if (t.surfaces.status === 'withheld' && t.surfaces.reason) {
      parts.push(`${t.title}: no surfaces (${t.surfaces.reason})`);
    }
  }
  return parts.length ? parts.join(' · ') : 'This series has no surfaces.';
}

// The open view's state, for the harness (counts only).
let harness: Record<string, unknown> | null = null;
export const anatomy3dHarness = (): Record<string, unknown> | null => harness;

export function Anatomy3DView({
  store,
  series,
  enlarged = false,
  inViewport = false,
  onEnlarge,
  onClose,
}: {
  store: AnatomyStore;
  series: number;
  enlarged?: boolean;
  /** In a cell of the viewer's grid (anatomy3dCell), not in the pane. */
  inViewport?: boolean;
  onEnlarge?: () => void;
  onClose?: () => void;
}) {
  const where = inViewport ? 'viewport' : enlarged ? 'enlarged' : 'inline';
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const box = useRef<HTMLDivElement>(null);
  const scene = useRef<SurfaceScene | null>(null);
  // 'failed': the scene's code could not be loaded (the network, or an older page after a deploy).
  const [webgl, setWebgl] = useState<'pending' | 'yes' | 'no' | 'failed'>('pending');
  // Surfaces until the reader asks for the volume, each time a view opens: a thin series is hundreds of MB.
  const [mode, setMode] = useState<View3DMode>('surfaces');
  const source = volumeSource;
  // Bumps when a volume is read, built or redrawn in place (the table), and when the look changes.
  const volumeVersion = useSyncExternalStore(
    source?.subscribe ?? noSubscribe,
    source?.version ?? noVersion,
    source?.version ?? noVersion
  );
  const seriesGrid = store.seriesGrid(series);
  const seriesUID = seriesGrid?.seriesUID ?? null;
  const vstate: VolumeState = source && seriesUID ? source.state(seriesUID) : IDLE;
  const presets = source?.presets() ?? [];
  const look = source?.look() ?? DEFAULT_LOOK;
  const presetName = presets.some(p => p.name === look.preset)
    ? look.preset
    : (presets[0]?.name ?? look.preset);
  // Asked of the scene once it is made: whether it draws volumes, and how long their textures may be.
  const limits = useMemo(
    () => (webgl === 'yes' ? (scene.current?.volumeLimits() ?? null) : null),
    [webgl]
  );
  const volumeWhy =
    !source || !seriesGrid
      ? "the viewer's images of this series are not at hand"
      : limits && !limits.webgl2
        ? 'it needs WebGL 2, which this browser does not give'
        : !presets.length
          ? 'the viewer has no volume presets'
          : null;
  const canVolume = webgl === 'yes' && !volumeWhy;
  // The look last given to the scene, so a hover does not remake its functions.
  const lookGiven = useRef<string | null>(null);

  useEffect(() => store.openSurfaces(series), [store, series]);

  useEffect(() => {
    let gone = false;
    const el = box.current;
    if (!el) {
      return;
    }
    sceneFactory(el)
      .then(made => {
        if (gone) {
          made?.dispose();
          return;
        }
        scene.current = made;
        setWebgl(made ? 'yes' : 'no');
      })
      .catch(() => {
        if (!gone) {
          setWebgl('failed');
        }
      });
    return () => {
      gone = true;
      scene.current?.dispose();
      scene.current = null;
      harness = null;
    };
  }, []);

  // The volume is read when the reader asks for it (once a series, for every view on the page; a read
  // that failed is tried again), and again for another study while the view stays on the volume.
  const openVolume = () => {
    const g = store.seriesGrid(series);
    if (canVolume && source && g) {
      source.open(g.seriesUID, g.grid, limits?.maxDim);
    }
  };
  const idle = vstate.status === 'idle';
  useEffect(() => {
    if (mode === 'volume' && idle) {
      openVolume();
    }
    // openVolume reads what these name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, idle, canVolume, source, store, series, seriesUID, limits]);

  // Draw what is read so far, as the tab shows it.
  useEffect(() => {
    const sc = scene.current;
    if (webgl !== 'yes' || !sc) {
      harness = {
        open: true,
        enlarged,
        where,
        webgl: webgl === 'pending' ? null : false,
        ...(webgl === 'failed' ? { failed: true } : {}),
      };
      return;
    }
    const entries = store.surfacesFor(series);
    sc.addMeshes(entries);
    const keys = entries.map(e => e.key);
    sc.setLooks(
      mode === 'volume'
        ? volumeLooksFor(snap, series, keys)
        : snap.settings.vessels3d
          ? vascularLooksFor(snap, series, keys)
          : looksFor(snap, series, keys)
    );
    sc.setBackground(snap.settings.light3d);
    if (vstate.status === 'ready' && source) {
      sc.setVolume(vstate.volume);
      const preset = source.preset(presetName);
      const given = `${vstate.volume.key}|${presetName}|${look.shadows}`;
      if (preset && lookGiven.current !== given) {
        lookGiven.current = given;
        sc.setVolumeLook({ preset, shadows: look.shadows });
      }
    } else if (vstate.status === 'idle') {
      sc.setVolume(null);
      lookGiven.current = null;
    }
    sc.setVolumeVisible(mode === 'volume' && vstate.status === 'ready');
    harness = {
      open: true,
      enlarged,
      where,
      webgl: true,
      mode,
      vessels: snap.settings.vessels3d,
      light: snap.settings.light3d,
      ...sc.stats(),
      volumeSource: source?.harnessState() ?? null,
    };
  }, [
    snap,
    webgl,
    store,
    series,
    enlarged,
    where,
    mode,
    vstate,
    source,
    presetName,
    look.shadows,
    volumeVersion,
  ]);

  // The window follows its box's size.
  useEffect(() => {
    const el = box.current;
    const sc = scene.current;
    const RO = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    if (!el || !sc || typeof RO !== 'function') {
      return;
    }
    const observer = new RO(() => sc.resize());
    observer.observe(el);
    return () => observer.disconnect();
  }, [webgl]);

  const status =
    webgl === 'no'
      ? 'The 3D view needs WebGL, which this browser does not give.'
      : webgl === 'failed'
        ? 'The 3D view could not be loaded: reload the page to try again.'
        : mode === 'volume'
          ? volumeWhy
            ? `No volume: ${volumeWhy}.`
            : volumeStatusLine(vstate)
          : surfaceStatusLine(snap.series[series]?.tasks ?? []);
  return (
    <div
      className="prs-3d"
      data-rs-anatomy-3d={where}
    >
      <div className="prs-3d-bar">
        <span
          className="prs-3d-status"
          role="status"
          data-rs-anatomy-3d-status=""
        >
          {status}
        </span>
        <span
          className="prs-3d-modes"
          role="group"
          aria-label="What the 3D view draws"
        >
          <button
            type="button"
            className="prs-btn"
            aria-pressed={mode === 'surfaces'}
            disabled={webgl !== 'yes'}
            data-rs-anatomy-3d-mode="surfaces"
            title="The structures' display surfaces"
            onClick={() => setMode('surfaces')}
          >
            Surfaces
          </button>
          <button
            type="button"
            className="prs-btn"
            aria-pressed={mode === 'volume'}
            disabled={!canVolume}
            data-rs-anatomy-3d-mode="volume"
            title={
              volumeWhy && webgl === 'yes'
                ? `No volume: ${volumeWhy}`
                : "The series' own CT, drawn as a volume (its images are read when you ask)"
            }
            onClick={() => {
              setMode('volume');
              openVolume();
            }}
          >
            Volume
          </button>
        </span>
        {mode === 'surfaces' ? (
          <button
            type="button"
            className="prs-btn"
            aria-pressed={snap.settings.vessels3d}
            disabled={webgl !== 'yes'}
            data-rs-anatomy-3d-vessels=""
            title="Vessels solid and glossy, bones solid, the rest see-through"
            onClick={() => store.setVessels3d(!snap.settings.vessels3d)}
          >
            Vessels
          </button>
        ) : null}
        <button
          type="button"
          className="prs-btn"
          aria-pressed={snap.settings.light3d}
          disabled={webgl !== 'yes'}
          data-rs-anatomy-3d-light=""
          title="A light background, as an atlas's page"
          onClick={() => store.setLight3d(!snap.settings.light3d)}
        >
          Light
        </button>
        {mode === 'volume' && canVolume && source ? (
          <>
            <select
              className="prs-3d-preset"
              aria-label="How the volume is coloured"
              data-rs-anatomy-3d-preset=""
              value={presetName}
              onChange={e => source.setLook({ preset: e.target.value })}
            >
              {presets.map(p => (
                <option
                  key={p.name}
                  value={p.name}
                >
                  {p.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="prs-btn"
              aria-pressed={look.table}
              data-rs-anatomy-3d-table=""
              title="The table, its pad and anything else outside the body: hidden until shown"
              onClick={() => source.setLook({ table: !look.table })}
            >
              Table
            </button>
            <button
              type="button"
              className="prs-btn"
              aria-pressed={look.shadows}
              data-rs-anatomy-3d-shadows=""
              title="Soft shadows (ambient occlusion): deeper, slower to turn"
              onClick={() => source.setLook({ shadows: !look.shadows })}
            >
              Soft shadows
            </button>
          </>
        ) : null}
        <button
          type="button"
          className="prs-btn"
          disabled={webgl !== 'yes'}
          data-rs-anatomy-3d-reset=""
          title="Back to the front view, fitting what is shown"
          onClick={() => scene.current?.resetView()}
        >
          Front view
        </button>
        {onEnlarge ? (
          <button
            type="button"
            className="prs-btn"
            data-rs-anatomy-3d-enlarge=""
            title={
              inViewport
                ? enlarged
                  ? 'Back to its place in the grid (or double-click the model)'
                  : 'Over the whole grid (or double-click the model)'
                : undefined
            }
            onClick={onEnlarge}
          >
            {enlarged ? (inViewport ? 'Back to the grid' : 'Back to the pane') : 'Enlarge'}
          </button>
        ) : null}
        {onClose ? (
          <button
            type="button"
            className="prs-btn"
            aria-label={inViewport ? 'Take the 3D model out of the viewports' : 'Close the 3D view'}
            data-rs-anatomy-3d-close=""
            onClick={onClose}
          >
            ×
          </button>
        ) : null}
      </div>
      <div
        ref={box}
        className="prs-3d-view"
        data-rs-anatomy-3d-view=""
      />
      <div className="prs-3d-foot">
        {inViewport && onEnlarge
          ? `Drag to turn, scroll to zoom, double-click to ${enlarged ? 'go back' : 'enlarge'}. `
          : 'Drag to turn, scroll to zoom. '}
        {mode === 'volume'
          ? 'Display volume only: never for measuring.'
          : 'Display surfaces only: never for measuring.'}
      </div>
    </div>
  );
}
