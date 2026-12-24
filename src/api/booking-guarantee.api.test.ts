import apiClient from './client';
import { bookingGuaranteeApi, guaranteeRefusal, readGuarantee, readTechnicianGuarantee } from './booking-guarantee.api';
import { bookingsApi } from './bookings.api';
import { normalizeCustomerWalletSummary } from './customer-wallet.api';
import { ordersApi } from './orders.api';

jest.mock('./client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const api = apiClient as unknown as { get: jest.Mock; post: jest.Mock };
beforeEach(() => jest.resetAllMocks());

const policy = { offered: true, amountVnd: 50000, policyVersion: 'BG1-50000', availableBalanceVnd: 20000, shortfallVnd: 30000, minTopUpVnd: 10000 };

it('reads the policy; not offered or missing fields mean no guarantee at all', async () => {
  api.get.mockResolvedValueOnce({ data: { data: policy } });
  expect((await bookingGuaranteeApi.policy()).policy).toEqual(policy);
  for (const data of [{ ...policy, offered: false }, { offered: true }, { ...policy, policyVersion: null }, null]) {
    api.get.mockResolvedValueOnce({ data: { data } });
    expect((await bookingGuaranteeApi.policy()).policy).toBeNull();
  }
});

it('contact before accepting is announced only on an explicit true, with or without a guarantee on offer', async () => {
  const read = async (data: unknown) => { api.get.mockResolvedValueOnce({ data: { data } }); return bookingGuaranteeApi.policy(); };
  expect(await read({ offered: false, invitedContact: true })).toEqual({ policy: null, invitedContact: true });
  for (const data of [policy, { ...policy, invitedContact: 'true' }, { offered: false, invitedContact: false }, null]) {
    expect((await read(data)).invitedContact).toBe(false);
  }
});

it('never turns an unknown state into "held"', () => {
  expect(readGuarantee({ id: 'g', amountVnd: 50000, status: 'SOMETHING' })?.status).toBeNull();
  expect(readGuarantee(null)).toBeNull();
  expect(readTechnicianGuarantee({})).toEqual({});
  expect(readTechnicianGuarantee({ guaranteeStatus: 'HELD' })).toEqual({ guaranteeStatus: 'UNKNOWN' });
  expect(readTechnicianGuarantee({ guaranteeStatus: 'NEW' })).toEqual({ guaranteeStatus: 'UNKNOWN' });
  expect(readTechnicianGuarantee({ guaranteeStatus: 'HELD', guaranteeAmountVnd: 50000 })).toEqual({ guaranteeStatus: 'HELD', guaranteeAmountVnd: 50000 });
});

it('recognises only the three guarantee refusals', () => {
  const error = (code: string, details?: object) => ({ response: { status: 409, data: { error: { code, details } } } });
  expect(guaranteeRefusal(error('GUARANTEE_INSUFFICIENT_BALANCE', { availableVnd: 1000, shortfallVnd: 49000 }))).toEqual({ kind: 'insufficient', availableVnd: 1000, shortfallVnd: 49000 });
  expect(guaranteeRefusal(error('GUARANTEE_NOT_OFFERED'))).toEqual({ kind: 'not_offered' });
  expect(guaranteeRefusal(error('CONFLICT'))).toBeNull();
  expect(guaranteeRefusal(new Error('network'))).toBeNull();
});

it('contact before accepting: a missing phone is not an error', async () => {
  api.post.mockResolvedValueOnce({ data: { data: { customerName: 'Lan', phone: null } } });
  expect(await bookingsApi.getInvitationContact('inv-1')).toEqual({ customerName: 'Lan', phone: null });
  expect(api.post.mock.calls[0][0]).toBe('/invitations/inv-1/contact');
  api.post.mockResolvedValueOnce({ data: { data: { conversationId: 'c-1' } } });
  expect(await bookingsApi.openInvitationConversation('inv-1')).toBe('c-1');
});

it('reject sends a reason only when there is one; report returns the case', async () => {
  api.post.mockResolvedValue({ data: { data: { supportCaseId: 'case-1', caseCode: 'HS-1' } } });
  await ordersApi.rejectQuotation('q-1', false);
  expect(api.post.mock.calls[0][1]).not.toHaveProperty('reason');
  await ordersApi.rejectQuotation('q-1', false, 'Giá cao');
  expect(api.post.mock.calls[1][1]).toMatchObject({ reason: 'Giá cao' });
  const body = { requestId: 'r-1', reason: 'Giá linh kiện quá cao' };
  expect(await ordersApi.reportQuotation('q-1', body)).toMatchObject({ supportCaseId: 'case-1', caseCode: 'HS-1' });
  expect(api.post).toHaveBeenLastCalledWith('/quotations/q-1/report', body);
  await ordersApi.acknowledgeQuoteDecline('q-1');
  expect(api.post.mock.calls[3][0]).toBe('/quotations/q-1/decline-acknowledgement');
});

it('wallet: held money and the two ledger types are read; an older answer has no held amount', () => {
  const tx = (type: string) => ({ id: type, type, amount: 50000, balanceAfter: 0, description: null, referenceType: null, referenceId: null, createdAt: '2026-12-24T00:00:00Z' });
  const summary = { balance: 0, transactions: [tx('guarantee_hold'), tx('guarantee_release')], meta: { page: 1, limit: 20, total: 2, totalPages: 1 } };
  expect(normalizeCustomerWalletSummary({ ...summary, heldVnd: 50000 })).toMatchObject({ heldVnd: 50000, transactions: [{ type: 'guarantee_hold' }, { type: 'guarantee_release' }] });
  expect(normalizeCustomerWalletSummary(summary).heldVnd).toBeUndefined();
});
