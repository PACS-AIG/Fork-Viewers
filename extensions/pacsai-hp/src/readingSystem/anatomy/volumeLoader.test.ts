/**
 * D-387: the 3D view's volume reads its images through cornerstone's loader directly, never
 * through the image-load pool's Prefetch queue, which the study and viewport prefetchers fill and
 * empty (a read queued there waited for ever on dev).
 */
import { VOLUME_PRIORITY, loadImageForVolume } from './volumeLoader';

const mockLoadAndCacheImage = jest.fn();
const mockAddRequest = jest.fn();
jest.mock(
  '@cornerstonejs/core',
  () => ({
    Enums: {
      RequestType: { Interaction: 'interaction', Thumbnail: 'thumbnail', Prefetch: 'prefetch' },
    },
    imageLoader: { loadAndCacheImage: (...args: unknown[]) => mockLoadAndCacheImage(...args) },
    imageLoadPoolManager: { addRequest: (...args: unknown[]) => mockAddRequest(...args) },
  }),
  { virtual: true }
);

const image = (over: Record<string, unknown> = {}) => ({
  rows: 2,
  columns: 3,
  slope: 2,
  intercept: -1024,
  color: false,
  getPixelData: () => Int16Array.from([1, 2, 3, 4, 5, 6]),
  ...over,
});

beforeEach(() => {
  mockLoadAndCacheImage.mockReset();
  mockAddRequest.mockReset();
});

describe("the 3D view's volume reads (D-387)", () => {
  it('asks the loader directly, as an interaction after the stack, never the Prefetch queue', async () => {
    mockLoadAndCacheImage.mockResolvedValue(image());
    const read = await loadImageForVolume('wadors:a', () => false);
    expect(mockLoadAndCacheImage).toHaveBeenCalledWith('wadors:a', {
      requestType: 'interaction',
      priority: VOLUME_PRIORITY,
    });
    expect(VOLUME_PRIORITY).toBeGreaterThan(5);
    expect(mockAddRequest).not.toHaveBeenCalled();
    expect(read).toMatchObject({ rows: 2, columns: 3, slope: 2, intercept: -1024 });
    expect(Array.from(read!.pixels)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('takes values cornerstone has rescaled already as HU', async () => {
    mockLoadAndCacheImage.mockResolvedValue(image({ preScale: { enabled: true, scaled: true } }));
    expect(await loadImageForVolume('wadors:b', () => false)).toMatchObject({
      slope: 1,
      intercept: 0,
    });
  });

  it('asks nothing once given up, and refuses a colour image', async () => {
    expect(await loadImageForVolume('wadors:c', () => true)).toBeNull();
    expect(mockLoadAndCacheImage).not.toHaveBeenCalled();
    mockLoadAndCacheImage.mockResolvedValue(image({ color: true }));
    await expect(loadImageForVolume('wadors:d', () => false)).rejects.toThrow('a colour image');
  });

  it('passes a failed read on', async () => {
    mockLoadAndCacheImage.mockRejectedValue(new Error('the archive answered 503'));
    await expect(loadImageForVolume('wadors:e', () => false)).rejects.toThrow('503');
  });
});
