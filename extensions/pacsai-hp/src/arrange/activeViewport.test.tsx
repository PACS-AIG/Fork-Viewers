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
