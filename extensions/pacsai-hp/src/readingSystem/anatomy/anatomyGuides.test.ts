import type { Mat4, Vec3 } from './anatomyGeometry';
import {
  gridBounds,
  imageBounds,
  PARALLEL_DEG,
  planeOnView,
  segmentOnView,
  toCanvas,
  viewNormal,
  worldAt,
  type ViewPlane,
} from './anatomyGuides';

const rad = (deg: number) => (deg * Math.PI) / 180;
/** A view of `size` CSS px, 1 mm a pixel, centred on `centre`, its x and y steps as given. */
function view(stepX: Vec3, stepY: Vec3, centre: Vec3 = [0, 0, 0], size = 100): ViewPlane {
  const half = size / 2 - 0.5;
  return {
    origin: [
      centre[0] - half * (stepX[0] + stepY[0]),
      centre[1] - half * (stepX[1] + stepY[1]),
      centre[2] - half * (stepX[2] + stepY[2]),
    ],
    stepX,
    stepY,
    width: size,
    height: size,
  };
}
const AXIAL = view([1, 0, 0], [0, 1, 0]);
const CORONAL = view([1, 0, 0], [0, 0, -1]);
const SAGITTAL = view([0, 1, 0], [0, 0, -1]);
/** The skull's plane through the origin, its normal to the patient's left (+x in LPS). */
const MIDLINE = { point: [0, 0, 0] as Vec3, normal: [1, 0, 0] as Vec3 };

const close = (got: number[], want: number[], digits = 6) =>
  got.forEach((v, i) => expect(v).toBeCloseTo(want[i], digits));
function line(v: ViewPlane, plane = MIDLINE, bounds = [] as ReturnType<typeof imageBounds>) {
  const cut = planeOnView(v, plane, bounds);
  if (cut.kind !== 'line') {
    throw new Error(`no line: ${cut.kind}`);
  }
  return cut;
}

describe("the skull's midline on a view (RS-36, contract 1.22's brief)", () => {
  it('cuts an axial view top to bottom where the plane crosses it, and a coronal view too', () => {
    // World x = 0 sits at canvas x = 50 on both (pixel 49's centre at 49.5 is x = -0.5 mm).
    const axial = line(AXIAL);
    close(axial.from, [50, 0]);
    close(axial.to, [50, 100]);
    const coronal = line(CORONAL);
    close(coronal.from, [50, 0]);
    close(coronal.to, [50, 100]);
    // Its ends lie on the plane, in the world.
    expect(worldAt(AXIAL, ...axial.from)[0]).toBeCloseTo(0, 9);
    expect(worldAt(CORONAL, ...coronal.to)[0]).toBeCloseTo(0, 9);
  });

  it('follows a plane off the middle, and a head turned 6 degrees (not the image’s vertical)', () => {
    const shifted = line(AXIAL, { point: [-10, 0, 0], normal: [1, 0, 0] });
    close(shifted.from, [40, 0]);
    // Turned about the body's axis: the cut leans 6 degrees from the vertical, through the same centre.
    const turned = line(AXIAL, {
      point: [0, 0, 0],
      normal: [Math.cos(rad(6)), Math.sin(rad(6)), 0],
    });
    const dx = turned.to[0] - turned.from[0];
    const dy = turned.to[1] - turned.from[1];
    expect((Math.atan2(Math.abs(dx), dy) * 180) / Math.PI).toBeCloseTo(6, 6);
    expect((turned.from[0] + turned.to[0]) / 2).toBeCloseTo(50, 6);
  });

  it('cuts an axial series tilted about 30 degrees (a gantry tilt) as it cuts a straight one', () => {
    for (const tilt of [27, 30]) {
      const tilted = view([1, 0, 0], [0, Math.cos(rad(tilt)), Math.sin(rad(tilt))]);
      expect(viewNormal(tilted)![2]).toBeCloseTo(Math.cos(rad(tilt)), 9);
      const cut = line(tilted);
      close(cut.from, [50, 0]);
      close(cut.to, [50, 100]);
    }
    // Tilted and turned: still a straight cut through the plane's points on the view.
    const both = view([1, 0, 0], [0, Math.cos(rad(30)), Math.sin(rad(30))]);
    const plane = {
      point: [0, 0, 0] as Vec3,
      normal: [Math.cos(rad(6)), Math.sin(rad(6)), 0] as Vec3,
    };
    const cut = line(both, plane);
    for (const end of [cut.from, cut.to]) {
      const w = worldAt(both, end[0], end[1]);
      expect(w[0] * plane.normal[0] + w[1] * plane.normal[1]).toBeCloseTo(0, 6);
    }
  });

  it(`skips a view within ${PARALLEL_DEG} degrees of parallel to the plane: a sagittal view, or one 8 degrees off it`, () => {
    expect(planeOnView(SAGITTAL, MIDLINE)).toEqual({ kind: 'parallel' });
    const near = (deg: number) => view([Math.sin(rad(deg)), Math.cos(rad(deg)), 0], [0, 0, -1]);
    expect(planeOnView(near(8), MIDLINE)).toEqual({ kind: 'parallel' });
    expect(planeOnView(near(12), MIDLINE).kind).toBe('line');
  });

  it('draws nothing when the plane misses the view', () => {
    expect(planeOnView(AXIAL, { point: [80, 0, 0], normal: [1, 0, 0] })).toEqual({ kind: 'off' });
    expect(planeOnView(AXIAL, { point: [0, 0, 0], normal: [0, 0, 0] })).toEqual({ kind: 'off' });
  });

  it("clips the cut to a stack image's rectangle, and to a grid's box on a volume view", () => {
    // An 80 x 60 image (1 mm pixels) centred on the view: its rows reach y = -30 to 30 mm.
    const image = imageBounds({
      origin: [-39.5, -29.5, 0],
      rowCosines: [1, 0, 0],
      columnCosines: [0, 1, 0],
      rows: 60,
      columns: 80,
      rowSpacing: 1,
      columnSpacing: 1,
    });
    const onImage = line(AXIAL, MIDLINE, image);
    close(onImage.from, [50, 20]);
    close(onImage.to, [50, 80]);
    // The same box as a grid of 10 slices along z, LPS to (column, row, slice) indices.
    const toIndex: Mat4 = [
      [1, 0, 0, 39.5],
      [0, 1, 0, 29.5],
      [0, 0, 1, 0],
      [0, 0, 0, 1],
    ];
    const grid = gridBounds(toIndex, [10, 60, 80]);
    const onGrid = line(view([1, 0, 0], [0, 1, 0], [0, 0, 5]), MIDLINE, grid);
    close(onGrid.from, [50, 20]);
    close(onGrid.to, [50, 80]);
    // A coronal view through the grid: its slices (z = -0.5 to 9.5 mm) limit the cut, top and bottom.
    const coronal = line(view([1, 0, 0], [0, 0, -1], [0, 0, 5]), MIDLINE, grid);
    close(coronal.from, [50, 45.5]);
    close(coronal.to, [50, 55.5]);
    // Off the grid's slices: nothing.
    expect(planeOnView(view([1, 0, 0], [0, 1, 0], [0, 0, 20]), MIDLINE, grid)).toEqual({
      kind: 'off',
    });
  });
});

