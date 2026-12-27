import apiClient from './client';
import { cooperationErrorCode, normalizeMine, normalizeReceipt, normalizeSecurityHold, normalizeTerms, technicianCooperationApi } from './technician-cooperation.api';

jest.mock('./client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const api = apiClient as unknown as { get: jest.Mock; post: jest.Mock };
const EP = '11111111-1111-4111-8111-111111111111';
const PREVIEW = '22222222-2222-4222-8222-222222222222';
const REQ = '33333333-3333-4333-8333-333333333333';
const RR = '44444444-4444-4444-8444-444444444444';
const receipt = {
  episodeId: EP, receiptNo: 'EXIT-2026-000123', confirmedAt: '2026-12-21T03:30:00.000Z', reasonCode: 'TEMPORARY_BREAK', reasonText: null,
  policyVersion: '2026-12', obligationsAtConfirm: { activeOrders: 2, activeWarranties: 5, openClaims: 1, observedAt: '2026-12-21T03:30:00.000Z' },
  obligationsClearedAt: null, endedAt: null,
  reserve: { state: 'NONE', amountVnd: 0, live: false, quoteStatus: 'NOT_APPLIED', heldAt: null, releasedAt: null },
};

beforeEach(() => jest.resetAllMocks());

it('reads the state fresh and only opens actions the server allows for that state', async () => {
  api.get.mockResolvedValueOnce({ data: { success: true, data: { state: 'EXITED', policyVersion: '2026-12', exitEnabled: false, canStartExit: true,
    canRequestReturn: true, currentReceipt: receipt, currentObligations: null, returnRequest: null, pastReceipts: [{ episodeId: 'bad' }] } } });
  const mine = await technicianCooperationApi.getMine();
  expect(api.get).toHaveBeenCalledWith('/technicians/me/cooperation', { skipCache: true });
  expect(mine).toMatchObject({ state: 'EXITED', canStartExit: false, canRequestReturn: true, currentObligations: null, pastReceipts: [] });
  expect(mine.currentReceipt).toMatchObject({ receiptNo: 'EXIT-2026-000123', reserve: { state: 'NONE', quoteStatus: 'NOT_APPLIED' } });
  expect(() => normalizeMine({ data: { state: 'PAUSED' } })).toThrow();
});

it('drops a receipt that is not one and keeps an unknown reserve as unknown', () => {
  expect(normalizeReceipt({ ...receipt, episodeId: 'x' })).toBeNull();
  expect(normalizeReceipt({ ...receipt, reserve: { state: 'DEDUCTED', amountVnd: 1 } })?.reserve).toBeNull();
  expect(normalizeReceipt({ ...receipt, reserve: { ...receipt.reserve, quoteStatus: 'X' } })?.reserve?.quoteStatus).toBe('UNKNOWN');
});

it('sends preview, confirm (requestId + policy) and return requests as the contract says', async () => {
  api.post.mockResolvedValueOnce({ data: { data: { previewId: PREVIEW, expiresAt: '2026-12-21T03:45:00.000Z', policyVersion: '2026-12', reasonCode: 'OTHER',
    reasonText: 'Về quê', obligations: { activeOrders: 0, activeWarranties: 0, openClaims: 0, observedAt: null }, reserve: { status: 'NOT_APPLIED', amountVnd: 0, live: false, sufficient: null } } } });
  await expect(technicianCooperationApi.preview('OTHER', '  Về quê chăm con  ')).resolves.toMatchObject({ previewId: PREVIEW, reserve: { status: 'NOT_APPLIED' } });
  expect(api.post).toHaveBeenLastCalledWith('/technicians/me/cooperation/exit-preview', { reasonCode: 'OTHER', reasonText: 'Về quê chăm con' });

  api.post.mockResolvedValueOnce({ data: { success: true, data: receipt, meta: { replayed: true } } });
  await expect(technicianCooperationApi.confirm(PREVIEW, '2026-12', REQ)).resolves.toMatchObject({ replayed: true, receipt: { episodeId: EP } });
  expect(api.post).toHaveBeenLastCalledWith('/technicians/me/cooperation/exit-confirm', { previewId: PREVIEW, acceptedPolicyVersion: '2026-12', requestId: REQ });

  api.post.mockResolvedValueOnce({ data: { data: { id: RR, episodeId: EP, status: 'REQUESTED', reason: 'Muốn quay lại làm việc', publicNote: null,
    createdAt: '2026-12-22T01:00:00.000Z', decidedAt: null, version: 0 }, meta: { replayed: false } } });
  await expect(technicianCooperationApi.requestReturn('  Muốn quay lại làm việc  ', REQ)).resolves.toMatchObject({ replayed: false, request: { status: 'REQUESTED' } });
  expect(api.post).toHaveBeenLastCalledWith('/technicians/me/cooperation/return-requests', { reason: 'Muốn quay lại làm việc', requestId: REQ });
});

it('reads the error code from the backend envelope', () => {
  expect(cooperationErrorCode({ response: { data: { success: false, error: { code: 'COOPERATION_PREVIEW_STALE' } } } })).toBe('COOPERATION_PREVIEW_STALE');
  expect(cooperationErrorCode(new Error('Network Error'))).toBeNull();
});

it('V5: keeps server terms only when complete; a broken section drops them (confirmation stays locked)', () => {
  const t = { version: 'cooperation-exit-dev-v1', environmentLabel: 'Môi trường kiểm thử', title: 'Điều khoản',
    sections: [{ title: 'Ngừng nhận đơn mới', body: 'Nội dung' }], confirmStatement: 'Tôi đã đọc điều khoản' };
  expect(normalizeTerms(t)).toEqual(t);
  expect(normalizeTerms({ ...t, environmentLabel: null })?.environmentLabel).toBeNull();
  expect(normalizeTerms({ ...t, sections: [...t.sections, { title: 'Thiếu nội dung' }] })).toBeNull();
  expect(normalizeTerms({ ...t, sections: [] })).toBeNull();
  expect(normalizeTerms({ ...t, confirmStatement: ' ' })).toBeNull();
  expect(normalizeMine({ data: { state: 'ACTIVE', terms: t } }).terms).toEqual(t);
  expect(normalizeMine({ data: { state: 'ACTIVE' } }).terms).toBeNull();
});

it('FINAL F11: reads the job threshold and the security hold; a malformed hold or amount is dropped, never guessed', () => {
  const hold = { id: '33333333-3333-4333-8333-333333333333', ledger: 'SANDBOX', state: 'HELD', amountVnd: '300000',
    heldAt: '2026-12-21T03:30:00.000Z', releasedAt: null, pendingReason: 'OPEN_CLAIMS', lastCheckedAt: '2026-12-22T02:00:00.000Z',
    reviewRequired: true, episodeIds: [] };
  const mine = normalizeMine({ data: { state: 'EXITED', jobMinimumBalanceVnd: 200000, securityHold: hold } });
  expect(mine.jobMinimumBalanceVnd).toBe(200000);
  expect(mine.securityHold).toEqual({ id: hold.id, ledger: 'SANDBOX', state: 'HELD', amountVnd: 300000, heldAt: hold.heldAt,
    releasedAt: null, pendingReason: 'OPEN_CLAIMS', lastCheckedAt: hold.lastCheckedAt, reviewRequired: true });
  expect(normalizeMine({ data: { state: 'ACTIVE', jobMinimumBalanceVnd: -1, securityHold: { ...hold, ledger: 'WALLET' } } }))
    .toMatchObject({ jobMinimumBalanceVnd: null, securityHold: null });
  expect(normalizeSecurityHold({ ...hold, state: 'RELEASED' })?.pendingReason).toBeNull();
  expect(normalizeSecurityHold({ ...hold, pendingReason: 'SOMETHING' })?.pendingReason).toBeNull();
});

it('L06: sends the return guards only when known, the request id and version always together', async () => {
  const body = { data: { data: { id: RR, episodeId: EP, status: 'REQUESTED', reason: 'r', publicNote: null, createdAt: '2026-12-22T00:00:00.000Z', decidedAt: null, version: 0 } } };
  api.post.mockResolvedValue(body);
  await technicianCooperationApi.requestReturn('Muốn quay lại làm việc', REQ, { episodeId: EP, returnRequestId: RR, expectedVersion: 0 });
  expect(api.post).toHaveBeenLastCalledWith('/technicians/me/cooperation/return-requests', { reason: 'Muốn quay lại làm việc', requestId: REQ, episodeId: EP, returnRequestId: RR, expectedVersion: 0 });
  await technicianCooperationApi.requestReturn('Muốn quay lại làm việc', REQ, { episodeId: EP, returnRequestId: RR, expectedVersion: null });
  expect(api.post).toHaveBeenLastCalledWith('/technicians/me/cooperation/return-requests', { reason: 'Muốn quay lại làm việc', requestId: REQ, episodeId: EP });
  await technicianCooperationApi.requestReturn('Muốn quay lại làm việc', REQ, { episodeId: null, returnRequestId: RR, expectedVersion: 1 });
  expect(api.post).toHaveBeenLastCalledWith('/technicians/me/cooperation/return-requests', { reason: 'Muốn quay lại làm việc', requestId: REQ });
});

it('L06: reads the shared hold of a preview and drops a malformed one', async () => {
  const base = { previewId: PREVIEW, expiresAt: '2026-12-21T03:45:00.000Z', policyVersion: '2026-12', reasonCode: 'TEMPORARY_BREAK',
    obligations: { activeOrders: 0, activeWarranties: 0, openClaims: 0, observedAt: null } };
  api.post.mockResolvedValueOnce({ data: { data: { ...base, reserve: { status: 'QUOTED', amountVnd: 500000, live: false, sufficient: true, sandbox: true, sharedHold: { id: RR, amountVnd: 300000 } } } } });
  await expect(technicianCooperationApi.preview('TEMPORARY_BREAK')).resolves.toMatchObject({ reserve: { sandbox: true, sharedHold: { id: RR, amountVnd: 300000 } } });
  api.post.mockResolvedValueOnce({ data: { data: { ...base, reserve: { status: 'QUOTED', amountVnd: 500000, live: false, sufficient: true, sandbox: false, sharedHold: { id: 'x' } } } } });
  await expect(technicianCooperationApi.preview('TEMPORARY_BREAK')).resolves.toMatchObject({ reserve: { sharedHold: null } });
});

it('SM-07: reads the obligations fresh; a page without counts or with an unknown row is a failed read', async () => {
  const body = { success: true, data: [{ kind: 'CLAIM', orderId: 'so-1', orderCode: 'FH-1', claimId: 'cl-1', status: 'accepted', dueAt: null, coverages: [], canOpen: true, blockedReason: null }],
    meta: { total: 1, page: 1, limit: 10, totalPages: 1, obligations: { activeOrders: 0, activeWarranties: 0, openClaims: 1, observedAt: '2026-12-27T03:00:00.000Z' }, obligationsClearedAt: null } };
  api.get.mockResolvedValueOnce({ data: body });
  const page = await technicianCooperationApi.obligations({ kind: 'CLAIM', page: 1, limit: 10 });
  expect(api.get).toHaveBeenCalledWith('/technicians/me/cooperation/obligations', { skipCache: true, params: { page: 1, limit: 10, kind: 'CLAIM' } });
  // Without an explicit "you can act", the row is only shown.
  expect(page).toMatchObject({ total: 1, counts: { openClaims: 1 }, clearedAt: null, items: [{ claimId: 'cl-1', readOnly: true }] });
  for (const bad of [{ ...body, meta: { ...body.meta, obligations: null } }, { ...body, data: null }, { ...body, data: [{ ...body.data[0], kind: 'X' }] }]) {
    api.get.mockResolvedValueOnce({ data: bad });
    await expect(technicianCooperationApi.obligations({ kind: null, page: 1, limit: 10 })).rejects.toThrow();
  }
});
