/**
 * Rev 11 milestone 16, PR 1 (24 Dec 2026; U05): where code, not the reader, has just put a
 * viewport. The panes' scroll syncs leave such an image alone.
 *
 * A place put back (Return from an image, Hold / Back) sets every pane to its own image. The
 * scroll syncs then took each of those as the reader's scroll and moved the other pane after
 * it; with different slice counts (the all-in-one of today beside a prior's) that is a round
 * trip through a rounded proportion, and today's pane ended one image off.
 *
 * Only that image in that viewport, for a short while: any other the reader scrolls to is
 * synced as before. Module state, because the synchronizers are made again at a re-hang.
 *
 * Milestone 19, PR 3 (31 Dec 2026): by the image's own name, not its number in the stack. The next page often
 * has another series in the same viewport, and the reader's roll to the image of that number was taken for this.
 */
const PLACED_MS = 3000;

const placed = new Map<string, { imageId: string; until: number }>();

export function placedByCode(viewportId: string, imageId: string | undefined): void {
  if (imageId) {
    placed.set(viewportId, { imageId, until: Date.now() + PLACED_MS });
  }
}

export function isPlacedByCode(viewportId: string, imageId: string | undefined): boolean {
  const at = placed.get(viewportId);
  return !!at && at.imageId === imageId && Date.now() < at.until;
}
