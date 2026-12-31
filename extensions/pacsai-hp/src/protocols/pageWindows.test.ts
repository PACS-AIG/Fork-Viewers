/**
 * Rev 11 milestone 19, PR 3 (31 Dec 2026): a page of a layout comes up with its own windows, and a series keeps the one the
 * reader has it at from page to page: extension-cornerstone's part (its own tests are not among those that run with this
 * repository's), over OHIF's own store.
 */
import { useLutPresentationStore } from '../../../cornerstone/src/stores/useLutPresentationStore';
import { openingProperties } from '../../../cornerstone/src/utils/presentations/openingProperties';
import { takeWindowAlong } from '../../../cornerstone/src/utils/presentations/takeWindowAlong';

jest.mock(
  '@cornerstonejs/core',
  () => ({
    utilities: {
      windowLevel: {
        toLowHighRange: (width: number, centre: number) => ({
          lower: centre - width / 2,
          upper: centre + width / 2,
        }),
      },
    },
  }),
  { virtual: true }
);

const BRAIN = { windowWidth: 80, windowCenter: 40 };
const BONE = { windowWidth: 2000, windowCenter: 500 };
/** Of a pane that went before its images had come. */
const NO_IMAGE_YET = { interpolationType: 1, invert: false, isComputedVOI: true };

describe('the properties a stack opens with', () => {
  it('the layout\u2019s, where nothing is stored of it', () => {
    expect(openingProperties(undefined, { voi: BRAIN, voiInverted: true })).toEqual({
      voiRange: { lower: 0, upper: 80 },
      invert: true,
      colormap: undefined,
    });
    expect(openingProperties(undefined)).toEqual({ invert: undefined, colormap: undefined });
  });
  it('those stored of it: the reader\u2019s window, not the layout\u2019s', () => {
    const stored = { voiRange: { lower: 10, upper: 50 }, invert: true };
    expect(openingProperties(stored, { voi: BRAIN })).toEqual(stored);
  });
  it('the layout\u2019s window where the pane had gone before its images came', () => {
    expect(openingProperties(NO_IMAGE_YET, { voi: BONE })).toEqual({
      ...NO_IMAGE_YET,
      voiRange: { lower: -500, upper: 1500 },
    });
    // and the image's own where the layout has none
    expect(openingProperties(NO_IMAGE_YET)).toEqual(NO_IMAGE_YET);
  });
});

const place = (voi?: object, id?: string) => ({
  options: { ...(voi && { voi }), ...(id && { id }) },
});
const nameOf = (uid: string, at: object): string =>
  useLutPresentationStore.getState().getPresentationId('lutPresentationId', {
    viewport: { viewportOptions: {}, displaySetInstanceUIDs: [uid], displaySetOptions: [at] },
    viewports: new Map(),
    isUpdatingSameViewport: true,
  } as never) as string;
const stored = () => useLutPresentationStore.getState().lutPresentationStore;

beforeEach(() => useLutPresentationStore.getState().clearLutPresentationStore());

it('a series\u2019 window is kept by what it is: a lung page and a soft tissue page of it are two', () => {
  const [lung, soft] = [
    { windowWidth: 1500, windowCenter: -600 },
    { windowWidth: 400, windowCenter: 40 },
  ];
  expect(nameOf('S', place(lung))).not.toBe(nameOf('S', place(soft)));
  expect(nameOf('S', place(lung))).toBe(nameOf('S', place({ ...lung })));
  expect(nameOf('S', place(lung))).not.toBe(nameOf('T', place(lung)));
  // (a page that names its panes itself, and one with no options)
  expect(nameOf('S', place(lung, 'lung-pane'))).toMatch(/^lung-pane&/);
  expect(nameOf('S', {})).toMatch(/^default&/);
});

describe('the window a series is at goes along to its next place', () => {
  const pane = (at: object) => ({
    viewportId: 'v',
    displaySetInstanceUIDs: ['S'],
    viewportOptions: { presentationIds: { lutPresentationId: nameOf('S', at) } },
  });
  const keep = (at: object, properties: object | Map<string, object>) =>
    useLutPresentationStore
      .getState()
      .setLutPresentation(nameOf('S', at), { viewportType: 'stack', properties } as never);
  const [from, to] = [place(BRAIN), place(BONE, 'bone-pane')];

  it('over the window the layout has there, and over what was kept of it there', () => {
    keep(to, { voiRange: { lower: 1, upper: 2 } });
    keep(from, { voiRange: { lower: -3, upper: 57 }, invert: true });
    takeWindowAlong(pane(from), to);
    expect(stored()[nameOf('S', to)]).toEqual({
      viewportType: 'stack',
      properties: { voiRange: { lower: -3, upper: 57 }, invert: true, isComputedVOI: false },
    });
  });
  it('the image\u2019s own window as that, unless the layout would set another', () => {
    keep(place(), NO_IMAGE_YET);
    takeWindowAlong(pane(place()), {}, { lower: 5, upper: 6 });
    expect(stored()[nameOf('S', {})]?.properties).toEqual(NO_IMAGE_YET);
    takeWindowAlong(pane(place()), to, { lower: 5, upper: 6 });
    expect(stored()[nameOf('S', to)]?.properties).toEqual({
      ...NO_IMAGE_YET,
      voiRange: { lower: 5, upper: 6 },
      isComputedVOI: false,
    });
  });
  it('nothing is written where nothing was kept, nor of a reformat\u2019s volumes', () => {
    takeWindowAlong(pane(from), to);
    keep(from, new Map([['volume', {}]]));
    takeWindowAlong(pane(from), to);
    takeWindowAlong({ viewportId: 'v' }, to);
    expect(Object.keys(stored())).toEqual([nameOf('S', from)]);
  });
});
