import { useLutPresentationStore } from '../../stores/useLutPresentationStore';

type Range = { lower: number; upper: number };
/** A viewport as the grid holds it. */
export interface GridViewportLike {
  viewportId: string;
  displaySetInstanceUIDs?: string[];
  viewportOptions?: { presentationIds?: { lutPresentationId?: string } };
}
/** A display set's place in a layout: the options the layout has for it, a window among them. */
export type PlaceLike = { options?: Record<string, unknown> } | undefined;

/**
 * pacsai (Rev 11 milestone 19, PR 3, 31 Dec 2026): the window a series stands at in one viewport is the one it opens at in
 * another place of a layout, whatever window the layout has for it there. How a series stands is kept by those options too
 * (a page of one series at three windows has three), so it would come up as it last stood there, or at that window.
 * `seen`: the window the viewport shows, for one that is the image's own: it is kept as none.
 */
export function takeWindowAlong(viewport: GridViewportLike, place: PlaceLike, seen?: Range): void {
  const { lutPresentationStore, setLutPresentation, getPresentationId } =
    useLutPresentationStore.getState();
  const from = viewport.viewportOptions?.presentationIds?.lutPresentationId;
  const kept = from ? lutPresentationStore[from] : undefined;
  const to = getPresentationId('lutPresentationId', {
    viewport: {
      viewportOptions: {},
      displaySetInstanceUIDs: viewport.displaySetInstanceUIDs,
      displaySetOptions: [place],
    },
    viewports: new Map(),
    isUpdatingSameViewport: true,
  } as unknown as Parameters<typeof getPresentationId>[1]);
  if (!kept || !to || kept.properties instanceof Map) {
    return;
  }
  const own = kept.properties as { voiRange?: Range };
  // (the image's own window opens as that wherever it is; but not where the layout has another for it)
  const window = own.voiRange ?? (place?.options?.voi ? seen : undefined);
  const properties = window ? { ...own, voiRange: window, isComputedVOI: false } : own;
  setLutPresentation(to, { ...kept, properties } as typeof kept);
}
