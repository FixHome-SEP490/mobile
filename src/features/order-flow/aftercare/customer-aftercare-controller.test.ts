import { AFTERCARE_NOT_SENT, AFTERCARE_READ_FAILED, AFTERCARE_SETTLE_MS, createCustomerAftercareController } from './customer-aftercare-controller';
import { createOrderCommandJournal } from '../runtime/order-command-journal';
import { ids, m7Fixture, claimRow, deferred } from './m7-fixtures.test-utils';
jest.mock('../../../api/client', () => ({ __esModule: true, default: {} }));
function setup() {
  const f = m7Fixture();
  const transport = { getReview: jest.fn(async () => f.server.review), getCoverages: jest.fn(async () => f.server.coverages), getClaims: jest.fn(async () => f.server.claims),
    submitReview: jest.fn(async (_id: string, _dto: unknown) => { f.server.review = { id: ids.review, serviceOrderId: ids.order, customerId: ids.customer, rating: 5, comment: null, createdAt: '2026-10-14T00:00:00Z' }; return f.server.review; }),
    createClaim: jest.fn(async (_id: string, _dto: unknown) => { const claim = claimRow(); f.server.claims.push(claim); return claim; }),
    respondClaim: jest.fn(async (_order: string, _claim: string, dto: { decision: 'agree' | 'dispute' }) => { const row = f.server.claims[0] as ReturnType<typeof claimRow>; row.customerResponse = dto.decision === 'agree' ? 'agreed' : 'disputed'; if (dto.decision === 'dispute') row.status = 'disputed'; return row; }) };
  const deps = { ...f.runtime, transport }; return { ...f, transport, deps, c: createCustomerAftercareController(deps) };
}
it('optional completed review uses nested DTO and one review per order, without delaying warranty/payment/order', async () => {
  const f = setup(); await f.c.prepareReview({ rating: 5 }); await Promise.all([f.c.submitConfirmation(), f.c.submitConfirmation()]);
  expect(f.transport.submitReview).toHaveBeenCalledWith(ids.order, { rating: 5 }); expect(f.c.getState().phase).toBe('resolved');
  await f.c.prepareReview({ rating: 5 }); await f.c.submitConfirmation(); expect(f.transport.submitReview).toHaveBeenCalledTimes(1); expect(f.server.order.status).toBe('COMPLETED');
  expect(f.transport.getCoverages).not.toHaveBeenCalled(); expect(f.transport.getClaims).not.toHaveBeenCalled();
});
it('review lost response stays locked until the unique owned order review is GET-confirmed, never replayed', async () => {
  const f = setup(); f.transport.submitReview.mockRejectedValue(Error('timeout')); await f.c.prepareReview({ rating: 4 }); await f.c.submitConfirmation();
  const journal = createOrderCommandJournal(f.storage), c = createCustomerAftercareController({ ...f.deps, journal }); await c.verify(); await c.prepareReview({ rating: 4 }); await c.submitConfirmation(); expect(f.transport.submitReview).toHaveBeenCalledTimes(1);
  f.server.review = { id: ids.review, serviceOrderId: ids.order, customerId: ids.customer, rating: 4, comment: null, createdAt: '2026-10-14T00:00:00Z' }; await c.verify(); expect(c.getState().phase).toBe('resolved');
});
it('expired coverage permits submission, voided/active conflict/wrong role do not', async () => {
  const f = setup(); await f.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện' }); await f.c.submitConfirmation();
  expect(f.transport.createClaim).toHaveBeenCalledWith(ids.order, { description: 'Lỗi vẫn còn xuất hiện' }); expect(f.c.getState().claims.status).toBe('ready');
  await f.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện' }); await f.c.submitConfirmation(); expect(f.transport.createClaim).toHaveBeenCalledTimes(1);
  f.server.claims = []; f.server.coverages[0].status = 'voided'; await f.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện' }); await f.c.submitConfirmation(); expect(f.transport.createClaim).toHaveBeenCalledTimes(1);
});
it('lost claim ID cannot be guessed from another same-coverage claim; P6 unknown refs cannot send', async () => {
  const f = setup(); f.transport.createClaim.mockImplementation(async () => { f.server.claims.push(claimRow()); throw Error('timeout'); });
  await f.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện' }); await f.c.submitConfirmation(); await f.c.verify(); expect(f.c.getState().phase).toBe('unknown');
  const other = setup(); await other.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện', evidenceRefs: ['https://new-public.test/a'] }); await other.c.submitConfirmation(); expect(other.transport.createClaim).not.toHaveBeenCalled();
});
it.each(['agree', 'dispute'] as const)('Customer %s reads exact claim response and never closes original order/claim', async decision => {
  const f = setup(), row = claimRow(); row.status = 'awaiting_customer'; row.awaitingPrompt = 'completion'; f.server.claims = [row];
  await f.c.prepareResponse(ids.claim, { decision, ...(decision === 'dispute' ? { note: 'Vẫn xuất hiện lỗi cũ' } : {}) }); await f.c.submitConfirmation();
  expect(f.c.getState().phase).toBe('resolved'); expect(row.status).toBe(decision === 'agree' ? 'awaiting_customer' : 'disputed'); expect(f.server.order.status).toBe('COMPLETED');
  await f.c.prepareResponse(ids.claim, { decision, note: 'Vẫn xuất hiện lỗi cũ' }); await f.c.submitConfirmation(); expect(f.transport.respondClaim).toHaveBeenCalledTimes(1);
});
it.each(['cancel', 'renew', 'phase'])('review target %s changes while storage awaits, no POST', async action => {
  const f = setup(); await f.c.prepareReview({ rating: 5 }); const gate = deferred<void>(); f.storageGate(() => gate.promise);
  const pending = f.c.submitConfirmation(); await Promise.resolve(); await Promise.resolve();
  if (action === 'cancel') f.c.cancelConfirmation(); if (action === 'renew') f.renew();
  if (action === 'phase') f.coordinator.getSnapshot()!.order = { status: 'ready', requestSeq: 2, fetchedAt: 1, data: { ...f.server.order, status: 'UNDER_REPAIR' } as never };
  gate.resolve(); await pending; expect(f.transport.submitReview).not.toHaveBeenCalled();
});
it('403 purges all M7 private resources and prevents the next private GET; foreign operations are untouched', async () => {
  const f = setup(); f.transport.getCoverages.mockRejectedValue({ response: { status: 403 } }); await f.c.loadWarranty();
  expect(f.c.getState().claims.status).not.toBe('ready'); expect(f.transport.getClaims).not.toHaveBeenCalled(); expect(f.coordinator.getSnapshot()).toBeNull();
  const other = setup(); await other.journal.restore(); await other.journal.begin(other.key, { intentId: 'foreign', entityId: 'invoice', operation: 'wallet-pay' }); await other.c.verify(); expect(other.reads).toEqual([]);
});
it('local intent allocator failure releases busy without POST/marker and permits explicit confirmed retry', async () => {
  const f = setup(), allocate = jest.fn().mockImplementationOnce(() => { throw Error('allocator unavailable'); }).mockReturnValue('retry-review');
  const c = createCustomerAftercareController({ ...f.deps, newIntentId: allocate }); await c.prepareReview({ rating: 5 });
  await expect(c.submitConfirmation()).resolves.toBeUndefined(); expect(f.transport.submitReview).not.toHaveBeenCalled(); expect(f.journal.list(ids.customer)).toEqual([]);
  await c.prepareReview({ rating: 5 }); await c.submitConfirmation(); expect(f.transport.submitReview).toHaveBeenCalledTimes(1);
});
it('original order permission revocation clears warranty cache without requiring a confirmation', async () => {
  const f = setup(); f.server.claims = [claimRow()]; await f.c.loadWarranty(); expect(f.c.getState().claims.status).toBe('ready');
  f.coordinator.invalidate(); f.c.revalidateConfirmation(); expect(f.c.getState().claims.status).toBe('unloaded'); expect(f.c.authorizedEvidenceRefs()).toEqual([]);
});
it('ineligible phase and foreign role reject review/warranty; eligible pending coverage may submit an expired-safe claim', async () => {
  const f = setup(); f.server.order.status = 'UNDER_REPAIR'; await f.c.prepareReview({ rating: 5 }); await f.c.submitConfirmation(); expect(f.transport.submitReview).not.toHaveBeenCalled();
  const tech = m7Fixture('technician'), c = createCustomerAftercareController({ ...tech.runtime, transport: f.transport }); await c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện' }); await c.submitConfirmation(); expect(f.transport.createClaim).not.toHaveBeenCalled();
  f.server.order.status = 'COMPLETED'; f.server.coverages[0].status = 'pending'; await f.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện' }); expect(f.c.canClaim()).toBe(true); await f.c.submitConfirmation(); expect(f.transport.createClaim).toHaveBeenCalledTimes(1);
});
it('an unclear payment leftover of a completed order does not lock the review, a pending review marker still does', async () => {
  const f = setup(); await f.journal.restore();
  await f.journal.begin(f.key, { intentId: 'pay-1', entityId: ids.order, operation: 'wallet-pay', stableKey: 'pay-0001' });
  await f.c.loadReview();
  expect(f.c.canSubmitReview()).toBe(true);
  await f.c.prepareReview({ rating: 5 });
  expect(f.c.getState().phase).toBe('confirming');
  f.transport.submitReview.mockRejectedValue(Error('timeout')); await f.c.submitConfirmation();
  expect(f.c.canSubmitReview()).toBe(false);
});

