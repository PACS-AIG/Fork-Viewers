import { utilities as csUtils } from '@cornerstonejs/core';

interface PaneOptions {
  voi?: { windowWidth?: number; windowCenter?: number };
  voiInverted?: boolean;
  colormap?: unknown;
}

/**
 * The properties a stack opens with: those stored of it in that pane, else the layout's own (a window, an inversion, a
 * colormap). pacsai (Rev 11 milestone 19, PR 3, 31 Dec 2026): a pane that went before its images had come is stored too,
 * with no window (the pages of a case change once as its prior arrives), and the layout's window was then never set again:
 * a head's Brain · Subdural · Bone page came up with one window three times over. So the layout's holds there as well.
 */
export function openingProperties(
  stored: Record<string, unknown> | undefined,
  { voi, voiInverted, colormap }: PaneOptions = {}
): Record<string, unknown> {
  const properties: Record<string, unknown> = stored
    ? { ...stored }
    : { invert: voiInverted, colormap };
  if (!stored?.voiRange && voi && (voi.windowWidth || voi.windowCenter)) {
    const { lower, upper } = csUtils.windowLevel.toLowHighRange(voi.windowWidth, voi.windowCenter);
    properties.voiRange = { lower, upper };
  }
  return properties;
}
