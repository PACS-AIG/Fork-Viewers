import { createHash } from 'crypto';
import { gunzipSync, gzipSync } from 'zlib';
import { readAnatomy } from './anatomyContract';
import { createAnatomyOverlay, type CornerstoneApi, type OverlayServices } from './anatomyOverlay';
import { createAnatomyStore } from './anatomyStore';
import {
  AFFINE,
  CAVITIES,
  GRID,
  ORGANS,
  SERIES,
  STUDY,
  VERTEBRAE,
  makeAnatomyDoc,
  makeNifti,
} from './anatomyTestData';

// A stand-in for what the overlay uses of @cornerstonejs/core.
const cs = {
  listeners: new Map<string, Set<(e: unknown) => void>>(),
  enabled: new Map<unknown, { viewport: unknown }>(),
  meta: new Map<string, unknown>(),
};
const cornerstone: CornerstoneApi = {
  Enums: {
    Events: {
      IMAGE_RENDERED: 'CORNERSTONE_IMAGE_RENDERED',
      ELEMENT_ENABLED: 'CORNERSTONE_ELEMENT_ENABLED',
      ELEMENT_DISABLED: 'CORNERSTONE_ELEMENT_DISABLED',
    },
  },
  eventTarget: {
    addEventListener: (type, fn) => {
      if (!cs.listeners.has(type)) {
        cs.listeners.set(type, new Set());
      }
      cs.listeners.get(type)!.add(fn as (e: unknown) => void);
    },
    removeEventListener: (type, fn) => {
      cs.listeners.get(type)?.delete(fn as (e: unknown) => void);
    },
  },
  getEnabledElement: el => cs.enabled.get(el),
  getRenderingEngines: () => [],
  metaData: { get: (type, id) => cs.meta.get(`${type}|${id}`) },
};
const fire = (type: string, detail: unknown) =>
  cs.listeners.get(type)?.forEach(fn => fn({ detail }));

// A 2D context that keeps what was put on it.
interface FakeImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}
const puts: FakeImage[] = [];
let clears = 0;
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = function () {
    return {
      createImageData: (w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      }),
      putImageData: (img: FakeImage) => puts.push({ ...img, data: img.data.slice() }),
      clearRect: () => {
        clears++;
      },
    } as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

const frames: Array<() => void> = [];
// The page's clock moves 16 ms a frame; the reader may ask for reduced motion.
const clock = { t: 0 };
const motion = { reduce: false };
const win = {
  document,
  requestAnimationFrame: (cb: () => void) => frames.push(cb),
  addEventListener: (type: string, fn: EventListener) => window.addEventListener(type, fn),
  removeEventListener: (type: string, fn: EventListener) => window.removeEventListener(type, fn),
  performance: { now: () => clock.t },
  matchMedia: () => ({ matches: motion.reduce }),
} as unknown as Window;
const runFrame = () => {
  clock.t += 16;
  frames.shift()!();
};
const runFrames = () => {
  while (frames.length) {
    runFrame();
  }
};
const flush = async (n = 30) => {
  for (let i = 0; i < n; i++) {
    await new Promise(r => setTimeout(r, 0));
  }
};
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

async function loadedStore(series: Record<string, unknown> = {}) {
  const base: Record<string, number[]> = {
    trunk_cavities: CAVITIES,
    total: ORGANS,
    vertebrae_pp: VERTEBRAE,
  };
  const files: Record<string, Uint8Array> = {};
  const raw = makeAnatomyDoc({}, series);
  for (const lm of raw.series[0].labelmaps as Array<{ task: string; sha256: string }>) {
    const f = new Uint8Array(
      gzipSync(makeNifti({ dims: [GRID.nx, GRID.ny, GRID.nz], data: base[lm.task], sform: AFFINE }))
    );
    files[`0.${lm.task}.labels.nii.gz`] = f;
    lm.sha256 = sha(f);
  }
  const store = createAnatomyStore({
    client: {
      anatomy: async () => readAnatomy(raw, 'clinical'),
      anatomyFile: async (_s: string, b: string) => files[b],
    },
    digest: async b => sha(b),
    gunzip: async b => new Uint8Array(gunzipSync(b)),
    studyRef: () => 'ref',
  });
  store.enter(STUDY);
  await flush();
  return store;
}

/** Test image k's metadata, as cornerstone's provider would answer it. */
function registerImages(series: string, prefix: string, shift = 0) {
  for (let k = 0; k < GRID.nz; k++) {
    cs.meta.set(`generalSeriesModule|${prefix}${k}`, { seriesInstanceUID: series });
    cs.meta.set(`imagePlaneModule|${prefix}${k}`, {
      imagePositionPatient: [-8 + shift, -6, 10 + 3 * k],
      rowCosines: [1, 0, 0],
      columnCosines: [0, 1, 0],
      rowPixelSpacing: 2,
      columnPixelSpacing: 2,
    });
  }
}

/**
 * How a stack moves, as cornerstone 2.17.2 has it. setImageIdIndex shows an
 * image and leaves the target where it was. A roll (`scroll`; a turn of the
 * wheel is one image) goes on from the target, and tells of the image it goes
 * to: the image number and the scroll bar go by that (`told`). With `waits` it
 * asks for an image not loaded yet a moment later, by a timer that a roll to a
 * loaded one leaves running.
 */
function stackMoves(count: number, shown: () => number, show: (index: number) => void) {
  const stack = {
    target: shown(),
    told: [] as number[],
    unloaded: new Set<number>(),
    /** Images the archive does not have, and whether a handler took each failure. */
    missing: new Set<number>(),
    failures: [] as jest.SpyInstance[],
  };
  const vp = {
    debouncedTimeout: undefined as number | undefined,
    getTargetImageIdIndex: () => stack.target,
    setImageIdIndex: jest.fn((index: number) => {
      if (index === shown()) {
        return Promise.resolve();
      }
      show(index);
      if (!stack.missing.has(index)) {
        return Promise.resolve();
      }
      const failed = Promise.reject(new Error('no such image'));
      stack.failures.push(jest.spyOn(failed, 'then'));
      return failed;
    }) as jest.Mock | undefined,
    scroll: jest.fn((by: number, waits = true) => {
      const target = Math.min(count - 1, Math.max(0, stack.target + by));
      const moved = target !== stack.target;
      stack.target = target;
      if (waits && stack.unloaded.has(target)) {
        window.clearTimeout(vp.debouncedTimeout);
        vp.debouncedTimeout = window.setTimeout(() => void vp.setImageIdIndex?.(target), 10);
      } else {
        void vp.setImageIdIndex?.(target);
      }
      if (moved) {
        stack.told.push(target);
      }
    }),
  };
  return { stack, vp };
}

/**
 * A viewport showing image `slice` of a stack, one CSS pixel per image pixel
 * (or `scale`), pixel (0, 0)'s centre at (0.5, 0.5). With `cpu`, its world is
 * cornerstone's CPU path's: the first pixel's corner, not its centre, at
 * ImagePositionPatient.
 */
