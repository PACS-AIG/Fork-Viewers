import type { ImageGeometry, Mat4 } from './anatomyGeometry';
import { AIR_HU, volumeStatusLine, type VolumeGrid, type VolumeState } from './anatomyVolume';
import { createVolumeSource, type LoadedImage, type VolumeSourceDeps } from './anatomyVolumeSource';

const flush = async (n = 20) => {
  for (let i = 0; i < n; i++) {
    await new Promise(r => setTimeout(r, 0));
  }
};

const SERIES = '2.25.7001';

/**
 * A made-up axial series: nx x ny pixels `pixel` mm, nz slices `slice` mm
 * apart, rows along LPS +x, columns along LPS +y. Its body is an ellipse at
 * 40 HU, a 300 HU block inside it; under it, past a row of air, the table at
 * 100 HU on the last row. Stored as HU + 1024 (slope 1, intercept -1024).
 */
function makeSeries({ nx = 12, ny = 12, nz = 5, pixel = 2, slice = 3, tilt = 0 } = {}) {
  const x0 = -10;
  const y0 = -12;
  const z0 = 20;
  const affineRAS: Mat4 = [
    [-pixel, 0, 0, -x0],
    [0, -pixel, tilt, -y0],
    [0, 0, slice, z0],
    [0, 0, 0, 1],
  ];
  const grid: VolumeGrid = { shape: [nz, ny, nx], affineRAS };
  const ids = Array.from({ length: nz }, (_, k) => `image-${k}`);
  const planes = new Map<string, ImageGeometry>(
    ids.map((id, k) => [
      id,
      {
        position: [x0, y0, z0 + slice * k],
        rowCosines: [1, 0, 0],
        columnCosines: [0, 1, 0],
        rowSpacing: pixel,
        columnSpacing: pixel,
      },
    ])
  );
  const inBody = (i: number, j: number) => ((i - 5.5) / 5) ** 2 + ((j - 4.5) / 3.5) ** 2 <= 1;
  const hu = (i: number, j: number) =>
    j === ny - 1 ? 100 : !inBody(i, j) ? -1000 : i >= 4 && i <= 6 && j >= 3 && j <= 5 ? 300 : 40;
  const image = (k: number): LoadedImage => ({
    rows: ny,
    columns: nx,
    pixels: Uint16Array.from(
      { length: nx * ny },
      (_, n) => hu(n % nx, Math.floor(n / nx)) + 1024 + k
    ),
    slope: 1,
    intercept: -1024,
  });
  return { grid, ids, planes, image, hu };
}

type Series = ReturnType<typeof makeSeries>;

/** The viewer's side: images answered at once, or held until the test lets them go. */
function fakeDeps(s: Series, opts: { hold?: boolean; fail?: number; stored?: string | null } = {}) {
  const asked: number[] = [];
  const cancelledAt: boolean[] = [];
  const held = new Map<number, () => void>();
  let stored = opts.stored ?? null;
  const deps: VolumeSourceDeps = {
    imageIdsFor: uid => (uid === SERIES ? s.ids : null),
    planeOf: id => s.planes.get(id) ?? null,
    loadImage: async (id, isCancelled) => {
      const k = s.ids.indexOf(id);
      asked.push(k);
      if (opts.hold) {
        await new Promise<void>(resolve => held.set(k, resolve));
      }
      if (opts.fail === k) {
        throw new Error('the archive answered 500');
      }
      cancelledAt[k] = isCancelled();
      return isCancelled() ? null : s.image(k);
    },
    yieldNow: () => Promise.resolve(),
    storage: { get: () => stored, set: v => (stored = v) },
    ahead: 2,
  };
  return { deps, asked, held, cancelledAt, stored: () => stored };
}

const ready = (state: VolumeState) => {
  if (state.status !== 'ready') {
    throw new Error(`not ready: ${JSON.stringify(state)}`);
  }
  return state.volume;
};

