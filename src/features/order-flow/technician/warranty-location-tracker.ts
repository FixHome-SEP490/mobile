import * as Location from 'expo-location';
import { technicianWarrantyApi } from '../../../api/technician-warranty.api';
import { isFreshOrderPosition, type FreshOrderPosition } from './arrival-proof-controller';

export interface WarrantyLocationTrackerDeps {
  claimId: string;
  isEligible: () => boolean;
  watch: (onPosition: (position: FreshOrderPosition) => void) => Promise<() => void>;
  patch: (claimId: string, coords: { lat: number; lng: number; accuracyMeters?: number }) => Promise<unknown>;
  now?: () => number;
}

/** Foreground/focus warranty en-route location ping (~15s throttle, retains only the latest fresh sample). */
export function createWarrantyLocationTracker(deps: WarrantyLocationTrackerDeps) {
  let active = false;
  let generation = 0;
  let remove: (() => void) | undefined;
  let pending: FreshOrderPosition | null = null;
  let sending = false;
  let lastSentAt = Number.NEGATIVE_INFINITY;

  function stop() {
    active = false;
    generation++;
    pending = null;
    remove?.();
    remove = undefined;
  }

  async function flush(gen: number) {
    if (sending || !active || !deps.isEligible() || gen !== generation) return;
    sending = true;
    try {
      while (pending && active && deps.isEligible() && gen === generation) {
        const now = (deps.now ?? Date.now)();
        if (now - lastSentAt < 15000) return;
        const p = pending;
        pending = null;
        if (!isFreshOrderPosition(p, now)) continue;
        lastSentAt = now;
        try {
          await deps.patch(deps.claimId, { lat: p.lat, lng: p.lng, accuracyMeters: p.accuracyMeters });
        } catch {
          // Best-effort live tracking ping; never persists or triggers offline retry loops.
        }
      }
    } finally {
      sending = false;
    }
  }

  return {
    stop,
    async start() {
      if (active || !deps.isEligible()) return;
      active = true;
      const gen = ++generation;
      try {
        const cleanup = await deps.watch((position) => {
          if (!active || !deps.isEligible() || gen !== generation) {
            stop();
            return;
          }
          if (!isFreshOrderPosition(position, (deps.now ?? Date.now)())) return;
          pending = position;
          void flush(gen);
        });
        if (!active || !deps.isEligible() || gen !== generation) cleanup();
        else remove = cleanup;
      } catch {
        stop();
      }
    },
  };
}

export function createProductionWarrantyLocationTracker(claimId: string, isEligible: () => boolean) {
  return createWarrantyLocationTracker({
    claimId,
    isEligible,
    patch: technicianWarrantyApi.updateLocation,
    watch: async (onPosition) => {
      if (!(await Location.getForegroundPermissionsAsync()).granted) {
        throw new Error('Location permission required');
      }
      const watcher = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 15000, distanceInterval: 20 },
        (p) =>
          onPosition({
            source: 'os',
            permission: 'granted',
            lat: p.coords.latitude,
            lng: p.coords.longitude,
            accuracyMeters: p.coords.accuracy ?? Number.NaN,
            timestamp: p.timestamp,
          }),
      );
      return () => watcher.remove();
    },
  });
}
