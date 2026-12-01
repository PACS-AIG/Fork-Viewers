/**
 * RS-36: the viewer grid's 3D anatomy cell (anatomy3dCell): OHIF's viewport
 * for the cell's display set, drawing the model as the Anatomy tab's 3D view
 * does (the tab's colours and switches, the picked-out structure, Show all),
 * with its x taking the cell out of the grid.
 *
 * Enlarged as a 2D viewport is (WeiWei, 2 Dec 2026): a double click on the
 * model, or the bar's Enlarge, lays the cell over the whole grid; a double
 * click, Back to the grid, or Esc (unless the keys are in the report, a menu
 * or a dialog) lays it back. In
 * place, not OHIF's one-up, which would make it the active viewport: its pane
 * covers the grid and the other panes are hidden under it, so OHIF's layout
 * and active viewport stay as they were, the images keep their place and load
 * nothing again, and the model keeps its turn and zoom (refitted to the new
 * shape, anatomy3dFit). The cell leaving the grid (its x, the 3D button, a
 * series dropped on it) ends it.
 *
 * Not an image viewport: it takes the pointer itself, though OHIF turns the
 * pointer off in a viewport until it is the active one, and a click or the
 * wheel in it never makes it OHIF's active viewport (the toolbar's tools act
 * on images); the trackball and the wheel are the model's.
 */
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ensurePaneStyle } from '../RsPane';
import { Anatomy3DView } from './Anatomy3DView';
import { currentAnatomy3dCell, type Anatomy3dCell } from './anatomy3dCell';

/** OHIF's viewport grid: its children are the panes, each placed in it by OHIF's layout. */
export const VIEWPORT_GRID_SELECTOR = '[data-cy="viewport-grid"]';
/** On the enlarged cell's pane (RsPane's styles lay it over the whole grid). */
export const ENLARGED_PANE_ATTR = 'data-rs-anatomy-3d-enlarged';
/** On its grid (RsPane's styles hide the other panes under it). */
export const ENLARGED_GRID_ATTR = 'data-rs-anatomy-3d-enlarged-grid';

const noCell = {
  subscribe: () => () => {},
  version: () => 0,
};
// The cell's own pointer handling, not the viewport pane's (OHIF activates a viewport on pointer down, click and wheel).
const keep = (e: React.SyntheticEvent) => e.stopPropagation();

export function Anatomy3DViewport(): React.ReactElement {
  const cell: Anatomy3dCell | null = currentAnatomy3dCell();
  const source = cell ?? noCell;
  useSyncExternalStore(source.subscribe, source.version, source.version);
  const doc = typeof document === 'undefined' ? undefined : document;
  useEffect(() => ensurePaneStyle(doc), [doc]);
  const series = cell?.series() ?? null;
  const root = useRef<HTMLDivElement>(null);
  const [enlarged, setEnlarged] = useState(false);
  const big = enlarged && cell !== null && series !== null;

  // Over the whole grid: its pane on top, the others hidden, until it lays back or leaves the grid.
  useEffect(() => {
    const el = root.current;
    if (!big || !el) {
      return;
    }
    const pane = el.closest<HTMLElement>(`${VIEWPORT_GRID_SELECTOR} > *`);
    const grid = pane?.parentElement ?? null;
    if (!pane || !grid) {
      return;
    }
    const doc = el.ownerDocument;
    const win = doc.defaultView;
    pane.setAttribute(ENLARGED_PANE_ATTR, '');
    grid.setAttribute(ENLARGED_GRID_ATTR, '');
    el.querySelector<HTMLElement>('[data-rs-anatomy-3d-enlarge]')?.focus();
    // Esc lays it back while the keys are in the cell or nowhere (a drag on the model leaves them on the page),
    // not in the report, a menu or a dialog; after the Copilot's Esc (which takes it), before OHIF's and the
    // spotlight's.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.repeat) {
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) {
        return;
      }
      const t = e.target as Node | null;
      if (!t || !(t === doc.body || t === doc.documentElement || t === doc || el.contains(t))) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setEnlarged(false);
    };
    win?.addEventListener('keydown', onKey, true);
    return () => {
      win?.removeEventListener('keydown', onKey, true);
      pane.removeAttribute(ENLARGED_PANE_ATTR);
      grid.removeAttribute(ENLARGED_GRID_ATTR);
    };
  }, [big]);

  return (
    <div
      ref={root}
      className="prs-3d-cell"
      data-rs-anatomy-3d-cell={big ? 'enlarged' : ''}
      onPointerDown={keep}
      onClick={keep}
      onDoubleClick={e => {
        e.stopPropagation();
        // On the model only: a quick second click on the bar's buttons is not one.
        const target = e.target as Element | null;
        if (cell && series !== null && target?.closest?.('[data-rs-anatomy-3d-view]')) {
          setEnlarged(v => !v);
        }
      }}
      onWheel={keep}
    >
      {cell && series !== null ? (
        <Anatomy3DView
          store={cell.store}
          series={series}
          inViewport
          enlarged={big}
          onEnlarge={() => setEnlarged(v => !v)}
          onClose={() => cell.hide()}
        />
      ) : (
        <div className="prs-3d-cell-empty">The 3D anatomy is not available for this study.</div>
      )}
    </div>
  );
}

export default Anatomy3DViewport;
