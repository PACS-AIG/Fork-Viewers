/**
 * Rev 11 milestone 16 (F111, safe calipers): what the ruler says on an image is what the image's own
 * file says of its scale. The unit comes from Cornerstone's own rule, read from its files: an upgrade
 * that changes how a length is worked out has to fail here, and `sayWhereNoScale`
 * (platform/core/src/classes/MetadataProvider.ts) be looked at again.
 */
import { readFileSync } from 'fs';
import path from 'path';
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
