import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import * as Haptics from 'expo-haptics';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { createProductionArrivalProofController, createProductionOrderLocationTracker } from './arrival-proof-production';
import { startOrderBackgroundTracking, stopOrderBackgroundTracking } from './background-location-task';
/** Mount once in the active M3 task screen, inside its existing OrderSessionProvider. */
export function useTechnicianArrivalProof({ trackLocation = false }: { trackLocation?: boolean } = {}) {
  const { key, coordinator, journal, snapshot } = useOrderSession();
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const ownership = useMemo(() => ({ key, active: false, background: false }), [key]);
  const runtime = useMemo(() => ({ coordinator, journal, getKey: () => ownership.key, isActive: () => ownership.active }), [coordinator, journal, ownership]);
  const controller = useMemo(() => createProductionArrivalProofController(runtime), [runtime]);
  const [near, setNear] = useState(false);
  const tracker = useMemo(() => createProductionOrderLocationTracker(runtime, {
    onNear: () => { setNear(true); void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined); },
    skipPatch: () => ownership.background,
  }), [runtime, ownership]);
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  // A live refresh or the provider's auto-resolve can clear the markers after the controller published "unknown".
  useEffect(() => {
    const settle = () => controller.settle();
    const offs = [coordinator.subscribe(settle), journal.subscribe(settle)];
    return () => offs.forEach(off => off());
  }, [controller, coordinator, journal]);
  useEffect(() => {
    if (__DEV__) console.warn('[arrival-proof] hook mounted');
    return () => { if (__DEV__) console.warn('[arrival-proof] hook UNMOUNTED'); };
  }, []);
  useLayoutEffect(() => {
    ownership.active = focused && foreground;
    if (__DEV__) console.warn('[arrival-proof] active=' + ownership.active, JSON.stringify({ focused, foreground }));
    return () => { ownership.active = false; };
  }, [ownership, focused, foreground]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', value => {
      ownership.active = focused && value === 'active';
      if (!ownership.active) tracker.stop();
      setForeground(value === 'active');
      // Back from the background (network often returns with it): settle a "result not known" by itself.
      if (ownership.active && controller.getState().phase === 'unknown') void controller.verify();
    });
    return () => { listener.remove(); tracker.stop(); };
  }, [focused, tracker, ownership, controller]);
  const enRoute = snapshot?.access === 'current' && snapshot.order.status === 'ready' && snapshot.order.data.status === 'EN_ROUTE';
  const order = snapshot?.access === 'current' && snapshot.order.status === 'ready' ? snapshot.order.data : null;
  // The OS keeps the position coming while the technician is in another app, so it also replaces the foreground tracker.
  const [started, setStarted] = useState(false);
  const orderId = key?.serviceOrderId;
  const arrived = !!order && 'arrivalVerified' in order && order.arrivalVerified === true;
  useEffect(() => {
    if (!trackLocation || !enRoute || arrived || !orderId) return undefined;
    let cancelled = false;
    void startOrderBackgroundTracking(orderId).then((ok) => { if (!cancelled) setStarted(ok); });
    return () => { cancelled = true; };
  }, [trackLocation, enRoute, arrived, orderId]);
  // Not on the way any more (arrived, repairing, cancelled, released): stop whatever screen noticed it.
  useEffect(() => {
    if (order && (!enRoute || arrived)) void stopOrderBackgroundTracking();
  }, [order, enRoute, arrived]);
  // While the OS background task sends the positions, the foreground tracker only watches for "near the address".
  const background = started && enRoute && !arrived;
  useEffect(() => { ownership.background = background; }, [ownership, background]);
  useEffect(() => {
    if (trackLocation && focused && foreground && enRoute) void tracker.start();
    else tracker.stop();
    return () => tracker.stop();
  }, [tracker, trackLocation, focused, foreground, enRoute]);
  return { controller, state, near };
}
