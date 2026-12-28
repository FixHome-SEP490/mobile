import { createSupportController, SUPPORT_CREATE_SETTLE_MS, SUPPORT_NOT_SENT_MESSAGE, SUPPORT_READ_FAILED } from './support-controller';
import { createEntryAttemptJournal } from '../runtime/entry-attempt-journal';
import { ids, m7Fixture, caseRow, deferred } from './m7-fixtures.test-utils';
jest.mock('../../../api/client', () => ({ __esModule: true, default: {} }));
function setup(kind: 'order' | 'booking' = 'order', role: 'customer' | 'technician' = 'customer') {
  const f = m7Fixture(role); const context = { kind, id: kind === 'order' ? ids.order : ids.booking, phase: kind === 'order' ? 'COMPLETED' : 'no_order', completedAt: '2026-10-14T00:00:00Z', arrivalVerified: false, authorizedRefs: ['existing-ref'] };
  const cases = [] as ReturnType<typeof caseRow>[]; let owner = { userId: f.key.userId, role, sessionGeneration: 1 };
  const transport = { listMine: jest.fn(async (_query: unknown) => ({ data: cases, total: cases.length, page: 1, limit: 100, totalPages: cases.length ? 1 : 0 })),
    getMine: jest.fn(async (id: string) => cases.find(r => r.id === id)), create: jest.fn(async (_dto: unknown) => { const row = { ...caseRow(), id: cases.length ? ids.review : ids.case, ...(kind === 'booking' ? { bookingId: ids.booking, serviceOrderId: null } : {}) }; cases.push(row); return row; }) };
  const deps = { journal: f.entry, transport, getOwner: () => owner, isActive: () => true, getContext: () => context,
    refreshContext: async () => context, newIntentId: f.runtime.newIntentId, now: () => Date.parse('2026-10-14T12:00:00Z'), onAccessDenied: jest.fn() };
  return { ...f, context, cases, transport, deps, c: createSupportController(deps), renew: () => { owner = { ...owner, sessionGeneration: 2 }; } };
}
it.each(['order', 'booking'] as const)('support %s creates one exact case and permits another independent case after confirmed readback', async kind => {
  const f = setup(kind); await f.c.prepare({ caseType: 'other', reason: ' a ', evidenceRefs: ['existing-ref'] }); await f.c.submitConfirmation();
  expect(f.transport.create).toHaveBeenCalledWith({ caseType: 'other', reason: 'a', evidenceRefs: ['existing-ref'], [kind === 'order' ? 'serviceOrderId' : 'bookingId']: f.context.id });
  expect(f.c.getState().phase).toBe('resolved'); await f.c.prepare({ caseType: 'other', reason: 'b' }); await f.c.submitConfirmation(); expect(f.transport.create).toHaveBeenCalledTimes(2);
});
// PO 27/12 network rule: an unanswered send is settled by a read-back against the cases shown before it.
it('K3: a timed-out send that landed is adopted by the read-back (one new case), no second POST', async () => {
  const f = setup(); f.transport.create.mockImplementation(async () => { f.cases.push(caseRow()); throw Error('timeout'); });
  await f.c.prepare({ caseType: 'other', reason: 'Lỗi thực tế' }); await f.c.submitConfirmation();
  expect(f.c.getState().phase).toBe('resolved'); expect(f.entry.blocked(ids.customer, 'support-create', ids.order)).toBe(false);
  expect(f.entry.list(ids.customer)[0].confirmedId).toBe(ids.case); expect(f.transport.create).toHaveBeenCalledTimes(1);
});
it('K3: after a restart the baseline is gone: unknown, never replayed, until the time limit releases it', async () => {
  const f = setup(); f.transport.create.mockImplementation(async () => { throw Error('timeout'); });
  await f.c.prepare({ caseType: 'other', reason: 'Lỗi thực tế' }); await f.c.submitConfirmation();
  expect(f.c.getState().phase).toBe('unknown');
  const c = createSupportController({ ...f.deps, journal: createEntryAttemptJournal(f.storage) }); await c.verify(); await c.prepare({ caseType: 'other', reason: 'Lỗi thực tế' }); await c.submitConfirmation();
  expect(c.getState().phase).toBe('unknown'); expect(f.transport.getMine).not.toHaveBeenCalled(); expect(f.transport.create).toHaveBeenCalledTimes(1);
  const later = createSupportController({ ...f.deps, journal: createEntryAttemptJournal(f.storage), now: () => Date.parse('2026-10-14T12:31:00Z') });
  await later.verify(); expect(later.getState()).toMatchObject({ phase: 'failed-known', message: SUPPORT_NOT_SENT_MESSAGE });
});
it('K3: an empty read-back after the settle delay releases the marker so the person can send again', async () => {
  let now = Date.parse('2026-10-14T12:00:00Z');
  const f = setup(); const c = createSupportController({ ...f.deps, now: () => now }); f.transport.create.mockImplementationOnce(async () => { throw { isAxiosError: true, request: {}, code: 'ECONNABORTED' }; });
  await c.prepare({ caseType: 'other', reason: 'Lỗi thực tế' }); await c.submitConfirmation();
  expect(c.getState().phase).toBe('unknown');
  now += SUPPORT_CREATE_SETTLE_MS; await c.verify();
  expect(c.getState()).toMatchObject({ phase: 'failed-known', message: SUPPORT_NOT_SENT_MESSAGE });
  await c.prepare({ caseType: 'other', reason: 'Lỗi thực tế' }); await c.submitConfirmation(); expect(f.transport.create).toHaveBeenCalledTimes(2);
});
it('K3: a 4xx refusal closes the marker at once and shows the server reason; 5xx stays unknown', async () => {
  const f = setup(); f.transport.create.mockImplementationOnce(async () => { throw { response: { status: 422, data: { error: { message: 'Đơn này đã có 3 yêu cầu hỗ trợ đang mở.' } } } }; });
  await f.c.prepare({ caseType: 'other', reason: 'a' }); await f.c.submitConfirmation();
  expect(f.c.getState()).toMatchObject({ phase: 'failed-known', message: 'Đơn này đã có 3 yêu cầu hỗ trợ đang mở.' });
  expect(f.entry.blocked(ids.customer, 'support-create', ids.order)).toBe(false);
  const g = setup(); g.transport.create.mockImplementationOnce(async () => { throw { response: { status: 503 } }; });
  await g.c.prepare({ caseType: 'other', reason: 'a' }); await g.c.submitConfirmation();
  expect(g.c.getState().phase).toBe('unknown'); expect(g.entry.blocked(ids.customer, 'support-create', ids.order)).toBe(true);
});
it('known case ID verifies only authorized mine detail, never staff detail or another context', async () => {
  const f = setup(); f.transport.getMine.mockRejectedValueOnce(Error('offline')); await f.c.prepare({ caseType: 'other', reason: 'a' }); await f.c.submitConfirmation(); expect(f.c.getState().phase).toBe('unknown');
  await f.c.verify(); expect(f.c.getState().phase).toBe('resolved'); expect(f.transport.getMine).toHaveBeenCalledWith(ids.case);
});
it('phase/role/window and own arrival guards reject forbidden support; missing completedAt delegates validation without invented date', async () => {
  const f = setup('booking', 'technician'); await f.c.prepare({ caseType: 'other', reason: 'a' }); await f.c.submitConfirmation(); expect(f.transport.create).not.toHaveBeenCalled();
  const tech = setup('order', 'technician'); tech.context.phase = 'EN_ROUTE'; await tech.c.prepare({ caseType: 'technician_replacement', reason: 'a' }); await tech.c.submitConfirmation(); expect(tech.transport.create).not.toHaveBeenCalled();
  const old = setup(); old.context.completedAt = '2026-10-01T00:00:00Z'; await old.c.prepare({ caseType: 'other', reason: 'a' }); await old.c.submitConfirmation(); expect(old.transport.create).not.toHaveBeenCalled();
  old.context.completedAt = ''; await old.c.prepare({ caseType: 'other', reason: 'a' }); await old.c.submitConfirmation(); expect(old.transport.create).toHaveBeenCalledTimes(1);
});
it('three proven actor-created OPEN/IN_REVIEW cases block locally; other party cases are not mistaken for that count', async () => {
  const f = setup(); await f.entry.restore();
  for (const [index, id] of [ids.case, ids.review, ids.claim].entries()) {
    await f.entry.begin({ kind: 'support-create', role: 'customer', contextKind: 'order', contextId: ids.order, ownerUserId: ids.customer, intentId: `old-${index}`, confirmedId: id, createdAt: 1 }); await f.entry.resolve(ids.customer, `old-${index}`); f.cases.push({ ...caseRow(), id });
  }
  await f.c.prepare({ caseType: 'other', reason: 'a' }); await f.c.submitConfirmation(); expect(f.transport.create).not.toHaveBeenCalled();
  const other = setup(); other.cases.push(caseRow(), { ...caseRow(), id: ids.review }, { ...caseRow(), id: ids.claim }); await other.c.prepare({ caseType: 'other', reason: 'a' }); expect(other.c.getState().confirmation).not.toBeNull();
});
it.each(['cancel', 'renew', 'context'])('support %s while durable storage awaits does not dispatch', async action => {
  const f = setup(); await f.c.prepare({ caseType: 'other', reason: 'a' }); const gate = deferred<void>(); f.storageGate(() => gate.promise);
  const pending = f.c.submitConfirmation(); await Promise.resolve(); await Promise.resolve();
  if (action === 'cancel') f.c.cancelConfirmation(); if (action === 'renew') f.renew(); if (action === 'context') f.context.id = ids.booking;
  gate.resolve(); await pending; expect(f.transport.create).not.toHaveBeenCalled(); if (action === 'cancel') expect(f.c.getState().phase).toBe('failed-known');
});
it('support404/403 clears private detail/confirmation and cannot cascade GETs; uploads are absent', async () => {
  const f = setup(); f.transport.getMine.mockRejectedValue({ response: { status: 403 } }); await f.c.loadDetail(ids.case);
  expect(f.c.getState().detail.status).not.toBe('ready'); expect(f.deps.onAccessDenied).toHaveBeenCalled(); expect(f.c.getState().confirmation).toBeNull(); expect(f.transport.create).not.toHaveBeenCalled();
});
it('local allocation failure is known unsent and does not leave support busy forever', async () => {
  const f = setup(), allocate = jest.fn().mockImplementationOnce(() => { throw Error('allocation'); }).mockReturnValue('retry-support');
  const c = createSupportController({ ...f.deps, newIntentId: allocate }); await c.prepare({ caseType: 'other', reason: 'a' }); await expect(c.submitConfirmation()).resolves.toBeUndefined();
  expect(f.transport.create).not.toHaveBeenCalled(); expect(f.entry.list(ids.customer)).toEqual([]);
  await c.prepare({ caseType: 'other', reason: 'a' }); await c.submitConfirmation(); expect(f.transport.create).toHaveBeenCalledTimes(1);
});
it('malformed participant detail never becomes a ready support resource', async () => {
  const f = setup(); f.transport.getMine.mockResolvedValue({ ...caseRow(), caseType: 'invented', evidenceRefs: [42] } as never);
  await f.c.loadDetail(ids.case); expect(f.c.getState().detail.status).toBe('error');
});
it('revoked context clears already-loaded support details even without an open confirmation', async () => {
  const f = setup(); f.cases.push(caseRow()); const c = createSupportController({ ...f.deps, isContextRevoked: () => f.context.phase === 'revoked' });
  await c.loadDetail(ids.case); expect(c.getState().detail.status).toBe('ready'); f.context.phase = 'revoked'; c.revalidateConfirmation(); expect(c.getState().detail.status).toBe('unloaded');
});

