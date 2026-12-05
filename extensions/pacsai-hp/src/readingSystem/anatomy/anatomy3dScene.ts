/**
 * RS-36: the pane's 3D scene of the anatomy's display surfaces, drawn with
 * vtk.js in a render window of its own (its own WebGL context, beside
 * cornerstone's), never through cornerstone's segmentation state: so nothing
 * reaches OHIF's segmentation panel or a SEG.
 *
 * Each structure is one actor: its points and triangles as the reading
 * system built them (LPS mm), smooth-shaded from computed normals. The view
 * opens from the front, the head up and the patient's right on the left, as
 * a radiologist reads; the trackball turns it, the wheel zooms.
 *
 * And, when the reader asks for it (ct-analysis-system D-386), the series' own
 * CT as a volume (anatomyVolume's display volume, in the same LPS world, so a
 * structure's surface lies inside it where it belongs), drawn by vtk.js's ray
 * caster through one of Cornerstone's CT presets: colour and opacity by HU,
 * shaded, with soft shadows (vtk.js's local ambient occlusion) when the reader
 * asks, or as a maximum intensity projection. A picture, never a measurement.
 *
 * Loaded on demand (the 3D view imports it when it opens), so neither the
 * pane's first paint nor its tests load vtk.js.
 */
import '@kitware/vtk.js/Rendering/Profiles/Geometry';
import '@kitware/vtk.js/Rendering/Profiles/Volume';
import vtkGenericRenderWindow from '@kitware/vtk.js/Rendering/Misc/GenericRenderWindow';
import vtkActor from '@kitware/vtk.js/Rendering/Core/Actor';
import vtkMapper from '@kitware/vtk.js/Rendering/Core/Mapper';
import vtkVolume from '@kitware/vtk.js/Rendering/Core/Volume';
import vtkVolumeMapper from '@kitware/vtk.js/Rendering/Core/VolumeMapper';
import vtkColorTransferFunction from '@kitware/vtk.js/Rendering/Core/ColorTransferFunction';
import vtkPiecewiseFunction from '@kitware/vtk.js/Common/DataModel/PiecewiseFunction';
import vtkImageData from '@kitware/vtk.js/Common/DataModel/ImageData';
import vtkDataArray from '@kitware/vtk.js/Common/Core/DataArray';
import vtkPolyData from '@kitware/vtk.js/Common/DataModel/PolyData';
import vtkCellArray from '@kitware/vtk.js/Common/Core/CellArray';
import vtkPolyDataNormals from '@kitware/vtk.js/Filters/Core/PolyDataNormals';
import { frontZoom, refitZoom, type ViewShape } from './anatomy3dFit';
import type { Rgb } from './anatomyColors';
import { vtkPolys } from './anatomySurfaces';
import { MAX_TEXTURE_DIM, type DisplayVolume, type ParsedPreset } from './anatomyVolume';
import { webglAvailable } from './webgl';

export interface SceneMesh {
  key: string;
  points: Float32Array;
  triangles: Uint32Array;
}

export interface SceneLook {
  key: string;
  visible: boolean;
  color: Rgb;
  opacity: number;
  /** A vessel's glossier surface (a stronger, tighter highlight). */
  gloss?: boolean;
}

/** How the volume is drawn: a preset, and soft shadows or not. */
export interface SceneVolumeLook {
  preset: ParsedPreset;
  shadows: boolean;
}

export interface SceneVolumeStats {
  visible: boolean;
  dims: [number, number, number];
  /** The revision of its values the scene last drew (the table shown or hidden in place). */
  revision: number;
  preset: string | null;
  mip: boolean;
  shadows: boolean;
}

export interface SurfaceScene {
  /** Add the meshes it does not have yet (by key). */
  addMeshes(meshes: SceneMesh[]): void;
  /** Each structure's visibility, colour and opacity. */
  setLooks(looks: SceneLook[]): void;
  /**
   * The volume to draw (null: none). The same key keeps its texture unless its
   * revision moved (its values changed in place: the table shown or hidden).
   */
  setVolume(volume: DisplayVolume | null): void;
  setVolumeLook(look: SceneVolumeLook): void;
  /** Whether the volume is drawn; the first time it is, the view fits it from the front. */
  setVolumeVisible(visible: boolean): void;
  /** Whether this page draws volumes (WebGL 2's 3D textures), and how long a texture may be. */
  volumeLimits(): { webgl2: boolean; maxDim: number };
  /** The light background (an atlas's), or the viewer's dark one. */
  setBackground(light: boolean): void;
  /** Back to the front view, fitting what is shown. */
  resetView(): void;
  /** Fit the render window to its container again, and the camera to its shape (the reader's turn and zoom kept). */
  resize(): void;
  dispose(): void;
  stats(): {
    actors: number;
    visibleActors: number;
    /** Shown and see-through (opacity under 1). */
    seeThroughActors: number;
    /** Shown with the glossier surface. */
    glossyActors: number;
    triangles: number;
    visibleTriangles: number;
    background: 'dark' | 'light';
    volume: SceneVolumeStats | null;
  };
}

