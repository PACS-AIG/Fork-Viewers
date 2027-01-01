/**
 * Rev 11 milestone 19, PR 3: End compare and Compare name the active pane in the same go as they hang its page
 * (comparison.ts). By OHIF's own grid service and ui-next's provider: that pane is it from the page's first render on.
 */
import React from 'react';
import { act, render } from '@testing-library/react';

jest.mock('@ohif/core', () => ({
  ViewportGridService: class {},
  utils: { uuidv4: () => '12345678-0000-4000-8000-000000000000' },
}));

// eslint-disable-next-line import/first
import { StudyPrefetcherService } from '@ohif/core/src/services/StudyPrefetcherService/StudyPrefetcherService';
// eslint-disable-next-line import/first
import ViewportGridService from '@ohif/core/src/services/ViewportGridService/ViewportGridService';
// eslint-disable-next-line import/first
import {
  ViewportGridProvider,
  useViewportGrid,
} from '../../../../platform/ui-next/src/contextProviders/ViewportGridProvider';

it('a viewport made the active one in the same go as its layout is so from its first render on', async () => {
  const seen: Array<[number, string | null]> = [];
  function Reader() {
    const [{ viewports, activeViewportId }] = useViewportGrid();
    seen.push([viewports.size, activeViewportId]);
    return null;
  }
  const service = new ViewportGridService({ servicesManager: {} as never });
  render(
    <ViewportGridProvider service={service as never}>
      <Reader />
    </ViewportGridProvider>
  );
  // the three windows of a head: one series, three times
  const ids = ['brain', 'blood', 'bone'];
  const lay = () =>
    service.setLayout({
      numRows: 1,
      numCols: 3,
      isHangingProtocolLayout: true,
      findOrCreateViewport: (at: number) => ({
        displaySetInstanceUIDs: ['a series'],
        viewportOptions: { viewportId: ids[at] },
      }),
    } as never);
  await act(async () => {
    void lay();
    service.setActiveViewportId('bone');
  });
  expect(seen.filter(([panes]) => panes === 3)).toEqual([[3, 'bone']]);
  // (OHIF's own choice: the first)
  await act(async () => service.setActiveViewportId('none of them'));
  await act(async () => void lay());
  expect(service.getState().activeViewportId).toBe('brain');
});

// (On dev, 31 Dec: "Cannot read properties of undefined (reading 'displaySetInstanceUIDs')" at each press at any picture but
// the first. OHIF's prefetcher threw, listening whether it is enabled or not.)
it('an active viewport that left the grid in the same go, or has no series, is no error: everyone hears of it', async () => {
  const service = new ViewportGridService({ servicesManager: {} as never });
  render(
    <ViewportGridProvider service={service as never}>
      <span />
    </ViewportGridProvider>
  );
  const nothing = { unsubscribe: () => undefined };
  const displaySetService = { EVENTS: {}, subscribe: () => nothing };
  const prefetcher = new StudyPrefetcherService({
    servicesManager: { services: { viewportGridService: service, displaySetService } },
    extensionManager: {},
    configuration: {},
  } as never);
  prefetcher.imageLoadEventsManager = { addEventListeners: () => [] };
  prefetcher.onModeEnter();
  const [heard, thrown]: [string[], string[]] = [[], []];
  service.subscribe(
    service.EVENTS.ACTIVE_VIEWPORT_ID_CHANGED,
    ({ viewportId }: { viewportId: string }) => heard.push(viewportId)
  );
  const onError = (event: ErrorEvent) => {
    event.preventDefault();
    thrown.push(event.message);
  };
  window.addEventListener('error', onError);
  const lay = (...panes: Array<[id: string, series?: string]>) =>
    service.setLayout({
      numRows: 1,
      numCols: panes.length,
      isHangingProtocolLayout: true,
      findOrCreateViewport: (at: number) => ({
        ...(panes[at][1] && { displaySetInstanceUIDs: [panes[at][1]] }),
        viewportOptions: { viewportId: panes[at][0] },
      }),
    } as never);
  // (a layout, and what is told of it a moment later)
  const go = (what: () => void) =>
    act(async () => {
      what();
      await new Promise(done => setTimeout(done, 10));
    });
  await go(() => void lay(['first', 'a'], ['second', 'b']));
  await go(() => {
    service.setActiveViewportId('second');
    void lay(['first', 'a'], ['third', 'c']);
  });
  expect([heard, thrown]).toEqual([['second'], []]);
  // (a grid of more viewports than there are series)
  await go(() => void lay(['first', 'a'], ['empty']));
  await go(() => service.setActiveViewportId('empty'));
  expect([heard, thrown]).toEqual([['second', 'empty'], []]);
  window.removeEventListener('error', onError);
  prefetcher.onModeExit();
});
