import {
  AIR_HU,
  BODY_GRID,
  DEFAULT_LOOK,
  LARGE_VOXEL_BUDGET,
  MAX_UPSAMPLE,
  VOLUME_PRESETS,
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
  volumeBudgetFor,
  volumeStatusLine,
  type DisplayPlan,
  type VolumeGrid,
} from './anatomyVolume';
import type { Mat4 } from './anatomyGeometry';
import { AFFINE, AFFINE_ROWS_FLIPPED, GRID, gridImages } from './anatomyTestData';

const grid = (affineRAS: Mat4 = AFFINE): VolumeGrid => ({
  shape: [GRID.nz, GRID.ny, GRID.nx],
  affineRAS,
});

describe('placeSlices: the images on their labelmap grid', () => {
  it('puts each image on its slice, in any order', () => {
    const images = gridImages();
    const shuffled = [images[3], images[0], images[4], images[1], images[2]];
    const placed = placeSlices(grid(), shuffled);
    expect(placed).toEqual({
      ok: true,
      slot: [1, 3, 4, 0, 2],
      flipColumns: false,
      flipRows: false,
    });
  });

  it('knows a grid stored with its rows flipped (as many NIfTI writers store them)', () => {
    const placed = placeSlices(grid(AFFINE_ROWS_FLIPPED), gridImages());
    expect(placed).toEqual({ ok: true, slot: [0, 1, 2, 3, 4], flipColumns: false, flipRows: true });
  });

  it.each([
    ['no images', [], 'the viewer has no images of this series'],
    [
      'an image without its plane',
      [null, ...gridImages().slice(1)],
      'an image has no complete plane',
    ],
    ['a missing slice', gridImages().slice(0, 4), '1 of its 5 slices have no image in the viewer'],
    [
      'two images on one slice',
      [...gridImages(), gridImages()[2]],
      'two of its images lie on one slice',
    ],
  ])('refuses %s', (_, images, reason) => {
    expect(placeSlices(grid(), images as never)).toEqual({ ok: false, reason });
  });

  it('refuses images turned against the grid, between its voxels, or not covering a slice', () => {
    const turned = gridImages().map(g => ({
      ...g,
      rowCosines: [0, 1, 0],
      columnCosines: [1, 0, 0],
    }));
    expect(placeSlices(grid(), turned)).toEqual({
      ok: false,
      reason: "its images' rows and columns do not run along its labelmap's grid",
    });
    const between = gridImages().map(g => ({
      ...g,
      position: [g.position[0] + 1, g.position[1], g.position[2]],
    }));
    expect(placeSlices(grid(), between)).toEqual({
      ok: false,
      reason: "an image's pixels sit between its labelmap's voxels",
    });
    const inside = gridImages().map(g => ({
      ...g,
      position: [g.position[0] + 2, g.position[1], g.position[2]],
    }));
    expect(placeSlices(grid(), inside)).toEqual({
      ok: false,
      reason: "an image does not cover its labelmap's slice",
    });
    const beyond = [...gridImages(), { ...gridImages()[0], position: [-8, -6, 10 + 3 * 5] }];
    expect(placeSlices(grid(), beyond)).toEqual({
      ok: false,
      reason: "an image lies outside its labelmap's slices",
    });
  });
});

describe('gridAxes', () => {
  it("gives the grid's corner, axes and spacing in LPS", () => {
    const a = gridAxes(AFFINE);
    expect(a.origin).toEqual([-8, -6, 10]);
    expect(a.axes).toEqual([
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 3],
    ]);
    expect(a.spacing).toEqual([2, 2, 3]);
    expect(a.square).toBe(true);
  });

  it('calls a tilted stack (its slices sheared along the body) not square', () => {
    const tilted: Mat4 = [
      [-2, 0, 0, 8],
      [0, -2, 1.5, 6],
      [0, 0, 3, 10],
      [0, 0, 0, 1],
    ];
    expect(gridAxes(tilted).square).toBe(false);
  });
});

