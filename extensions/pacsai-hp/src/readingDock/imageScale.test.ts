/**
 * Rev 11 milestone 16 (F111, safe calipers): what the ruler says on an image is what the image's own
 * file says of its scale. The unit comes from Cornerstone's own rule, read from its files: an upgrade
 * that changes how a length is worked out has to fail here, and `sayScale`
 * (platform/core/src/classes/MetadataProvider.ts) be looked at again.
 */
import { readFileSync } from 'fs';
import path from 'path';
import { vec3 } from 'gl-matrix';
import metadataProvider from '@ohif/core/src/classes/MetadataProvider';
import { spacingOf } from './viewerPlace';

const LIBRARY = path.resolve(__dirname, '../../../../node_modules/@cornerstonejs');
const library = (file: string) => readFileSync(path.join(LIBRARY, file), 'utf8');
/** What one of its files defines (they are ES modules, which jest leaves as they are). */
const read = (file: string, name: string, given: Record<string, unknown> = {}) => {
  const source = library(file)
    .replace(/^(import .*|export default \w+;|export \{.*)$/gm, '')
    .replace(/^export (default )?/gm, '');
  // eslint-disable-next-line no-new-func
  return new Function(...Object.keys(given), `${source}\nreturn ${name};`)(...Object.values(given));
};
const CalibrationTypes = read('core/dist/esm/enums/CalibrationTypes.js', 'CalibrationTypes');
const isEqual = read('core/dist/esm/utilities/isEqual.js', 'isEqual');
const getCalibratedLengthUnitsAndScale = read(
  'tools/dist/esm/utilities/getCalibratedUnits.js',
  'getCalibratedLengthUnitsAndScale',
  { Enums: { CalibrationTypes }, utilities: { isEqual } }
);

const CR = '1.2.840.10008.5.1.4.1.1.1';
const DX = '1.2.840.10008.5.1.4.1.1.1.1';
const CT = '1.2.840.10008.5.1.4.1.1.2';
const US = '1.2.840.10008.5.1.4.1.1.6.1';
const SCREEN = '1.2.840.10008.5.1.4.1.1.7';
type Pixel = [number, number];
type Instance = Record<string, unknown>;
/** An ultrasound's scan area: its corners, and its cm per pixel across and down. */
const area = (x0: number, y0: number, x1: number, y1: number, across: number, down = across) => ({
  RegionDataType: 1,
  RegionLocationMinX0: x0,
  RegionLocationMinY0: y0,
  RegionLocationMaxX1: x1,
  RegionLocationMaxY1: y1,
  PhysicalUnitsXDirection: 3,
  PhysicalUnitsYDirection: 3,
  PhysicalDeltaX: across,
  PhysicalDeltaY: down,
});

/** What a line between two pixels reads, worked out as the ruler does (the test below holds it to it). */
function reads(
  instance: Instance,
  from: Pixel = [100, 100],
  to: Pixel = [160, 100],
  calibratedByReader = {}
) {
  const plane = metadataProvider.getTagFromInstance('imagePlaneModule', instance);
  const calibration = metadataProvider.getTagFromInstance('calibrationModule', instance);
  const laidOut = Math.hypot(
    (to[0] - from[0]) * (plane.columnPixelSpacing || 1),
    (to[1] - from[1]) * (plane.rowPixelSpacing || 1)
  );
  // hasPixelSpacing: what Cornerstone 2.17 believes of every image, once it has filled in the 1
  const { scale, unit } = getCalibratedLengthUnitsAndScale(
    { hasPixelSpacing: true, calibration: { ...calibration, ...calibratedByReader } },
    [from, to]
  );
  return `${Number((laidOut / scale).toFixed(3))} ${unit}`;
}

describe('the ruler, where an image has no scale', () => {
  it.each([
    ['a radiograph whose file gives none', { SOPClassUID: CR }],
    ['an empty spacing', { SOPClassUID: CR, PixelSpacing: [] }],
    ['a spacing of 0', { SOPClassUID: DX, PixelSpacing: [0, 0] }],
    ['a CT screen', { SOPClassUID: SCREEN, Modality: 'CT' }],
    ['an ultrasound with no scan area', { SOPClassUID: US }],
    [
      'an ultrasound whose list of areas is empty',
      { SOPClassUID: US, SequenceOfUltrasoundRegions: [] },
    ],
  ])('counts pixels: %s', (_what, instance: Instance) => {
    expect(reads(instance)).toBe('60 px');
    expect(spacingOf(instance)).toBe('none');
  });

  it('counts pixels in an ultrasound wherever the line is not inside one scan area', () => {
    const two = {
      SOPClassUID: US,
      SequenceOfUltrasoundRegions: [area(0, 0, 119, 255, 0.02), area(136, 0, 255, 255, 0.04)],
    };
    expect(reads(two, [20, 60], [70, 60])).toBe('1 cm US Region');
    expect(reads(two, [150, 60], [200, 60])).toBe('2 cm US Region');
    expect(reads(two, [90, 100], [170, 100])).toBe('80 px'); // from one into the other
    expect(reads(two, [122, 80], [132, 80])).toBe('10 px'); // between them
    expect(reads(two, [-4, 60], [16, 60])).toBe('20 px'); // from outside the image
  });

  it('takes the reader’s own calibration of such an image over it', () => {
    const byReader = { type: 'User', scale: 2 };
    expect(reads({ SOPClassUID: CR }, [100, 100], [160, 100], byReader)).toBe('30 mm User');
  });

  it('uses the library’s own word for it', () => {
    const { type } = metadataProvider.getTagFromInstance('calibrationModule', { SOPClassUID: CR });
    expect(type).toBe(CalibrationTypes.UNCALIBRATED);
  });
});

describe('the ruler, in the scan area of an ultrasound that has a spacing of its own', () => {
  const us = (spacing: unknown, across: number, down = across) => ({
    SOPClassUID: US,
    PixelSpacing: spacing,
    SequenceOfUltrasoundRegions: [area(0, 0, 255, 255, across, down)],
  });

  it.each([
    ['the same scale twice', us([0.2, 0.2], 0.02), '1.2 cm US Region'],
    ['as text', us(['0.2', '0.2'], 0.02), '1.2 cm US Region'],
    ['a spacing of 1 that means nothing', us([1, 1], 0.02), '1.2 cm US Region'],
    ['two scales that differ: the scan area’s', us([0.5, 0.5], 0.02), '1.2 cm US Region'],
    ['a fine one', us([0.05, 0.05], 0.005), '0.3 cm US Region'],
  ])('reads the scan area’s cm: %s', (_what, instance: Instance, says) => {
    expect(reads(instance)).toBe(says);
  });

  it('reads it where a pixel is wider than it is high', () => {
    const wide = us([0.1, 0.2], 0.02, 0.01); // rows 0.1 mm apart, columns 0.2 mm
    expect(reads(wide, [100, 100], [150, 100])).toBe('1 cm US Region');
    expect(reads(wide, [100, 100], [100, 200])).toBe('1 cm US Region');
    expect(reads(wide, [100, 100], [130, 180])).toBe('1 cm US Region'); // 0.6 across, 0.8 down
  });

  it('leaves an area that does not measure cm as its file has it', () => {
    // a Doppler trace: seconds across, cm/s down; the Ultrasound Directional tool counts its pixels
    const trace = {
      ...area(0, 0, 255, 255, 0.004, 0.5),
      PhysicalUnitsXDirection: 4,
      PhysicalUnitsYDirection: 7,
    };
    const { sequenceOfUltrasoundRegions } = metadataProvider.getTagFromInstance(
      'calibrationModule',
      { SOPClassUID: US, PixelSpacing: [0.2, 0.2], SequenceOfUltrasoundRegions: [trace] }
    );
    expect(sequenceOfUltrasoundRegions).toMatchObject([
      { physicalDeltaX: 0.004, physicalDeltaY: 0.5 },
    ]);
  });

  it('leaves the image’s own record of it alone, however often it is asked', () => {
    const instance = us([0.2, 0.2], 0.02);
    reads(instance);
    expect(reads(instance)).toBe('1.2 cm US Region');
    expect(instance).toEqual(us([0.2, 0.2], 0.02));
  });
});

describe('the ruler, where an image has a scale: as before', () => {
  it.each([
    ['a CT', { SOPClassUID: CT, PixelSpacing: [0.8, 0.8] }, '48 mm'],
    ['a CT, its spacing as text', { SOPClassUID: CT, PixelSpacing: ['0.8', '0.8'] }, '48 mm'],
    ['the detector’s', { SOPClassUID: DX, ImagerPixelSpacing: [0.15, 0.15] }, '9 mm'],
    [
      'calibrated by its maker',
      { SOPClassUID: DX, ImagerPixelSpacing: [0.15, 0.15], PixelSpacing: [0.14, 0.14] },
      '8.4 mm',
    ],
    [
      'an ultrasound’s own, around its scan area',
      {
        SOPClassUID: US,
        PixelSpacing: [0.2, 0.2],
        SequenceOfUltrasoundRegions: [area(0, 0, 255, 90, 0.02)],
      },
      '12 mm',
    ],
  ])('%s', (_what, instance: Instance, says) => {
    expect(reads(instance)).toBe(says);
  });

  it('says nothing of a scale the image has', () => {
    const module = metadataProvider.getTagFromInstance('calibrationModule', {
      SOPClassUID: CT,
      PixelSpacing: [0.8, 0.8],
    });
    expect(module).toEqual({ sequenceOfUltrasoundRegions: undefined });
  });
});

it('is worked out here as the library works it out', () => {
  expect(library('tools/dist/esm/tools/annotation/LengthTool.js')).toContain(
    'const length = this._calculateLength(worldPos1, worldPos2) / scale;'
  );
  expect(library('core/dist/esm/RenderingEngine/StackViewport.js')).toContain(
    'this.hasPixelSpacing = scale > 0 || imagePlaneModule.rowPixelSpacing > 0;'
  );
});

/**
 * The freehand outline: the length of its line (extensions/cornerstone/src/tools/PlanarFreehandROITool.ts),
 * read off its label. The library's own tool is under ours, without what draws, listens and reads pixels.
 */
describe('the freehand outline', () => {
  type Point = [number, number, number];
  type Contour = { polyline: Point[]; closed: boolean };
  type Shape = Instance & { data: Instance & { contour: Contour } };
  const pane = { outlines: [] as Shape[], image: {}, viewport: {}, label: [] as string[] };
  const nothing = () => undefined;
  const helper = (path: string, given = {}) =>
    read(`tools/dist/esm/utilities/${path}.js`, path.split('/').pop(), given);
  const coreHelper = (name: string) => read(`core/dist/esm/utilities/${name}.js`, name);

  const LibraryOutline = read(
    'tools/dist/esm/tools/annotation/PlanarFreehandROITool.js',
    'PlanarFreehandROITool',
    {
      ContourSegmentationBaseTool: read(
        'tools/dist/esm/tools/base/ContourBaseTool.js',
        'ContourBaseTool',
        {
          AnnotationTool: class {
            configuration: unknown;
            constructor(_toolProps: unknown, { configuration }: { configuration: unknown }) {
              this.configuration = configuration;
            }
            getToolName = nothing;
            getTargetId = () => 'image';
            getTargetImageData = () => pane.image;
            getAnnotationStyle() {
              return { visibility: true };
            }
            getLinkedTextBoxStyle = () => ({ visibility: true });
            isSuvScaled = nothing;
          },
          getAnnotations: () => pane.outlines,
        }
      ),
      getEnabledElement: () => ({ viewport: pane.viewport }),
      filterAnnotationsForDisplay: (_viewport: unknown, outlines: Shape[]) => outlines,
      VolumeViewport: class {},
      CONSTANTS: { EPSILON: 1e-3 },
      KeyboardBindings: {},
      ChangeTypes: {},
      BasicStatsCalculator: { getStatistics: () => ({}) },
      getPixelValueUnits: nothing,
      isViewportPreScaled: nothing,
      triggerAnnotationModified: nothing,
      throttle: (work: unknown) => work,
      registerDrawLoop: nothing,
      registerEditLoopCommon: nothing,
      registerClosedContourEditLoop: nothing,
      registerOpenContourEditLoop: nothing,
      registerOpenContourEndEditLoop: nothing,
      registerRenderMethods: (tool: Record<string, unknown>) => {
        tool.renderContour = nothing;
        tool.renderClosedContourBeingEdited = nothing;
      },
      getTextBoxCoordsCanvas: () => [0, 0],
      drawLinkedTextBox: (_svg: unknown, _uid: string, _box: string, lines: string[]) => {
        pane.label = lines;
        return { x: 0, y: 0, width: 0, height: 0 };
      },
      vec3,
      math: { polyline: { getAABB: helper('math/polyline/getAABB') } },
      polyline: { getArea: helper('math/polyline/getArea') },
      calculatePerimeter: helper('contours/calculatePerimeter'),
      closed: false, // it means the outline's, and gets the browser window's
      getCalibratedLengthUnitsAndScale,
      csUtils: {
        roundNumber: coreHelper('roundNumber'),
        transformWorldToIndex: coreHelper('transformWorldToIndex'),
      },
    }
  );
  const distanceToPointSquaredInfo = helper('math/line/distanceToPointSquaredInfo', {
    distanceToPointSquared: helper('math/point/distanceToPointSquared'),
  });
  const decimate = helper('math/polyline/decimate', {
    mathLine: {
      distanceToPointSquared: helper('math/line/distanceToPointSquared', {
        distanceToPointSquaredInfo,
      }),
    },
  });
  const library = {
    PlanarFreehandROITool: LibraryOutline,
    utilities: { math: { polyline: { decimate } } },
  };
  jest.doMock('@cornerstonejs/tools', () => library, { virtual: true });
  const { default: Outline } = jest.requireActual(
    '../../../cornerstone/src/tools/PlanarFreehandROITool'
  );

  const imageOf = (calibration = {}) => ({
    hasPixelSpacing: true,
    calibration,
    metadata: { Modality: 'CT' },
    imageData: {
      worldToIndex: (point: Point) => point.map(mm => mm / 0.8),
      indexToWorld: (index: Point) => index.map(i => i * 0.8),
    },
  });
  /** A screen that shows the image this large, looking at two of the patient's three directions. */
  const screen = (zoom: number, [across, down] = [0, 1]) => ({
    getRenderingEngine: () => ({}),
    getImageData: () => ({ voxelManager: { forEach: nothing } }),
    worldToCanvas: (point: Point) => [point[across] * zoom + 7, point[down] * zoom + 9],
    canvasToWorld: ([x, y]: Pixel) => {
      const point = [0, 0, 0];
      point[across] = (x - 7) / zoom;
      point[down] = (y - 9) / zoom;
      return point;
    },
  });
  const SQUARE: Point[] = [
    [0, 0, 0],
    [48, 0, 0],
    [48, 48, 0],
    [0, 48, 0],
  ];
  const outline = (closed = true, polyline = SQUARE): Shape => ({
    annotationUID: 'outline',
    metadata: {},
    data: {
      contour: { polyline: [...polyline], closed },
      handles: { textBox: {} },
      cachedStats: {},
    },
  });
  const says = (shape: Shape, { on = screen(2), image = imageOf(), tool = new Outline() } = {}) => {
    Object.assign(pane, { outlines: [shape], image, viewport: on, label: [] });
    tool.renderAnnotation({ viewport: on }, {});
    return pane.label;
  };

  it.each([0.5, 1, 3.7])('has its perimeter from the image, shown %s times as large', zoom => {
    expect(says(outline(), { on: screen(zoom) })).toEqual(['Area: 2304 mm²', 'Perimeter: 192 mm']);
  });

  it('has its length and its unit where it was left open, and keeps them at any zoom', () => {
    const open = outline(false);
    const tool = new Outline();
    expect(says(open, { tool, on: screen(1) })).toEqual(['144 mm']);
    expect(says(open, { tool, on: screen(3.7) })).toEqual(['144 mm']);
  });

  it.each([
    ['the reader’s calibration', { type: 'User', scale: 2 }, '96.0 mm User', '72.0 mm User'],
    ['none', { type: CalibrationTypes.UNCALIBRATED }, '192 px', '144 px'],
    [
      'an ultrasound’s scan area',
      metadataProvider.getTagFromInstance('calibrationModule', {
        SOPClassUID: US,
        SequenceOfUltrasoundRegions: [area(0, 0, 255, 255, 0.02)],
      }),
      '3.84 cm US Region',
      '2.88 cm US Region',
    ],
  ])('is in the image’s own scale: %s', (_what, calibration, closed, open) => {
    const image = imageOf(calibration);
    expect(says(outline(), { image })).toContain(`Perimeter: ${closed}`);
    expect(says(outline(false), { image })).toEqual([open]);
  });

  it('is measured along the patient on a reformatted view', () => {
    const upright = SQUARE.map(([x, y]) => [5, x, y] as Point);
    const on = screen(2, [1, 2]);
    expect(says(outline(true, upright), { on })).toContain('Perimeter: 192 mm');
    expect(says(outline(false, upright), { on })).toEqual(['144 mm']);
  });

  /** A line as the mouse draws it on this screen: in whole pixels, so many of them at a time. */
  const drawn = (at: (part: number) => Pixel, pixels: number, on = screen(1.4)): Point[] => {
    const steps = Math.round(pixels);
    const line = Array.from({ length: steps + 1 }, (_, i) => {
      const [x, y] = on.worldToCanvas([...at(i / steps), 0] as Point);
      return on.canvasToWorld([Math.floor(x), Math.floor(y)]) as Point;
    });
    return line.filter((point, i) => i === 0 || vec3.distance(point, line[i - 1]) > 0);
  };
  const mm = (label: string[]) => parseFloat(label.pop().replace('Perimeter: ', ''));

  it.each([
    ['a pixel at a time', 1],
    ['two', 2],
    ['less than one', 0.4],
    ['six', 6],
  ])('is not longer for being drawn slowly: %s', (_what, step) => {
    const on = screen(1.4);
    const aslant = drawn(part => [60 * part, 45 * part], (75 * 1.4) / step);
    const round = (part: number): Pixel => {
      const angle = 2 * Math.PI * part;
      return [24 * Math.cos(angle), 24 * Math.sin(angle)];
    };
    const circle = drawn(round, (150.8 * 1.4) / step).slice(0, -1);
    expect(Math.abs(mm(says(outline(false, aslant), { on })) - 75)).toBeLessThan(1.5);
    expect(Math.abs(mm(says(outline(true, circle), { on })) - 150.8)).toBeLessThan(2);
  });

  it('keeps the length it was drawn with, whatever the zoom after', () => {
    const aslant = outline(
      false,
      drawn(part => [60 * part, 45 * part], 75 * 1.4)
    );
    const tool = new Outline();
    const [first] = says(aslant, { tool, on: screen(1.4) });
    expect(says(aslant, { tool, on: screen(9) })).toEqual([first]);
    expect(says(aslant, { tool, on: screen(0.2) })).toEqual([first]);
  });

  it('needs ours: the library measures the screen, not the last side, and knows no unit', () => {
    const tool = new LibraryOutline();
    expect(says(outline(), { tool, on: screen(2) })).toContain('Perimeter: 288 mm');
    expect(says(outline(false), { tool, on: screen(2) })).toEqual(['288 undefined']);
  });

  it('has its new shape’s numbers after an edit: the library alone can keep the old ones', () => {
    const labels = (tool: Instance & InstanceType<typeof Outline>) => {
      const shape = outline();
      const drawn = says(shape, { tool });
      Object.assign(tool, { isEditingClosed: true, commonData: { annotation: shape } });
      const begun = says(shape, { tool });
      // the reader's line crosses the outline again, which changes it; they let go right after
      shape.data.contour.polyline = SQUARE.map(([x, y, z]) => [x * 1.5, y, z]);
      shape.invalidated = true;
      const changed = says(shape, { tool });
      Object.assign(tool, { isEditingClosed: false, commonData: undefined });
      return { drawn, begun, changed, done: says(shape, { tool }) };
    };
    const was = ['Area: 2304 mm²', 'Perimeter: 192 mm'];
    const is = ['Area: 3456 mm²', 'Perimeter: 240 mm'];
    expect(labels(new Outline())).toEqual({ drawn: was, begun: was, changed: [], done: is });
    expect(labels(new LibraryOutline()).done).toContain('Area: 2304 mm²');
  });

  it('is ours in the viewer', () => {
    const addTool = jest.fn();
    const style = { getDefaultToolStyles: () => ({}), setDefaultToolStyles: nothing };
    const tools: Instance = {
      PlanarFreehandROITool: LibraryOutline,
      annotation: { config: { style } },
      init: nothing,
      addTool,
    };
    const every = { get: (_tools: Instance, name: string) => tools[name] ?? { toolName: name } };
    jest.resetModules();
    jest.doMock('@cornerstonejs/tools', () => new Proxy(tools, every), { virtual: true });
    for (const name of ['CalibrationLineTool', 'ImageOverlayViewerTool']) {
      jest.doMock(`../../../cornerstone/src/tools/${name}`, () => ({ toolName: name }));
    }
    jest.requireActual('../../../cornerstone/src/initCornerstoneTools').default();
    const outlines = addTool.mock.calls
      .map(([tool]) => tool)
      .filter(({ toolName }) => toolName === LibraryOutline.toolName);
    expect(outlines).toHaveLength(1);
    expect(Object.getPrototypeOf(outlines[0])).toBe(LibraryOutline);
  });
});
