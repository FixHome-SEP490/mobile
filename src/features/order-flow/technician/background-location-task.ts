import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Alert } from 'react-native';
import { ordersApi } from '../../../api/orders.api';
import { useAuthStore } from '../../../store/auth.store';
import { onSessionEnd } from '../../../services/session-cleanup';

/**
 * PO 14/12/2026: the technician switches to a navigation app on the way, and the customer must keep seeing them.
 * While an order is EN_ROUTE and before the valid check-in, the OS keeps sending positions to this task
 * (Android foreground service with a visible notification, iOS background location indicator).
 */
export const ORDER_LOCATION_TASK = 'fixhome-order-location';
const ORDER_KEY = 'fh.orderLocationTask.orderId';
const PROMPTED_KEY = 'fh.orderLocationTask.prompted';

/** A answer that says the order no longer takes pings: the trip is over or reassigned. */
const isEndOfTrip = (error: unknown) => [400, 403, 404, 409].includes((error as { response?: { status?: number } })?.response?.status ?? 0);

export async function stopOrderBackgroundTracking(): Promise<void> {
  try {
    await AsyncStorage.removeItem(ORDER_KEY);
    if (await Location.hasStartedLocationUpdatesAsync(ORDER_LOCATION_TASK)) await Location.stopLocationUpdatesAsync(ORDER_LOCATION_TASK);
  } catch {
    // Expo Go or a device without the task: nothing was started.
  }
}

// Signing out (or another account signing in) ends the trip on this phone at once. Waiting for the next position
// left the "đang chia sẻ vị trí" service and GPS running after sign-out while the phone stood still (night 28/12).
onSessionEnd(stopOrderBackgroundTracking);

// Registered at module load (index.ts imports this file): a background wake-up needs the task before any screen exists.
TaskManager.defineTask(ORDER_LOCATION_TASK, async ({ data, error }) => {
  if (error) return;
  const last = (data as { locations?: Location.LocationObject[] } | undefined)?.locations?.at(-1);
  const orderId = await AsyncStorage.getItem(ORDER_KEY);
  if (!last || !orderId) return;
  const auth = useAuthStore.getState();
  // The process came back without a session (app swiped away, signed out): a ping would 401 and sign the app out.
  if (!auth.isAuthenticated || auth.user?.role !== 'technician') { await stopOrderBackgroundTracking(); return; }
  try {
    await ordersApi.updateOrderLocation(orderId, { lat: last.coords.latitude, lng: last.coords.longitude, accuracyMeters: last.coords.accuracy ?? undefined });
  } catch (e) {
    if (isEndOfTrip(e)) await stopOrderBackgroundTracking();
  }
});

/** Asks once why background location is needed; resolves true when the technician agrees to be asked by the OS. */
function explain(): Promise<boolean> {
  return new Promise((resolve) => Alert.alert(
    'Cho khách theo dõi khi bạn đang đi đường',
    'Khi bạn chuyển sang ứng dụng bản đồ, FixHome vẫn gửi vị trí để khách biết bạn đang đến. Chọn “Luôn cho phép” ở bước sau. Vị trí chỉ được gửi từ lúc bấm di chuyển đến lúc check-in.',
    [{ text: 'Để sau', style: 'cancel', onPress: () => resolve(false) }, { text: 'Tiếp tục', onPress: () => resolve(true) }],
    { cancelable: false },
  ));
}

/** Returns true when the OS now delivers positions in the background; false means only the foreground tracker runs. */
export async function startOrderBackgroundTracking(orderId: string): Promise<boolean> {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(ORDER_LOCATION_TASK)) {
      await AsyncStorage.setItem(ORDER_KEY, orderId);
      return true;
    }
    let permission = await Location.getBackgroundPermissionsAsync();
    if (!permission.granted) {
      if (await AsyncStorage.getItem(PROMPTED_KEY) === '1' || !(await explain())) return false;
      await AsyncStorage.setItem(PROMPTED_KEY, '1');
      permission = await Location.requestBackgroundPermissionsAsync();
      if (!permission.granted) return false;
    }
    await AsyncStorage.setItem(ORDER_KEY, orderId);
    await Location.startLocationUpdatesAsync(ORDER_LOCATION_TASK, {
      accuracy: Location.Accuracy.High,
      timeInterval: 15000,
      distanceInterval: 20,
      showsBackgroundLocationIndicator: true,
      pausesUpdatesAutomatically: false,
      foregroundService: {
        notificationTitle: 'FixHome đang chia sẻ vị trí với khách',
        notificationBody: 'Khách hàng đang theo dõi bạn trên đường đến. Vị trí dừng khi bạn check-in.',
        notificationColor: '#2563EB',
      },
    });
    return true;
  } catch {
    return false;
  }
}