describe('planDisplay: the display grid within the budget', () => {
  it("keeps a thick series' own pixels, and adds as many slices between its slices as fit (D-388)", () => {
    // Dev's 111-image study: 645 x 512 pixels of 0.64 mm, 5 mm slices.
    const large = planDisplay([645, 512, 111], [0.64, 0.64, 5], LARGE_VOXEL_BUDGET);
    expect(large).toMatchObject({
      inPlane: 1,
      upsample: 4,
      slab: 1,
      dims: [645, 512, 441],
      fits: true,
    });
    expect(large.spacing).toEqual([0.64, 0.64, 1.25]);
    // The smaller budget drops the added slices, never the pixels.
    expect(planDisplay([645, 512, 111], [0.64, 0.64, 5])).toMatchObject({
      inPlane: 1,
      upsample: 1,
      dims: [645, 512, 111],
    });
    const first = planDisplay([512, 512, 114], [0.95, 0.95, 5]);
    expect(first).toMatchObject({ inPlane: 1, upsample: 2, dims: [512, 512, 227] });
    expect(first.voxels).toBeLessThanOrEqual(VOXEL_BUDGET);
    expect(planDisplay([512, 512, 114], [0.95, 0.95, 5], LARGE_VOXEL_BUDGET)).toMatchObject({
      inPlane: 1,
      upsample: 4,
      dims: [512, 512, 453],
    });
  });

  it('adds at most MAX_UPSAMPLE steps, and none to slices close enough', () => {
    expect(planDisplay([64, 64, 20], [0.5, 0.5, 10]).upsample).toBe(MAX_UPSAMPLE);
    expect(planDisplay([64, 64, 20], [4, 4, 5])).toMatchObject({
      inPlane: 1,
      upsample: 1,
      slab: 1,
      dims: [64, 64, 20],
    });
    expect(planDisplay([512, 512, 120], [0.8, 0.8, 1.5]).upsample).toBe(1);
  });

  it('halves the pixels of a series too large by itself, a thin one before its slices', () => {
    expect(planDisplay([512, 512, 500], [0.8, 0.8, 1])).toMatchObject({
      inPlane: 2,
      upsample: 1,
      slab: 1,
      dims: [256, 256, 500],
    });
    // Within the larger budget the same series is drawn as it is.
    expect(planDisplay([512, 512, 500], [0.8, 0.8, 1], LARGE_VOXEL_BUDGET)).toMatchObject({
      inPlane: 1,
      dims: [512, 512, 500],
    });
  });

  it("averages a whole body's thin slices in slabs once they are finer than its pixels", () => {
    const plan = planDisplay([512, 512, 2000], [0.8, 0.8, 0.625]);
    expect(plan).toMatchObject({
      inPlane: 2,
      upsample: 1,
      slab: 2,
      dims: [256, 256, 1000],
      fits: true,
    });
    expect(plan.spacing[2]).toBeCloseTo(1.25);
  });

  it("keeps within the graphics card's 3D texture size", () => {
    const plan = planDisplay([512, 512, 1500], [0.7, 0.7, 0.7], VOXEL_BUDGET, 1024);
    expect(Math.max(...plan.dims)).toBeLessThanOrEqual(1024);
    expect(plan.fits).toBe(true);
    const wide = planDisplay([4096, 4096, 10], [0.1, 0.1, 0.2], VOXEL_BUDGET, 1024);
    expect(wide.dims[0]).toBeLessThanOrEqual(1024);
    // Added slices never pass it either.
    expect(
      planDisplay([64, 64, 400], [0.5, 0.5, 10], LARGE_VOXEL_BUDGET, 1024).dims[2]
    ).toBeLessThanOrEqual(1024);
  });

  it('takes the larger budget only where the browser says it has 8 GB or more', () => {
    expect(volumeBudgetFor(8)).toBe(LARGE_VOXEL_BUDGET);
    expect(volumeBudgetFor(4)).toBe(VOXEL_BUDGET);
    expect(volumeBudgetFor(undefined)).toBe(VOXEL_BUDGET);
    expect(volumeBudgetFor('8')).toBe(VOXEL_BUDGET);
  });
});

