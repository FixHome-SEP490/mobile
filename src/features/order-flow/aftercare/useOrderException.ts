import { useMemo, useSyncExternalStore } from 'react';
import { createProductionOrderException } from './m7-production';
import { authenticatedM6Key } from '../customer/order-payment-production';
import { orderExceptionView } from './order-exception-controller';
import { useM6OrderRuntime, useM6PresentationLifecycle } from '../customer/useM6OrderRuntime';
export function useOrderException() {
  const { runtime, active, snapshot } = useM6OrderRuntime();
  const controller = useMemo(() => createProductionOrderException(runtime), [runtime]);
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  useM6PresentationLifecycle(controller, active, snapshot);
  // Changes whenever something a cancel depends on does; null while the order is being read.
  const order = snapshot?.order.status === 'ready' ? snapshot.order.data as { status?: string; arrivalVerified?: boolean | null; technician?: { id?: string } | null } : null;
  const version = order ? JSON.stringify([order.status, order.technician?.id ?? null, order.arrivalVerified ?? null]) : null;
  return { version, controller, state, role: snapshot?.key.role, orderId: snapshot?.key.serviceOrderId ?? null, view: orderExceptionView(authenticatedM6Key(runtime, 'technician') ? snapshot : null) };
}