function viewport(id: string, prefix: string, slice = 3, cpu = false, scale = 1) {
  const element = document.createElement('div');
  const inner = document.createElement('div');
  inner.className = 'viewport-element';
  const canvas = document.createElement('canvas');
  canvas.className = 'cornerstone-canvas';
  inner.append(canvas);
  element.append(inner);
  document.body.append(element);
  Object.defineProperty(inner, 'clientWidth', { value: GRID.nx * scale });
  Object.defineProperty(inner, 'clientHeight', { value: GRID.ny * scale });
  const state = { slice };
  const { stack, vp: moves } = stackMoves(
    GRID.nz,
    () => state.slice,
    index => {
      state.slice = index;
    }
  );
  const vp = Object.assign(moves, {
    id,
    element,
    getImageIds: () => Array.from({ length: GRID.nz }, (_, k) => `${prefix}${k}`),
    getCurrentImageId: () => `${prefix}${state.slice}`,
    getCurrentImageIdIndex: () => state.slice,
    useCPURendering: cpu,
    canvasToWorld: ([x, y]: [number, number]) => [
      -8 + 2 * (cpu ? x / scale : x / scale - 0.5),
      -6 + 2 * (cpu ? y / scale : y / scale - 0.5),
      10 + 3 * state.slice,
    ],
    jumpToWorld: jest.fn((world: number[]) => {
      state.slice = Math.round((world[2] - 10) / 3);
      return true;
    }),
  });
  cs.enabled.set(element, { viewport: vp });
  return { element, inner, vp, state, stack };
}

// ---- other series of the acquisition ------------------------------------------------
/** An instance as OHIF naturalizes it (made up; the test grid's frame of reference). */
const instance = (imageId: string, over: Record<string, unknown> = {}) => ({
  imageId,
  FrameOfReferenceUID: '2.25.1003',
  Modality: 'CT',
  ImageType: ['ORIGINAL', 'PRIMARY', 'AXIAL'],
  AcquisitionDate: '20261124',
  AcquisitionTime: '101500',
  ...over,
});
const displaySet = (
  uid: string,
  series: string,
  ids: string[],
  over: Record<string, unknown> = {}
) => ({
  displaySetInstanceUID: uid,
  SeriesInstanceUID: series,
  instances: ids.map(id => instance(id, over)),
});
const nativeSet = (prefix = 'a') =>
  displaySet(
    'ds-ct',
    SERIES,
    Array.from({ length: GRID.nz }, (_, k) => `${prefix}${k}`)
  );
const REFORMAT = { ImageType: ['DERIVED', 'PRIMARY', 'AXIAL', 'MPR'] };
const COR = '2.25.1010';
/** The coronal reformat's images, anterior first: LPS y of each. */
const CORONAL_YS = [4, 2, 0, -2, -4, -6];
const idsOf = (prefix: string, ys: number[]) => ys.map((_, n) => `${prefix}${n}`);

/**
 * A coronal reformat's metadata: an image per LPS y, 8 columns of 2 mm along
 * +x and 9 rows of 1.5 mm from z = `top` down (the labelmap's slices are 3 mm
 * apart, so each covers two rows).
 */
function registerCoronal(series: string, prefix: string, ys: number[], top = 22) {
  ys.forEach((y, n) => {
    cs.meta.set(`generalSeriesModule|${prefix}${n}`, { seriesInstanceUID: series });
    cs.meta.set(`imagePlaneModule|${prefix}${n}`, {
      imagePositionPatient: [-8, y, top],
      rowCosines: [1, 0, 0],
      columnCosines: [0, 0, -1],
      rowPixelSpacing: 1.5,
      columnPixelSpacing: 2,
      rows: 9,
      columns: 8,
    });
  });
}

/** A stack viewport on a coronal reformat, one CSS pixel per image pixel (as `viewport`). */
function coronalViewport(
  id: string,
  prefix: string,
  ys: number[],
  index: number,
  cpu = false,
  top = 22
) {
  const element = document.createElement('div');
  const inner = document.createElement('div');
  inner.className = 'viewport-element';
  element.append(inner);
  document.body.append(element);
  Object.defineProperty(inner, 'clientWidth', { value: 8 });
  Object.defineProperty(inner, 'clientHeight', { value: 9 });
  const state = { index };
  const { stack, vp: moves } = stackMoves(
    ys.length,
    () => state.index,
    n => {
      state.index = n;
    }
  );
  const vp = Object.assign(moves, {
    id,
    element,
    getImageIds: () => idsOf(prefix, ys),
    getCurrentImageId: () => `${prefix}${state.index}`,
    useCPURendering: cpu,
    canvasToWorld: ([x, y]: [number, number]) => [
      -8 + 2 * (cpu ? x : x - 0.5),
      ys[state.index],
      top - 1.5 * (cpu ? y : y - 0.5),
    ],
    jumpToWorld: jest.fn(() => true),
  });
  cs.enabled.set(element, { viewport: vp });
  return { element, inner, vp, state, stack };
}

const rendered = (el: HTMLElement) =>
  el.dispatchEvent(new CustomEvent('CORNERSTONE_IMAGE_RENDERED'));
const last = () => puts[puts.length - 1];
const alphaAt = (img: FakeImage, x: number, y: number) => img.data[(y * img.width + x) * 4 + 3];

afterEach(() => {
  document.body.innerHTML = '';
  cs.enabled.clear();
  cs.meta.clear();
  cs.listeners.clear();
  puts.length = 0;
  frames.length = 0;
  clears = 0;
  motion.reduce = false;
});

