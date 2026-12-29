/**
 * A layout's own links are bound once it has settled, and those of the page before let go. Rev 11 milestone 19, PR 2
 * (F110): then too, two panes that stand beside each other only since the one between them changed go to one place.
 */
import initScrollSyncBinding from './initScrollSyncBinding';
import { placePanes } from './stackOpening';

jest.mock('./stackOpening', () => ({ placePanes: jest.fn() }));

it('binds what the layout names, and no other', () => {
  jest.useFakeTimers();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  const page = { type: 'pacsaiscroll', id: 'page' };
  const viewports = new Map(
    ['a', 'b', 'c'].map(id => [
      id,
      { viewportId: id, viewportOptions: { syncGroups: id === 'a' ? [] : [page] } },
    ])
  );
  const bound: Record<string, string[]> = {};
  const on: Record<string, () => void> = {};
  const elements = new Map([...viewports.keys()].map(id => [id, { element: {} }]));
  const EVENTS = {
    VIEWPORTS_READY: 'ready',
    LAYOUT_CHANGED: 'layout',
    GRID_STATE_CHANGED: 'grid',
    ACTIVE_VIEWPORT_ID_CHANGED: 'active',
  };
  initScrollSyncBinding({
    servicesManager: {
      services: {
        viewportGridService: {
          EVENTS,
          getState: () => ({ viewports }),
          subscribe: (event: string, run: () => void) => (on[event] = run),
        },
        cornerstoneViewportService: {
          getViewportInfo: () => ({ getRenderingEngineId: () => 'e' }),
          getCornerstoneViewport: (id: string) => elements.get(id),
        },
        syncGroupService: {
          getSynchronizersOfType: (type: string) =>
            type === 'pacsaiscroll'
              ? ['page', 'last'].map(id => ({
                  id,
                  hasSourceViewport: (_: string, v: string) => !!bound[v]?.includes(id),
                  hasTargetViewport: () => false,
                }))
              : [],
          addViewportToSyncGroup: (v: string, _: string, g: { id: string }) =>
            (bound[v] = [...(bound[v] ?? []), g.id]),
          removeViewportFromSyncGroup: (v: string, _: string, id: string) =>
            (bound[v] = (bound[v] ?? []).filter(x => x !== id)),
        },
      },
    } as never,
  });
  const settle = () => {
    jest.advanceTimersByTime(400);
    return Object.fromEntries(Object.entries(bound).filter(([, ids]) => ids.length));
  };
  bound.a = bound.c = ['last'];
  on.ready();
  expect(placePanes).not.toHaveBeenCalled();
  expect(settle()).toEqual({ b: ['page'], c: ['page'] });
  expect(placePanes).toHaveBeenCalledTimes(1);
  on.grid();
  expect(settle()).toEqual({ b: ['page'], c: ['page'] });
  jest.useRealTimers();
});
