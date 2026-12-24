import { normalizeOrderResource } from '../domain/order-view-models';
import { hasCompletionRequest } from './payment-facts';
const row = { id: 'cash', serviceOrderId: 'order', status: 'pending_confirmation', declaredAmount: '120000', declaredByTechnicianId: 'tech', declaredAt: '2026-10-14T00:00:00Z', technicianNotes: 'Đã nhận tiền', confirmedAmount: null };
it('cash readmodel preserves only canonical declaration identity/time/notes without manufacturing missing facts', () => {
  expect(normalizeOrderResource('cash', { ...row, privateStaffField: 'PRIVATE' }, 'order', 'customer')).toEqual(row);
  const { declaredByTechnicianId: _actor, declaredAt: _time, technicianNotes: _notes, ...legacy } = row;
  expect(normalizeOrderResource('cash', legacy, 'order', 'customer')).toEqual(legacy);
});
it.each([{ declaredAt: 'invalid' }, { declaredByTechnicianId: null }, { technicianNotes: 12 }, { technicianNotes: 'x'.repeat(2001) }])('malformed canonical declaration field %p is unavailable, never invented', patch => {
  expect(() => normalizeOrderResource('cash', { ...row, ...patch }, 'order', 'customer')).toThrow();
});
it('handover timestamp must be a real server timestamp, not a truthy success flag', () => {
  expect(hasCompletionRequest({ completionRequestedAt: '2026-10-14T00:00:00Z' })).toBe(true);
  expect(hasCompletionRequest({ completionRequestedAt: 'success' })).toBe(false);
});
describe('inspection fee invoice (kind INSPECTION on a CANCELLED order)', () => {
  const { inspectionFeeOrder, isInspectionInvoice, inspectionFeeSession, paymentStageOpen } = jest.requireActual('./payment-facts') as typeof import('./payment-facts');
  const { createOrderSessionSnapshot, readyResource } = jest.requireActual('../domain/order-session.types') as typeof import('../domain/order-session.types');
  it('keeps the server kind through the invoice read model; old payloads have none', () => {
    const invoice = { id: 'inv', serviceOrderId: 'order', paymentStatus: 'UNPAID', grandTotal: 50000, items: [] };
    expect(normalizeOrderResource('invoice', { ...invoice, kind: 'INSPECTION' }, 'order', 'customer')).toMatchObject({ kind: 'INSPECTION' });
    expect(normalizeOrderResource('invoice', invoice, 'order', 'customer')).not.toHaveProperty('kind');
    expect(normalizeOrderResource('invoice', { ...invoice, kind: 'OTHER' }, 'order', 'customer')).not.toHaveProperty('kind');
  });
  it('only a single CANCELLED order with an INSPECTION invoice is the exception', () => {
    expect(isInspectionInvoice({ kind: 'INSPECTION' })).toBe(true);
    expect(isInspectionInvoice({ kind: 'REPAIR' })).toBe(false);
    expect(inspectionFeeOrder({ status: 'CANCELLED' }, { kind: 'INSPECTION' })).toBe(true);
    expect(inspectionFeeOrder({ status: 'CANCELLED' }, { kind: 'REPAIR' })).toBe(false);
    expect(inspectionFeeOrder({ status: 'CANCELLED', visitGroupId: 'v' }, { kind: 'INSPECTION' })).toBe(false);
    expect(inspectionFeeOrder({ status: 'UNDER_REPAIR' }, { kind: 'INSPECTION' })).toBe(false);
  });
  it('opens the payment screens without a handover request only for that exception', () => {
    const key = { userId: 'c', role: 'customer' as const, sessionGeneration: 1, serviceOrderId: 'order' };
    const s = createOrderSessionSnapshot(key);
    s.access = 'current';
    s.order = readyResource({ id: 'order', status: 'CANCELLED' } as never, 1, 1);
    s.resources.invoice = readyResource({ id: 'inv', serviceOrderId: 'order', kind: 'INSPECTION', paymentStatus: 'UNPAID', grandTotal: 50000 } as never, 1, 1);
    expect(inspectionFeeSession(s)).toBe(true);
    expect(paymentStageOpen({}, s)).toBe(true);
    s.resources.invoice = readyResource({ id: 'inv', serviceOrderId: 'order', kind: 'REPAIR', paymentStatus: 'UNPAID', grandTotal: 50000 } as never, 1, 1);
    expect(paymentStageOpen({}, s)).toBe(false);
  });
});

it('an invoice with a guarantee asks only for what is left; an older invoice keeps its total', () => {
  const { invoiceFact } = jest.requireActual('./payment-facts') as typeof import('./payment-facts');
  const { createOrderSessionSnapshot, readyResource } = jest.requireActual('../domain/order-session.types') as typeof import('../domain/order-session.types');
  const key = { userId: 'c', role: 'customer' as const, sessionGeneration: 1, serviceOrderId: 'order' };
  const s = createOrderSessionSnapshot(key);
  s.access = 'current';
  s.order = readyResource({ id: 'order', status: 'UNDER_REPAIR' } as never, 1, 1);
  const raw = { id: 'inv', serviceOrderId: 'order', paymentStatus: 'UNPAID', grandTotal: 200000, items: [] };
  const due = (row: object) => { s.resources.invoice = readyResource(normalizeOrderResource('invoice', row, 'order', 'customer') as never, 1, 1); return invoiceFact(s, key)?.amount; };
  expect(due({ ...raw, guaranteeAppliedVnd: 50000, amountDueVnd: 150000 })).toBe(150000);
  expect(due(raw)).toBe(200000);
});