it('lets a photo the person just uploaded travel as claim evidence, but nothing else', async () => {
  const url = 'https://cdn.test/new.jpg';
  const unknown = setup(); unknown.server.order.status = 'COMPLETED'; unknown.server.coverages[0].status = 'pending';
  await unknown.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện', evidenceRefs: [url] });
  expect(unknown.c.getState().phase).toBe('denied');

  const known = setup(); known.server.order.status = 'COMPLETED'; known.server.coverages[0].status = 'pending';
  known.c.registerUploadedPhotos([url, 'file:///private/a.jpg']);
  await known.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện', evidenceRefs: [url] });
  expect(known.c.getState().phase).toBe('confirming');

  const device = setup(); device.server.order.status = 'COMPLETED'; device.server.coverages[0].status = 'pending';
  device.c.registerUploadedPhotos(['file:///private/a.jpg']);
  await device.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện', evidenceRefs: ['file:///private/a.jpg'] });
  expect(device.c.getState().phase).toBe('denied');
});

it('drops the "no longer allowed" notice once a later read works again, so a passing re-read does not leave it on screen', async () => {
  const f = setup(); f.server.order.status = 'COMPLETED';
  await f.c.loadWarranty();
  f.c.invalidatePresentation();
  // Only losing focus: the data is cleared without raising the "no longer allowed" notice.
  expect(f.c.getState().message).toBeNull();

  await f.c.loadWarranty();

  expect(f.c.getState().phase).not.toBe('denied');
  expect(f.c.getState().message).toBeNull();
  expect(f.c.getState().claims.status).toBe('ready');
});
it('an order read that fails or is still loading is not shown as lost access (M-25)', async () => {
  const f = setup(); f.server.order.status = 'COMPLETED'; f.server.failRead = true;
  await f.c.loadWarranty();
  expect(f.c.getState().phase).not.toBe('denied');
  expect(f.c.getState().message ?? '').not.toContain('không còn quyền');
  f.server.failRead = false;
  await f.c.loadWarranty();
  expect(f.c.getState().claims.status).toBe('ready');
});
it('the last state screens read comes after the busy flag dropped, so the claim form does not keep refusing (M-26)', async () => {
  const f = setup(); f.server.order.status = 'COMPLETED';
  await f.c.loadWarranty();
  const seen: boolean[] = []; const stop = f.c.subscribe(() => seen.push(f.c.canClaim()));
  await f.c.verify();
  stop();
  expect(seen.length).toBeGreaterThan(0);
  expect(seen[seen.length - 1]).toBe(true);
});
it('M-25: a session that is still opening is loading, not "no permission"', () => {
  const f = setup(); f.coordinator.invalidate();
  f.c.revalidateConfirmation();
  expect(f.c.getState().phase).not.toBe('denied');
  expect(f.c.getState().message).toBeNull();
});