describe('displayGeometry: the volume lies where the series does', () => {
  const plan = (p: Partial<DisplayPlan>): DisplayPlan => ({
    inPlane: 1,
    upsample: 1,
    slab: 1,
    dims: [GRID.nx, GRID.ny, GRID.nz],
    spacing: [2, 2, 3],
    voxels: 0,
    fits: true,
    ...p,
  });

  it('puts a block of pixels at their centre', () => {
    const g = displayGeometry(gridAxes(AFFINE), plan({ inPlane: 2, dims: [4, 3, 5] }));
    expect(g.origin).toEqual([-7, -5, 10]);
    expect(g.spacing).toEqual([4, 4, 3]);
    expect(g.direction).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it('steps an upsampled grid by a fraction of a slice, a slab by whole slabs', () => {
    const up = displayGeometry(gridAxes(AFFINE), plan({ upsample: 3, dims: [8, 6, 13] }));
    expect(up.origin).toEqual([-8, -6, 10]);
    expect(up.spacing[2]).toBeCloseTo(1);
    const slab = displayGeometry(gridAxes(AFFINE), plan({ slab: 2, dims: [8, 6, 2] }));
    expect(slab.origin).toEqual([-8, -6, 11.5]);
    expect(slab.spacing[2]).toBe(6);
  });

  it("follows a flipped grid's axis", () => {
    const g = displayGeometry(gridAxes(AFFINE_ROWS_FLIPPED), plan({}));
    expect(g.origin).toEqual([-8, 4, 10]);
    expect(g.direction.slice(3, 6)).toEqual([0, -1, 0]);
  });
});

describe('blockMeans', () => {
  // 4 x 4 stored values v = 10 * row + column, HU = 2v - 1000.
  const pixels = Array.from({ length: 16 }, (_, n) => 10 * Math.floor(n / 4) + (n % 4));

  it('averages whole blocks in HU', () => {
    const { values, across, down } = blockMeans(pixels, 2, -1000, 4, 4, false, false, 2, true);
    expect([across, down]).toEqual([2, 2]);
    // The top-left block holds 0, 1, 10, 11: mean 5.5.
    expect(Array.from(values)).toEqual([
      2 * 5.5 - 1000,
      2 * 7.5 - 1000,
      2 * 25.5 - 1000,
      2 * 27.5 - 1000,
    ]);
  });

  it("lays the image on the grid's own order when the grid runs against it", () => {
    const { values } = blockMeans(pixels, 1, 0, 4, 4, true, true, 1, true);
    expect(values[0]).toBe(33);
    expect(values[15]).toBe(0);
  });

  it('keeps the edge blocks of the pixels they have, for the body window', () => {
    const five = Array.from({ length: 25 }, (_, n) => n);
    const { values, across } = blockMeans(five, 1, 0, 5, 5, false, false, 2, false);
    expect(across).toBe(3);
    expect(values[2]).toBe((4 + 9) / 2);
    expect(values[8]).toBe(24);
  });
});

describe('createZResampler', () => {
  const run = (slices: number[][], upsample: number, slab = 1) => {
    const plane = slices[0].length;
    const outSlices =
      upsample > 1 ? (slices.length - 1) * upsample + 1 : Math.floor(slices.length / slab);
    const out = new Int16Array(plane * outSlices);
    const z = createZResampler({ plane, slices: slices.length, upsample, slab, out });
    slices.forEach(s => z.push(Float32Array.from(s)));
    z.finish();
    return Array.from({ length: outSlices }, (_, k) =>
      Array.from(out.slice(k * plane, (k + 1) * plane))
    );
  };

  it('lays slices as they are, rounded', () => {
    expect(
      run(
        [
          [1.4, -2.6],
          [3, 4],
        ],
        1
      )
    ).toEqual([
      [1, -3],
      [3, 4],
    ]);
  });

  it('averages slabs, dropping an incomplete last one', () => {
    expect(run([[0], [10], [20], [40], [99]], 1, 2)).toEqual([[5], [30]]);
  });

  it('keeps a straight run straight away from the ends, and leans each end toward its neighbour', () => {
    const out = run([[0], [100], [200], [300], [400], [500]], 4).map(s => s[0]);
    expect(out).toHaveLength(21);
    // From the second slice to the fifth, a weighted mean of a straight run is the run itself.
    for (let j = 4; j <= 16; j++) {
      expect(out[j]).toBe(25 * j);
    }
    // An end has no slice beyond it: it stands in for one, so it leans in by a sixth of a step.
    expect(out[0]).toBe(17);
    expect(out[20]).toBe(483);
  });

  it('never rings and never steps: a step stays within its slices and rises smoothly', () => {
    const step = run([[-1000], [-1000], [-1000], [1000], [1000], [1000]], 4).map(s => s[0]);
    expect(Math.min(...step)).toBe(-1000);
    expect(Math.max(...step)).toBe(1000);
    const rises = step.slice(1).map((v, n) => v - step[n]);
    rises.forEach(r => expect(r).toBeGreaterThanOrEqual(0));
    // Smooth: the rise grows and shrinks step by step over three slices, not all at the middle.
    expect(rises.filter(r => r > 0).length).toBeGreaterThanOrEqual(10);
    // A one-slice peak is softened along the body, never raised: two thirds of its height at most.
    const peak = run([[0], [0], [500], [0], [0]], 3).map(s => s[0]);
    expect(Math.max(...peak)).toBe(333);
    expect(Math.min(...peak)).toBe(0);
  });

  it('handles one, two and three slices', () => {
    expect(run([[7]], 3)).toEqual([[7]]);
    const two = run([[0], [30]], 3).map(s => s[0]);
    expect(two).toEqual([5, 11, 19, 25]);
    const three = run([[0], [30], [60]], 3).map(s => s[0]);
    expect(three).toHaveLength(7);
    expect(three[3]).toBe(30);
    for (let n = 1; n < three.length; n++) {
      expect(three[n]).toBeGreaterThan(three[n - 1]);
    }
  });
});

describe("bodyWindow: D-091's body window on blocks", () => {
  // A 10 x 10 x 4 grid: a body (an ellipse) above a table, apart by a row of air.
  const across = 10;
  const down = 10;
  const slices = 4;
  const at = (i: number, j: number, k: number) => k * across * down + j * across + i;
  const make = (fill: (i: number, j: number, k: number) => boolean) => {
    const m = new Uint8Array(across * down * slices);
    for (let k = 0; k < slices; k++) {
      for (let j = 0; j < down; j++) {
        for (let i = 0; i < across; i++) {
          m[at(i, j, k)] = fill(i, j, k) ? 1 : 0;
        }
      }
    }
    return m;
  };
  const body = (i: number, j: number) => ((i - 4.5) / 4.5) ** 2 + ((j - 3.5) / 3.5) ** 2 <= 1;
  const table = (i: number, j: number) => j === 8;

  it('keeps the body and drops the table', () => {
    const out = bodyWindow(
      make((i, j) => body(i, j) || table(i, j)),
      across,
      down,
      slices
    );
    expect(out[at(4, 3, 0)]).toBe(1);
    expect(out[at(4, 8, 0)]).toBe(0);
    expect(out[at(0, 8, 3)]).toBe(0);
  });

  it('fills the holes on each slice: a lung stays inside, even cut open by the last slice', () => {
    const lung = (i: number, j: number) => i >= 3 && i <= 5 && j >= 2 && j <= 4;
    const out = bodyWindow(
      make((i, j) => body(i, j) && !lung(i, j)),
      across,
      down,
      slices
    );
    for (let k = 0; k < slices; k++) {
      expect(out[at(4, 3, k)]).toBe(1);
    }
  });

  it('joins parts that touch only at a corner across slices (26-connected)', () => {
    const a = (i: number, j: number, k: number) => k <= 1 && i <= 2 && j <= 2;
    const b = (i: number, j: number, k: number) => k >= 2 && i >= 3 && i <= 4 && j >= 3 && j <= 4;
    const c = (i: number, j: number, k: number) => k === 0 && i >= 7 && j >= 7;
    const out = bodyWindow(
      make((i, j, k) => a(i, j, k) || b(i, j, k) || c(i, j, k)),
      across,
      down,
      slices
    );
    expect(out[at(0, 0, 0)]).toBe(1);
    expect(out[at(4, 4, 3)]).toBe(1);
    expect(out[at(9, 9, 0)]).toBe(0);
  });

  it('gives a tie to the part met first, and nothing to an empty grid', () => {
    const first = (i: number, j: number) => i <= 1 && j <= 1;
    const second = (i: number, j: number) => i >= 8 && j >= 8;
    const out = bodyWindow(
      make((i, j) => first(i, j) || second(i, j)),
      across,
      down,
      slices
    );
    expect(out[at(0, 0, 0)]).toBe(1);
    expect(out[at(9, 9, 0)]).toBe(0);
    expect(
      bodyWindow(
        make(() => false),
        across,
        down,
        slices
      ).some(x => x)
    ).toBe(false);
  });

  it('grows a mask by one block on its own slice only', () => {
    const one = make((i, j, k) => i === 5 && j === 5 && k === 1);
    const grown = growInPlane(one, across, down, slices);
    expect(grown.reduce((n, x) => n + x, 0)).toBe(9);
    expect(grown[at(4, 4, 1)]).toBe(1);
    expect(grown[at(5, 5, 0)]).toBe(0);
  });

  it('finds blocks at most BODY_GRID across', () => {
    expect(bodyBlocks(512, 512)).toEqual({ factor: 4, across: 128, down: 128 });
    expect(bodyBlocks(64, 64)).toEqual({ factor: 1, across: 64, down: 64 });
    expect(bodyBlocks(500, 300).across).toBeLessThanOrEqual(BODY_GRID);
  });
});

describe('the table, hidden and shown', () => {
  // A display grid of 4 x 1 x 3, one block per voxel: inside, inside, the table, air.
  const plan = (upsample = 1): DisplayPlan => ({
    inPlane: 1,
    upsample,
    slab: 1,
    dims: [4, 1, upsample > 1 ? 3 : 2],
    spacing: [1, 1, 1],
    voxels: 0,
    fits: true,
  });
  const blocks = { factor: 1, across: 4, down: 1 };

  it('hides what lies outside the body above TABLE_ABOVE_HU, and gives it back', () => {
    const values = Int16Array.from([40, 300, 200, -1000, 40, 300, 200, -1000]);
    const body = Uint8Array.from([1, 1, 0, 0, 1, 1, 0, 0]);
    const table = findTable(values, plan(), body, blocks, 2);
    expect(Array.from(table.indices)).toEqual([2, 6]);
    expect(setTableShown(values, table, false)).toBe(true);
    expect(Array.from(values)).toEqual([40, 300, AIR_HU, -1000, 40, 300, AIR_HU, -1000]);
    expect(setTableShown(values, table, false)).toBe(false);
    expect(setTableShown(values, table, true)).toBe(true);
    expect(values[2]).toBe(200);
  });

  it('keeps an added slice whose either slice has it inside', () => {
    // Two acquired slices, upsample 2: the middle display slice lies between them.
    const values = Int16Array.from([40, 40, 200, -1000, 40, 40, 200, -1000, 40, 40, 200, -1000]);
    const body = Uint8Array.from([1, 1, 1, 0, 1, 1, 0, 0]);
    const table = findTable(values, plan(2), body, blocks, 2);
    expect(Array.from(table.indices)).toEqual([10]);
  });
});

describe('presets and the look', () => {
  const bone = {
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
  };

  it('reads a preset as Cornerstone gives it', () => {
    const p = parsePreset(bone)!;
    expect(p.colors).toHaveLength(4);
    expect(p.colors[1]).toEqual([-16.4458, 0.729412, 0.254902, 0.301961]);
    expect(p.opacities).toEqual([
      [-3024, 0],
      [-16.4458, 0],
      [641.385, 0.715686],
      [3071, 0.705882],
    ]);
    expect(p.gradient).toEqual([0, 1, 255, 1]);
    expect(p).toMatchObject({
      shade: true,
      ambient: 0.1,
      diffuse: 0.9,
      specular: 0.2,
      specularPower: 10,
      mip: false,
    });
  });

  it('draws the maximum intensity preset unshaded, and refuses a string that does not read', () => {
    expect(parsePreset({ ...bone, name: 'CT-MIP' })).toMatchObject({ mip: true, shade: false });
    expect(parsePreset({ ...bone, scalarOpacity: '9 -3024 0' })).toBeNull();
    expect(parsePreset({ ...bone, colorTransfer: '4 0 0 0 x' })).toBeNull();
    expect(parsePreset(null)).toBeNull();
  });

  it('reads the look kept in the browser, and the default for anything else', () => {
    expect(readLook(null)).toEqual(DEFAULT_LOOK);
    expect(readLook('{')).toEqual(DEFAULT_LOOK);
    expect(readLook(JSON.stringify({ preset: 'CT-Nothing', table: 'yes', shadows: true }))).toEqual(
      {
        ...DEFAULT_LOOK,
        shadows: true,
      }
    );
    expect(readLook(JSON.stringify({ preset: 'CT-AAA', table: true, shadows: false }))).toEqual({
      preset: 'CT-AAA',
      table: true,
      shadows: false,
    });
    expect(VOLUME_PRESETS.map(p => p.name)).toContain(DEFAULT_LOOK.preset);
  });

  it('says how the volume stands', () => {
    expect(volumeStatusLine({ status: 'loading', read: 3, total: 20 })).toBe(
      'Reading the series for the volume: 3 of 20 images'
    );
    expect(volumeStatusLine({ status: 'refused', reason: 'its slices are tilted' })).toBe(
      'No volume: its slices are tilted.'
    );
    const volume = {
      key: 'k',
      geometry: {
        dims: [256, 256, 340],
        spacing: [1.6, 1.6, 5 / 3],
        origin: [0, 0, 0],
        direction: [],
      },
      plan: { upsample: 3 },
      images: 114,
      sliceMm: 5,
    } as never;
    expect(volumeStatusLine({ status: 'ready', volume })).toBe(
      'Volume of 114 images at 1.6 × 1.6 × 1.7 mm, 5 mm slices smoothed between'
    );
  });
});
