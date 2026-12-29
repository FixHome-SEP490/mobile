import * as Location from 'expo-location';

/** How long the "use my location" buttons wait for a new fix before giving up. A cold GPS indoors can take a minute or more. */
export const QUICK_FIX_TIMEOUT_MS = 8_000;
/** A phone fix this recent is as good as a new one for pinning an address. */
const FRESH_FIX_MAX_AGE_MS = 60_000;
/** Used only when no new fix arrives in time: still close enough for a pin the person then checks on the map. */
const FALLBACK_FIX_MAX_AGE_MS = 10 * 60_000;

export interface QuickCoords { latitude: number; longitude: number }

export class LocationUnavailableError extends Error {
  constructor() { super('location-unavailable'); this.name = 'LocationUnavailableError'; }
}

async function lastKnown(maxAge: number, requiredAccuracy?: number): Promise<QuickCoords | null> {
  try {
    const p = await Location.getLastKnownPositionAsync(requiredAccuracy ? { maxAge, requiredAccuracy } : { maxAge });
    return p ? { latitude: p.coords.latitude, longitude: p.coords.longitude } : null;
  } catch {
    return null;
  }
}

async function servicesEnabled(): Promise<boolean> {
  try {
    return await Location.hasServicesEnabledAsync();
  } catch {
    return true; // unknown: let the fix request decide
  }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new LocationUnavailableError()), ms);
    work.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
  });
}

/**
 * Position for "use my current location" buttons; permission must already be granted.
 * Answers within `timeoutMs` at most: a fresh phone fix at once, otherwise a new fix, otherwise a fix from the
 * last 10 minutes; with none of them it throws LocationUnavailableError instead of keeping a spinner for 30 s or more.
 */
export async function getQuickPosition(timeoutMs = QUICK_FIX_TIMEOUT_MS): Promise<QuickCoords> {
  const fresh = await lastKnown(FRESH_FIX_MAX_AGE_MS, 200);
  if (fresh) return fresh;
  if (await servicesEnabled()) {
    try {
      const p = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), timeoutMs);
      return { latitude: p.coords.latitude, longitude: p.coords.longitude };
    } catch {
      // no fix in time: fall through to an older one
    }
  }
  const older = await lastKnown(FALLBACK_FIX_MAX_AGE_MS);
  if (older) return older;
  throw new LocationUnavailableError();
}
