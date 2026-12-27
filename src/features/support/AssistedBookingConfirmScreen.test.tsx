import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import AssistedBookingConfirmScreen from './AssistedBookingConfirmScreen';
import { assistedBookingDraftsApi } from '../../api/assisted-booking-drafts.api';

const mockReplace = jest.fn();
// The optional guarantee: null = not offered, as on an older server.
let mockGuaranteePolicy: unknown = null;
let mockInvitedContact = false;
jest.mock('../../api/booking-guarantee.api', () => ({ ...jest.requireActual('../../api/booking-guarantee.api'), bookingGuaranteeApi: { policy: async () => ({ policy: mockGuaranteePolicy, invitedContact: mockInvitedContact }) } }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ replace: mockReplace, goBack: jest.fn(), navigate: jest.fn() }),
  useRoute: () => ({ params: { draftId: 'd-1' } }),
}));
jest.mock('./AssistedDraftCard', () => ({ AssistedDraftSummary: () => null }));
let mockPrimary: { label: string; onPress: () => unknown; disabled?: boolean } | undefined;
jest.mock('../order-flow/shared/TaskScreenShell', () => {
  const R = jest.requireActual('react');
  const { Text } = jest.requireActual('react-native');
  return {
    TaskScreenShell: ({ children, primary }: { children?: React.ReactNode; primary?: typeof mockPrimary }) => { mockPrimary = primary; return R.createElement(R.Fragment, null, children); },
    Section: ({ children }: { children?: React.ReactNode }) => R.createElement(R.Fragment, null, children),
    ReadOnlyNotice: ({ children }: { children?: React.ReactNode }) => R.createElement(Text, { testID: 'notice' }, children),
  };
});
jest.mock('../../utils/command-id', () => { let n = 0; return { newCommandId: () => `key-${++n}` }; });
jest.mock('../../api/assisted-booking-drafts.api', () => ({
  ...jest.requireActual('../../api/assisted-booking-drafts.api'),
  assistedBookingDraftsApi: { detail: jest.fn(), accept: jest.fn() },
}));
const api = assistedBookingDraftsApi as unknown as { detail: jest.Mock; accept: jest.Mock };

const quote = (price: number, fingerprint: string) => ({
  lines: [{ serviceId: 's-1', serviceName: 'Vệ sinh điều hòa', pricingMode: 'fixed', unitPriceVnd: price, quantity: 1, variantCode: null, scope: null }], computedAt: null, fingerprint,
});
const draft = (over: Record<string, unknown> = {}) => ({
  id: 'd-1', caseId: 'case-1', status: 'PENDING', version: 2, kind: 'booking', schedule: { date: '2026-12-26', slot: 'morning' }, quote: quote(150000, 'fp-1'),
  contextNote: null, expiresAt: null, decidedAt: null, declineNote: null, invalidatedReason: null, bookingId: null, visitGroupId: null,
  canAccept: true, canDecline: true, itemCount: null, address: null, currentQuote: quote(150000, 'fp-1'),
  availability: { slotValid: true, areaPaused: false, pendingVisitQuotaOk: true, customerSuspended: false }, quoteChanged: false, ...over,
});
const httpError = (status: number, data?: unknown) => Object.assign(new Error('http'), { response: status ? { status, data } : undefined });
const notices = (r: ReactTestRenderer) => r.root.findAllByProps({ testID: 'notice' }).map((n) => [].concat(n.props.children).join(''));
const press = () => act(async () => { await mockPrimary?.onPress(); });

beforeEach(() => { jest.clearAllMocks(); mockPrimary = undefined; });

