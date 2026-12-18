import { applyPoint, indexFromLps, type Mat4, type Vec3 } from '../anatomy/anatomyGeometry';
import type { CornerstoneApi } from '../anatomy/anatomyOverlay';
import { readSegmentAnswer, type RefineTargets, type SegmentAnswer } from './refineContract';
import {
  DASH_PX,
  GAP_PX,
  IDLE_ALPHA,
  MIN_DASHES,
  OTHERS_ALPHA,
  compositeOutline,
  createRefineOverlay,
  dashPattern,
} from './refineOverlay';
import { CURRENT_RGB, PREVIEW_RGB, createRefineStore } from './refineStore';
import {
  FOR,
  SERIES,
  SHAPE,
  disc,
  gridAffine,
  makeTarget,
  makeTargets,
  segmentOk,
  worldAt,
} from './refineTestData';

const affine = gridAffine();
const toIndex = indexFromLps(affine) as Mat4;
const W = 30;
const H = 24;
const SLICE = 2;

// What the overlay uses of @cornerstonejs/core: one stack viewport, a pixel per voxel on slice 2.
const listeners = new Map<string, Set<(e: unknown) => void>>();
const element = document.createElement('div');
const host = document.createElement('div');
host.className = 'viewport-element';
const csCanvas = document.createElement('canvas');
csCanvas.className = 'cornerstone-canvas';
host.appendChild(csCanvas);
element.appendChild(host);
Object.defineProperty(host, 'clientWidth', { value: W });
Object.defineProperty(host, 'clientHeight', { value: H });
let viewport: Record<string, unknown> = {};
const stackViewport = () => ({
  id: 'vp-1',
  element,
  canvasToWorld: ([x, y]: [number, number]) => worldAt(affine, x - 0.5, y - 0.5, SLICE),
  worldToCanvas: (w: Vec3) => {
    const i = applyPoint(toIndex, w);
    return [i[0] + 0.5, i[1] + 0.5];
  },
  getImageIds: () => ['img-0', 'img-1', 'img-2'],
  getCurrentImageId: () => `img-${SLICE}`,
  setImageIdIndex: () => undefined,
});
const origin = worldAt(affine, 0, 0, SLICE);
const meta = new Map<string, unknown>([
  [`generalSeriesModule|img-${SLICE}`, { seriesInstanceUID: SERIES }],
  [
    `imagePlaneModule|img-${SLICE}`,
    {
      frameOfReferenceUID: FOR,
      imagePositionPatient: origin,
      rowCosines: [1, 0, 0],
      columnCosines: [0, 1, 0],
      rowPixelSpacing: 0.8,
      columnPixelSpacing: 0.8,
    },
  ],
]);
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
      if (!listeners.has(type)) {
        listeners.set(type, new Set());
      }
      listeners.get(type)!.add(fn as (e: unknown) => void);
    },
    removeEventListener: (type, fn) => listeners.get(type)?.delete(fn as (e: unknown) => void),
  },
  getEnabledElement: el => (el === element ? { viewport } : undefined),
  getRenderingEngines: () => [{ getViewports: () => [{ element }] }],
  metaData: { get: (type, id) => meta.get(`${type}|${id}`) },
};

// A 2D context that keeps what was put and stroked on it.
interface Put {
  data: Uint8ClampedArray;
}
let puts: Put[] = [];
let strokes: string[] = [];
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = function () {
    return {
      createImageData: (w: number, h: number) => ({
        width: w,
        height: h,
        data: new Uint8ClampedArray(w * h * 4),
      }),
      putImageData: (img: Put) => puts.push({ data: img.data.slice() }),
      clearRect: () => undefined,
      save: () => undefined,
      restore: () => undefined,
      setLineDash: () => undefined,
      strokeRect: () => strokes.push('rect'),
      beginPath: () => undefined,
      arc: () => strokes.push('arc'),
      moveTo: () => undefined,
      lineTo: () => undefined,
      stroke: () => undefined,
    } as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

const frames: Array<() => void> = [];
const win = {
  document,
  requestAnimationFrame: (cb: () => void) => frames.push(cb),
} as unknown as Window;
const runFrames = () => {
  while (frames.length) {
    frames.shift()!();
  }
};
const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise(r => setTimeout(r, 0));
  }
};

