import { useEffect, useState } from 'react';
import { cache, eventTarget, Enums } from '@cornerstonejs/core';

const { IMAGE_LOADED } = Enums.Events;

/** The images of a pane's stack, and those of them that are there (one set, filled as they come). */
export type StackLoading = { imageIds: string[]; loaded: ReadonlySet<string> };

/**
 * How far a pane's stack is loaded, while it loads: null for anything but a stack, and once all of it is there (an
 * already-loaded series never shows an indicator). Told at each image, or every `everyMs` at most.
 *
 * Scoped to STACK viewports: `getImageIds()` + per-image `cache.getImage()` is a reliable loaded-count for stacks,
 * whereas volumes load through a separate cache and would read here as perpetually unloaded.
 */
export function useStackLoading(
  { viewportId, element, viewportData, servicesManager }: withAppTypes,
  everyMs = 0
): StackLoading | null {
  const { cornerstoneViewportService } = servicesManager.services;
  const [loading, setLoading] = useState<StackLoading | null>(null);

  useEffect(() => {
    const viewport =
      element && viewportData && cornerstoneViewportService.getCornerstoneViewport(viewportId);
    let imageIds: string[] = [];
    try {
      imageIds = viewport?.type === Enums.ViewportType.STACK ? (viewport.getImageIds() ?? []) : [];
    } catch {
      // (not set up yet)
    }
    // Seed from the cache so an already-loaded series shows no indicator and a
    // partially-loaded one starts at the right percentage.
    const all = new Set(imageIds);
    const loaded = new Set(imageIds.filter(id => cache.getImage(id)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tell = () => {
      clearTimeout(timer);
      timer = undefined;
      setLoading(loaded.size < all.size ? { imageIds, loaded } : null);
    };
    tell();
    if (loaded.size >= all.size) {
      return;
    }
    const onImageLoaded = evt => {
      const imageId = evt?.detail?.image?.imageId;
      if (!all.has(imageId) || loaded.has(imageId)) {
        return;
      }
      loaded.add(imageId);
      if (!everyMs || loaded.size >= all.size) {
        tell();
      } else {
        timer ??= setTimeout(tell, everyMs);
      }
    };
    eventTarget.addEventListener(IMAGE_LOADED, onImageLoaded);
    return () => {
      clearTimeout(timer);
      eventTarget.removeEventListener(IMAGE_LOADED, onImageLoaded);
    };
  }, [element, viewportData, viewportId, cornerstoneViewportService, everyMs]);

  return loading;
}

/** Runs of images that are there, as the lit parts of a strip that is the whole stack: a CSS background, top to bottom. */
export function loadedStrip({ imageIds, loaded }: StackLoading, colour: string): string {
  const stops: string[] = [];
  const at = (i: number) => `${((100 * i) / imageIds.length).toFixed(2)}%`;
  for (let i = 0; i < imageIds.length; ) {
    const from = i;
    const isThere = loaded.has(imageIds[i]);
    while (i < imageIds.length && loaded.has(imageIds[i]) === isThere) {
      i++;
    }
    stops.push(`${isThere ? colour : 'transparent'} ${at(from)} ${at(i)}`);
  }
  return `linear-gradient(to bottom, ${stops.join(', ')})`;
}
