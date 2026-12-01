/**
 * RS-36: how the 3D view fits its model to the view's shape (anatomy3dScene),
 * apart from vtk.js so that the tests can read it.
 *
 * The front view fits what is shown in the view's height (vtk's
 * resetCamera); in a view narrower than it is tall (a cell of the viewer's
 * grid) it zooms out by width over height, so that the sides fit too. When
 * the view changes shape (the grid's cell enlarged over the whole grid and
 * back, the window resized), the camera zooms by the change in that factor:
 * the reader's turn and own zoom stay, and the model fills the new shape as
 * the front view would (WeiWei, 2 Dec 2026: the cell beside one image is as
 * tall as the grid, so enlarged it only widened, the model no larger).
 */

export interface ViewShape {
  width: number;
  height: number;
}

const drawable = (s: ViewShape): boolean => s.width > 0 && s.height > 0;

/** The front view's zoom for a view's shape: width over height in a view narrower than it is tall, else 1. */
export function frontZoom(shape: ViewShape): number {
  return drawable(shape) && shape.width < shape.height ? shape.width / shape.height : 1;
}

/** The zoom that refits a view gone from one shape to another (1: nothing to do, or a shape not drawn). */
export function refitZoom(from: ViewShape, to: ViewShape): number {
  if (!drawable(from) || !drawable(to)) {
    return 1;
  }
  return frontZoom(to) / frontZoom(from);
}
