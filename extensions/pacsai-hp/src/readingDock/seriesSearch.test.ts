/**
 * Rev 11 milestone 19, PR 3: which series a reader's words are of. Every series here is made up.
 */
jest.mock('@ohif/core', () => ({ classes: {} }));

// eslint-disable-next-line import/first
import {
  createSeriesSearch,
  findSeries,
  LONG_LIST,
  offerSeriesSearch,
  seenAs,
} from './seriesSearch';

const series = (seriesNumber: number, description: string, modality = 'CT') => ({
  displaySetInstanceUID: `ds-${seriesNumber}`,
  seriesNumber,
  description,
  modality,
});
const LIST = [
  series(1, 'TOPOGRAM'),
  series(2, 'AX_T2-FLAIR 3.0', 'MR'),
  series(3, 'PELVIS SAGT2', 'MR'),
  series(12, 'THORAX SURVEY'),
  series(13, 'Rücken cor 1.25', 'MR'),
  series(21, 'Dose report', 'SR'),
];
const SEEN: Record<string, string> = {
  'ds-1': 'coronal soft 1mm',
  'ds-12': 'axial lung 5mm 5.0mm',
};
const found = (words: string) =>
  findSeries(words, LIST, uid => SEEN[uid] ?? '').map(it => it.seriesNumber);

it.each([
  ['t2', [2, 3]],
  ['T2 flair', [2]],
  ['flair t2', [2]],
  ['t2-flair', [2]],
  // a short word begins one: what is axial, and not what has "ax" in it
  ['ax', [2, 12]],
  ['orax', [12]],
  // as the panes say of it, where its description does not
  ['coronal', [1]],
  ['cor', [1, 13]],
  ['lung', [12]],
  ['5mm', [12]],
  ['5 mm', [12]],
  ['axial 5  mm', [12]],
  ['5 cor', []],
  ['5.0mm axial', [12]],
  // a number: the series', from its first figure, or one its description has
  ['1', [1, 12, 13]],
  ['12', [12]],
  ['s:12', [12]],
  ['S: 2', [2, 21]],
  ['3.0', [2]],
  ['1.25', [13]],
  ['sr', [21]],
  ['rücken', [13]],
  // (a letter of its own, no gap between words)
  ['ü', []],
  ['zebra', []],
  ['t2 zebra', []],
])('“%s”', (words, numbers) => {
  expect(found(words)).toEqual(numbers);
});

it('no words are of every series', () => {
  for (const words of ['', '  ', ' - / ']) {
    expect(found(words)).toHaveLength(LIST.length);
  }
});

it('says of a series what its pane does: the plane, a CT\u2019s kernel, the thickness', () => {
  const ct = {
    displaySetInstanceUID: 'a',
    StudyInstanceUID: 'S',
    Modality: 'CT',
    SeriesDescription: 'CHEST TRA',
    SliceThickness: 1.25,
    instances: [{ ConvolutionKernel: 'B70f', SeriesDescription: 'CHEST TRA', Modality: 'CT' }],
  };
  expect(seenAs(ct, [ct]).split(' ')).toEqual(['axial', expect.any(String), '1.25mm', '1.3mm']);
  expect(seenAs({ ...ct, Modality: 'MR' }, [ct])).toBe('axial 1.25mm 1.3mm');
  // the all-in-one is of several; and one the viewer no longer holds
  expect(seenAs({ ...ct, isAllInOne: true }, [ct])).toBe('');
  expect(seenAs(undefined, [ct])).toBe('');
});

it('the rail\u2019s search: offered by the report\u2019s app, for a long list, over what the viewer holds', () => {
  const focusReport = jest.fn();
  const search = createSeriesSearch(
    () => [
      { displaySetInstanceUID: 'ds-1', Modality: 'MR', SeriesDescription: 'SAG', instances: [] },
    ],
    focusReport
  );
  const told = jest.fn();
  const stop = search.subscribe(told);
  expect(search.isOffered()).toBe(false);
  offerSeriesSearch(true);
  offerSeriesSearch(true);
  expect([search.isOffered(), told.mock.calls.length]).toEqual([true, 1]);
  stop();
  offerSeriesSearch(false);
  expect(told).toHaveBeenCalledTimes(1);
  expect([LONG_LIST - 1, LONG_LIST].map(search.isFor)).toEqual([false, true]);
  expect(search.find('sagittal', LIST).map(it => it.seriesNumber)).toEqual([1]);
});

it('gives the focus back: into the report by its own way, else to what had it', () => {
  const focusReport = jest.fn();
  const { giveBack } = createSeriesSearch(() => [], focusReport);
  document.body.innerHTML =
    '<div class="tiptap ProseMirror" tabindex="0" id="text"></div><input id="other" />';
  giveBack(document.getElementById('text') as HTMLElement);
  expect(focusReport).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(document.body);
  giveBack(document.getElementById('other') as HTMLElement);
  expect(document.activeElement?.id).toBe('other');
  expect(focusReport).toHaveBeenCalledTimes(1);
});