const pixel = (put: Put, x: number, y: number) =>
  Array.from(put.data.slice((y * W + x) * 4, (y * W + x) * 4 + 4));
const coloured = (put: Put, rgb: [number, number, number]) => {
  let n = 0;
  for (let p = 0; p < put.data.length; p += 4) {
    if (
      put.data[p + 3] > 0 &&
      put.data[p] === rgb[0] &&
      put.data[p + 1] === rgb[1] &&
      put.data[p + 2] === rgb[2]
    ) {
      n++;
    }
  }
  return n;
};

async function setup(
  targets: () => RefineTargets = () => makeTargets([makeTarget({}, disc([10, 12], 2.2, [SLICE]))])
) {
  viewport = stackViewport();
  puts = [];
  strokes = [];
  const store = createRefineStore({
    client: {
      refineTargets: async () => targets(),
      segment: async () =>
        readSegmentAnswer(200, segmentOk(disc([10, 14], 3, [SLICE])), SHAPE) as SegmentAnswer,
    },
    reader: () => ({ id: 'r', role: 'radiologist' }),
    keep: async () => null,
    now: () => 0,
    setTimer: () => null,
    clearTimer: () => undefined,
    studyRef: () => 'ref',
  });
  const overlay = createRefineOverlay({ store, cornerstone, win });
  store.enter('study');
  await flush();
  runFrames();
  return { store, overlay };
}

describe('refine overlay', () => {
  it('sits over the image, after cornerstone’s canvas, taking no pointer events', async () => {
    const { overlay } = await setup();
    const layer = host.querySelector('canvas[data-pacsai-refine-layer]') as HTMLCanvasElement;
    expect(layer.previousElementSibling).toBe(csCanvas);
    expect(layer.style.pointerEvents).toBe('none');
    expect(overlay.elementOf('vp-1')).toBe(host);
    expect(overlay.elementOf('vp-9')).toBeNull();
    overlay.destroy();
    expect(host.querySelector('canvas[data-pacsai-refine-layer]')).toBeNull();
  });

  it('draws nothing until the tool is active, then each lesion’s outline where its voxels are', async () => {
    const { store, overlay } = await setup();
    expect(puts).toHaveLength(0);
    store.setArmed(true);
    runFrames();
    const put = puts.at(-1) as Put;
    // The disc's edge: its leftmost voxel on row 10 is column 10.
    expect(pixel(put, 10, 10).slice(0, 3)).toEqual(CURRENT_RGB);
    expect(pixel(put, 12, 10)[3]).toBe(0); // inside: outline only
    expect(pixel(put, 3, 3)[3]).toBe(0);
    expect(overlay.harnessState()).toMatchObject({ viewports: [{ outlines: 1, preview: false }] });
    overlay.destroy();
  });

  it('shows SAM2CT’s outline beside the current one, and the mark that was sent', async () => {
    const { store, overlay } = await setup();
    store.setArmed(true);
    store.beginMark('vp-1', worldAt(affine, 8, 6, SLICE));
    store.moveMark(worldAt(affine, 18, 14, SLICE), 30);
    runFrames();
    expect(strokes).toContain('rect');
    store.endMark({ seriesUID: SERIES, frameOfReferenceUID: FOR });
    await flush();
    runFrames();
    const put = puts.at(-1) as Put;
    expect(coloured(put, PREVIEW_RGB)).toBeGreaterThan(0);
    expect(coloured(put, CURRENT_RGB)).toBeGreaterThan(0);
    expect(overlay.harnessState()).toMatchObject({
      viewports: [{ outlines: 1, preview: true, mark: 'box' }],
    });
    overlay.destroy();
  });

  it('draws no lesion on another series, or on an image off its grid', async () => {
    const { store, overlay } = await setup();
    meta.set(`generalSeriesModule|img-${SLICE}`, { seriesInstanceUID: '2.25.other' });
    store.setArmed(true);
    runFrames();
    expect(overlay.harnessState()).toMatchObject({ viewports: [{ outlines: 0 }] });
    meta.set(`generalSeriesModule|img-${SLICE}`, { seriesInstanceUID: SERIES });
    const plane = meta.get(`imagePlaneModule|img-${SLICE}`) as Record<string, unknown>;
    meta.set(`imagePlaneModule|img-${SLICE}`, {
      ...plane,
      imagePositionPatient: [origin[0] + 0.4, origin[1], origin[2]],
    });
    store.setArmed(false);
    store.setArmed(true);
    runFrames();
    expect(overlay.harnessState()).toMatchObject({ viewports: [{ outlines: 0 }] });
    meta.set(`imagePlaneModule|img-${SLICE}`, plane);
    overlay.destroy();
  });

  it('draws nothing on a volume viewport (a reformat)', async () => {
    const { store, overlay } = await setup();
    viewport = { ...stackViewport(), setImageIdIndex: undefined };
    store.setArmed(true);
    runFrames();
    expect(overlay.harnessState()).toMatchObject({
      viewports: [{ outlines: 0, preview: false, mark: null }],
    });
    overlay.destroy();
  });
});

