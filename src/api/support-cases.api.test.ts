import apiClient from './client';
import { supportCasesApi } from './support-cases.api';

jest.mock('./client', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));

const api = apiClient as unknown as { get: jest.Mock; post: jest.Mock };
const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const CASE_ID = '22222222-2222-4222-8222-222222222222';

const row = {
  id: CASE_ID,
  caseType: 'quality',
  status: 'open',
  bookingId: null,
  serviceOrderId: ORDER_ID,
  reason: 'Chất lượng sửa chữa chưa đạt yêu cầu.',
  description: null,
  resolutionReason: null,
  evidenceRefs: null,
  isUrgent: false,
  respondBy: null,
  resolvedAt: null,
  createdAt: '2026-09-30T00:00:00.000Z',
  updatedAt: '2026-09-30T00:00:00.000Z',
};

beforeEach(() => jest.resetAllMocks());

describe('Customer support-case API contract', () => {
  it('lists only the signed-in actor support cases for one service order', async () => {
    api.get.mockResolvedValue({
      data: { data: [row], meta: { page: 1, limit: 20, total: 1, totalPages: 1 } },
    });
    const result = await supportCasesApi.listMine({ page: 1, limit: 20, serviceOrderId: ORDER_ID });
    expect(api.get).toHaveBeenCalledWith('/support/cases/mine', {
      params: { page: 1, limit: 20, serviceOrderId: ORDER_ID },
    });
    expect(result.data).toMatchObject([{ id: CASE_ID, serviceOrderId: ORDER_ID }]);
  });

  it('V4: lists the actor cases of one booking that has no order yet, fresh, and sends nothing empty', async () => {
    const BOOKING_ID = '33333333-3333-4333-8333-333333333333';
    api.get.mockResolvedValue({
      data: { data: [{ ...row, bookingId: BOOKING_ID, serviceOrderId: null }], meta: { page: 2, limit: 5, total: 6, totalPages: 2 } },
    });
    const result = await supportCasesApi.listMine({ page: 2, limit: 5, bookingId: BOOKING_ID, serviceOrderId: undefined }, { fresh: true });
    expect(api.get).toHaveBeenCalledWith('/support/cases/mine', {
      params: { page: 2, limit: 5, bookingId: BOOKING_ID },
      skipCache: true,
    });
    expect(result).toMatchObject({ page: 2, limit: 5, total: 6, totalPages: 2, data: [{ bookingId: BOOKING_ID, serviceOrderId: null }] });
  });

  it('loads actor-safe detail from mine/:id rather than the manager detail endpoint', async () => {
    api.get.mockResolvedValue({ data: { data: { ...row, status: 'in_review' } } });
    const result = await supportCasesApi.getMine(CASE_ID);
    expect(api.get).toHaveBeenCalledWith(`/support/cases/mine/${CASE_ID}`);
    expect(api.get.mock.calls[0][0]).not.toBe(`/support/cases/${CASE_ID}`);
    expect(result.status).toBe('in_review');
  });

  it('creates a case with only the bounded customer payload', async () => {
    const payload = {
      caseType: 'quality' as const,
      reason: 'Chất lượng sửa chữa chưa đạt yêu cầu.',
      serviceOrderId: ORDER_ID,
      isUrgent: true,
    };
    api.post.mockResolvedValue({ data: { data: { ...row, ...payload, isUrgent: true } } });
    await supportCasesApi.createCase(payload);
    expect(api.post).toHaveBeenCalledWith('/support/cases', payload);
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('customerId');
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('technicianId');
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('status');
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('resolutionReason');
  });

  it('reads who the case waits for and the next step, and keeps an older answer without them', async () => {
    api.get.mockResolvedValueOnce({ data: { data: { ...row, waitingOn: 'fixhome', nextStep: 'WAIT_FOR_REVIEW' } } });
    await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ waitingOn: 'fixhome', nextStep: 'WAIT_FOR_REVIEW' });
    api.get.mockResolvedValueOnce({ data: { data: row } });
    await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ waitingOn: null, nextStep: null });
    api.get.mockResolvedValueOnce({ data: { data: { ...row, waitingOn: 'someone', nextStep: 'DANCE' } } });
    await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ waitingOn: null, nextStep: null });
  });

  it('rejects unsupported server categories instead of rendering invented copy', async () => {
    api.get.mockResolvedValue({
      data: { data: [{ ...row, caseType: 'unknown_type' }], meta: { page: 1, limit: 20, total: 1, totalPages: 1 } },
    });
    await expect(supportCasesApi.listMine({ serviceOrderId: ORDER_ID })).rejects.toThrow(/không được hỗ trợ/);
  });
});