describe('27/12 night 2: a lost send that never landed is released after the settle delay, not held for the 15-minute TTL', () => {
  let now = 1_000_000;
  beforeEach(() => { now = 1_000_000; jest.spyOn(Date, 'now').mockImplementation(() => now); });
  afterEach(() => jest.restoreAllMocks());

  it('review: no answer and no review on the server after the delay -> not sent, the form can send again', async () => {
    const f = setup(); f.transport.submitReview.mockRejectedValueOnce(Error('timeout'));
    await f.c.prepareReview({ rating: 4 }); await f.c.submitConfirmation();
    expect(f.c.getState().phase).toBe('unknown'); expect(f.c.canSubmitReview()).toBe(false);
    now += 30_000; await f.c.verify(); expect(f.c.getState().phase).toBe('unknown');
    now += AFTERCARE_SETTLE_MS; await f.c.verify();
    expect(f.c.getState().phase).toBe('failed-known'); expect(f.c.getState().message).toBe(AFTERCARE_NOT_SENT); expect(f.c.canSubmitReview()).toBe(true);
    await f.c.prepareReview({ rating: 4 }); await f.c.submitConfirmation();
    expect(f.transport.submitReview).toHaveBeenCalledTimes(2); expect(f.c.getState().phase).toBe('resolved');
  });

  it('review: the review shows up on the server later -> resolved, never sent twice', async () => {
    const f = setup(); f.transport.submitReview.mockRejectedValueOnce(Error('timeout'));
    await f.c.prepareReview({ rating: 4 }); await f.c.submitConfirmation();
    f.server.review = { id: ids.review, serviceOrderId: ids.order, customerId: ids.customer, rating: 4, comment: null, createdAt: '2026-10-14T00:00:00Z' };
    now += AFTERCARE_SETTLE_MS + 1; await f.c.verify();
    expect(f.c.getState().phase).toBe('resolved'); expect(f.transport.submitReview).toHaveBeenCalledTimes(1);
  });

  it('warranty claim: no answer and no open claim after the delay -> not sent; an open claim with its id lost stays unclear', async () => {
    const f = setup(); f.transport.createClaim.mockRejectedValueOnce(Error('network'));
    await f.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện' }); await f.c.submitConfirmation();
    expect(f.c.getState().phase).toBe('unknown');
    now += AFTERCARE_SETTLE_MS; await f.c.verify();
    expect(f.c.getState().phase).toBe('failed-known'); expect(f.c.canClaim()).toBe(true);
    const g = setup(); g.transport.createClaim.mockImplementationOnce(async () => { g.server.claims.push(claimRow()); throw Error('timeout'); });
    await g.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện' }); await g.c.submitConfirmation();
    now += AFTERCARE_SETTLE_MS; await g.c.verify(); expect(g.c.getState().phase).toBe('unknown');
  });

  it('warranty response: still unanswered after the delay -> not sent, can answer again', async () => {
    const f = setup(), row = claimRow(); row.status = 'awaiting_customer'; row.awaitingPrompt = 'completion'; f.server.claims = [row];
    f.transport.respondClaim.mockRejectedValueOnce(Error('timeout'));
    await f.c.prepareResponse(ids.claim, { decision: 'agree' }); await f.c.submitConfirmation();
    expect(f.c.getState().phase).toBe('unknown');
    now += AFTERCARE_SETTLE_MS; await f.c.verify();
    expect(f.c.getState().phase).toBe('failed-known'); expect(f.c.canRespond(ids.claim)).toBe(true);
  });

  it('a clear refusal is still shown at once with the server reason (unhappy 4xx)', async () => {
    const f = setup(); f.transport.submitReview.mockRejectedValueOnce({ response: { status: 409, data: { message: 'Đơn này đã được đánh giá.' } } });
    await f.c.prepareReview({ rating: 4 }); await f.c.submitConfirmation();
    expect(f.c.getState().phase).toBe('failed-known'); expect(f.c.getState().message).toBe('Đơn này đã được đánh giá.');
  });
});