describe('a possible mark’s outline on the viewport (RS-29)', () => {
  const alphas = (put: Put) => {
    const seen = new Set<number>();
    for (let p = 0; p < put.data.length; p += 4) {
      if (put.data[p + 3] > 0) {
        seen.add(put.data[p + 3]);
      }
    }
    return [...seen];
  };
  const drawnAt = (put: Put) => {
    const out: number[] = [];
    for (let p = 0; p < put.data.length; p += 4) {
      if (put.data[p + 3] > 0) {
        out.push(p / 4);
      }
    }
    return out;
  };
  const big = () => makeTargets([makeTarget({}, disc([10, 12], 6, [SLICE]))]);

  it('is dashed, at the same strength as any other outline, and nowhere else', async () => {
    const { store, overlay } = await setup(big);
    store.setArmed(true);
    runFrames();
    const solid = puts.at(-1) as Put;
    expect(overlay.harnessState()).toMatchObject({ viewports: [{ outlines: 1, dashed: 0 }] });
    store.setPossible(new Set(['obs-1']));
    runFrames();
    const dashed = puts.at(-1) as Put;
    expect(overlay.harnessState()).toMatchObject({ viewports: [{ outlines: 1, dashed: 1 }] });
    const n = coloured(solid, CURRENT_RGB);
    const kept = coloured(dashed, CURRENT_RGB);
    expect(kept).toBeGreaterThan(n * 0.4);
    expect(kept).toBeLessThan(n * 0.8);
    // The same strength as any lesion's while none is in hand, on the outline's own pixels.
    expect(alphas(solid)).toEqual([Math.round(IDLE_ALPHA * 255)]);
    expect(alphas(dashed)).toEqual([Math.round(IDLE_ALPHA * 255)]);
    const solidAt = new Set(drawnAt(solid));
    expect(drawnAt(dashed).every(i => solidAt.has(i))).toBe(true);
    overlay.destroy();
  });

  it('leaves every other lesion exactly as today', async () => {
    const { store, overlay } = await setup(big);
    store.setArmed(true);
    runFrames();
    const before = (puts.at(-1) as Put).data;
    store.setPossible(new Set(['another-observation']));
    runFrames();
    expect(puts.length).toBeGreaterThan(1);
    expect((puts.at(-1) as Put).data).toEqual(before);
    expect(overlay.harnessState()).toMatchObject({ viewports: [{ outlines: 1, dashed: 0 }] });
    overlay.destroy();
  });

  it('in hand, is two pixels wide at full strength, still dashed, beside SAM2CT’s outline', async () => {
    const inHand = async (possible: boolean) => {
      const { store, overlay } = await setup(big);
      store.setArmed(true);
      if (possible) {
        store.setPossible(new Set(['obs-1']));
      }
      store.beginMark('vp-1', worldAt(affine, 3, 2, SLICE));
      store.moveMark(worldAt(affine, 21, 18, SLICE), 30);
      store.endMark({ seriesUID: SERIES, frameOfReferenceUID: FOR });
      await flush();
      runFrames();
      const put = puts.at(-1) as Put;
      const state = overlay.harnessState();
      overlay.destroy();
      return { put, state };
    };
    const plain = await inHand(false);
    const possible = await inHand(true);
    expect(possible.state).toMatchObject({
      viewports: [{ outlines: 1, dashed: 1, preview: true, mark: 'box' }],
    });
    const full = (put: Put) => {
      let n = 0;
      for (let p = 0; p < put.data.length; p += 4) {
        if (put.data[p + 3] === 255 && put.data[p] === 255 && put.data[p + 2] === 255) {
          n++;
        }
      }
      return n;
    };
    expect(full(possible.put)).toBeGreaterThan(0);
    expect(full(possible.put)).toBeLessThan(full(plain.put));
    expect(coloured(possible.put, PREVIEW_RGB)).toBe(coloured(plain.put, PREVIEW_RGB));
  });

  it('while another lesion is in hand, is as faint as any other then, still dashed', async () => {
    const two = () =>
      makeTargets([
        makeTarget({ observationId: 'obs-a' }, disc([5, 6], 3.5, [SLICE])),
        makeTarget({ observationId: 'obs-b' }, disc([13, 17], 3.5, [SLICE])),
      ]);
    // Lesion a's pixels: rows 0 to 9, columns 0 to 10 (SAM2CT's answer lies elsewhere).
    const ofA = (put: Put) => {
      const out: number[] = [];
      for (let y = 0; y <= 9; y++) {
        for (let x = 0; x <= 10; x++) {
          const q = (y * W + x) * 4;
          if (put.data[q + 3] > 0) {
            out.push(put.data[q + 3]);
          }
        }
      }
      return out;
    };
    const withBInHand = async (possible: boolean) => {
      const { store, overlay } = await setup(two);
      store.setArmed(true);
      if (possible) {
        store.setPossible(new Set(['obs-a']));
      }
      store.beginMark('vp-1', worldAt(affine, 12, 8, SLICE));
      store.moveMark(worldAt(affine, 22, 18, SLICE), 30);
      store.endMark({ seriesUID: SERIES, frameOfReferenceUID: FOR });
      await flush();
      runFrames();
      const put = puts.at(-1) as Put;
      const state = overlay.harnessState();
      const target = store.getView().target?.observationId;
      overlay.destroy();
      return { put, state, target };
    };
    const plain = await withBInHand(false);
    const possible = await withBInHand(true);
    expect(possible.target).toBe('obs-b');
    expect(possible.state).toMatchObject({ viewports: [{ outlines: 2, dashed: 1 }] });
    const faint = Math.round(OTHERS_ALPHA * 255);
    expect(ofA(plain.put).every(a => a === faint)).toBe(true);
    expect(ofA(possible.put).every(a => a === faint)).toBe(true);
    expect(ofA(possible.put).length).toBeGreaterThan(0);
    expect(ofA(possible.put).length).toBeLessThan(ofA(plain.put).length);
  });
});

