import * as Location from 'expo-location';
import { getQuickPosition, LocationUnavailableError, QUICK_FIX_TIMEOUT_MS } from './quick-position';

jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  getLastKnownPositionAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  hasServicesEnabledAsync: jest.fn(),
}));

const loc = jest.mocked(Location);
const at = (latitude: number, longitude: number) => ({ coords: { latitude, longitude } }) as never;

beforeEach(() => {
  jest.useRealTimers();
  jest.resetAllMocks();
  loc.hasServicesEnabledAsync.mockResolvedValue(true);
  loc.getLastKnownPositionAsync.mockResolvedValue(null as never);
});

test('a fresh phone fix answers at once without waiting for GPS', async () => {
  loc.getLastKnownPositionAsync.mockResolvedValueOnce(at(10.77, 106.7));
  await expect(getQuickPosition()).resolves.toEqual({ latitude: 10.77, longitude: 106.7 });
  expect(loc.getCurrentPositionAsync).not.toHaveBeenCalled();
  expect(loc.getLastKnownPositionAsync).toHaveBeenCalledWith({ maxAge: 60_000, requiredAccuracy: 200 });
});

test('without a fresh fix it uses a new GPS fix', async () => {
  loc.getCurrentPositionAsync.mockResolvedValue(at(10.8, 106.6));
  await expect(getQuickPosition()).resolves.toEqual({ latitude: 10.8, longitude: 106.6 });
});

test('UAT 29/12: with no GPS fix it gives up after the short timeout instead of waiting 30 s', async () => {
  jest.useFakeTimers();
  loc.getCurrentPositionAsync.mockReturnValue(new Promise(() => undefined) as never);
  const result = getQuickPosition();
  const settled = jest.fn();
  result.then(settled, settled);
  await jest.advanceTimersByTimeAsync(QUICK_FIX_TIMEOUT_MS - 100);
  expect(settled).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(200);
  await expect(result).rejects.toBeInstanceOf(LocationUnavailableError);
  expect(QUICK_FIX_TIMEOUT_MS).toBeLessThanOrEqual(10_000);
});

test('when the new fix times out, a fix from the last 10 minutes still pins', async () => {
  jest.useFakeTimers();
  loc.getCurrentPositionAsync.mockReturnValue(new Promise(() => undefined) as never);
  loc.getLastKnownPositionAsync.mockResolvedValueOnce(null as never).mockResolvedValueOnce(at(10.7, 106.65));
  const result = getQuickPosition();
  await jest.advanceTimersByTimeAsync(QUICK_FIX_TIMEOUT_MS + 10);
  await expect(result).resolves.toEqual({ latitude: 10.7, longitude: 106.65 });
  expect(loc.getLastKnownPositionAsync).toHaveBeenLastCalledWith({ maxAge: 600_000 });
});

test('location turned off fails at once without asking for a fix', async () => {
  loc.hasServicesEnabledAsync.mockResolvedValue(false);
  await expect(getQuickPosition()).rejects.toBeInstanceOf(LocationUnavailableError);
  expect(loc.getCurrentPositionAsync).not.toHaveBeenCalled();
});

test('a GPS error falls back and then reports unavailable', async () => {
  loc.getCurrentPositionAsync.mockRejectedValue(new Error('boom'));
  await expect(getQuickPosition()).rejects.toBeInstanceOf(LocationUnavailableError);
});