const BACKGROUND: [number, number, number] = [10 / 255, 17 / 255, 27 / 255];
/** An atlas's page: a light grey, not white, so a pale bone still shows its edge. */
const LIGHT_BACKGROUND: [number, number, number] = [242 / 255, 243 / 255, 245 / 255];
/** A structure's surface, and a vessel's glossier one. */
const MATTE = { specular: 0.25, specularPower: 20 };
const GLOSSY = { specular: 0.6, specularPower: 48 };
/** The front view's vertical angle (vtk's default), set again at each front view. */
const VIEW_ANGLE = 30;
/** Samples along a ray at most; vtk.js lengthens its step beyond them. */
const MAX_SAMPLES_PER_RAY = 4000;

export { webglAvailable };

/** The scene in this container, or null when the page cannot draw WebGL. */
export function createSurfaceScene(container: HTMLElement): SurfaceScene | null {
  if (!webglAvailable(container.ownerDocument)) {
    return null;
  }
  const grw = vtkGenericRenderWindow.newInstance({
    background: BACKGROUND,
    listenWindowResize: false,
  });
  grw.setContainer(container);
  // vtk.js listens for keys on the whole page (r, w, s and v reset the view or redraw it as wires or points),
  // and the report is typed on this page: the 3D view takes no keys.
  const interactor = grw.getInteractor();
  document.removeEventListener('keypress', interactor.handleKeyPress);
  document.removeEventListener('keydown', interactor.handleKeyDown);
  document.removeEventListener('keyup', interactor.handleKeyUp);
  const canvas = container.querySelector('canvas');
  grw.resize();
  const renderer = grw.getRenderer();
  const renderWindow = grw.getRenderWindow();
  const actors = new Map<
    string,
    { actor: ReturnType<typeof vtkActor.newInstance>; triangles: number; gloss: boolean }
  >();
  let light = false;
  let viewed = false;
  // The shape the camera was last fitted to (the front view's, then each resize's).
  let fitted: ViewShape | null = null;
  const shapeNow = (): ViewShape => ({
    width: container.clientWidth,
    height: container.clientHeight,
  });

  // The volume, made the first time one is given; its data and look.
  let volumeActor: ReturnType<typeof vtkVolume.newInstance> | null = null;
  let volumeMapper: ReturnType<typeof vtkVolumeMapper.newInstance> | null = null;
  let volumeScalars: ReturnType<typeof vtkDataArray.newInstance> | null = null;
  let volumeImage: ReturnType<typeof vtkImageData.newInstance> | null = null;
  let volumeKey: string | null = null;
  let volumeRevision = -1;
  let volumeDims: [number, number, number] = [0, 0, 0];
  let volumeShown = false;
  let volumeLook: SceneVolumeLook | null = null;
  let volumeFitted = false;

  const frontView = () => {
    const camera = renderer.getActiveCamera();
    camera.setFocalPoint(0, 0, 0);
    // LPS: the patient's front is -y, the head +z; seen from the front, the patient's left (+x) is on the right.
    camera.setPosition(0, -1, 0);
    camera.setViewUp(0, 0, 1);
    camera.setViewAngle(VIEW_ANGLE);
    renderer.resetCamera();
    // resetCamera fits what is shown in the view's height: in a view narrower than it is tall (a
    // cell of the viewer's grid), the angle widens so that its sides fit too.
    const shape = shapeNow();
    const zoom = frontZoom(shape);
    if (zoom !== 1) {
      camera.zoom(zoom);
    }
    fitted = shape.width > 0 && shape.height > 0 ? shape : null;
    renderer.resetCameraClippingRange();
  };

  /** The look on the volume's property and mapper: the preset's functions, its shading, its blend. */
  const applyLook = () => {
    if (!volumeActor || !volumeMapper || !volumeLook) {
      return;
    }
    const p = volumeLook.preset;
    const colors = vtkColorTransferFunction.newInstance();
    p.colors.forEach(([hu, r, g, b]) => colors.addRGBPoint(hu, r, g, b));
    const opacities = vtkPiecewiseFunction.newInstance();
    p.opacities.forEach(([hu, o]) => opacities.addPoint(hu, o));
    const property = volumeActor.getProperty();
    property.setRGBTransferFunction(0, colors);
    property.setScalarOpacity(0, opacities);
    property.setInterpolationTypeToLinear();
    const [gMin, gMinOpacity, gMax, gMaxOpacity] = p.gradient;
    property.setUseGradientOpacity(0, !p.mip);
    property.setGradientOpacityMinimumValue(0, gMin);
    property.setGradientOpacityMinimumOpacity(0, gMinOpacity);
    property.setGradientOpacityMaximumValue(0, gMax);
    property.setGradientOpacityMaximumOpacity(0, gMaxOpacity);
    property.setShade(p.shade);
    property.setAmbient(p.ambient);
    property.setDiffuse(p.diffuse);
    property.setSpecular(p.specular);
    property.setSpecularPower(p.specularPower);
    if (p.mip) {
      volumeMapper.setBlendModeToMaximumIntensity();
    } else {
      volumeMapper.setBlendModeToComposite();
    }
    volumeMapper.setLocalAmbientOcclusion(Boolean(volumeLook.shadows && p.shade && !p.mip));
  };

  return {
    addMeshes(meshes) {
      let added = 0;
      for (const m of meshes) {
        if (actors.has(m.key)) {
          continue;
        }
        const polyData = vtkPolyData.newInstance();
        polyData.getPoints().setData(m.points, 3);
        polyData.setPolys(vtkCellArray.newInstance({ values: vtkPolys(m.triangles) }));
        const normals = vtkPolyDataNormals.newInstance();
        normals.setInputData(polyData);
        const mapper = vtkMapper.newInstance();
        mapper.setInputData(normals.getOutputData());
        const actor = vtkActor.newInstance();
        actor.setMapper(mapper);
        const property = actor.getProperty();
        property.setInterpolationToPhong();
        property.setAmbient(0.15);
        property.setDiffuse(0.8);
        property.setSpecular(0.25);
        property.setSpecularPower(20);
        actor.setVisibility(false);
        renderer.addActor(actor);
        actors.set(m.key, { actor, triangles: m.triangles.length / 3, gloss: false });
        added++;
      }
      if (added) {
        renderWindow.render();
      }
    },
    setLooks(looks) {
      for (const l of looks) {
        const entry = actors.get(l.key);
        if (!entry) {
          continue;
        }
        entry.actor.setVisibility(l.visible);
        const p = entry.actor.getProperty();
        p.setColor(l.color[0] / 255, l.color[1] / 255, l.color[2] / 255);
        p.setOpacity(l.opacity);
        const surface = l.gloss ? GLOSSY : MATTE;
        p.setSpecular(surface.specular);
        p.setSpecularPower(surface.specularPower);
        entry.gloss = Boolean(l.gloss);
      }
      // The first time something is shown, the view opens on it from the front.
      if (!viewed && [...actors.values()].some(a => a.actor.getVisibility())) {
        viewed = true;
        frontView();
      }
      renderWindow.render();
    },
    setVolume(volume) {
      if (!volume) {
        if (volumeActor) {
          // Its texture goes with it.
          renderer.removeVolume(volumeActor);
          volumeActor = null;
          volumeMapper = null;
          renderWindow.render();
        }
        volumeImage = null;
        volumeScalars = null;
        volumeKey = null;
        return;
      }
      if (volume.key !== volumeKey) {
        const g = volume.geometry;
        const image = vtkImageData.newInstance();
        image.setDimensions(g.dims);
        image.setSpacing(g.spacing);
        image.setOrigin(g.origin);
        image.setDirection(Float64Array.from(g.direction) as unknown as Float32Array);
        const scalars = vtkDataArray.newInstance({
          name: 'HU',
          numberOfComponents: 1,
          values: volume.values,
        });
        image.getPointData().setScalars(scalars);
        if (!volumeActor) {
          volumeMapper = vtkVolumeMapper.newInstance();
          volumeMapper.setMaximumSamplesPerRay(MAX_SAMPLES_PER_RAY);
          volumeMapper.setAutoAdjustSampleDistances(true);
          // Half floats where 16-bit textures cannot be filtered (a float texture is twice their size). vtk.js
          // 32.1.1 has it on the mapper but does not declare it.
          (
            volumeMapper as unknown as { setPreferSizeOverAccuracy?: (prefer: boolean) => void }
          ).setPreferSizeOverAccuracy?.(true);
          volumeActor = vtkVolume.newInstance();
          volumeActor.setMapper(volumeMapper);
          renderer.addVolume(volumeActor);
        }
        volumeMapper!.setInputData(image);
        // Two samples a voxel along a ray, at the volume's finest spacing.
        volumeMapper!.setSampleDistance(Math.min(...g.spacing) / 2);
        volumeImage = image;
        volumeScalars = scalars;
        volumeKey = volume.key;
        volumeRevision = volume.revision;
        volumeDims = [...g.dims] as [number, number, number];
        volumeFitted = false;
        applyLook();
      } else if (volume.revision !== volumeRevision && volumeScalars && volumeImage) {
        volumeScalars.modified();
        volumeImage.modified();
        volumeRevision = volume.revision;
      }
      volumeActor!.setVisibility(volumeShown);
      renderWindow.render();
    },
    setVolumeLook(look) {
      volumeLook = look;
      applyLook();
      renderWindow.render();
    },
    setVolumeVisible(visible) {
      volumeShown = visible;
      if (!volumeActor || !volumeKey) {
        return;
      }
      volumeActor.setVisibility(visible);
      // The first time this volume is drawn, the view opens on all of it from the front.
      if (visible && !volumeFitted) {
        volumeFitted = true;
        viewed = true;
        frontView();
      }
      renderWindow.render();
    },
    volumeLimits() {
      const gl = canvas?.getContext('webgl2') as WebGL2RenderingContext | null | undefined;
      if (!gl) {
        return { webgl2: false, maxDim: 0 };
      }
      const max = Number(gl.getParameter(gl.MAX_3D_TEXTURE_SIZE));
      return { webgl2: true, maxDim: Number.isFinite(max) && max > 0 ? max : MAX_TEXTURE_DIM };
    },
    setBackground(on) {
      if (on === light) {
        return;
      }
      light = on;
      renderer.setBackground(...(on ? LIGHT_BACKGROUND : BACKGROUND));
      renderWindow.render();
    },
    resetView() {
      frontView();
      renderWindow.render();
    },
    resize() {
      grw.resize();
      // A new shape (the grid's cell enlarged and back, the window): the camera refits it, the reader's turn
      // and zoom kept (anatomy3dFit).
      const shape = shapeNow();
      if (!viewed || !(shape.width > 0 && shape.height > 0)) {
        return;
      }
      const zoom = fitted ? refitZoom(fitted, shape) : 1;
      fitted = shape;
      if (zoom !== 1) {
        renderer.getActiveCamera().zoom(zoom);
        renderer.resetCameraClippingRange();
        renderWindow.render();
      }
    },
    dispose() {
      actors.clear();
      volumeActor = null;
      volumeMapper = null;
      volumeScalars = null;
      volumeImage = null;
      grw.delete();
      // vtk.js leaves its WebGL context to the garbage collector: give it back now, as the page has few beside
      // cornerstone's.
      const gl = canvas?.getContext('webgl2') ?? canvas?.getContext('webgl');
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      container.innerHTML = '';
    },
    stats() {
      let visibleActors = 0;
      let seeThroughActors = 0;
      let glossyActors = 0;
      let triangles = 0;
      let visibleTriangles = 0;
      actors.forEach(a => {
        triangles += a.triangles;
        if (a.actor.getVisibility()) {
          visibleActors++;
          visibleTriangles += a.triangles;
          if (a.actor.getProperty().getOpacity() < 1) {
            seeThroughActors++;
          }
          if (a.gloss) {
            glossyActors++;
          }
        }
      });
      const volume: SceneVolumeStats | null =
        volumeActor && volumeKey
          ? {
              visible: volumeActor.getVisibility(),
              dims: volumeDims,
              revision: volumeRevision,
              preset: volumeLook?.preset.name ?? null,
              mip: Boolean(volumeLook?.preset.mip),
              shadows: Boolean(volumeMapper?.getLocalAmbientOcclusion()),
            }
          : null;
      return {
        actors: actors.size,
        visibleActors,
        seeThroughActors,
        glossyActors,
        triangles,
        visibleTriangles,
        background: light ? 'light' : 'dark',
        volume,
      };
    },
  };
}