describe('the volume source', () => {
  it('reads the images in slice order, a few ahead, and builds the volume on their grid', async () => {
    const s = makeSeries();
    const f = fakeDeps(s, { hold: true });
    const source = createVolumeSource(f.deps);
    const seen: string[] = [];
    source.subscribe(() => seen.push(source.state(SERIES).status));
    expect(source.state(SERIES)).toEqual({ status: 'idle' });
    source.open(SERIES, s.grid);
    await flush();
    // Two ahead of the one being laid, and no more.
    expect(f.asked).toEqual([0, 1, 2]);
    for (let k = 0; k < 5; k++) {
      f.held.get(k)!();
      await flush();
    }
    expect(f.asked).toEqual([0, 1, 2, 3, 4]);
    const v = ready(source.state(SERIES));
    expect(v.plan).toMatchObject({ inPlane: 1, upsample: 1, slab: 1, dims: [12, 12, 5] });
    expect(v.geometry.origin).toEqual([-10, -12, 20]);
    expect(v.geometry.spacing).toEqual([2, 2, 3]);
    // HU from the stored values: the block inside the body on slice 2 (each slice is k HU brighter).
    expect(v.values[2 * 144 + 4 * 12 + 5]).toBe(302);
    expect(v.images).toBe(5);
    expect(seen).toContain('loading');
    expect(seen).toContain('building');
    expect(seen[seen.length - 1]).toBe('ready');
  });

  it('hides the table until the reader shows it, and keeps the look in the browser', async () => {
    const s = makeSeries();
    const f = fakeDeps(s);
    const source = createVolumeSource(f.deps);
    source.open(SERIES, s.grid);
    await flush();
    const v = ready(source.state(SERIES));
    const tableVoxel = 1 * 144 + 11 * 12 + 3;
    // The table's row is outside the body window: drawn as air; the body is not touched.
    expect(v.table.indices.length).toBe(5 * 12);
    expect(v.values[tableVoxel]).toBe(AIR_HU);
    expect(v.values[1 * 144 + 4 * 12 + 5]).toBe(301);
    source.setLook({ table: true });
    expect(v.values[tableVoxel]).toBe(101);
    expect(v.revision).toBe(1);
    expect(JSON.parse(f.stored()!)).toEqual({ preset: 'CT-Bone', table: true, shadows: false });
    // A new page reads the look back, and builds with the table shown.
    const again = createVolumeSource(fakeDeps(s, { stored: f.stored() }).deps);
    expect(again.look().table).toBe(true);
  });

  it('gives a thick series slices between its slices, and says so', async () => {
    const s = makeSeries({ nz: 4, pixel: 2, slice: 8 });
    const source = createVolumeSource(fakeDeps(s).deps);
    source.open(SERIES, s.grid);
    await flush();
    const state = source.state(SERIES);
    const v = ready(state);
    expect(v.plan).toMatchObject({ upsample: 4, dims: [12, 12, 13] });
    expect(v.geometry.spacing[2]).toBe(2);
    // An added slice between slices 1 (HU + 1) and 2 (HU + 2) lies between them.
    const between = v.values[5 * 144 + 4 * 12 + 5];
    expect(between).toBeGreaterThanOrEqual(301);
    expect(between).toBeLessThanOrEqual(302);
    expect(volumeStatusLine(state)).toBe(
      'Volume of 4 images at 2 × 2 × 2 mm, 8 mm slices smoothed between'
    );
  });

  it('refuses a tilted series, one whose images miss a slice, and one the viewer has no images of', async () => {
    const tilted = makeSeries({ tilt: 1 });
    const a = createVolumeSource(fakeDeps(tilted).deps);
    a.open(SERIES, tilted.grid);
    await flush();
    expect(a.state(SERIES)).toEqual({ status: 'refused', reason: 'its slices are tilted' });

    const s = makeSeries();
    const gap = fakeDeps(s);
    gap.deps.imageIdsFor = () => s.ids.filter((_, k) => k !== 3);
    const b = createVolumeSource(gap.deps);
    b.open(SERIES, s.grid);
    await flush();
    expect(b.state(SERIES)).toEqual({
      status: 'refused',
      reason: '1 of its 5 slices have no image in the viewer',
    });
    expect(gap.asked).toEqual([]);

    const c = createVolumeSource(fakeDeps(s).deps);
    c.open('2.25.7002', s.grid);
    await flush();
    expect(c.state('2.25.7002')).toEqual({
      status: 'refused',
      reason: 'the viewer has no images of this series',
    });
  });

  it('refuses an image that does not cover its slice', async () => {
    const s = makeSeries();
    const f = fakeDeps(s);
    const load = f.deps.loadImage;
    f.deps.loadImage = async (id, isCancelled) => {
      const img = await load(id, isCancelled);
      return id === 'image-2' && img ? { ...img, rows: 10 } : img;
    };
    const source = createVolumeSource(f.deps);
    source.open(SERIES, s.grid);
    await flush();
    expect(source.state(SERIES)).toEqual({
      status: 'refused',
      reason: "an image does not cover its labelmap's slice",
    });
  });

  it('says when an image could not be read, and reads again when asked again', async () => {
    const s = makeSeries();
    const failing = fakeDeps(s, { fail: 2 });
    const source = createVolumeSource(failing.deps);
    source.open(SERIES, s.grid);
    await flush();
    expect(source.state(SERIES)).toEqual({
      status: 'failed',
      reason: 'an image could not be read',
    });
    failing.deps.loadImage = fakeDeps(s).deps.loadImage;
    source.open(SERIES, s.grid);
    await flush();
    expect(source.state(SERIES).status).toBe('ready');
  });

  it('reads a series once, however often it is opened', async () => {
    const s = makeSeries();
    const f = fakeDeps(s);
    const source = createVolumeSource(f.deps);
    source.open(SERIES, s.grid);
    source.open(SERIES, s.grid);
    await flush();
    source.open(SERIES, s.grid);
    await flush();
    expect(f.asked).toEqual([0, 1, 2, 3, 4]);
  });

  it('gives up a read when the study changes: the images still coming are not read', async () => {
    const s = makeSeries();
    const f = fakeDeps(s, { hold: true });
    const source = createVolumeSource(f.deps);
    source.open(SERIES, s.grid);
    await flush();
    f.held.get(0)!();
    await flush();
    source.clear();
    expect(source.state(SERIES)).toEqual({ status: 'idle' });
    const before = source.version();
    f.held.forEach(release => release());
    await flush();
    expect(f.cancelledAt.filter(Boolean).length).toBeGreaterThan(0);
    expect(source.state(SERIES)).toEqual({ status: 'idle' });
    expect(source.version()).toBe(before);
  });

  it('tells the harness counts, never a UID', async () => {
    const s = makeSeries();
    const source = createVolumeSource(fakeDeps(s).deps);
    source.open(SERIES, s.grid);
    await flush();
    const h = source.harnessState();
    expect(JSON.stringify(h)).not.toContain(SERIES);
    expect(h).toMatchObject({
      volumes: [
        { status: 'ready', images: 5, dims: [12, 12, 5], table: { voxels: 60, hidden: true } },
      ],
    });
  });
});