describe('V3 B01: consent contract (backend MySupportCaseDto at 07ec0f7)', () => {
  const PROPOSAL_ID = '33333333-3333-4333-8333-333333333333';
  const BOOKING_ID = '44444444-4444-4444-8444-444444444444';
  const NEW_ORDER_ID = '55555555-5555-4555-8555-555555555555';
  const COMMAND_ID = '66666666-6666-4666-8666-666666666666';
  const proposal = {
    id: PROPOSAL_ID, status: 'PENDING', version: 0, publicReason: 'FixHome đề xuất đặt lại với kỹ thuật viên khác.',
    proposedAt: '2026-12-21T02:10:00.000Z', decidedAt: null, canAccept: true, canDecline: true, acceptUnavailableReason: null,
  };

  it('maps the new steps, the proposal (version 0 is valid) and the server-only links', async () => {
    api.get.mockResolvedValueOnce({ data: { data: { ...row, status: 'in_review', waitingOn: 'customer', nextStep: 'CONFIRM_PROPOSAL', rebookProposal: proposal,
      rebookBookingId: null, rebookServiceOrderId: null, parentCaseId: null, canFollowUp: false } } });
    const pending = await supportCasesApi.getMine(CASE_ID);
    expect(pending).toMatchObject({ nextStep: 'CONFIRM_PROPOSAL', waitingOn: 'customer',
      rebookProposal: { id: PROPOSAL_ID, version: 0, canAccept: true, canDecline: true, acceptUnavailableReason: null } });
    for (const nextStep of ['WAIT_FOR_TECHNICIAN', 'VIEW_NEW_ORDER', 'CONFIRM_REBOOK']) {
      api.get.mockResolvedValueOnce({ data: { data: { ...row, nextStep, waitingOn: 'technician', rebookBookingId: BOOKING_ID, rebookServiceOrderId: NEW_ORDER_ID } } });
      await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ nextStep, waitingOn: 'technician', rebookBookingId: BOOKING_ID, rebookServiceOrderId: NEW_ORDER_ID });
    }
  });

  it('never builds an action from an unknown proposal status, a missing version or a flag the server did not send', async () => {
    api.get.mockResolvedValueOnce({ data: { data: { ...row, rebookProposal: { ...proposal, status: 'EXPIRED' } } } });
    await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ rebookProposal: { status: null, canAccept: false, canDecline: false } });
    api.get.mockResolvedValueOnce({ data: { data: { ...row, rebookProposal: { ...proposal, version: undefined } } } });
    await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ rebookProposal: null });
    api.get.mockResolvedValueOnce({ data: { data: { ...row, rebookProposal: { ...proposal, canAccept: undefined, acceptUnavailableReason: 'FixHome đang kiểm tra lại đơn này.' } } } });
    await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ rebookProposal: { canAccept: false, canDecline: true, acceptUnavailableReason: 'FixHome đang kiểm tra lại đơn này.' } });
    // An older server sends none of the new fields: the old shape still reads.
    api.get.mockResolvedValueOnce({ data: { data: row } });
    await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ rebookProposal: null, rebookBookingId: null, rebookServiceOrderId: null, parentCaseId: null, canFollowUp: false });
    // A link that is not an id is dropped, never shown.
    api.get.mockResolvedValueOnce({ data: { data: { ...row, rebookServiceOrderId: 'not-an-id' } } });
    await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ rebookServiceOrderId: null });
  });

  it('skips the short GET cache only when asked, for this case only', async () => {
    api.get.mockResolvedValue({ data: { data: row } });
    await supportCasesApi.getMine(CASE_ID, { fresh: true });
    expect(api.get).toHaveBeenLastCalledWith(`/support/cases/mine/${CASE_ID}`, { skipCache: true });
    api.get.mockResolvedValueOnce({ data: { data: [row], meta: { page: 1, limit: 20, total: 1, totalPages: 1 } } });
    await supportCasesApi.listMine({ serviceOrderId: ORDER_ID }, { fresh: true });
    expect(api.get).toHaveBeenLastCalledWith('/support/cases/mine', { params: { serviceOrderId: ORDER_ID }, skipCache: true });
  });

  it('sends accept and decline with commandId and the proposal version, nothing else', async () => {
    api.post.mockResolvedValue({ data: { data: { receipt: { outcome: 'ACCEPTED', rebookBookingId: BOOKING_ID }, case: {} }, meta: { replayed: true } } });
    await expect(supportCasesApi.acceptProposal(CASE_ID, PROPOSAL_ID, { commandId: COMMAND_ID, expectedVersion: 0 }))
      .resolves.toEqual({ replayed: true, outcome: 'ACCEPTED', rebookBookingId: BOOKING_ID });
    expect(api.post).toHaveBeenLastCalledWith(`/support/cases/mine/${CASE_ID}/rebook-proposals/${PROPOSAL_ID}/accept`, { commandId: COMMAND_ID, expectedVersion: 0 });
    await supportCasesApi.declineProposal(CASE_ID, PROPOSAL_ID, { commandId: COMMAND_ID, expectedVersion: 3, note: '  ' });
    expect(api.post).toHaveBeenLastCalledWith(`/support/cases/mine/${CASE_ID}/rebook-proposals/${PROPOSAL_ID}/decline`, { commandId: COMMAND_ID, expectedVersion: 3 });
    await supportCasesApi.declineProposal(CASE_ID, PROPOSAL_ID, { commandId: COMMAND_ID, expectedVersion: 3, note: ' Giữ thợ cũ ' });
    expect(api.post.mock.calls.at(-1)[1]).toEqual({ commandId: COMMAND_ID, expectedVersion: 3, note: 'Giữ thợ cũ' });
  });

  it('opens a follow-up on the closed case with its own command id', async () => {
    api.post.mockResolvedValue({ data: { data: { ...row, id: PROPOSAL_ID, parentCaseId: CASE_ID }, meta: { replayed: false } } });
    const created = await supportCasesApi.createFollowUp(CASE_ID, { commandId: COMMAND_ID, caseType: 'other', reason: '  Máy lại hỏng sau khi sửa  ' });
    expect(api.post).toHaveBeenLastCalledWith(`/support/cases/mine/${CASE_ID}/follow-up`, { commandId: COMMAND_ID, caseType: 'other', reason: 'Máy lại hỏng sau khi sửa' });
    expect(created).toMatchObject({ id: PROPOSAL_ID, parentCaseId: CASE_ID });
  });
});

