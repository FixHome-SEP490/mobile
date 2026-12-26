import { createInspectionFeeCashController, createTechnicianCashController, INSPECTION_FEE_CASH_LOAD_ERROR, INSPECTION_FEE_CASH_SEND_ERROR, INSPECTION_FEE_INVOICE_ONLY } from './technician-cash-controller';
import { m6Fixture, deferred } from '../customer/m6-fixtures.test-utils';
import { createOrderCommandJournal } from '../runtime/order-command-journal';
jest.mock('../../../api/client', () => ({ __esModule: true, default: {} }));
function setup() {
  const f = m6Fixture('technician'); f.server.order.completionRequestedAt = '2026-10-14T00:00:00Z';
  const transport = { declareCash: jest.fn(async (_id: string, dto: { declaredAmount: number }) => {
    f.server.cash = {declaredAt: '2026-10-14T00:00:00Z', technicianNotes: null,  id: 'cash', serviceOrderId: 'order', declaredByTechnicianId: 'tech', declaredAmount: dto.declaredAmount, status: 'pending_confirmation' };
    return f.server.cash;
  }) };
  const deps = { ...f.runtime, transport }; return { ...f, transport, deps, c: createTechnicianCashController(deps) };
}
it('explicit receipt amount is captured once, no prefill and no duplicate declaration from Back', async () => {
  const f = setup(); await f.c.submitConfirmation(); expect(f.transport.declareCash).not.toHaveBeenCalled();
  await f.c.requestDeclaration({ declaredAmount: 120000, technicianNotes: '  Đã nhận tiền  ' });
  await Promise.all([f.c.submitConfirmation(), f.c.submitConfirmation()]);
  expect(f.transport.declareCash).toHaveBeenCalledWith('order', { declaredAmount: 120000, technicianNotes: 'Đã nhận tiền' });
  expect(f.c.getState()).toMatchObject({ phase: 'resolved', result: 'cash-pending' }); expect(f.server.invoice!.paymentStatus).toBe('unpaid');
  await f.c.requestDeclaration({ declaredAmount: 120000 }); await f.c.submitConfirmation(); expect(f.transport.declareCash).toHaveBeenCalledTimes(1);
});
it('409 with the technician declaration already on the invoice reads as recorded, never as failed, and is not sent again', async () => {
  const f = setup(); f.transport.declareCash.mockImplementation(async () => { f.server.cash = {declaredByTechnicianId: 'tech', declaredAt: '2026-10-14T00:00:00Z', technicianNotes: null,  id: 'cash', serviceOrderId: 'order', declaredAmount: 119000, status: 'disputed' }; throw { response: { status: 409 } }; });
  await f.c.requestDeclaration({ declaredAmount: 119000 }); await f.c.submitConfirmation();
  expect(f.c.getState()).toMatchObject({ phase: 'resolved', result: 'cash-disputed' });
  const c = createTechnicianCashController({ ...f.deps, journal: createOrderCommandJournal(f.storage) }); await c.verify();
  await c.requestDeclaration({ declaredAmount: 120000 }); await c.submitConfirmation(); expect(f.transport.declareCash).toHaveBeenCalledTimes(1); expect(c.getState().phase).toBe('denied');
});
it('a clear 4xx refusal releases the declaration with the server reason so it can be fixed and sent again', async () => {
  const f = setup();
  f.transport.declareCash.mockImplementationOnce(async () => { throw { response: { status: 422, data: { success: false, error: { code: 'VALIDATION_FAILED', message: 'Số tiền khai báo không khớp hóa đơn' } } } }; });
  await f.c.requestDeclaration({ declaredAmount: 119000 }); await f.c.submitConfirmation();
  expect(f.c.getState()).toMatchObject({ phase: 'failed-known', message: 'Số tiền khai báo không khớp hóa đơn' });
  await f.c.requestDeclaration({ declaredAmount: 120000 }); await f.c.submitConfirmation();
  expect(f.transport.declareCash).toHaveBeenCalledTimes(2); expect(f.c.getState().phase).toBe('resolved');
});
it('a lost declaration is released when the fresh read shows no declaration; kept while the read-back fails', async () => {
  const f = setup();
  f.transport.declareCash.mockImplementationOnce(async () => { throw new Error('timeout'); });
  await f.c.requestDeclaration({ declaredAmount: 120000 }); await f.c.submitConfirmation();
  expect(f.c.getState()).toMatchObject({ phase: 'failed-known', message: expect.stringContaining('Chưa gửi được khai báo') });
  const g = setup();
  g.transport.declareCash.mockImplementationOnce(async () => { g.server.failOrder = true; throw { response: { status: 503 } }; });
  await g.c.requestDeclaration({ declaredAmount: 120000 }); await g.c.submitConfirmation();
  expect(g.c.getState().phase).toBe('unknown');
  // The next tap reads the server first and, finding nothing recorded, lets the declaration go out once more.
  g.server.failOrder = false; await g.c.requestDeclaration({ declaredAmount: 120000 }); await g.c.submitConfirmation();
  expect(g.transport.declareCash).toHaveBeenCalledTimes(2); expect(g.c.getState().phase).toBe('resolved');
});
it('a declaration that landed but lost its answer resolves from the read-back without a second send', async () => {
  const f = setup(); const real = f.transport.declareCash.getMockImplementation()!;
  f.transport.declareCash.mockImplementationOnce(async (id, dto) => { await real(id, dto); throw new Error('timeout'); });
  await f.c.requestDeclaration({ declaredAmount: 120000 }); await f.c.submitConfirmation();
  expect(f.c.getState()).toMatchObject({ phase: 'resolved', result: 'cash-pending' }); expect(f.transport.declareCash).toHaveBeenCalledTimes(1);
});
it.each([-1, 1.1, 1000000000000, NaN])('invalid cash amount %p never sends', async declaredAmount => {
  const f = setup(); await f.c.requestDeclaration({ declaredAmount }); await f.c.submitConfirmation(); expect(f.transport.declareCash).not.toHaveBeenCalled();
});
it('requestedAt is the narrower Mobile gate, missing/malformed invoice and cash do not become zero or absence', async () => {
  const f = setup(); f.server.order.completionRequestedAt = ''; await f.c.requestDeclaration({ declaredAmount: 0 }); await f.c.submitConfirmation();
  f.server.order.completionRequestedAt = '2026-10-14T00:00:00Z'; f.server.cash = {};
  await f.c.requestDeclaration({ declaredAmount: 120000 }); await f.c.submitConfirmation(); expect(f.transport.declareCash).not.toHaveBeenCalled();
});
it('returned settlement ID survives GET failure and cold recovery checks exact invoice+cash IDs', async () => {
  const f = setup(); f.transport.declareCash.mockImplementation(async () => {
    f.server.cash = {declaredAt: '2026-10-14T00:00:00Z', technicianNotes: null,  id: 'cash', serviceOrderId: 'order', declaredByTechnicianId: 'tech', declaredAmount: 120000, status: 'pending_confirmation' };
    f.server.failResource = 'invoice'; return f.server.cash;
  });
  await f.c.requestDeclaration({ declaredAmount: 120000 }); await f.c.submitConfirmation(); expect(f.c.getState().phase).toBe('unknown');
  f.server.failResource = ''; const c = createTechnicianCashController({ ...f.deps, journal: createOrderCommandJournal(f.storage) });
  f.server.cash!.id = 'other-cash'; await c.verify(); expect(c.getState().phase).toBe('unknown');
  f.server.cash!.id = 'cash'; await c.verify(); expect(c.getState().phase).toBe('resolved');
});
it.each(['cancel', 'invoice', 'renew'])('cash target %s changes during storage await prevent POST', async action => {
  const f = setup(); await f.c.requestDeclaration({ declaredAmount: 120000 }); const gate = deferred<void>(); f.deferStorage(() => gate.promise);
  const pending = f.c.submitConfirmation(); await Promise.resolve(); await Promise.resolve();
  if (action === 'cancel') f.c.cancelConfirmation(); if (action === 'renew') f.renew();
  if (action === 'invoice') f.coordinator.getSnapshot()!.resources.invoice = { status: 'ready', requestSeq: 2, fetchedAt: 1000, data: { id: 'invoice', serviceOrderId: 'order', grandTotal: 130000, paymentStatus: 'unpaid' } };
  gate.resolve(); await pending; expect(f.transport.declareCash).not.toHaveBeenCalled();
});
it('foreign operations never use cash recovery and revoked holder cannot resolve a pending marker', async () => {
  const f = setup(); await f.journal.restore(); await f.journal.begin(f.key, { intentId: 'quote', entityId: 'order', operation: 'quote-create' });
  await f.c.verify(); expect(f.reads).toEqual([]); expect(f.journal.list('tech')[0].status).toBe('submitting');
});