it('leaving the screen clears what was shown without saying access is lost (28/12, same rule as aftercare M-25)', async () => {
  const f = setup(); f.cases.push(caseRow()); await f.c.loadDetail(ids.case);
  f.c.invalidatePresentation();
  expect(f.c.getState().detail.status).toBe('unloaded');
  expect(f.c.getState().message).toBeNull(); expect(f.c.getState().phase).not.toBe('denied');
  await f.c.loadList();
  expect(f.c.getState().list.status).toBe('ready'); expect(f.c.getState().message).toBeNull(); expect(f.c.getState().phase).toBe('idle');
});

it('a case opened from a notification before its order is read still loads once the order is there (28/12)', async () => {
  const f = setup(); f.cases.push(caseRow());
  let orderRead = false;
  const c = createSupportController({ ...f.deps, getContext: () => (orderRead ? f.context : null), isContextRevoked: () => !orderRead });
  // The screen mounts first: the lifecycle revalidates and the inactive runtime invalidates, nothing is on screen yet.
  c.revalidateConfirmation(); c.invalidatePresentation();
  expect(c.getState().message ?? '').not.toContain('không còn quyền'); expect(c.getState().phase).not.toBe('denied');
  await c.loadDetail(ids.case); expect(f.transport.getMine).not.toHaveBeenCalled();
  orderRead = true;
  await c.loadDetail(ids.case);
  expect(c.getState().detail.status).toBe('ready');
});