describe('N01 + L03 scoped support cases', () => {
  const general = { ...row, caseType: 'other', serviceOrderId: null, scope: 'GENERAL', category: 'account_login' };

  it('reads scope and category on a case, and drops unknown values instead of failing', async () => {
    api.get.mockResolvedValue({ data: { data: general } });
    await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ scope: 'GENERAL', category: 'account_login' });
    api.get.mockResolvedValue({ data: { data: { ...row, scope: 'LATER', category: 'x' } } });
    await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ scope: null, category: null });
  });

  it('SM-03: reads what a quote dispute is about on the case and on the thread; anything else is null', async () => {
    const target = { type: 'ADDITIONAL_COST', id: 'c1' };
    api.get.mockResolvedValue({ data: { data: { ...row, caseType: 'quote_dispute', target } } });
    await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ target });
    api.get.mockResolvedValue({ data: { data: { ...row, target: { type: 'OTHER', id: 'c1' } } } });
    await expect(supportCasesApi.getMine(CASE_ID)).resolves.toMatchObject({ target: null });
    api.get.mockResolvedValue({ data: { data: [{ caseId: CASE_ID, scope: 'ORDER', caseType: 'quote_dispute', target }, { caseId: ORDER_ID, scope: 'ORDER' }], meta: {} } });
    expect((await supportCasesApi.listMyThreads()).data.map(t => t.target)).toEqual([target, null]);
  });

  it('lists the own threads uncached with the server unread count, dropping rows it cannot place', async () => {
    api.get.mockResolvedValue({ data: {
      data: [
        { caseId: CASE_ID, caseType: 'other', scope: 'GENERAL', category: 'wallet_payment', caseStatus: 'open', channel: 'customer',
          context: { serviceOrderId: null, orderCode: null, bookingId: null },
          lastMessage: { id: 'm1', preview: 'Chào bạn', createdAt: '2026-12-24T03:00:00.000Z', senderRole: 'service_manager', mine: false },
          unreadCount: 2, activityAt: '2026-12-24T03:00:00.000Z' },
        { caseId: '', scope: 'GENERAL' },
        { caseId: ORDER_ID, scope: 'UNKNOWN' },
      ],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1, unreadThreads: 1 },
    } });
    const page = await supportCasesApi.listMyThreads({ page: 1, limit: 80 });
    expect(api.get).toHaveBeenCalledWith('/support/cases/mine/threads', { params: { page: 1, limit: 50 }, skipCache: true });
    expect(page.data).toHaveLength(1);
    expect(page.data[0]).toMatchObject({ caseId: CASE_ID, scope: 'GENERAL', category: 'wallet_payment', unreadCount: 2,
      lastMessage: { id: 'm1', preview: 'Chào bạn', mine: false } });
    expect(page.unreadThreads).toBe(1);
  });

  it('creates a general case with only requestId, category and the trimmed message, and reports a replay', async () => {
    api.post.mockResolvedValue({ data: { data: { ...general, firstMessageId: 'm1', reused: false }, meta: { replayed: true } } });
    const result = await supportCasesApi.createGeneral({ requestId: ORDER_ID, category: 'account_login', message: '  Không đăng nhập được  ' });
    expect(api.post).toHaveBeenCalledWith('/support/cases/general', { requestId: ORDER_ID, category: 'account_login', message: 'Không đăng nhập được' });
    expect(result).toMatchObject({ replayed: true, reused: false, item: { id: CASE_ID, scope: 'GENERAL' } });
  });

  it('creates a historical appeal and reports the open one returned again', async () => {
    api.post.mockResolvedValue({ data: { data: { ...row, caseType: 'cancellation_review', scope: 'HISTORICAL_APPEAL', reused: true } } });
    const result = await supportCasesApi.createHistoricalAppeal({ requestId: CASE_ID, serviceOrderId: ORDER_ID, reason: 'Tôi đã đến đúng giờ ' });
    expect(api.post).toHaveBeenCalledWith('/support/cases/historical-appeals', { requestId: CASE_ID, serviceOrderId: ORDER_ID, reason: 'Tôi đã đến đúng giờ' });
    // Photos go along only when there are some: an older server refuses the field.
    api.post.mockClear();
    await supportCasesApi.createHistoricalAppeal({ requestId: CASE_ID, serviceOrderId: ORDER_ID, reason: 'Tôi đã đến đúng giờ', evidenceRefs: ['https://cdn.test/a.jpg'] });
    expect(api.post.mock.calls[0][1]).toEqual({ requestId: CASE_ID, serviceOrderId: ORDER_ID, reason: 'Tôi đã đến đúng giờ', evidenceRefs: ['https://cdn.test/a.jpg'] });
    expect(result).toMatchObject({ reused: true, replayed: false, item: { scope: 'HISTORICAL_APPEAL' } });
  });
});