describe('the anatomy layers on the viewports (RS-36)', () => {
  it("puts a canvas of its own between cornerstone's canvas and the annotations, and draws the shown slice's structures", async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, inner } = viewport('vp1', 'a');
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    const layer = inner.querySelector('canvas[data-pacsai-anatomy-layer]') as HTMLCanvasElement;
    expect(layer).not.toBeNull();
    expect(layer.previousElementSibling?.className).toBe('cornerstone-canvas');
    expect(layer.style.pointerEvents).toBe('none');
    rendered(element);
    runFrames();
    const img = last();
    expect([img.width, img.height]).toEqual([GRID.nx, GRID.ny]);
    expect(alphaAt(img, 1, 1)).toBeGreaterThan(0); // the liver on slice 3
    expect(alphaAt(img, 6, 4)).toBeGreaterThan(0); // the spleen
    expect(alphaAt(img, 4, 0)).toBe(0); // nothing (the cavities start hidden)
    expect(overlay.harnessState()).toMatchObject({ viewports: [{ drawn: 18, anatomy: true }] });
    // The same view rendered again is not drawn again.
    rendered(element);
    runFrames();
    expect(puts).toHaveLength(1);
    overlay.destroy();
  });

  it("draws over the image cornerstone's CPU path draws, half a pixel from DICOM's positions, and names what is under the cursor there", async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, inner } = viewport('vp1', 'a', 3, true);
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    rendered(element);
    runFrames();
    const img = last();
    // Canvas pixel x shows image pixel x: the liver is columns and rows 0-2, not 1-3.
    expect(
      [alphaAt(img, 0, 0), alphaAt(img, 2, 2), alphaAt(img, 3, 1), alphaAt(img, 1, 3)].map(
        a => a > 0
      )
    ).toEqual([true, true, false, false]);
    expect(overlay.harnessState()).toMatchObject({ viewports: [{ drawn: 18 }] });
    const tip = inner.querySelector('[data-pacsai-anatomy-tip]') as HTMLElement;
    element.dispatchEvent(new MouseEvent('mousemove', { clientX: 2.9, clientY: 2.9 }));
    runFrames();
    expect(tip.textContent).toBe('Liver');
    element.dispatchEvent(new MouseEvent('mousemove', { clientX: 3.1, clientY: 1 }));
    runFrames();
    expect(tip.style.display).toBe('none');
    overlay.destroy();
  });

  it('draws nothing while a stack has not drawn its image yet (its camera is not on the image)', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, vp } = viewport('vp1', 'a', 3);
    // Cornerstone's default camera before the first image: the canvas maps near the origin.
    vp.canvasToWorld = ([x, y]: [number, number]) => [x * 0.01, y * 0.01, 0];
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    rendered(element);
    runFrames();
    expect(puts).toHaveLength(0);
    expect(overlay.harnessState()).toMatchObject({ viewports: [{ drawn: 0, anatomy: false }] });
    overlay.destroy();
  });

  it('draws nothing on a series without anatomy, and nothing on one whose images are not on the grid (and says so)', async () => {
    const store = await loadedStore();
    registerImages('2.25.4242', 'b');
    const other = viewport('vp1', 'b');
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element: other.element });
    rendered(other.element);
    runFrames();
    expect(puts).toHaveLength(0);
    overlay.destroy();

    cs.meta.clear();
    registerImages(SERIES, 'c', 1); // shifted half a voxel
    const shifted = viewport('vp2', 'c');
    const overlay2 = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element: shifted.element });
    rendered(shifted.element);
    runFrames();
    expect(puts).toHaveLength(0);
    expect(store.getSnapshot().notes.join(' ')).toMatch(
      /Not drawn on one series: an image's pixels sit between/
    );
    overlay2.destroy();
  });

  it('clears the canvas when the layers are turned off, and draws them again when they are on', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element } = viewport('vp1', 'a');
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    rendered(element);
    runFrames();
    expect(puts).toHaveLength(1);
    store.setEnabled(false);
    runFrames();
    expect(clears).toBe(1);
    store.setEnabled(true);
    runFrames();
    expect(puts).toHaveLength(2);
    // Hiding the liver draws the slice again without it.
    store.setStructureVisible('0/total/1', false);
    runFrames();
    expect(alphaAt(last(), 1, 1)).toBe(0);
    expect(alphaAt(last(), 6, 4)).toBeGreaterThan(0);
    overlay.destroy();
  });

  it('names the visible structures under the cursor, and nothing elsewhere', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, inner } = viewport('vp1', 'a');
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    rendered(element);
    runFrames();
    const tip = inner.querySelector('[data-pacsai-anatomy-tip]') as HTMLElement;
    element.dispatchEvent(new MouseEvent('mousemove', { clientX: 1.5, clientY: 1.5 }));
    runFrames();
    expect(tip.style.display).toBe('block');
    expect(tip.textContent).toBe('Liver');
    store.setTaskVisible(0, 'trunk_cavities', true);
    runFrames();
    element.dispatchEvent(new MouseEvent('mousemove', { clientX: 1.5, clientY: 1.6 }));
    runFrames();
    expect(tip.textContent).toBe('Liver · Abdominal cavity');
    element.dispatchEvent(new MouseEvent('mousemove', { clientX: 4.5, clientY: 0.5 }));
    runFrames();
    expect(tip.textContent).toBe('Abdominal cavity');
    element.dispatchEvent(new MouseEvent('mouseleave'));
    expect(tip.style.display).toBe('none');
    overlay.destroy();
  });

  it('picks the structure a click lands on (no drag), only under a tool that does nothing with a click, and moves no view', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, vp } = viewport('vp1', 'a');
    const tool: { name: string | null | undefined } = { name: 'WindowLevel' };
    const overlay = createAnatomyOverlay({
      store,
      services: null,
      cornerstone: { ...cornerstone, primaryTool: () => tool.name },
      win,
    });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    rendered(element);
    runFrames();
    const liver = Object.values(store.getSnapshot().structures).find(
      s => s.task === 'total' && s.value === 1
    )!.key;
    const click = (
      x: number,
      y: number,
      o: { to?: [number, number]; held?: number; shift?: boolean } = {}
    ) => {
      element.dispatchEvent(
        new MouseEvent('mousedown', {
          clientX: x,
          clientY: y,
          button: 0,
          shiftKey: Boolean(o.shift),
        })
      );
      clock.t += o.held ?? 80;
      const [ux, uy] = o.to ?? [x, y];
      element.dispatchEvent(new MouseEvent('mouseup', { clientX: ux, clientY: uy, button: 0 }));
    };
    const selected = () => store.getSnapshot().selected;
    // Nothing shown under it (the cavities are hidden): nothing picked.
    click(4.5, 0.5);
    expect(selected()).toBeNull();
    // A drag (window/level's), a long press, a click with a modifier: no pick.
    click(1.5, 1.5, { to: [6.5, 1.5] });
    click(1.5, 1.5, { held: 600 });
    click(1.5, 1.5, { shift: true });
    expect(selected()).toBeNull();
    // A measurement tool, or the refine tool, keeps its clicks; no answer from the tools, no pick.
    for (const name of ['Length', 'PacsaiRefine', undefined]) {
      tool.name = name;
      click(1.5, 1.5);
    }
    expect(selected()).toBeNull();
    // Under window/level: the liver, picked where the view already is.
    tool.name = 'WindowLevel';
    click(1.5, 1.5);
    expect(selected()).toBe(liver);
    expect(vp.setImageIdIndex).not.toHaveBeenCalled();
    expect(vp.jumpToWorld).not.toHaveBeenCalled();
    expect(overlay.harnessState()).toMatchObject({ counts: { picks: 1 } });
    // With no left-button tool at all a click does nothing else, so it picks too.
    store.select(null);
    tool.name = null;
    click(1.5, 1.5);
    expect(selected()).toBe(liver);
    overlay.destroy();
  });

  it("brings a selected structure's largest slice into the active viewport, or the one that shows its series", async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    registerImages('2.25.4242', 'b');
    const shows = viewport('vp-shows', 'a', 4);
    const other = viewport('vp-other', 'b', 0);
    const services: OverlayServices = {
      viewportGridService: { getState: () => ({ activeViewportId: 'vp-other' }) },
    };
    const overlay = createAnatomyOverlay({ store, services, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element: shows.element });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element: other.element });
    store.select('0/total/1');
    expect(other.vp.setImageIdIndex).not.toHaveBeenCalled();
    // A stack goes to the image of the series nearest the point (cornerstone's own
    // jumpToWorld takes a stack image only within EPSILON of its plane).
    expect(shows.vp.setImageIdIndex).toHaveBeenCalledWith(1);
    expect(shows.vp.jumpToWorld).not.toHaveBeenCalled();
    expect(shows.state.slice).toBe(1);
    expect(store.harnessState()).toMatchObject({ counts: { jumps: 1, jumpMisses: 0 } });
    overlay.destroy();
  });

  it('goes on from the image it brought a stack to: the next turn of the wheel, the image number and the scroll bar', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, vp, state, stack } = viewport('vp1', 'a', 4);
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    store.select('0/total/1');
    expect([state.slice, stack.target, stack.told]).toEqual([1, 1, [1]]);
    vp.scroll(1);
    expect([state.slice, stack.told]).toEqual([2, [1, 2]]);
    // On the image already: nothing to tell.
    store.select('0/total/2'); // the spleen, on slice 3
    vp.scroll(-2);
    stack.told.length = 0;
    store.select('0/total/1');
    expect([state.slice, stack.target, stack.told]).toEqual([1, 1, []]);
    overlay.destroy();
  });

  it('a jump comes last: a roll still waiting for its image does not take the stack from the structure', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, vp, state, stack } = viewport('vp1', 'a', 4);
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    const wait = () => new Promise(r => setTimeout(r, 25));
    stack.unloaded.add(3);
    vp.scroll(-1);
    expect([state.slice, stack.target]).toEqual([4, 3]);
    store.select('0/total/1');
    await wait();
    expect([state.slice, stack.target]).toEqual([1, 1]);
    // Nor where the stack was on the structure's image, on its way from it.
    stack.unloaded.add(2);
    vp.scroll(1);
    expect([state.slice, stack.target]).toEqual([1, 2]);
    store.select(null);
    store.select('0/total/1');
    await wait();
    expect([state.slice, stack.target]).toEqual([1, 1]);
    overlay.destroy();
  });

  it('asks for the image at once, not loaded yet or not: a pane measured again meanwhile is put back on the image it is on', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, vp, state, stack } = viewport('vp1', 'a', 4);
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    stack.unloaded.add(1);
    store.select('0/total/1');
    expect([state.slice, stack.target]).toEqual([1, 1]);
    // Rolled on at once: nothing of the jump brings the stack back.
    vp.scroll(1);
    await new Promise(r => setTimeout(r, 25));
    expect([state.slice, stack.target]).toEqual([2, 2]);
    overlay.destroy();
  });

  it('an image that does not load, and a viewport that is gone, are nothing to the page', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, vp, state, stack } = viewport('vp1', 'a', 4);
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    stack.missing.add(1);
    store.select('0/total/1');
    // Its one failed load has a handler (the page reports a rejection that has none).
    expect(stack.failures).toHaveLength(1);
    expect(stack.failures[0]).toHaveBeenCalledWith(undefined, expect.any(Function));
    // The wheel goes on from it all the same.
    vp.scroll(1);
    expect(state.slice).toBe(2);
    vp.setImageIdIndex = jest.fn(() => {
      throw new Error('The stack viewport has been destroyed');
    });
    expect(() => store.select('0/total/2')).not.toThrow();
    expect(store.harnessState()).toMatchObject({ counts: { jumps: 2, jumpMisses: 1 } });
    overlay.destroy();
  });

  it('stops a cine playing in a viewport it moves', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, state } = viewport('vp1', 'a', 4);
    const stopClip = jest.fn();
    const setCine = jest.fn();
    const services: OverlayServices = {
      cineService: { getState: () => ({ isCineEnabled: true }), stopClip, setCine },
    };
    const overlay = createAnatomyOverlay({ store, services, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    store.select('0/total/1');
    expect(state.slice).toBe(1);
    expect(stopClip).toHaveBeenCalledWith(element, { viewportId: 'vp1' });
    expect(setCine).toHaveBeenCalledWith({ id: 'vp1', isPlaying: false });
    overlay.destroy();
  });

  it("moves a volume viewport's camera to the structure (jumpToWorld), having no stack index to set", async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const volume = viewport('vp-mpr', 'a', 0);
    volume.vp.setImageIdIndex = undefined;
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element: volume.element });
    store.select('0/total/1');
    expect(volume.vp.jumpToWorld).toHaveBeenCalledWith([-6, -4, 13]);
    expect(volume.state.slice).toBe(1);
    overlay.destroy();
  });

  it('hangs the series in the active viewport when no viewport shows it, and jumps once it draws', async () => {
    const store = await loadedStore();
    registerImages('2.25.4242', 'b');
    registerImages(SERIES, 'a');
    const only = viewport('vp1', 'b', 0);
    const setDisplaySetsForViewports = jest.fn();
    const getViewportsRequireUpdate = jest.fn(() => [
      { viewportId: 'vp1', displaySetInstanceUIDs: ['ds-ct'] },
    ]);
    const services: OverlayServices = {
      viewportGridService: {
        getState: () => ({ activeViewportId: 'vp1' }),
        setDisplaySetsForViewports,
      },
      hangingProtocolService: { getViewportsRequireUpdate },
      displaySetService: {
        getActiveDisplaySets: () => [
          {
            displaySetInstanceUID: 'ds-allinone',
            SeriesInstanceUID: SERIES,
            isAllInOne: true,
            images: [1, 2, 3, 4, 5, 6],
          },
          { displaySetInstanceUID: 'ds-ct', SeriesInstanceUID: SERIES, images: [1, 2, 3, 4, 5] },
        ],
      },
    };
    const overlay = createAnatomyOverlay({ store, services, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element: only.element });
    store.select('0/total/2');
    expect(getViewportsRequireUpdate).toHaveBeenCalledWith('vp1', 'ds-ct');
    expect(setDisplaySetsForViewports).toHaveBeenCalledWith([
      { viewportId: 'vp1', displaySetInstanceUIDs: ['ds-ct'] },
    ]);
    // The viewport now shows the series: its next render jumps to the spleen's slice.
    only.vp.getImageIds = () => Array.from({ length: GRID.nz }, (_, k) => `a${k}`);
    only.vp.getCurrentImageId = () => `a${only.state.slice}`;
    rendered(only.element);
    runFrames();
    expect(only.vp.setImageIdIndex).toHaveBeenCalledWith(3);
    expect(only.state.slice).toBe(3);
    only.vp.scroll(1);
    expect(only.state.slice).toBe(4);
    overlay.destroy();
  });

  it('moves every volume viewport showing the series (MPR’s three), each through the structure', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const views = ['vp-ax', 'vp-cor', 'vp-sag'].map(id => {
      const v = viewport(id, 'a', 0);
      v.vp.setImageIdIndex = undefined;
      return v;
    });
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    views.forEach(v => fire('CORNERSTONE_ELEMENT_ENABLED', { element: v.element }));
    store.select('0/total/1');
    views.forEach(v => expect(v.vp.jumpToWorld).toHaveBeenCalledWith([-6, -4, 13]));
    expect(overlay.harnessState()).toMatchObject({ counts: { jumps: 3 } });
    overlay.destroy();
  });

  it('lets go of a viewport cornerstone disables, and of everything when destroyed', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, inner } = viewport('vp1', 'a');
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    expect(inner.querySelector('[data-pacsai-anatomy-layer]')).not.toBeNull();
    fire('CORNERSTONE_ELEMENT_DISABLED', { element });
    expect(inner.querySelector('[data-pacsai-anatomy-layer]')).toBeNull();
    expect(inner.querySelector('[data-pacsai-anatomy-tip]')).toBeNull();
    overlay.destroy();
    expect(cs.listeners.get('CORNERSTONE_ELEMENT_ENABLED')?.size ?? 0).toBe(0);
    // A selection after the overlay went navigates nowhere.
    store.select('0/total/1');
    expect(store.harnessState()).toMatchObject({ counts: { jumps: 0 } });
  });
});