it('night 2: a failed read while checking a review or claim is a connection notice, not "not allowed", and can be retried', async () => {
  const f = setup(); f.transport.getReview.mockRejectedValueOnce(Error('offline'));
  await f.c.prepareReview({ rating: 5 });
  expect(f.c.getState()).toMatchObject({ phase: 'failed-known', message: AFTERCARE_READ_FAILED });
  await f.c.prepareReview({ rating: 5 }); expect(f.c.getState().phase).toBe('confirming');
  const g = setup(); g.transport.getClaims.mockRejectedValueOnce({ response: { status: 503 } });
  await g.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện' });
  expect(g.c.getState()).toMatchObject({ phase: 'failed-known', message: AFTERCARE_READ_FAILED });
  expect(g.transport.createClaim).not.toHaveBeenCalled();
});

it('night 27/12: a reload that works clears the read-failure notice, and a reload that fails again keeps it', async () => {
  const f = setup(); f.transport.getReview.mockRejectedValueOnce(Error('offline')).mockRejectedValueOnce(Error('offline'));
  await f.c.prepareReview({ rating: 4 });
  expect(f.c.getState().message).toBe(AFTERCARE_READ_FAILED);
  await f.c.loadReview();
  expect(f.c.getState().message).toBe(AFTERCARE_READ_FAILED);
  await f.c.loadReview();
  expect(f.c.getState()).toMatchObject({ phase: 'idle', message: null });
  const g = setup(); g.transport.getClaims.mockRejectedValueOnce({ response: { status: 503 } });
  await g.c.prepareClaim({ description: 'Lỗi vẫn còn xuất hiện' });
  await g.c.loadWarranty();
  expect(g.c.getState()).toMatchObject({ phase: 'idle', message: null });
});
