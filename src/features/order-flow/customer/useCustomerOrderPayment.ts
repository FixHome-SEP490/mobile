import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createProductionOrderPaymentController } from './order-payment-production';
import { useM6OrderRuntime, useM6PresentationLifecycle } from './useM6OrderRuntime';
export function useCustomerOrderPayment() {
  const { runtime, active, snapshot } = useM6OrderRuntime();
  const controller = useMemo(() => createProductionOrderPaymentController(runtime), [runtime]);
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  useM6PresentationLifecycle(controller, active, snapshot);
  // The server owns the voucher hold: read it whenever the screen becomes active (after a navigation or a return from the background).
  useEffect(() => { if (active) void controller.loadHold(); }, [controller, active]);
  return { controller, state };
}
