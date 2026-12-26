import { captureCameraPhoto, confirmCameraPermission } from './camera-capture';
import * as ImagePicker from 'expo-image-picker';

jest.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
}));
const mockManipulate = jest.fn();
jest.mock('expo-image-manipulator', () => ({
  manipulateAsync: (...args: unknown[]) => mockManipulate(...args),
  SaveFormat: { JPEG: 'jpeg' },
}));

const requestPermission = ImagePicker.requestCameraPermissionsAsync as jest.Mock;
const launchCamera = ImagePicker.launchCameraAsync as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  // By default the image cannot be re-encoded: the original rules apply.
  mockManipulate.mockReset().mockRejectedValue(new Error('no manipulator'));
});

it.each([
  ['over 10 MB', { uri: 'file:///cache/big.jpg', mimeType: 'image/jpeg', fileSize: 14 * 1024 * 1024, width: 4000, height: 3000 }],
  ['without a reported size', { uri: 'file:///cache/big.jpg', mimeType: 'image/jpeg', fileSize: undefined, width: 4000, height: 3000 }],
])('#410 downscales a photo %s instead of refusing it', async (_label, picked) => {
  requestPermission.mockResolvedValueOnce({ granted: true });
  launchCamera.mockResolvedValueOnce({ canceled: false, assets: [picked] });
  mockManipulate.mockResolvedValue({ uri: 'file:///cache/small.jpg' });
  globalThis.fetch = jest.fn(async () => ({ blob: async () => ({ size: 380_000 }) })) as unknown as typeof fetch;
  const result = await captureCameraPhoto();
  expect(mockManipulate).toHaveBeenCalledWith('file:///cache/big.jpg', [{ resize: { width: 1600 } }], { compress: 0.8, format: 'jpeg' });
  expect(result).toEqual({
    ok: true,
    asset: { source: 'camera', uri: 'file:///cache/small.jpg', name: 'small.jpg', type: 'image/jpeg', sizeBytes: 380_000 },
  });
});


it('permission denial never opens the camera', async () => {
  requestPermission.mockResolvedValueOnce({ granted: false });
  const result = await captureCameraPhoto();
  expect(result).toMatchObject({ ok: false, reason: 'permission' });
  expect(launchCamera).not.toHaveBeenCalled();
});

it('cancelled capture reports cancellation without an asset', async () => {
  requestPermission.mockResolvedValueOnce({ granted: true });
  launchCamera.mockResolvedValueOnce({ canceled: true });
  const result = await captureCameraPhoto();
  expect(result).toMatchObject({ ok: false, reason: 'cancelled' });
});

it('maps a real camera asset with actual size and type, camera source only', async () => {
  requestPermission.mockResolvedValueOnce({ granted: true });
  launchCamera.mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: 'file:///cache/photo.jpg', mimeType: 'image/jpeg', fileSize: 412345 }],
  });
  const result = await captureCameraPhoto();
  expect(result).toEqual({
    ok: true,
    asset: { source: 'camera', uri: 'file:///cache/photo.jpg', name: 'photo.jpg', type: 'image/jpeg', sizeBytes: 412345 },
  });
  expect(launchCamera).toHaveBeenCalledWith({ mediaTypes: ['images'], quality: 0.8 });
});

it.each([
  ['missing size', { uri: 'file:///cache/photo.jpg', mimeType: 'image/jpeg', fileSize: undefined }],
  ['zero size', { uri: 'file:///cache/photo.jpg', mimeType: 'image/jpeg', fileSize: 0 }],
  ['oversize', { uri: 'file:///cache/photo.jpg', mimeType: 'image/jpeg', fileSize: 11 * 1024 * 1024 }],
  ['unsupported type', { uri: 'file:///cache/photo.heic', mimeType: 'image/heic', fileSize: 100 }],
  ['explicit unsupported MIME with jpg uri', { uri: 'file:///cache/photo.jpg', mimeType: 'image/gif', fileSize: 100 }],
])('rejects %s without a fake fallback', async (_label, picked) => {
  requestPermission.mockResolvedValueOnce({ granted: true });
  launchCamera.mockResolvedValueOnce({ canceled: false, assets: [picked] });
  const result = await captureCameraPhoto();
  expect(result).toMatchObject({ ok: false, reason: 'invalid' });
});

it('re-checks camera permission before upload and fails closed on error', async () => {
  requestPermission.mockResolvedValueOnce({ granted: true });
  expect(await confirmCameraPermission()).toBe(true);
  requestPermission.mockRejectedValueOnce(new Error('os'));
  expect(await confirmCameraPermission()).toBe(false);
});

describe('S7/T8 camera refused for good', () => {
  const RN = jest.requireActual('react-native') as typeof import('react-native');
  it('offers "Mở Cài đặt" only when the phone will not ask again, and never opens the camera', async () => {
    const alert = jest.spyOn(RN.Alert, 'alert').mockImplementation(() => undefined);
    const openSettings = jest.spyOn(RN.Linking, 'openSettings').mockResolvedValue(undefined as never);
    requestPermission.mockResolvedValueOnce({ granted: false, canAskAgain: false });
    const result = await captureCameraPhoto();
    expect(result).toMatchObject({ ok: false, reason: 'permission', message: expect.stringContaining('Cài đặt') });
    expect(launchCamera).not.toHaveBeenCalled();
    const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    expect(buttons.map(b => b.text)).toEqual(['Để sau', 'Mở Cài đặt']);
    buttons[1].onPress?.(); expect(openSettings).toHaveBeenCalled();
    alert.mockClear();
    requestPermission.mockResolvedValueOnce({ granted: false, canAskAgain: true });
    const again = await captureCameraPhoto();
    expect(again).toMatchObject({ ok: false, reason: 'permission', message: expect.stringContaining('Cho phép') });
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore(); openSettings.mockRestore();
  });
  it('a failing permission request is a plain refusal, not a crash', async () => {
    requestPermission.mockRejectedValueOnce(new Error('native'));
    await expect(captureCameraPhoto()).resolves.toMatchObject({ ok: false, reason: 'permission' });
  });
});
