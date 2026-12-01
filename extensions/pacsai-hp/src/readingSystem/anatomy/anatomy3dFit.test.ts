import { frontZoom, refitZoom } from './anatomy3dFit';

describe('the 3D view fitted to its shape (RS-36)', () => {
  it('fits a view narrower than it is tall by its sides, any other by its height', () => {
    expect(frontZoom({ width: 300, height: 600 })).toBe(0.5);
    expect(frontZoom({ width: 600, height: 600 })).toBe(1);
    expect(frontZoom({ width: 900, height: 600 })).toBe(1);
    expect(frontZoom({ width: 0, height: 600 })).toBe(1);
  });

  it("refits a change of shape, the reader's turn and zoom kept: the grid's cell enlarged and back", () => {
    // The cell beside one image (1x2: half the grid's width, its whole height), enlarged over a grid wider than
    // it is tall: the model fills the height, larger by the cell's height over its width; and back.
    const cell = { width: 450, height: 900 };
    const grid = { width: 1000, height: 900 };
    expect(refitZoom(cell, grid)).toBeCloseTo(2);
    expect(refitZoom(grid, cell)).toBeCloseTo(0.5);
    expect(refitZoom(cell, grid) * refitZoom(grid, cell)).toBeCloseTo(1);
    // A cell as wide as it is tall or wider (2x2): fitted by its height, the camera stays (the model grows with it).
    expect(refitZoom({ width: 500, height: 450 }, grid)).toBe(1);
    // A view gone narrower: out by its sides.
    expect(refitZoom({ width: 600, height: 900 }, { width: 300, height: 900 })).toBeCloseTo(0.5);
    // Not drawn (hidden, or not laid out yet): nothing.
    expect(refitZoom({ width: 0, height: 0 }, grid)).toBe(1);
    expect(refitZoom(grid, { width: 0, height: 900 })).toBe(1);
  });
});
