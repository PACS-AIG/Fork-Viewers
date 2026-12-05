/**
 * RS-36: the session's reader of images for the 3D view's volume (handed to it with the rest of
 * cornerstone, index.tsx). Its own module, so the strict type check of the reading system covers it.
 */
import { Enums, imageLoader, type Types } from '@cornerstonejs/core';
import type { LoadedImage } from './anatomyVolumeSource';

/**
 * The volume's reads come after the stack's own (cornerstone's retrieval pool serves a type's lower
 * priorities first: a stack asks at -5 for the image it shows and 5 for the rest).
 */
export const VOLUME_PRIORITY = 10;

/**
 * RS-36 (ct-analysis-system D-386, D-387): an image for the 3D view's volume, from cornerstone's cache
 * (an image a stack has read comes back at once) or its loader, which queues the request in its
 * retrieval pool as an interaction-type request at VOLUME_PRIORITY. The source keeps only a window of
 * reads in flight (anatomyVolumeSource's AHEAD).
 *
 * Not through the image-load pool's Prefetch queue (D-387): on dev that queue held the study
 * prefetcher's every series ahead of the volume, and the viewport prefetcher empties it whenever the
 * layout changes, so a read queued there could wait without end, or be dropped unanswered.
 *
 * Its stored values with the rescale still to apply, unless cornerstone has applied it already
 * (preScale). A colour image is no CT: refused. Null when given up before it was asked for.
 */
export async function loadImageForVolume(
  imageId: string,
  isCancelled: () => boolean
): Promise<LoadedImage | null> {
  if (isCancelled()) {
    return null;
  }
  const image = (await imageLoader.loadAndCacheImage(imageId, {
    requestType: Enums.RequestType.Interaction,
    priority: VOLUME_PRIORITY,
  })) as Types.IImage;
  if (image.color) {
    throw new Error('a colour image');
  }
  const scaled = Boolean(image.preScale?.scaled);
  return {
    rows: image.rows,
    columns: image.columns,
    pixels: image.getPixelData(),
    slope: scaled ? 1 : (image.slope ?? 1),
    intercept: scaled ? 0 : (image.intercept ?? 0),
  };
}
