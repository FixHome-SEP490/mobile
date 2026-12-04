import { shrinkPhotoForUpload } from './shrink-photo';

const mockManipulate = jest.fn();
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: (...args: unknown[]) => mockManipulate(...args),
  SaveFormat: { JPEG: 'jpeg' },
}));

const blobOf = (size: number) => jest.fn(async () => ({ blob: async () => ({ size }) }));

describe('shrinkPhotoForUpload', () => {
  beforeEach(() => { mockManipulate.mockReset(); });

  it('resizes a large photo to 1600 px on its long side and returns the smaller JPEG', async () => {
    mockManipulate.mockResolvedValue({ uri: 'file:///small.jpg' });
    globalThis.fetch = blobOf(300_000) as unknown as typeof fetch;
    const out = await shrinkPhotoForUpload({ uri: 'file:///big.png', mimeType: 'image/png', fileSize: 6_000_000, width: 4000, height: 3000 });
    expect(mockManipulate).toHaveBeenCalledWith('file:///big.png', [{ resize: { width: 1600 } }], { compress: 0.8, format: 'jpeg' });
    expect(out).toEqual({ uri: 'file:///small.jpg', mimeType: 'image/jpeg', fileSize: 300_000 });
  });

  it('resizes by height for a portrait photo and does not resize a small one', async () => {
    mockManipulate.mockResolvedValue({ uri: 'file:///o.jpg' });
    globalThis.fetch = blobOf(100) as unknown as typeof fetch;
    await shrinkPhotoForUpload({ uri: 'a', mimeType: 'image/jpeg', fileSize: 9000, width: 3000, height: 4000 });
    expect(mockManipulate.mock.calls[0][1]).toEqual([{ resize: { height: 1600 } }]);
    await shrinkPhotoForUpload({ uri: 'b', mimeType: 'image/jpeg', fileSize: 9000, width: 800, height: 600 });
    expect(mockManipulate.mock.calls[1][1]).toEqual([]);
  });

  it('keeps the original when re-encoding fails or does not make the file smaller', async () => {
    mockManipulate.mockRejectedValueOnce(new Error('decode'));
    await expect(shrinkPhotoForUpload({ uri: 'x', mimeType: 'image/webp', fileSize: 500 })).resolves.toEqual({ uri: 'x', mimeType: 'image/webp', fileSize: 500 });
    mockManipulate.mockResolvedValueOnce({ uri: 'y' });
    globalThis.fetch = blobOf(900) as unknown as typeof fetch;
    await expect(shrinkPhotoForUpload({ uri: 'x', mimeType: 'image/png', fileSize: 500 })).resolves.toEqual({ uri: 'x', mimeType: 'image/png', fileSize: 500 });
  });
});
