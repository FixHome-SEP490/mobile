import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Alert } from 'react-native';
import { ordersApi } from '../../../api/orders.api';
import { useAuthStore } from '../../../store/auth.store';
import { ORDER_LOCATION_TASK, startOrderBackgroundTracking, stopOrderBackgroundTracking } from './background-location-task';

jest.mock('@react-native-async-storage/async-storage', () => {
  const data = new Map<string, string>();
  return { __esModule: true, default: {
    getItem: jest.fn(async (k: string) => data.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => { data.set(k, v); }),
    removeItem: jest.fn(async (k: string) => { data.delete(k); }),
    clear: jest.fn(async () => data.clear()),
  } };
});
jest.mock('expo-task-manager', () => ({ defineTask: jest.fn() }));
jest.mock('expo-location', () => ({
  Accuracy: { High: 4 },
  hasStartedLocationUpdatesAsync: jest.fn(),
  getBackgroundPermissionsAsync: jest.fn(),
  requestBackgroundPermissionsAsync: jest.fn(),
  startLocationUpdatesAsync: jest.fn(),
  stopLocationUpdatesAsync: jest.fn(),
}));
jest.mock('../../../api/orders.api', () => ({ ordersApi: { updateOrderLocation: jest.fn() } }));

const loc = Location as jest.Mocked<typeof Location>;
const update = ordersApi.updateOrderLocation as jest.Mock;
// The task body is registered when the module loads, before any test runs.
const registration = (TaskManager.defineTask as jest.Mock).mock.calls[0];
const taskBody = registration[1] as (arg: { data?: unknown; error?: unknown }) => Promise<void>;
const fix = { locations: [{ coords: { latitude: 10.78, longitude: 106.69, accuracy: 12 } }] };
const signIn = (role = 'technician') => useAuthStore.setState({ isAuthenticated: true, user: { id: 'tech-1', role } as never });

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  loc.hasStartedLocationUpdatesAsync.mockResolvedValue(false);
  loc.getBackgroundPermissionsAsync.mockResolvedValue({ granted: true } as never);
  signIn();
});

it('registers one task under its name', () => {
  expect(registration[0]).toBe(ORDER_LOCATION_TASK);
});

describe('startOrderBackgroundTracking', () => {
  it('starts the foreground service when the permission is already granted', async () => {
    await expect(startOrderBackgroundTracking('order-1')).resolves.toBe(true);
    expect(loc.startLocationUpdatesAsync).toHaveBeenCalledWith(ORDER_LOCATION_TASK, expect.objectContaining({ foregroundService: expect.objectContaining({ notificationTitle: expect.any(String) }) }));
    expect(await AsyncStorage.getItem('fh.orderLocationTask.orderId')).toBe('order-1');
  });

  it('explains once, and falls back to foreground tracking when the technician says later', async () => {
    loc.getBackgroundPermissionsAsync.mockResolvedValue({ granted: false } as never);
    jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.[0].onPress?.());
    await expect(startOrderBackgroundTracking('order-1')).resolves.toBe(false);
    expect(loc.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
    expect(loc.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it('returns false when the OS refuses the permission', async () => {
    loc.getBackgroundPermissionsAsync.mockResolvedValue({ granted: false } as never);
    loc.requestBackgroundPermissionsAsync.mockResolvedValue({ granted: false } as never);
    jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.[1].onPress?.());
    await expect(startOrderBackgroundTracking('order-1')).resolves.toBe(false);
    expect(loc.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });
});

describe('the background task', () => {
  it('sends the newest fix for the stored order', async () => {
    await AsyncStorage.setItem('fh.orderLocationTask.orderId', 'order-1');
    await taskBody({ data: fix });
    expect(update).toHaveBeenCalledWith('order-1', { lat: 10.78, lng: 106.69, accuracyMeters: 12 });
  });

  it('stops without pinging when there is no technician session', async () => {
    useAuthStore.setState({ isAuthenticated: false, user: null });
    await AsyncStorage.setItem('fh.orderLocationTask.orderId', 'order-1');
    loc.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
    await taskBody({ data: fix });
    expect(update).not.toHaveBeenCalled();
    expect(loc.stopLocationUpdatesAsync).toHaveBeenCalledWith(ORDER_LOCATION_TASK);
  });

  it('stops when Backend says the order no longer takes pings', async () => {
    await AsyncStorage.setItem('fh.orderLocationTask.orderId', 'order-1');
    loc.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
    update.mockRejectedValue({ response: { status: 409 } });
    await taskBody({ data: fix });
    expect(loc.stopLocationUpdatesAsync).toHaveBeenCalled();
  });

  it('keeps going after a network failure', async () => {
    await AsyncStorage.setItem('fh.orderLocationTask.orderId', 'order-1');
    loc.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
    update.mockRejectedValue(new Error('Network Error'));
    await taskBody({ data: fix });
    expect(loc.stopLocationUpdatesAsync).not.toHaveBeenCalled();
  });
});

it('stopOrderBackgroundTracking forgets the order and stops the service only if it runs', async () => {
  await AsyncStorage.setItem('fh.orderLocationTask.orderId', 'order-1');
  await stopOrderBackgroundTracking();
  expect(loc.stopLocationUpdatesAsync).not.toHaveBeenCalled();
  expect(await AsyncStorage.getItem('fh.orderLocationTask.orderId')).toBeNull();
});

describe('night 28/12: the trip ends with the session', () => {
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  it('signing out stops the running location service at once, without waiting for a new position', async () => {
    await AsyncStorage.setItem('fh.orderLocationTask.orderId', 'order-1');
    loc.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
    useAuthStore.setState({ isAuthenticated: false, user: null });
    await settle();
    expect(loc.stopLocationUpdatesAsync).toHaveBeenCalledWith(ORDER_LOCATION_TASK);
    expect(await AsyncStorage.getItem('fh.orderLocationTask.orderId')).toBeNull();
  });

  it('another account signing in on the phone also stops it', async () => {
    loc.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
    useAuthStore.setState({ isAuthenticated: true, user: { id: 'tech-2', role: 'technician' } as never });
    await settle();
    expect(loc.stopLocationUpdatesAsync).toHaveBeenCalledTimes(1);
  });

  it('the same session refreshing its token keeps the trip running', async () => {
    loc.hasStartedLocationUpdatesAsync.mockResolvedValue(true);
    useAuthStore.setState({ token: 'rotated' });
    await settle();
    expect(loc.stopLocationUpdatesAsync).not.toHaveBeenCalled();
  });
});