describe('inspection fee cash (refused quote, order no longer held)', () => {
  const invoice = (patch: Record<string, unknown> = {}) => ({ id: 'inv', serviceOrderId: 'order', kind: 'INSPECTION', paymentStatus: 'unpaid', grandTotal: '50000', ...patch });
  const httpError = (status: number) => Object.assign(new Error('http'), { response: { status, data: {} } });
  function fee(over: Partial<Parameters<typeof createInspectionFeeCashController>[0]> = {}) {
    const deps = {
      orderId: 'order',
      getInvoice: jest.fn(async (_id: string): Promise<unknown> => invoice()),
      getCash: jest.fn(async (_id: string): Promise<unknown> => null),
      isVisitDevice: jest.fn(async (_id: string) => false),
      declareCash: jest.fn(async (_id: string, _dto: { declaredAmount: number }): Promise<unknown> => ({ id: 'cash' })),
      ...over,
    };
    return { deps, c: createInspectionFeeCashController(deps) };
  }
  it('an unpaid INSPECTION invoice is due for exactly the server total', async () => {
    const { c } = fee(); await c.load();
    expect(c.getState()).toEqual({ phase: 'due', invoiceId: 'inv', amount: 50000, sending: false, message: null });
  });
  it('403 (paid or not theirs), REPAIR, paid, a visit device or another order show nothing', async () => {
    for (const over of [
      { getInvoice: jest.fn(async () => { throw httpError(403); }) },
      { getInvoice: jest.fn(async () => invoice({ kind: 'REPAIR' })) },
      { getInvoice: jest.fn(async () => invoice({ paymentStatus: 'paid' })) },
      { getInvoice: jest.fn(async () => invoice({ serviceOrderId: 'other' })) },
      { getInvoice: jest.fn(async () => null) },
      { isVisitDevice: jest.fn(async () => true) },
    ]) {
      const { c } = fee(over as never); await c.load();
      expect(c.getState()).toEqual({ phase: 'none' });
    }
  });
  it('a failed read offers a retry', async () => {
    const { c, deps } = fee({ getInvoice: jest.fn(async () => { throw new Error('offline'); }) });
    await c.load();
    expect(c.getState()).toEqual({ phase: 'error', message: INSPECTION_FEE_CASH_LOAD_ERROR });
    (deps.getInvoice as jest.Mock).mockImplementation(async () => invoice());
    await c.load();
    expect(c.getState().phase).toBe('due');
  });
  it('declares the grand total once; a double tap sends one declaration and the card then waits for the customer', async () => {
    const gate = deferred<unknown>();
    const { c, deps } = fee({ declareCash: jest.fn(() => gate.promise) });
    await c.load();
    const first = c.declare(); const second = c.declare();
    expect(c.getState()).toMatchObject({ phase: 'due', sending: true });
    gate.resolve({ id: 'cash' }); await Promise.all([first, second]);
    expect(deps.declareCash).toHaveBeenCalledTimes(1);
    expect(deps.declareCash).toHaveBeenCalledWith('order', { declaredAmount: 50000 });
    expect(c.getState()).toEqual({ phase: 'declared', amount: 50000 });
    await c.declare();
    expect(deps.declareCash).toHaveBeenCalledTimes(1);
  });
  it('an existing declaration waits for the customer instead of offering a second one', async () => {
    const { c } = fee({ getCash: jest.fn(async () => ({ id: 'cash', serviceOrderId: 'order', status: 'pending_confirmation' })) });
    await c.load();
    expect(c.getState()).toEqual({ phase: 'declared', amount: 50000 });
  });
  it('a failed send keeps the button with a message; a 409 reads the server again', async () => {
    const { c, deps } = fee({ declareCash: jest.fn(async () => { throw httpError(500); }) });
    await c.load(); await c.declare();
    expect(c.getState()).toMatchObject({ phase: 'due', sending: false, message: INSPECTION_FEE_CASH_SEND_ERROR });
    (deps.declareCash as jest.Mock).mockImplementation(async () => { throw httpError(409); });
    (deps.getCash as jest.Mock).mockImplementation(async () => ({ id: 'cash', serviceOrderId: 'order', status: 'PENDING_CONFIRMATION' }));
    await c.declare();
    expect(c.getState()).toEqual({ phase: 'declared', amount: 50000 });
  });
  it('a 409 that leaves the fee due (cash-first, no legacy cash) says the invoice is paid and offers no second declaration', async () => {
    const { c, deps } = fee({ declareCash: jest.fn(async () => { throw httpError(409); }) });
    await c.load(); await c.declare();
    expect(deps.declareCash).toHaveBeenCalledTimes(1);
    expect(deps.getInvoice).toHaveBeenCalledTimes(2);
    expect(c.getState()).toEqual({ phase: 'invoice-only', amount: 50000 });
    expect(INSPECTION_FEE_INVOICE_ONLY).toBe('Khách thanh toán qua hóa đơn FixHome.');
    await c.declare();
    expect(deps.declareCash).toHaveBeenCalledTimes(1);
    // A later read (focus, retry) keeps the invoice-only answer while the fee is still due.
    await c.load();
    expect(c.getState()).toEqual({ phase: 'invoice-only', amount: 50000 });
  });
});