describe('a dashed outline’s dashes (RS-29)', () => {
  /** An outline's pixels, as the renderer gives them: opaque white where `on`. */
  const outline = (w: number, h: number, on: (x: number, y: number) => boolean) => {
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (on(x, y)) {
          src.set([255, 255, 255, 255], (y * w + x) * 4);
        }
      }
    }
    return src;
  };
  const drawn = (a: Uint8ClampedArray) => {
    let n = 0;
    for (let p = 3; p < a.length; p += 4) {
      n += a[p] > 0 ? 1 : 0;
    }
    return n;
  };
  /** Runs of kept and dropped pixels along a walk of the outline. */
  const runs = (kept: boolean[]) => {
    const out: Array<{ kept: boolean; length: number }> = [];
    for (const k of kept) {
      if (out.length && out[out.length - 1].kept === k) {
        out[out.length - 1].length++;
      } else {
        out.push({ kept: k, length: 1 });
      }
    }
    return out;
  };

  it('keeps about as much of the outline as a dash is of its period, evenly round a circle', () => {
    const N = 80;
    const on = (x: number, y: number) => Math.abs(Math.hypot(x - 40, y - 40) - 30) < 0.5;
    const src = outline(N, N, on);
    const out = new Uint8ClampedArray(src.length);
    const n = compositeOutline(out, src, N, N, { alpha: 0.8, strong: false, dashed: true });
    const all = drawn(src);
    expect(n).toBe(drawn(out));
    expect(n / all).toBeGreaterThan(DASH_PX / (DASH_PX + GAP_PX) - 0.08);
    expect(n / all).toBeLessThan(DASH_PX / (DASH_PX + GAP_PX) + 0.08);
    // Walked round the circle, the dashes and gaps are each about their length.
    const keep = dashPattern(src, N, N)!;
    const ring: Array<[number, number]> = [];
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        if (on(x, y)) {
          ring.push([x, y]);
        }
      }
    }
    ring.sort((p, q) => Math.atan2(p[1] - 40, p[0] - 40) - Math.atan2(q[1] - 40, q[0] - 40));
    const r = runs(ring.map(([x, y]) => keep(x, y)));
    const dashes = r.filter(x => x.kept);
    expect(dashes.length).toBeGreaterThanOrEqual(15);
    expect(Math.max(...dashes.map(x => x.length))).toBeLessThanOrEqual(DASH_PX + 2);
    expect(Math.max(...r.filter(x => !x.kept).map(x => x.length))).toBeLessThanOrEqual(GAP_PX + 2);
  });

  it('dashes a diagonal edge too, where a pattern fixed to the canvas would leave it solid or bare', () => {
    const N = 80;
    const R = 28;
    const src = outline(N, N, (x, y) => Math.abs(x - 40) + Math.abs(y - 40) === R);
    const keep = dashPattern(src, N, N)!;
    const edges: Array<(t: number) => [number, number]> = [
      t => [40 + t, 40 - R + t],
      t => [40 + R - t, 40 + t],
      t => [40 - t, 40 + R - t],
      t => [40 - R + t, 40 - t],
    ];
    for (const edge of edges) {
      const walk: boolean[] = [];
      for (let t = 1; t < R; t++) {
        const [x, y] = edge(t);
        walk.push(keep(x, y));
      }
      const r = runs(walk);
      expect(r.filter(x => x.kept).length).toBeGreaterThanOrEqual(2);
      expect(r.filter(x => !x.kept).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('dashes an outline however small (at least MIN_DASHES round it), and keeps a solid one whole', () => {
    const N = 10;
    expect(MIN_DASHES % 2).toBe(1);
    // A 3 x 3 ring (eight pixels at 45° steps) and a 2 x 2 block (four, all edge).
    for (const [on, all] of [
      [(x: number, y: number) => Math.max(Math.abs(x - 5), Math.abs(y - 5)) === 1, 8],
      [(x: number, y: number) => (x === 4 || x === 5) && (y === 4 || y === 5), 4],
    ] as Array<[(x: number, y: number) => boolean, number]>) {
      const tiny = outline(N, N, on);
      const out = new Uint8ClampedArray(tiny.length);
      const n = compositeOutline(out, tiny, N, N, { alpha: 1, strong: false, dashed: true });
      expect(n).toBeGreaterThan(0);
      expect(n).toBeLessThan(all);
      const whole = new Uint8ClampedArray(tiny.length);
      expect(compositeOutline(whole, tiny, N, N, { alpha: 1, strong: false, dashed: false })).toBe(
        all
      );
    }
  });

  it('draws nothing for an empty outline', () => {
    const src = new Uint8ClampedArray(6 * 6 * 4);
    const out = new Uint8ClampedArray(src.length);
    expect(dashPattern(src, 6, 6)).toBeNull();
    expect(compositeOutline(out, src, 6, 6, { alpha: 1, strong: true, dashed: true })).toBe(0);
    expect(drawn(out)).toBe(0);
  });

  it('widens a strong dashed outline only along its dashes', () => {
    const N = 80;
    const src = outline(N, N, (x, y) => Math.abs(Math.hypot(x - 40, y - 40) - 30) < 0.5);
    const keep = dashPattern(src, N, N)!;
    const out = new Uint8ClampedArray(src.length);
    compositeOutline(out, src, N, N, { alpha: 1, strong: true, dashed: true });
    const isKept = (x: number, y: number) =>
      x >= 0 && y >= 0 && src[(y * N + x) * 4 + 3] > 0 && keep(x, y);
    let widened = 0;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        if (out[(y * N + x) * 4 + 3] === 0) {
          continue;
        }
        expect(isKept(x, y) || isKept(x - 1, y) || isKept(x, y - 1)).toBe(true);
        widened += src[(y * N + x) * 4 + 3] === 0 ? 1 : 0;
      }
    }
    expect(widened).toBeGreaterThan(0);
  });
});