describe('the anatomy layers on other series of the same acquisition (RS-36)', () => {
  it.each([
    ['with WebGL', false],
    ['on the CPU path', true],
  ])(
    'draws the labelmap, resampled, on a coronal reformat of the acquisition %s, and names what is under the cursor there',
    async (_how, cpu) => {
      const store = await loadedStore();
      registerImages(SERIES, 'a');
      registerCoronal(COR, 'r', CORONAL_YS);
      const services: OverlayServices = {
        displaySetService: {
          getActiveDisplaySets: () => [
            nativeSet(),
            displaySet('ds-cor', COR, idsOf('r', CORONAL_YS), REFORMAT),
          ],
        },
      };
      const cor = coronalViewport('vp-cor', 'r', CORONAL_YS, 4, cpu); // y = -4: the liver's row 1
      const overlay = createAnatomyOverlay({ store, services, cornerstone, win });
      // The store hears of it as soon as the overlay reads the display sets.
      expect(store.getSnapshot().series[0].related).toBe(1);
      fire('CORNERSTONE_ELEMENT_ENABLED', { element: cor.element });
      rendered(cor.element);
      runFrames();
      const img = last();
      expect([img.width, img.height]).toEqual([8, 9]);
      // The liver fills slices 1-3 (3 mm apart): rows 2-7 of 1.5 mm, two rows a slice; columns 0-2.
      const column1 = Array.from({ length: 9 }, (_, y) => alphaAt(img, 1, y) > 0);
      expect(column1).toEqual([false, false, true, true, true, true, true, true, false]);
      expect(alphaAt(img, 3, 4)).toBe(0);
      expect(overlay.harnessState()).toMatchObject({
        viewports: [{ drawn: 18, resampled: true, anatomy: true }],
        related: 1,
      });
      const tip = cor.inner.querySelector('[data-pacsai-anatomy-tip]') as HTMLElement;
      cor.element.dispatchEvent(new MouseEvent('mousemove', { clientX: 1.5, clientY: 4.5 }));
      runFrames();
      expect(tip.textContent).toBe('Liver');
      cor.element.dispatchEvent(new MouseEvent('mousemove', { clientX: 1.5, clientY: 1 }));
      runFrames();
      expect(tip.style.display).toBe('none');
      overlay.destroy();
    }
  );

  it('leaves alone another phase, a localizer and another frame of reference, and counts why', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    registerCoronal(COR, 'r', CORONAL_YS);
    const services: OverlayServices = {
      displaySetService: {
        getActiveDisplaySets: () => [
          nativeSet(),
          // The venous phase, a minute later: the same patient coordinates, not the same moment.
          displaySet('ds-cor', COR, idsOf('r', CORONAL_YS), {
            ...REFORMAT,
            AcquisitionTime: '101600',
          }),
          displaySet('ds-scout', '2.25.1011', ['l0'], {
            ImageType: ['ORIGINAL', 'PRIMARY', 'LOCALIZER'],
          }),
          displaySet('ds-prior', '2.25.1012', ['p0'], { FrameOfReferenceUID: '2.25.1099' }),
          // The composite of every series is nobody's acquisition.
          {
            ...nativeSet(),
            displaySetInstanceUID: 'ds-all',
            SeriesInstanceUID: '2.25.1013',
            isAllInOne: true,
          },
        ],
      },
    };
    const cor = coronalViewport('vp-cor', 'r', CORONAL_YS, 4);
    const overlay = createAnatomyOverlay({ store, services, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element: cor.element });
    rendered(cor.element);
    runFrames();
    expect(puts).toHaveLength(0);
    expect(overlay.harnessState()).toMatchObject({
      viewports: [{ drawn: 0, resampled: false, anatomy: false }],
      related: 0,
      notRelated: {
        'acquired at another time': 1,
        'a localizer or projection': 1,
        'another frame of reference': 1,
      },
    });
    expect(store.getSnapshot().series[0].related).toBe(0);
    overlay.destroy();
  });

  it("draws nothing resampled while the labelmap's own series is off its grid, and says so", async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'c', 1); // shifted half a voxel
    registerCoronal(COR, 'r', CORONAL_YS);
    const services: OverlayServices = {
      displaySetService: {
        getActiveDisplaySets: () => [
          nativeSet('c'),
          displaySet('ds-cor', COR, idsOf('r', CORONAL_YS), REFORMAT),
        ],
      },
    };
    const cor = coronalViewport('vp-cor', 'r', CORONAL_YS, 4);
    const overlay = createAnatomyOverlay({ store, services, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element: cor.element });
    rendered(cor.element);
    runFrames();
    expect(puts).toHaveLength(0);
    expect(store.getSnapshot().notes.join(' ')).toMatch(
      /Not drawn on one series: an image's pixels sit between/
    );
    expect(store.getSnapshot().series[0].related).toBe(0);
    overlay.destroy();
  });

  it('a click brings each view of the acquisition to the structure, and leaves a reformat that does not reach it', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    registerCoronal(COR, 'r', CORONAL_YS);
    registerCoronal('2.25.1020', 'f', [20, 22, 24]); // behind the liver
    registerCoronal('2.25.1021', 's', [-4, -2], 60); // its plane, but rows from z 60 down to 48
    const setDisplaySetsForViewports = jest.fn();
    const services: OverlayServices = {
      viewportGridService: {
        getState: () => ({ activeViewportId: 'vp-cor' }),
        setDisplaySetsForViewports,
      },
      hangingProtocolService: { getViewportsRequireUpdate: jest.fn(() => []) },
      displaySetService: {
        getActiveDisplaySets: () => [
          nativeSet(),
          displaySet('ds-cor', COR, idsOf('r', CORONAL_YS), REFORMAT),
          displaySet('ds-far', '2.25.1020', idsOf('f', [20, 22, 24]), REFORMAT),
          displaySet('ds-short', '2.25.1021', idsOf('s', [-4, -2]), REFORMAT),
        ],
      },
    };
    const axial = viewport('vp-ax', 'a', 4);
    const cor = coronalViewport('vp-cor', 'r', CORONAL_YS, 0);
    const far = coronalViewport('vp-far', 'f', [20, 22, 24], 0);
    const short = coronalViewport('vp-short', 's', [-4, -2], 1, false, 60);
    const overlay = createAnatomyOverlay({ store, services, cornerstone, win });
    [axial, cor, far, short].forEach(v =>
      fire('CORNERSTONE_ELEMENT_ENABLED', { element: v.element })
    );
    expect(store.getSnapshot().series[0].related).toBe(3);
    // The liver's largest slice: LPS (-6, -4, 13).
    store.select('0/total/1');
    expect(axial.vp.setImageIdIndex).toHaveBeenCalledWith(1);
    expect(cor.vp.setImageIdIndex).toHaveBeenCalledWith(4);
    expect(far.vp.setImageIdIndex).not.toHaveBeenCalled();
    expect(short.vp.setImageIdIndex).not.toHaveBeenCalled();
    axial.vp.scroll(1);
    cor.vp.scroll(1);
    expect([axial.state.slice, cor.state.index, far.state.index, short.state.index]).toEqual([
      2, 5, 0, 1,
    ]);
    expect(setDisplaySetsForViewports).not.toHaveBeenCalled();
    expect(overlay.harnessState()).toMatchObject({ counts: { jumps: 2 } });
    overlay.destroy();
  });

  it('with only a reformat on the screen, a click moves it and hangs nothing', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    registerCoronal(COR, 'r', CORONAL_YS);
    const setDisplaySetsForViewports = jest.fn();
    const services: OverlayServices = {
      viewportGridService: {
        getState: () => ({ activeViewportId: 'vp-cor' }),
        setDisplaySetsForViewports,
      },
      hangingProtocolService: { getViewportsRequireUpdate: jest.fn(() => []) },
      displaySetService: {
        getActiveDisplaySets: () => [
          nativeSet(),
          displaySet('ds-cor', COR, idsOf('r', CORONAL_YS), REFORMAT),
        ],
      },
    };
    const cor = coronalViewport('vp-cor', 'r', CORONAL_YS, 0);
    const overlay = createAnatomyOverlay({ store, services, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element: cor.element });
    store.select('0/total/1');
    expect(cor.vp.setImageIdIndex).toHaveBeenCalledWith(4);
    expect(setDisplaySetsForViewports).not.toHaveBeenCalled();
    expect(store.harnessState()).toMatchObject({ counts: { jumps: 1, jumpMisses: 0 } });
    overlay.destroy();
  });
});

