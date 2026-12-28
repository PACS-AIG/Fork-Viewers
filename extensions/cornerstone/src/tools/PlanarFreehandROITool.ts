import type { Types } from '@cornerstonejs/core';
import { PlanarFreehandROITool as LibraryTool, utilities } from '@cornerstonejs/tools';
import { vec3 } from 'gl-matrix';

/**
 * The freehand outline, with the length of its line measured on the image.
 *
 * Cornerstone (2.17.2) measures it on the screen and calls that mm: a perimeter was wrong on every
 * image and depended on the zoom it was drawn at. An outline left open was wrong the same way,
 * changed while the reader zoomed, and said "undefined" for its unit. The rest is Cornerstone's own.
 */
class PlanarFreehandROITool extends LibraryTool {
  static toolName = LibraryTool.toolName;

  /** The length of the line at hand: `updateOpenCachedStats` is not given its points. */
  _lineLength = 0;

  _calculateStatsIfActive(annotation, targetId, viewport, renderingEngine, enabledElement) {
    // Cornerstone works nothing out during an edit, yet takes the numbers for up to date: let go just
    // past the old line, the outline kept those from before. Without them it works them out again.
    if (this.isEditingClosed && annotation.invalidated) {
      annotation.data.cachedStats = {};
    }
    this._lineLength = lengthOf(annotation.data.contour.polyline, viewport);
    super._calculateStatsIfActive(annotation, targetId, viewport, renderingEngine, enabledElement);
  }

  updateClosedCachedStats(stats) {
    super.updateClosedCachedStats(stats);
    const { cachedStats, targetId, points, viewport, calibratedScale } = stats;
    const lastSide = vec3.distance(points[points.length - 1], points[0]);
    cachedStats[targetId].perimeter =
      (lengthOf(points, viewport) + lastSide) / calibratedScale.scale;
  }

  updateOpenCachedStats(stats) {
    super.updateOpenCachedStats(stats);
    const { cachedStats, targetId, calibratedScale } = stats;
    const { scale, unit } = calibratedScale;
    Object.assign(cachedStats[targetId], { length: this._lineLength / scale, unit });
  }
}

/** What each line measured, the first time: at the zoom it was drawn at, whatever the zoom since. */
const lengths = new WeakMap<Types.Point3[], number>();

/**
 * How long a line is on the image. The mouse comes in whole pixels of the screen, so one drawn slowly
 * is a staircase, up to 40% longer than the reader's own: bends that small are taken out first.
 */
function lengthOf(line: Types.Point3[], viewport) {
  if (!lengths.has(line)) {
    const onScreen = line.map(point => viewport.worldToCanvas(point));
    const bends = utilities.math.polyline
      .decimate(onScreen, 2)
      .map(point => viewport.canvasToWorld(point));
    lengths.set(
      line,
      bends.reduce((sum, bend, i) => (i ? sum + vec3.distance(bends[i - 1], bend) : 0), 0)
    );
  }
  return lengths.get(line);
}

export default PlanarFreehandROITool;
