import * as Location from 'expo-location';
import { isHistoricalOrder, ordersApi } from '../../../api/orders.api';
import { useAuthStore } from '../../../store/auth.store';
import { sameOrderSession, type OrderSessionKey } from '../domain/order-session.types';
import type { OrderCommandJournal } from '../runtime/order-command-journal';
import type { OrderReadCoordinator } from '../runtime/order-read-coordinator';
import { createArrivalProofController, type FreshOrderPosition } from './arrival-proof-controller';
import { createOrderLocationTracker } from './order-location-tracker';
import { newEntryIntentId } from '../runtime/entry-attempt-production';

export interface ArrivalProofRuntime {
  coordinator: OrderReadCoordinator; journal: OrderCommandJournal;
  getKey: () => OrderSessionKey | null; isActive: () => boolean;
}
function currentKey(runtime: ArrivalProofRuntime): OrderSessionKey | null {
  const key = runtime.getKey(), auth = useAuthStore.getState();
  return key && auth.isAuthenticated && auth.user?.role === 'technician'
    && sameOrderSession({ userId: auth.user.id, role: 'technician', sessionGeneration: auth.sessionGeneration, serviceOrderId: key.serviceOrderId }, key) ? key : null;
}
export function createProductionArrivalProofController(runtime: ArrivalProofRuntime) {
  return createArrivalProofController({ ...runtime, getKey: () => currentKey(runtime), newIntentId: newEntryIntentId,
    transport: { depart: ordersApi.enRoute, checkIn: ordersApi.checkIn, uploadFace: ordersApi.uploadCheckInFace,
      uploadBefore: ordersApi.uploadEvidenceBefore, recoverRepair: ordersApi.startRepair, deleteEvidence: ordersApi.deleteEvidence },
  });
}
function fromLocation(p: Location.LocationObject): FreshOrderPosition {
  return { source: 'os', permission: 'granted', lat: p.coords.latitude, lng: p.coords.longitude,
    accuracyMeters: p.coords.accuracy ?? Number.NaN, timestamp: p.timestamp, ...(p.mocked === true ? { mocked: true } : {}) };
}
/** UI calls at point of use, after explaining permission; never destination GPS. */
export async function captureFreshOrderPosition(): Promise<FreshOrderPosition> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) return { source: 'os', permission: 'denied', lat: Number.NaN, lng: Number.NaN, accuracyMeters: Number.NaN, timestamp: Date.now(), canAskAgain: permission.canAskAgain };

  // The live watcher keeps the OS fix warm: a good fix from the last 10 s is as fresh as a new one and returns at once,
  // while a cold GPS fix can take a minute. Without one, ask for a new High-accuracy sample as before.
  try {
    const recent = await Location.getLastKnownPositionAsync({ maxAge: 10_000, requiredAccuracy: 100 });
    if (recent) return fromLocation(recent);
  } catch {
    // no recent fix: take a new one
  }
  return fromLocation(await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), GPS_FIX_TIMEOUT_MS));
}
/** A cold GPS fix indoors can hang for minutes; the screen gets an error it can retry instead of a spinner that never ends. */
export const GPS_FIX_TIMEOUT_MS = 20_000;
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('GPS fix timed out')), ms);
    work.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
}
/** `skipPatch`: the OS background task already sends the positions, so this one only watches for "near the address". */
export function createProductionOrderLocationTracker(runtime: ArrivalProofRuntime, extra: { onNear?: () => void; skipPatch?: () => boolean } = {}) {
  return createOrderLocationTracker({ coordinator: runtime.coordinator, getKey: () => runtime.isActive() ? currentKey(runtime) : null,
    patch: (id, dto) => extra.skipPatch?.() ? Promise.resolve() : ordersApi.updateOrderLocation(id, dto),
    onNear: extra.onNear,
    destination: () => { const s = runtime.coordinator.getSnapshot(); const o = s?.order.status === 'ready' ? s.order.data : null; return o && !isHistoricalOrder(o) ? o.destination ?? null : null; },
    watch: async onPosition => {
      if (!(await Location.getForegroundPermissionsAsync()).granted) throw Error('Location permission required');
      const watcher = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 15000, distanceInterval: 20 }, p => onPosition(fromLocation(p)));
      return () => watcher.remove();
    },
  });
}