describe('the selected structure on the images: the spotlight, its name, the landing ring (RS-36)', () => {
  const nameOf = (inner: HTMLElement) =>
    inner.querySelector('[data-pacsai-anatomy-name]') as HTMLDivElement;
  const marksOf = (inner: HTMLElement) =>
    inner.querySelector('[data-pacsai-anatomy-marks]') as SVGSVGElement;
  const viewOf = (overlay: { harnessState(): Record<string, unknown> }) =>
    (overlay.harnessState().viewports as Array<Record<string, unknown>>)[0];

  it('dims every other label while a structure is pointed at in the table, its own edge two pixels wide', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element } = viewport('vp1', 'a', 3);
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    rendered(element);
    runFrames();
    const fill = Math.round(0.35 * 255);
    expect(alphaAt(last(), 6, 4)).toBe(fill); // the spleen's inside
    store.hover('0/total/1');
    runFrames();
    expect(alphaAt(last(), 6, 4)).toBe(Math.round(fill * 0.25));
    expect(alphaAt(last(), 1, 1)).toBe(255); // the liver: three pixels across, all edge
    store.hover(null);
    runFrames();
    expect(alphaAt(last(), 6, 4)).toBe(fill);
    overlay.destroy();
  });

  it('names the selected structure beside it, a leader to a point inside it, and follows it from slice to slice', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    // 25 CSS pixels to an image pixel: a 200 x 150 view, the liver in its top left (0-75).
    const { element, inner, state } = viewport('vp1', 'a', 3, false, 25);
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    rendered(element);
    runFrames();
    const name = nameOf(inner);
    const marks = marksOf(inner);
    expect(name.style.display).toBe('none');
    // Between the layers (and the midline over them) and the annotations, and never in the pointer's way.
    const guides = marks.previousElementSibling;
    expect(guides?.hasAttribute('data-pacsai-anatomy-guides')).toBe(true);
    expect(guides?.previousElementSibling?.hasAttribute('data-pacsai-anatomy-layer')).toBe(true);
    expect(name.previousElementSibling).toBe(marks);
    expect([marks.style.pointerEvents, name.style.pointerEvents]).toEqual(['none', 'none']);

    store.select('0/total/1'); // the liver; its largest slice is the first it is on, slice 1
    expect(state.slice).toBe(1);
    rendered(element);
    runFrames();
    expect(name.style.display).toBe('block');
    expect(name.textContent).toBe('Liver');
    // In the liver's colour (190 104 78), a third of the way to white.
    expect(name.style.color).toBe('rgb(213, 157, 140)');
    // Its middle; the name on its right, clear of the vertebra below and the corners.
    expect(viewOf(overlay).name).toMatchObject({
      text: 'Liver',
      side: 'right',
      anchor: [37.5, 37.5],
      under: ['Liver'],
    });
    const leader = marks.querySelector('line')!;
    expect([leader.getAttribute('x2'), leader.getAttribute('y2')]).toEqual(['37.5', '37.5']);
    expect(Number(leader.getAttribute('x1'))).toBe(Number(name.style.left.replace('px', '')));
    expect(marks.style.display).toBe('block');

    // Scrolled past the liver, the name goes; back on it, it comes back on the same side.
    state.slice = 4;
    rendered(element);
    runFrames();
    expect(name.style.display).toBe('none');
    expect(viewOf(overlay).name).toBeNull();
    state.slice = 2;
    rendered(element);
    runFrames();
    expect(viewOf(overlay).name).toMatchObject({ text: 'Liver', side: 'right' });
    // The layers turned off take the name with them.
    store.setEnabled(false);
    runFrames();
    expect(name.style.display).toBe('none');
    overlay.destroy();
    expect(inner.querySelector('[data-pacsai-anatomy-name]')).toBeNull();
    expect(inner.querySelector('[data-pacsai-anatomy-marks]')).toBeNull();
  });

  it('closes a ring on the structure where a click brought a view, once, and not with reduced motion', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, inner, state } = viewport('vp1', 'a', 3, false, 25);
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    rendered(element);
    runFrames();
    const ring = marksOf(inner).querySelectorAll('circle')[1] as SVGCircleElement;
    // Pointed at in the table, the liver is named, with no ring: nothing brought the view.
    store.hover('0/total/2');
    runFrames();
    expect(nameOf(inner).textContent).toBe('Spleen');
    expect(overlay.harnessState()).toMatchObject({ counts: { pulses: 0 } });
    store.hover(null);

    store.select('0/total/1');
    rendered(element);
    runFrame(); // the draw on the slice the click went to: the ring at its widest
    expect(ring.style.display).toBe('');
    const widest = Number(ring.getAttribute('r'));
    runFrame();
    runFrame();
    expect(Number(ring.getAttribute('r'))).toBeLessThan(widest);
    expect(Number(ring.getAttribute('stroke-opacity'))).toBeLessThan(0.95);
    expect(viewOf(overlay)).toMatchObject({ pulsing: true });
    runFrames();
    expect(ring.style.display).toBe('none');
    // It closed on the liver's piece: 75 px across, centred on it.
    expect(Number(ring.getAttribute('r'))).toBeCloseTo(Math.hypot(75, 75) / 2 + 4, 0);
    expect([ring.getAttribute('cx'), ring.getAttribute('cy')]).toEqual(['37.5', '37.5']);
    expect(viewOf(overlay)).toMatchObject({ pulsing: false });
    expect(overlay.harnessState()).toMatchObject({ counts: { pulses: 1 } });
    // Scrolling on draws the name again, without a ring.
    state.slice = 2;
    rendered(element);
    runFrames();
    expect(overlay.harnessState()).toMatchObject({ counts: { pulses: 1 } });

    // With reduced motion, the click still lands and names, without a ring.
    motion.reduce = true;
    store.select('0/total/2'); // the spleen, on slice 3
    expect(state.slice).toBe(3);
    rendered(element);
    runFrames();
    expect(nameOf(inner).textContent).toBe('Spleen');
    expect(overlay.harnessState()).toMatchObject({ counts: { pulses: 1 } });
    overlay.destroy();
  });

  it('a ring waits for the image the click went to, and a stopped ring stays stopped', async () => {
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, inner, vp, state } = viewport('vp1', 'a', 3, false, 25);
    // The stack takes its time: the image index moves only when its image has loaded.
    let loaded: (() => void) | null = null;
    vp.setImageIdIndex = jest.fn((index: number) => {
      loaded = () => {
        state.slice = index;
      };
    });
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    rendered(element);
    runFrames();
    store.select('0/total/1');
    runFrames(); // still on slice 3, where the liver is too: named, no ring yet
    expect(nameOf(inner).textContent).toBe('Liver');
    expect(overlay.harnessState()).toMatchObject({ counts: { pulses: 0 } });
    loaded!();
    rendered(element);
    runFrame();
    expect(overlay.harnessState()).toMatchObject({ counts: { pulses: 1 } });
    // Cleared mid-ring: the ring goes, and its next frame does nothing.
    store.select(null);
    runFrames();
    const ring = marksOf(inner).querySelectorAll('circle')[1] as SVGCircleElement;
    expect(ring.style.display).toBe('none');
    expect(viewOf(overlay)).toMatchObject({ pulsing: false, name: null });
    overlay.destroy();
  });

  it('Esc clears the selection, alongside OHIF’s own Esc, but not from a field or what closes on it first', async () => {
    // OHIF's hotkeys take Esc on the document as it bubbles (cancel a measurement), marking it
    // handled and stopping it; they were there first.
    const ohifEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('keydown', ohifEsc);
    const store = await loadedStore();
    registerImages(SERIES, 'a');
    const { element, inner } = viewport('vp1', 'a', 3, false, 25);
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    store.select('0/total/1');
    rendered(element);
    runFrames();
    const esc = (target: EventTarget, over: KeyboardEventInit = {}) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...over }));
    const input = document.createElement('input');
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    const paragraph = document.createElement('p');
    editor.append(paragraph);
    // A card that closes on Esc and stops it (as the Copilot does).
    const card = document.createElement('div');
    const cardButton = document.createElement('button');
    card.append(cardButton);
    card.addEventListener('keydown', e => e.stopPropagation());
    document.body.append(input, editor, card);
    esc(input);
    esc(paragraph);
    esc(cardButton);
    esc(document.body, { shiftKey: true });
    expect(store.getSnapshot().selected).toBe('0/total/1');
    esc(document.body);
    expect(store.getSnapshot().selected).toBeNull();
    runFrames();
    expect(nameOf(inner).style.display).toBe('none');
    overlay.destroy();
    // Gone with the overlay.
    store.select('0/total/1');
    esc(document.body);
    expect(store.getSnapshot().selected).toBe('0/total/1');
    document.removeEventListener('keydown', ohifEsc);
  });
});

