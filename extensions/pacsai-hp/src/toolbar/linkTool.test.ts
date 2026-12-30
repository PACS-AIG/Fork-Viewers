/**
 * Rev 11 milestone 19, PR 2 (F110): the More tools menu's "Image Slice Sync" as the panes' own link.
 */
import { cut, images, type Cut } from '../sync/__fixtures__/stacks';
import { askLink, forgetLinks, offerLinks, setLinkHost } from '../sync/paneLink';
import { setMetadataReader } from '../sync/stackPlaces';
import { LINK_COMMAND, LINK_EVALUATOR, watchLinkTool } from './linkTool';

const scan = (study: string): Cut => ({
  study,
  series: study,
  space: study,
  count: 9,
  step: 3,
  top: 9,
});
const menu = () => ({
  id: 'MoreTools',
  props: {
    groupId: 'MoreTools',
    items: [
      { id: 'Reset', commands: 'resetViewport' },
      {
        id: 'ImageSliceSync',
        icon: 'link',
        label: 'Image Slice Sync',
        commands: { commandName: 'toggleSynchronizer', commandOptions: { type: 'imageSlice' } },
        evaluate: 'theirs',
      },
    ],
  },
});
const toolbar = () => {
  let button = menu();
  return {
    getButton: jest.fn(() => button),
    addButtons: jest.fn((b: unknown[], replace?: boolean) => {
      expect(replace).toBe(true);
      button = b[0] as ReturnType<typeof menu>;
    }),
    refreshToolbarState: jest.fn(),
    item: () => button.props.items[1],
    first: () => button.props.items[0],
  };
};

beforeEach(() => {
  setMetadataReader(images.read);
  setLinkHost({
    panes: () => ['T', 'P'].map(viewportId => ({ viewportId, link: 'page', anyPlane: false })),
    pane: id => ({ viewportId: id, ids: cut(scan(id)), index: 0 }),
    isPrior: () => false,
    isToday: study => study === 'T',
    inOnePlane: () => false,
    about: (_, to) => to.index,
    send: () => undefined,
    rest: () => undefined,
  });
  forgetLinks();
});
afterEach(() => offerLinks(false));

it('is OHIF’s own until linked scrolling is offered, then the link, by its name', () => {
  const t = toolbar();
  const stop = watchLinkTool(t, () => 'T');
  expect(t.addButtons).not.toHaveBeenCalled();
  offerLinks(true);
  expect(t.item()).toMatchObject({
    id: 'ImageSliceSync',
    icon: 'link',
    label: 'Link the images',
    commands: { commandName: LINK_COMMAND },
  });
  expect(t.item().evaluate).toContain(LINK_EVALUATOR);
  expect(t.first()).toEqual({ id: 'Reset', commands: 'resetViewport' });
  expect(t.addButtons).toHaveBeenCalledTimes(1);
  // lit again as the link changes, not at every roll
  t.refreshToolbarState.mockClear();
  askLink('unlink');
  askLink('unlink');
  expect(t.refreshToolbarState.mock.calls).toEqual([[{ viewportId: 'T' }]]);
  stop();
  askLink('link');
  expect(t.refreshToolbarState).toHaveBeenCalledTimes(1);
});