it('accepts with key, version and the fingerprint shown, then opens the created booking in place', async () => {
  api.detail.mockResolvedValueOnce(draft());
  await act(async () => { create(<AssistedBookingConfirmScreen />); });
  expect(mockPrimary?.label).toBe('Xác nhận đặt dịch vụ');
  api.accept.mockResolvedValueOnce({ draft: null, bookingId: 'b-1', visitGroupId: null, replayed: false });
  await press();
  expect(api.accept).toHaveBeenCalledWith('d-1', { operationKey: 'key-1', expectedVersion: 2, quoteFingerprint: 'fp-1' });
  expect(mockReplace).toHaveBeenCalledWith('CustomerBookingDetail', { bookingId: 'b-1' });
});

it('409 price changed: books nothing, shows the new price and asks again with a new key and the new fingerprint', async () => {
  api.detail.mockResolvedValueOnce(draft()).mockResolvedValueOnce(draft({ version: 3, currentQuote: quote(180000, 'fp-2') }));
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<AssistedBookingConfirmScreen />); });
  api.accept.mockRejectedValueOnce(httpError(409, { error: { code: 'ASSISTED_DRAFT_QUOTE_CHANGED', details: { quote: quote(180000, 'fp-2'), version: 3 } } }));
  await press();
  expect(mockReplace).not.toHaveBeenCalled();
  expect(notices(r).join('\n')).toContain('Giá đã thay đổi');
  expect(mockPrimary?.label).toBe('Xác nhận với giá mới');
  api.accept.mockResolvedValueOnce({ draft: null, bookingId: null, visitGroupId: 'vg-1', replayed: false });
  await press();
  expect(api.accept).toHaveBeenLastCalledWith('d-1', { operationKey: 'key-3', expectedVersion: 3, quoteFingerprint: 'fp-2' });
  expect(api.accept.mock.calls[0][1].operationKey).not.toBe('key-3');
  expect(mockReplace).toHaveBeenCalledWith('CustomerVisit', { visitGroupId: 'vg-1' });
});

it('no reply keeps the same key ("Gửi lại"); an expired draft says so and disables the button', async () => {
  api.detail.mockResolvedValueOnce(draft());
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<AssistedBookingConfirmScreen />); });
  api.accept.mockRejectedValueOnce(httpError(0));
  await press();
  expect(mockPrimary?.label).toBe('Gửi lại');
  api.accept.mockRejectedValueOnce(httpError(409, { error: { code: 'SUPPORT_ACTION_UNAVAILABLE' } }));
  api.detail.mockResolvedValueOnce(draft({ status: 'EXPIRED', canAccept: false, canDecline: false }));
  await press();
  expect(api.accept.mock.calls[0][1].operationKey).toBe(api.accept.mock.calls[1][1].operationKey);
  expect(notices(r).join('\n')).toContain('hết hạn');
  expect(mockPrimary).toBeUndefined();
});

it('a guarantee chosen on a draft is sent as consent; left alone nothing is added', async () => {
  mockGuaranteePolicy = { offered: true, amountVnd: 50000, policyVersion: 'BG1-50000', availableBalanceVnd: 80000, shortfallVnd: 0, minTopUpVnd: 10000 };
  api.detail.mockResolvedValueOnce(draft());
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<AssistedBookingConfirmScreen />); });
  await act(async () => { r.root.findByProps({ testID: 'guarantee-hold' }).props.onPress(); });
  api.accept.mockResolvedValueOnce({ draft: null, bookingId: 'b-1', visitGroupId: null, replayed: false });
  await press();
  expect(api.accept.mock.calls[0][1]).toMatchObject({ guaranteeConsent: { policyVersion: 'BG1-50000' } });
  mockGuaranteePolicy = null;
});

it('says an invited technician may call only when the server allows it', async () => {
  const note = (r: ReactTestRenderer) => r.root.findAllByProps({ testID: 'booking-contact-note' }).length > 0;
  for (const allowed of [false, true]) {
    mockInvitedContact = allowed;
    api.detail.mockResolvedValueOnce(draft());
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<AssistedBookingConfirmScreen />); });
    expect(note(r)).toBe(allowed);
    await act(async () => r.unmount());
  }
  mockInvitedContact = false;
});