it('a refused read still says access is lost', async () => {
  const f = setup(); f.transport.getMine.mockRejectedValueOnce({ response: { status: 403 } });
  await f.c.loadDetail(ids.case);
  expect(f.c.getState().message).toContain('không còn quyền');
});
describe('V4b M3: the order list pages by the server total and merges by id', () => {
  it('reads page 1, then merges page 2 by id; nothing more once every page is shown', async () => {
    const f = setup();
    const p1 = { ...caseRow(), id: ids.case }; const p2 = { ...caseRow(), id: ids.review };
    f.transport.listMine.mockResolvedValueOnce({ data: [p1], total: 101, page: 1, limit: 100, totalPages: 2 })
      .mockResolvedValueOnce({ data: [p2, p1], total: 101, page: 2, limit: 100, totalPages: 2 });
    await f.c.loadList();
    expect(f.c.getState()).toMatchObject({ listTotal: 101, listPage: 1 });
    await f.c.loadMore();
    expect(f.transport.listMine).toHaveBeenLastCalledWith({ page: 2, limit: 100, serviceOrderId: ids.order });
    const state = f.c.getState();
    expect(state.list.status === 'ready' ? state.list.data.map(r => r.id) : []).toEqual([ids.case, ids.review]);
    expect(state).toMatchObject({ listPage: 2, listMore: 'idle' });
    await f.c.loadMore();
    expect(f.transport.listMine).toHaveBeenCalledTimes(2);
  });

  it('a failed extra page keeps the rows shown and reports only on "Tải thêm"', async () => {
    const f = setup();
    f.transport.listMine.mockResolvedValueOnce({ data: [caseRow()], total: 150, page: 1, limit: 100, totalPages: 2 })
      .mockRejectedValueOnce(Error('offline'));
    await f.c.loadList();
    await f.c.loadMore();
    const state = f.c.getState();
    expect(state.list.status).toBe('ready');
    expect(state.listMore).toBe('error');
    expect(state.listPage).toBe(1);
  });
});

it('night 2: a failed case list read while checking says so and leaves the form retryable, it is not a refusal', async () => {
  const f = setup(); f.transport.listMine.mockRejectedValueOnce({ isAxiosError: true, request: {}, code: 'ERR_NETWORK' });
  await f.c.prepare({ caseType: 'other', reason: 'Lỗi thực tế' });
  expect(f.c.getState()).toMatchObject({ phase: 'failed-known', message: SUPPORT_READ_FAILED, confirmation: null });
  await f.c.prepare({ caseType: 'other', reason: 'Lỗi thực tế' });
  expect(f.c.getState().phase).toBe('confirming');
  await f.c.submitConfirmation(); expect(f.transport.create).toHaveBeenCalledTimes(1); expect(f.c.getState().phase).toBe('resolved');
});
