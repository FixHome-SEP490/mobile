import { AppState } from 'react-native';

/** Longest single wait; a later opening time is reached by the 30 s tick and the next wake-up. */
const MAX_WAIT_MS = 6 * 60 * 60 * 1000;

/**
 * #391: wakes the departure gate exactly when the server's opening time comes, and whenever the app comes back to the front
 * (JS timers do not run in the background). Returns the cleanup. Display only: the server still decides the departure.
 */
export function departGateWake(opensAt: number, wake: () => void, now: () => number = Date.now): () => void {
  const subscription = AppState.addEventListener('change', (next) => { if (next === 'active') wake(); });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = Number.isFinite(opensAt) ? opensAt - now() : Number.NaN;
  if (Number.isFinite(wait) && wait > 0 && wait <= MAX_WAIT_MS) timer = setTimeout(wake, wait + 250);
  return () => {
    subscription.remove();
    if (timer) clearTimeout(timer);
  };
}
