import { getEnabledElementByViewportId, metaData } from '@cornerstonejs/core';
import { utilities } from '@cornerstonejs/tools';
import ImageOverlayViewerTool from './ImageOverlayViewerTool';

// jest.mock calls are hoisted above the imports. Cornerstone's packages export
// ESM only, which this extension's Jest cannot resolve: their mocks are virtual.
jest.mock(
  '@cornerstonejs/core',
  () => ({
    VolumeViewport: class VolumeViewport {},
    getEnabledElementByViewportId: jest.fn(),
    metaData: { get: jest.fn(), addProvider: jest.fn() },
    utilities: { imageToWorldCoords: (imageId, [x, y]) => [x, y, 0] },
  }),
  { virtual: true }
);
jest.mock('@cornerstonejs/core/types', () => ({}), { virtual: true });
jest.mock(
  '@cornerstonejs/tools',
  () => ({
    AnnotationDisplayTool: class AnnotationDisplayTool {
      constructor(toolProps, defaultToolProps) {
        this.configuration = { ...defaultToolProps.configuration };
      }
    },
    drawing: { setAttributesIfNecessary: jest.fn(), setNewAttributesIfValid: jest.fn() },
    utilities: { triggerAnnotationRender: jest.fn() },
  }),
  { virtual: true }
);
jest.mock('@ohif/core/src/utils', () => ({ guid: () => 'overlay-1', b64toBlob: jest.fn() }));

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

const svgHelper = () => ({
  getSvgNode: jest.fn(),
  appendNode: jest.fn(),
  setNodeTouched: jest.fn(),
});

function setup(overlay) {
  metaData.get.mockReturnValue({ overlays: [overlay] });
  const tool = new ImageOverlayViewerTool();
  tool.getTargetId = () => 'imageId:image-1';
  tool._renderOverlayToDataUrl = () => 'data:image/png;base64,AA==';
  const viewport = { id: 'viewport-1', worldToCanvas: ([x, y]) => [x * 10, y * 10] };
  return { tool, enabledElement: { viewport } };
}

const newOverlay = () => ({ columns: 4, rows: 4, x: 1, y: 1, pixelData: [new ArrayBuffer(2)] });

describe('ImageOverlayViewerTool', () => {
  beforeEach(() => jest.clearAllMocks());

  it('draws an overlay already rendered within the pass, with that pass’s helper', () => {
    const { tool, enabledElement } = setup({ ...newOverlay(), _id: 'a', dataUrl: 'data:x' });
    const svg = svgHelper();

    expect(tool.renderAnnotation(enabledElement, svg)).toBe(true);
    expect(svg.appendNode).toHaveBeenCalledTimes(1);
  });

  it('renders a new overlay first, then asks each viewport to draw again by id', async () => {
    const { tool, enabledElement } = setup(newOverlay());
    const element = document.createElement('div');
    getEnabledElementByViewportId.mockReturnValue({ viewport: { element } });
    const getCachedStat = jest.spyOn(tool, '_getCachedStat');
    const firstPass = svgHelper();

    expect(tool.renderAnnotation(enabledElement, firstPass)).toBe(false);
    // Another viewport shows the same image while it renders: one render, both redraw.
    tool.renderAnnotation(
      { viewport: { ...enabledElement.viewport, id: 'viewport-2' } },
      svgHelper()
    );
    await flush();

    expect(getCachedStat).toHaveBeenCalledTimes(1);
    expect(getEnabledElementByViewportId.mock.calls.map(([id]) => id).sort()).toEqual([
      'viewport-1',
      'viewport-2',
    ]);
    expect(utilities.triggerAnnotationRender).toHaveBeenCalledWith(element);
    // The first pass's helper is never drawn with once its pass is over.
    expect(firstPass.appendNode).not.toHaveBeenCalled();

    const nextPass = svgHelper();
    expect(tool.renderAnnotation(enabledElement, nextPass)).toBe(true);
    expect(nextPass.appendNode).toHaveBeenCalledTimes(1);
  });

  it('does not retry an overlay that could not be rendered on every pass', async () => {
    const { tool, enabledElement } = setup(newOverlay());
    tool._renderOverlayToDataUrl = () => {
      throw new Error('no canvas');
    };
    const getCachedStat = jest.spyOn(tool, '_getCachedStat');
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    tool.renderAnnotation(enabledElement, svgHelper());
    await flush();
    tool.renderAnnotation(enabledElement, svgHelper());
    await flush();

    expect(getCachedStat).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'Image overlay could not be rendered',
      'image-1',
      expect.any(Error)
    );
    warn.mockRestore();
  });
});
