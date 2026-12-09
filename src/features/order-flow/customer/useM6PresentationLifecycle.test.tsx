import React from 'react';
import { act, create } from 'react-test-renderer';
import type { OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import { useM6PresentationLifecycle } from './useM6OrderRuntime';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../runtime/OrderSessionProvider', () => ({ useOrderSession: () => ({}) }));

const controller = { invalidatePresentation: jest.fn(), revalidateConfirmation: jest.fn(), verify: jest.fn(async () => {}) };

function snapshot(ready: boolean, pendingIntent: boolean, invoice = false): OrderSessionSnapshot {
  const s = createOrderSessionSnapshot({ userId: 'customer-1', role: 'customer', sessionGeneration: 1, serviceOrderId: 'order-1' });
  if (ready) {
    s.access = 'current';
    s.order = readyResource({ id: 'order-1', status: 'UNDER_REPAIR' } as any, 1, 1);
  }
  if (invoice) s.resources.invoice = readyResource({ id: 'invoice-1', serviceOrderId: 'order-1', paymentStatus: 'unpaid', grandTotal: '350000' } as any, 1, 1);
  if (pendingIntent) s.pendingIntent = true;
  return s;
}

function Probe({ active, snap }: { active: boolean; snap: OrderSessionSnapshot | null }) {
  useM6PresentationLifecycle(controller, active, snap);
  return null;
}

beforeEach(() => { controller.verify.mockClear(); });

it('checks again once the order is loaded while a payment is still unresolved (cold start / back from the browser)', async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<Probe active snap={snapshot(false, true)} />); });
  expect(controller.verify).toHaveBeenCalledTimes(1);
  await act(async () => { r.update(<Probe active snap={snapshot(true, true)} />); });
  expect(controller.verify).toHaveBeenCalledTimes(2);
  await act(async () => r.unmount());
});

it('checks once more when the invoice arrives after the order, while a payment is unresolved (emulator 07/12)', async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<Probe active snap={snapshot(true, true)} />); });
  const before = controller.verify.mock.calls.length;
  await act(async () => { r.update(<Probe active snap={snapshot(true, true, true)} />); });
  expect(controller.verify).toHaveBeenCalledTimes(before + 1);
  await act(async () => r.unmount());
});

it('a loaded order with nothing unresolved causes no extra check', async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<Probe active snap={snapshot(false, false)} />); });
  await act(async () => { r.update(<Probe active snap={snapshot(true, false)} />); });
  expect(controller.verify).toHaveBeenCalledTimes(1);
  await act(async () => r.unmount());
});

it('no check while the screen is not in front', async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<Probe active={false} snap={snapshot(true, true)} />); });
  expect(controller.verify).not.toHaveBeenCalled();
  await act(async () => r.unmount());
});
