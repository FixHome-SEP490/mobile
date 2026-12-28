import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import type { OrderSessionSnapshot } from '../domain/order-session.types';
/** Screen lifetime only; keeps the existing provider/reader and journal. */
export function useM6OrderRuntime() {
  const { key, coordinator, journal, snapshot } = useOrderSession(), focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const ownership = useMemo(() => ({ key, active: false }), [key]);
  const active = focused && foreground;
  useLayoutEffect(() => { ownership.active = active; return () => { ownership.active = false; }; }, [ownership, active]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', value => { ownership.active = focused && value === 'active'; setForeground(value === 'active'); });
    // Only the listener goes here: this cleanup also runs when the screen comes back into focus, after the layout effect
    // above has already marked it active again, so resetting the flag here left a returning screen inactive (bug 377:
    // back from "Xác nhận gửi" the support list never reloaded and "Làm mới" did nothing). Unmount is covered above.
    return () => { listener.remove(); };
  }, [ownership, focused]);
  const runtime = useMemo(() => ({ coordinator, journal, getKey: () => ownership.key, isActive: () => ownership.active }), [coordinator, journal, ownership]);
  return { runtime, active, snapshot };
}
export function useM6PresentationLifecycle(controller: { invalidatePresentation: () => void; revalidateConfirmation: () => void; verify: () => Promise<void> }, active: boolean, snapshot: OrderSessionSnapshot | null) {
  useLayoutEffect(() => controller.revalidateConfirmation(), [controller, snapshot]);
  useLayoutEffect(() => { if (!active) controller.invalidatePresentation(); return () => controller.invalidatePresentation(); }, [controller, active]);
  useEffect(() => {
    // Native events can be batched back to active before React renders. Revoke
    // captured confirmations immediately, independently of the rendered flag.
    const listener = AppState.addEventListener('change', value => { if (value !== 'active') controller.invalidatePresentation(); });
    return () => listener.remove();
  }, [controller]);
  // Only unresolved owned markers cause GET. No polling and no POST on lifecycle.
  useEffect(() => { if (active) void controller.verify(); }, [controller, active]);
  // A check made before the order was loaded (cold start, back from the browser) stops short; run it once more when
  // the order is on screen, and only while a command is still unresolved, so a confirmation in progress is never touched.
  const ready = snapshot?.access === 'current' && snapshot.order.status === 'ready';
  const unresolved = !!snapshot?.pendingIntent;
  // The invoice is part of that read-back (a VNPay link is offered again only against an unpaid invoice), so its
  // arrival is one more chance for the same check (emulator 07/12: the first check ran before the invoice loaded).
  const invoiceReady = snapshot?.resources.invoice?.status === 'ready';
  useEffect(() => { if (active && ready && unresolved) void controller.verify(); }, [controller, active, ready, invoiceReady, unresolved]);
}