describe("the skull's midline on the views (RS-36, D-288; contract 1.22's brief)", () => {
  /** The test series' frame with a skull plane at world x = `x`, its normal to the patient's left. */
  const withMidline = (x = 0) => ({
    frame: {
      midline: {
        source: 'skull',
        available: true,
        point: [x, 0, 0],
        normal: [1, 0, 0],
        symmetry: 0.95,
        imaged_fraction: 1,
      },
    },
  });
  const guidesOf = (inner: HTMLElement) =>
    inner.querySelector('svg[data-pacsai-anatomy-guides]') as SVGSVGElement;
  const ends = (inner: HTMLElement) => {
    const line = guidesOf(inner).querySelector('line[data-pacsai-midline]')!;
    return ['x1', 'y1', 'x2', 'y2'].map(k => Number(line.getAttribute(k)));
  };
  /** A volume viewport (no stack index) whose canvas maps to the world as given. */
  function volumeViewport(
    id: string,
    imageId: string,
    toWorld: (x: number, y: number) => number[]
  ) {
    const element = document.createElement('div');
    const inner = document.createElement('div');
    inner.className = 'viewport-element';
    const canvas = document.createElement('canvas');
    canvas.className = 'cornerstone-canvas';
    inner.append(canvas);
    element.append(inner);
    document.body.append(element);
    Object.defineProperty(inner, 'clientWidth', { value: 200 });
    Object.defineProperty(inner, 'clientHeight', { value: 150 });
    const vp = {
      id,
      element,
      getImageIds: () => [imageId],
      getCurrentImageId: () => imageId,
      canvasToWorld: ([x, y]: [number, number]) => toWorld(x, y),
      jumpToWorld: jest.fn(() => true),
    };
    cs.enabled.set(element, { viewport: vp });
    return { element, inner, vp };
  }
  beforeEach(() => {
    puts.length = 0;
    frames.length = 0;
    cs.enabled.clear();
    cs.meta.clear();
    document.body.innerHTML = '';
  });

  it('dashes the cut on a view of its series, over the labels and under the name, slice after slice, with its own switch', async () => {
    const store = await loadedStore(withMidline());
    registerImages(SERIES, 'a');
    const { element, inner, state } = viewport('vp1', 'a', 3, false, 25);
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    rendered(element);
    runFrames();
    const guides = guidesOf(inner);
    expect(guides.style.display).toBe('block');
    expect(guides.previousElementSibling?.hasAttribute('data-pacsai-anatomy-layer')).toBe(true);
    expect(guides.nextElementSibling?.hasAttribute('data-pacsai-anatomy-marks')).toBe(true);
    expect(guides.style.pointerEvents).toBe('none');
    // World x = 0 on this view (25 CSS px an image pixel of 2 mm): canvas x 112.5, top to bottom.
    expect(ends(inner)).toEqual([112.5, 0, 112.5, 150]);
    const line = guides.querySelector('line[data-pacsai-midline]')!;
    expect(line.getAttribute('stroke-dasharray')).toBe('7 5');
    expect((overlay.harnessState().viewports as Array<{ midline: unknown }>)[0].midline).toEqual({
      state: 'line',
      from: [112.5, 0],
      to: [112.5, 150],
    });
    // Another slice of the series: the same cut.
    state.slice = 1;
    rendered(element);
    runFrames();
    expect(ends(inner)).toEqual([112.5, 0, 112.5, 150]);
    // The labels off: the midline stays; the midline off: it goes, and comes back.
    store.setEnabled(false);
    runFrames();
    expect(guides.style.display).toBe('block');
    store.setMidline(false);
    runFrames();
    expect(guides.style.display).toBe('none');
    expect((overlay.harnessState().viewports as Array<{ midline: unknown }>)[0].midline).toBeNull();
    store.setMidline(true);
    runFrames();
    expect(guides.style.display).toBe('block');
    overlay.destroy();
    expect(inner.querySelector('svg[data-pacsai-anatomy-guides]')).toBeNull();
  });

  it("draws it on another series of its frame of reference, never on another frame's, and none on a view near its plane", async () => {
    const store = await loadedStore(withMidline(-2));
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    // Another series in the plane's frame of reference (a reformat, say), as a volume view: axial.
    cs.meta.set('generalSeriesModule|b0', { seriesInstanceUID: '2.25.1040' });
    cs.meta.set('imagePlaneModule|b0', { frameOfReferenceUID: '2.25.1003' });
    const same = volumeViewport('vp-b', 'b0', (x, y) => [
      -10 + 0.1 * (x - 0.5),
      -7.5 + 0.1 * (y - 0.5),
      16,
    ]);
    // One of another frame of reference.
    cs.meta.set('generalSeriesModule|c0', { seriesInstanceUID: '2.25.1050' });
    cs.meta.set('imagePlaneModule|c0', { frameOfReferenceUID: '2.25.7777' });
    const other = volumeViewport('vp-c', 'c0', (x, y) => [
      -10 + 0.1 * (x - 0.5),
      -7.5 + 0.1 * (y - 0.5),
      16,
    ]);
    // A sagittal view of the series: parallel to the plane.
    cs.meta.set('generalSeriesModule|d0', { seriesInstanceUID: SERIES });
    const sagittal = volumeViewport('vp-d', 'd0', (x, y) => [
      -2,
      -7.5 + 0.1 * (x - 0.5),
      20 - 0.1 * (y - 0.5),
    ]);
    for (const v of [same, other, sagittal]) {
      fire('CORNERSTONE_ELEMENT_ENABLED', { element: v.element });
      rendered(v.element);
    }
    runFrames();
    // x = -2 mm: (-2 + 10) / 0.1 + 0.5 = 80.5 px across; clipped to the series' grid, whose rows
    // reach y = -7 to 5 mm (canvas 5.5 to 125.5), not the view's whole height.
    expect(ends(same.inner)).toEqual([80.5, 5.5, 80.5, 125.5]);
    expect(guidesOf(same.inner).style.display).toBe('block');
    expect(guidesOf(other.inner).style.display).toBe('none');
    const states = (
      overlay.harnessState().viewports as Array<{ midline: { state: string } | null }>
    ).map(v => v.midline?.state ?? null);
    expect(states).toEqual(['line', null, 'parallel']);
    expect(guidesOf(sagittal.inner).style.display).toBe('none');
    overlay.destroy();
  });
});