describe('a measured line on a view (RS-36, contract 1.11 canonical line)', () => {
  // The septum's point and its foot on the plane, on one axial slice at z = 35 mm (made up).
  const ENDS: [Vec3, Vec3] = [
    [2.4, -29.3, 35],
    [0, -29.5, 35],
  ];
  const at = (z: number) => view([1, 0, 0], [0, 1, 0], [0, 0, z]);

  it('projects a world point onto the canvas, with how far it lies off the view', () => {
    const p = toCanvas(AXIAL, [10, -20, 3])!;
    close([p.x, p.y, p.off], [60, 30, 3]);
    // On a coronal view (rows down along -z), off is along its normal (x step × y step = +y).
    const q = toCanvas(CORONAL, [0, 4, 10])!;
    close([q.x, q.y, q.off], [50, 40, 4]);
  });

  it('draws the line on the slice it was measured on, within half a slice of both ends, and nowhere else', () => {
    const seg = segmentOnView(at(35), ENDS, 2.5)!;
    close(seg.from, [52.4, 20.7]);
    close(seg.to, [50, 20.5]);
    // Half a 5 mm slice away still holds both ends; a whole slice away does not.
    expect(segmentOnView(at(37.5), ENDS, 2.5)).not.toBeNull();
    expect(segmentOnView(at(40), ENDS, 2.5)).toBeNull();
    expect(segmentOnView(at(30), ENDS, 2.5)).toBeNull();
    // A line across slices: drawn only where the view is within half a slice of both its ends.
    const across: [Vec3, Vec3] = [
      [2, -29, 34],
      [0, -29, 36],
    ];
    expect(segmentOnView(at(35), across, 1)).not.toBeNull();
    expect(segmentOnView(at(35), across, 0.5)).toBeNull();
  });

  it('draws it on a tilted series too, where the slice holds both ends', () => {
    const tilt = rad(27);
    const tilted = view([1, 0, 0], [0, Math.cos(tilt), Math.sin(tilt)], [0, -29.4, 35]);
    expect(segmentOnView(tilted, ENDS, 2.5)).not.toBeNull();
    // Moved 5 mm along its own normal: off.
    const n = viewNormal(tilted)!;
    const moved = view(
      [1, 0, 0],
      [0, Math.cos(tilt), Math.sin(tilt)],
      [5 * n[0], -29.4 + 5 * n[1], 35 + 5 * n[2]]
    );
    expect(segmentOnView(moved, ENDS, 2.5)).toBeNull();
  });
});
