/**
 * RS-36: the session's reader of images for the 3D view's volume (handed to it with the rest of
 * cornerstone, index.tsx). Its own module, so the strict type check of the reading system covers it.
 */
import { Enums, imageLoader, imageLoadPoolManager, type Types } from '@cornerstonejs/core';
import type { LoadedImage } from './anatomyVolumeSource';

/**
 * RS-36 (ct-analysis-system D-386): an image for the 3D view's volume, through cornerstone's request
 * pool as a prefetch (the reader's own scrolling goes first) and its cache (an image a stack has read
 * comes back at once). Its stored values with the rescale still to apply, unless cornerstone has applied
 * it already (preScale). A colour image is no CT: refused.
 */
export function loadImageForVolume(
  imageId: string,
  isCancelled: () => boolean
): Promise<LoadedImage | null> {
  return new Promise((resolve, reject) => {
    imageLoadPoolManager.addRequest(
      async () => {
        if (isCancelled()) {
          resolve(null);
          return;
        }
        try {
          const image = (await imageLoader.loadAndCacheImage(imageId)) as Types.IImage;
          if (image.color) {
            throw new Error('a colour image');
          }
          const scaled = Boolean(image.preScale?.scaled);
          resolve({
            rows: image.rows,
            columns: image.columns,
            pixels: image.getPixelData(),
            slope: scaled ? 1 : (image.slope ?? 1),
            intercept: scaled ? 0 : (image.intercept ?? 0),
          });
        } catch (e) {
          reject(e);
        }
      },
      Enums.RequestType.Prefetch,
      { imageId }
    );
  });
}