describe('a measured line on the views (RS-36, contract 1.11 canonical line; 1.22 measurements)', () => {
  /** A line on test slice 2 (z = 16 mm): the septum's point to its foot, x from 2 to -2 mm at y = -2. */
  const LINE = {
    key: 'F7',
    label: '3 mm L',
    ends: [
      [2, -2, 16],
      [-2, -2, 16],
    ] as [[number, number, number], [number, number, number]],
    seriesUID: SERIES,
    frameOfReferenceUID: '2.25.1003',
    sopInstanceUID: '2.25.1102',
  };
  const lineGroup = (inner: HTMLElement) =>
    inner.querySelector('svg[data-pacsai-anatomy-guides] g[data-pacsai-measured]') as SVGGElement;
  const drawnLines = (overlay: ReturnType<typeof createAnatomyOverlay>, n = 0) =>
    (overlay.harnessState().viewports as Array<{ lines: unknown[] }>)[n].lines;
  beforeEach(() => {
    puts.length = 0;
    frames.length = 0;
    cs.enabled.clear();
    cs.meta.clear();
    document.body.innerHTML = '';
  });
  /** The test images' instances, as cornerstone's provider answers them. */
  const registerInstances = (prefix: string) => {
    for (let k = 0; k < GRID.nz; k++) {
      cs.meta.set(`sopCommonModule|${prefix}${k}`, { sopInstanceUID: `2.25.110${k}` });
    }
  };

  it('draws it where it was measured, labelled, within half a slice; apart from the midline switch', async () => {
    const store = await loadedStore();
    store.setMeasuredLines([LINE]);
    registerImages(SERIES, 'a');
    const { element, inner, state } = viewport('vp1', 'a', 2, false, 25);
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element });
    rendered(element);
    runFrames();
    // x = 2 mm at canvas 25 * ((2 + 8) / 2 + 0.5) = 137.5; y = -2 mm at 62.5.
    expect(drawnLines(overlay)).toEqual([
      { key: 'F7', label: '3 mm L', from: [137.5, 62.5], to: [87.5, 62.5] },
    ]);
    const g = lineGroup(inner).querySelector('g[data-pacsai-measured-line="F7"]')!;
    expect(g.querySelector('text[data-pacsai-measured-label]')?.textContent).toBe('3 mm L');
    expect(g.querySelectorAll('circle')).toHaveLength(2);
    expect(
      (inner.querySelector('svg[data-pacsai-anatomy-guides]') as SVGSVGElement).style.display
    ).toBe('block');
    // The next slice (3 mm on, half a slice is 1.5 mm): not drawn there.
    state.slice = 3;
    rendered(element);
    runFrames();
    expect(drawnLines(overlay)).toEqual([]);
    expect(lineGroup(inner).childElementCount).toBe(0);
    // Back on its slice with the midline off: the measured line stays.
    state.slice = 2;
    store.setMidline(false);
    rendered(element);
    runFrames();
    expect(drawnLines(overlay)).toHaveLength(1);
    // None once the evidence view has none.
    store.setMeasuredLines([]);
    runFrames();
    expect(drawnLines(overlay)).toEqual([]);
    overlay.destroy();
  });

  it('brings it into view by its instance and rings it on landing; a volume view moves to its midpoint', async () => {
    const store = await loadedStore();
    store.setMeasuredLines([LINE]);
    registerImages(SERIES, 'a');
    registerInstances('a');
    const stack = viewport('vp1', 'a', 4, false, 25);
    const overlay = createAnatomyOverlay({ store, services: null, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element: stack.element });
    rendered(stack.element);
    runFrames();
    expect(store.showMeasuredLine('F7')).toBe(true);
    // Its instance is image 2 (2.25.1102).
    expect(stack.vp.setImageIdIndex).toHaveBeenCalledWith(2);
    expect(stack.state.slice).toBe(2);
    expect(stack.stack.target).toBe(2);
    rendered(stack.element);
    runFrames();
    expect(drawnLines(overlay)).toHaveLength(1);
    const counts = overlay.harnessState().counts as Record<string, number>;
    expect(counts.pulses).toBe(1);
    expect(counts.lineJumps).toBe(1);
    // A volume view of the series (no stack index): its camera goes through the line's midpoint.
    stack.vp.setImageIdIndex = undefined;
    store.showMeasuredLine('F7');
    expect(stack.vp.jumpToWorld).toHaveBeenLastCalledWith([0, -2, 16]);
    overlay.destroy();
  });

  it("hangs the line's series in the active viewport when no view shows it, and lands on its image once it draws", async () => {
    const store = await loadedStore();
    store.setMeasuredLines([LINE]);
    registerImages('2.25.4242', 'b');
    registerImages(SERIES, 'a');
    registerInstances('a');
    const only = viewport('vp1', 'b', 0, false, 25);
    const setDisplaySetsForViewports = jest.fn();
    const getViewportsRequireUpdate = jest.fn(() => [
      { viewportId: 'vp1', displaySetInstanceUIDs: ['ds-ct'] },
    ]);
    const services: OverlayServices = {
      viewportGridService: {
        getState: () => ({ activeViewportId: 'vp1' }),
        setDisplaySetsForViewports,
      },
      hangingProtocolService: { getViewportsRequireUpdate },
      displaySetService: {
        getActiveDisplaySets: () => [
          { displaySetInstanceUID: 'ds-ct', SeriesInstanceUID: SERIES, images: [1, 2, 3, 4, 5] },
        ],
      },
    };
    const overlay = createAnatomyOverlay({ store, services, cornerstone, win });
    fire('CORNERSTONE_ELEMENT_ENABLED', { element: only.element });
    expect(store.showMeasuredLine('F7')).toBe(true);
    expect(setDisplaySetsForViewports).toHaveBeenCalledWith([
      { viewportId: 'vp1', displaySetInstanceUIDs: ['ds-ct'] },
    ]);
    only.vp.getImageIds = () => Array.from({ length: GRID.nz }, (_, k) => `a${k}`);
    only.vp.getCurrentImageId = () => `a${only.state.slice}`;
    rendered(only.element);
    runFrames();
    expect(only.vp.setImageIdIndex).toHaveBeenCalledWith(2);
    rendered(only.element);
    runFrames();
    expect(drawnLines(overlay)).toHaveLength(1);
    expect((overlay.harnessState().counts as Record<string, number>).pulses).toBe(1);
    overlay.destroy();
  });
});
