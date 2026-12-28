import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import AssistedBookingConfirmScreen from './AssistedBookingConfirmScreen';
import { assistedBookingDraftsApi, type AssistedRequest } from '../../api/assisted-booking-drafts.api';
import { applyEdit, draftToEdit, sameEdit } from './assisted-draft-edit';

// PO 27/12/2026: the customer edits the draft, sees the new price, then confirms; the edited content travels with accept.
const mockReplace = jest.fn();
jest.mock('../../api/booking-guarantee.api', () => ({ ...jest.requireActual('../../api/booking-guarantee.api'), bookingGuaranteeApi: { policy: async () => ({ policy: null, invitedContact: false }) } }));
// The inspection fee policy: off, as on DEV today, unless a test turns it on.
const mockFeePolicy = jest.fn();
jest.mock('../../api/inspection-fee.api', () => ({ ...jest.requireActual('../../api/inspection-fee.api'), inspectionFeeApi: { policy: () => mockFeePolicy() } }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ replace: mockReplace, goBack: jest.fn(), navigate: jest.fn(), dispatch: jest.fn() }),
  useRoute: () => ({ params: { draftId: 'd-1' } }),
  usePreventRemove: jest.fn(),
}));
let mockDraftEvent: ((payload: unknown) => void) | null = null;
jest.mock('../../services/chat-socket.service', () => ({
  chatSocketService: { subscribe: (h: { onSupportChatDraft: (p: unknown) => void }) => { mockDraftEvent = h.onSupportChatDraft; return () => undefined; } },
}));
type MockAction = { label: string; onPress: () => unknown; disabled?: boolean } | undefined;
let mockPrimary: MockAction;
let mockSecondary: MockAction;
jest.mock('../order-flow/shared/TaskScreenShell', () => {
  const R = jest.requireActual('react');
  const { Text } = jest.requireActual('react-native');
  return {
    TaskScreenShell: ({ children, primary, secondary }: { children?: React.ReactNode; primary?: MockAction; secondary?: MockAction }) => {
      mockPrimary = primary; mockSecondary = secondary; return R.createElement(R.Fragment, null, children);
    },
    Section: ({ children, title }: { children?: React.ReactNode; title: string }) => R.createElement(R.Fragment, null, R.createElement(Text, null, title), children),
    ReadOnlyNotice: ({ children }: { children?: React.ReactNode }) => R.createElement(Text, { testID: 'notice' }, children),
  };
});
let mockSession: { onChange: (next: unknown) => void } | null = null;
jest.mock('../../components/BookingSessionPicker', () => ({ __esModule: true, default: (p: typeof mockSession) => { mockSession = p; return null; } }));
let mockDevice: { onChangeAttributes: (a: unknown) => void; onChangeVariantCode: (c: string | null) => void; onPreview: (p: unknown) => void } | null = null;
jest.mock('../../components/customer/ServiceDeviceDetails', () => ({ __esModule: true, default: (p: typeof mockDevice) => { mockDevice = p; return null; } }));
const mockService = { id: 's-1', code: 'legacy-ac', name: 'Vệ sinh điều hòa', pricingMode: 'fixed_price' };
jest.mock('../../api/services.api', () => ({ servicesApi: { getServiceById: jest.fn(async () => mockService) } }));
jest.mock('../../api/users.api', () => ({ usersApi: { getAddresses: jest.fn(async () => [
  { id: 'a-1', label: 'Nhà', line1: '1 Lê Lợi', ward: '', district: 'Quận 1', province: 'TP.HCM', lat: 10.7, lng: 106.7, isDefault: true },
  { id: 'a-2', label: 'Công ty', line1: '2 Hai Bà Trưng', ward: '', district: 'Quận 3', province: 'TP.HCM', lat: 10.8, lng: 106.6, isDefault: false },
]) } }));
jest.mock('../../utils/command-id', () => { let n = 0; return { newCommandId: () => `key-${++n}` }; });
jest.mock('../../api/assisted-booking-drafts.api', () => ({
  ...jest.requireActual('../../api/assisted-booking-drafts.api'),
  assistedBookingDraftsApi: { detail: jest.fn(), accept: jest.fn(), preview: jest.fn() },
}));
const api = assistedBookingDraftsApi as unknown as { detail: jest.Mock; accept: jest.Mock; preview: jest.Mock };

const quote = (price: number, fingerprint: string, quantity = 1) => ({
  lines: [{ serviceId: 's-1', serviceName: 'Vệ sinh điều hòa', pricingMode: 'fixed_price', unitPriceVnd: price, quantity, variantCode: null, scope: null }], computedAt: null, fingerprint,
});
const open = { slotValid: true, areaPaused: false, pendingVisitQuotaOk: true, customerSuspended: false };
const request: AssistedRequest = { kind: 'booking', data: { serviceId: 's-1', addressId: 'a-1', mode: 'scheduled', date: '2030-01-05', slot: 'morning', quantity: 1, description: 'Máy chảy nước' } };
const draft = (over: Record<string, unknown> = {}) => ({
  id: 'd-1', caseId: 'case-1', status: 'PENDING', version: 2, kind: 'booking', schedule: { date: '2030-01-05', slot: 'morning' }, quote: quote(150000, 'fp-1'),
  contextNote: null, expiresAt: null, decidedAt: null, declineNote: null, invalidatedReason: null, bookingId: null, visitGroupId: null, request,
  canAccept: true, canDecline: true, itemCount: null, address: { label: 'Nhà', text: '1 Lê Lợi', areaPaused: false }, currentQuote: quote(150000, 'fp-1'),
  availability: open, quoteChanged: false, ...over,
});
const httpError = (status: number, code?: string, details?: unknown, message?: string) => Object.assign(new Error('http'),
  { response: status ? { status, data: { error: { code, details, message } } } : undefined });
const text = (r: ReactTestRenderer) => JSON.stringify(r.toJSON());
const byId = (r: ReactTestRenderer, id: string) => r.root.findAll((n) => n.props.testID === id && (n.props.onPress || n.props.onChangeText))[0];
const primary = () => act(async () => { await mockPrimary?.onPress(); });
const secondary = () => act(async () => { await mockSecondary?.onPress(); });
const mounted: ReactTestRenderer[] = [];
async function openEditor(first = draft()) {
  api.detail.mockResolvedValueOnce(first);
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<AssistedBookingConfirmScreen />); });
  mounted.push(r);
  expect(mockSecondary?.label).toBe('Chỉnh sửa');
  await secondary();
  expect(mockPrimary?.label).toBe('Xem lại giá');
  return r;
}
/** Address 2, two units, evening, a note: everything but the service. */
async function editAll(r: ReactTestRenderer) {
  await act(async () => { byId(r, 'assisted-edit-address-a-2').props.onPress(); });
  await act(async () => { byId(r, 'assisted-edit-quantity-plus').props.onPress(); });
  await act(async () => { mockSession!.onChange({ mode: 'scheduled', date: '2030-01-06', slot: 'evening' }); });
  await act(async () => { byId(r, 'assisted-edit-note').props.onChangeText(' Gọi trước '); });
}
const editedRequest = { kind: 'booking', data: { ...request.data, addressId: 'a-2', quantity: 2, date: '2030-01-06', slot: 'evening', customerNote: 'Gọi trước' } };

beforeEach(() => { mockFeePolicy.mockReset().mockResolvedValue({ enabled: false, amountVnd: 0, policyVersion: 'IF1-0' }); jest.clearAllMocks(); Object.values(api).forEach((fn) => fn.mockReset()); mockPrimary = undefined; mockSecondary = undefined; mockDevice = null; Object.assign(mockService, { code: 'legacy-ac', pricingMode: 'fixed_price' }); });
afterEach(() => { act(() => { mounted.splice(0).forEach((r) => r.unmount()); }); });

it('edit → preview → accept: sends the edited request with the new fingerprint, and a lost reply is retried with the same key and content', async () => {
  const r = await openEditor();
  await editAll(r);
  api.preview.mockResolvedValueOnce({ quote: quote(150000, 'fp-2', 2), availability: open });
  await primary();
  expect(api.preview).toHaveBeenCalledWith('d-1', editedRequest);
  expect(mockPrimary?.label).toBe('Xác nhận đặt dịch vụ');
  ['Công ty', '06/01/2030', 'Gọi trước'].forEach((t) => expect(text(r)).toContain(t));
  api.accept.mockRejectedValueOnce(httpError(0));
  await primary();
  expect(mockPrimary?.label).toBe('Gửi lại');
  expect(mockSecondary?.disabled).toBe(true); // the content stays as sent
  api.accept.mockResolvedValueOnce({ draft: null, bookingId: 'b-1', visitGroupId: null, replayed: true });
  await primary();
  const [first, second] = api.accept.mock.calls.map((c) => c[1]);
  expect(first).toMatchObject({ expectedVersion: 2, quoteFingerprint: 'fp-2', request: editedRequest });
  expect(second).toEqual(first);
  expect(mockReplace).toHaveBeenCalledWith('CustomerBookingDetail', { bookingId: 'b-1' });
});

it('an edit put back to what FixHome sent is no edit: nothing is priced and accept has no request', async () => {
  const r = await openEditor();
  await act(async () => { byId(r, 'assisted-edit-quantity-plus').props.onPress(); });
  await act(async () => { byId(r, 'assisted-edit-quantity-minus').props.onPress(); });
  await primary();
  expect(api.preview).not.toHaveBeenCalled();
  api.accept.mockResolvedValueOnce({ draft: null, bookingId: 'b-1', visitGroupId: null, replayed: false });
  await primary();
  expect(api.accept.mock.calls[0][1]).not.toHaveProperty('request');
  expect(api.accept.mock.calls[0][1].quoteFingerprint).toBe('fp-1');
});

it('changed content after a refusal gets a new key; repeated taps send once', async () => {
  const r = await openEditor();
  await editAll(r);
  api.preview.mockResolvedValueOnce({ quote: quote(150000, 'fp-2', 2), availability: open });
  await primary();
  api.accept.mockRejectedValueOnce(httpError(422, 'VALIDATION_FAILED', undefined, 'Vui lòng mô tả sự cố để tiếp tục.'));
  api.detail.mockResolvedValue(draft());
  await primary();
  expect(text(r)).toContain('Vui lòng mô tả sự cố để tiếp tục.');
  await secondary();
  expect(byId(r, 'assisted-edit-note').props.value).toBe(' Gọi trước '); // the form keeps the customer's edit
  await act(async () => { byId(r, 'assisted-edit-note').props.onChangeText('Gọi sau 9 giờ'); });
  api.preview.mockResolvedValueOnce({ quote: quote(150000, 'fp-2', 2), availability: open });
  await primary();
  let settle!: (v: unknown) => void;
  api.accept.mockReturnValueOnce(new Promise((done) => { settle = done; }));
  await act(async () => { const tap = mockPrimary!.onPress; void tap(); void tap(); });
  expect(api.accept).toHaveBeenCalledTimes(2);
  expect(api.accept.mock.calls[1][1].operationKey).not.toBe(api.accept.mock.calls[0][1].operationKey);
  await act(async () => { settle({ draft: null, bookingId: 'b-1', visitGroupId: null, replayed: false }); });
});

it('409 price changed on an edit keeps the edit, shows the new price and confirms with its fingerprint', async () => {
  const r = await openEditor();
  await editAll(r);
  api.preview.mockResolvedValueOnce({ quote: quote(150000, 'fp-2', 2), availability: open });
  await primary();
  api.detail.mockResolvedValueOnce(draft());
  api.accept.mockRejectedValueOnce(httpError(409, 'ASSISTED_DRAFT_QUOTE_CHANGED', { version: 2, quote: quote(180000, 'fp-3', 2) }));
  await primary();
  expect(mockReplace).not.toHaveBeenCalled();
  expect(text(r)).toContain('Giá đã thay đổi');
  expect(mockPrimary?.label).toBe('Xác nhận với giá mới');
  api.accept.mockResolvedValueOnce({ draft: null, bookingId: 'b-1', visitGroupId: null, replayed: false });
  await primary();
  expect(api.accept.mock.calls[1][1]).toMatchObject({ quoteFingerprint: 'fp-3', request: editedRequest });
  expect(api.accept.mock.calls[1][1].operationKey).not.toBe(api.accept.mock.calls[0][1].operationKey);
});

it('FixHome revising the draft meanwhile drops the edit and says so; a refused preview keeps the form', async () => {
  const r = await openEditor();
  await editAll(r);
  api.preview.mockRejectedValueOnce(httpError(0));
  await primary();
  expect(text(r)).toContain('Chưa tính lại được giá');
  expect(mockPrimary?.label).toBe('Xem lại giá');
  api.preview.mockResolvedValueOnce({ quote: quote(150000, 'fp-2', 2), availability: { ...open, areaPaused: true } });
  await primary();
  expect(text(r)).toContain('đang tạm dừng nhận lịch');
  expect(mockPrimary?.disabled).toBe(true);
  api.detail.mockResolvedValueOnce(draft({ version: 3, currentQuote: quote(170000, 'fp-9') }));
  const event = { caseId: 'case-1', channel: 'customer', draft: { ...draft({ version: 3 }) } };
  await act(async () => { mockDraftEvent?.(event); });
  expect(text(r)).toContain('FixHome vừa cập nhật đơn nháp');
  api.accept.mockResolvedValueOnce({ draft: null, bookingId: 'b-1', visitGroupId: null, replayed: false });
  await primary();
  expect(api.accept.mock.calls[0][1]).toMatchObject({ expectedVersion: 3, quoteFingerprint: 'fp-9' });
  expect(api.accept.mock.calls[0][1]).not.toHaveProperty('request');
});

it('a catalog service waits for the server to confirm the device facts, then sends the chosen tier', async () => {
  Object.assign(mockService, { code: 'AC-01', pricingMode: 'inspection_required' });
  const r = await openEditor();
  await act(async () => { mockDevice!.onChangeAttributes({ acMounting: 'wall' }); mockDevice!.onChangeVariantCode(null); mockDevice!.onPreview(null); });
  await primary();
  expect(api.preview).not.toHaveBeenCalled();
  expect(text(r)).toContain('Chưa kiểm tra xong thông tin thiết bị');
  await act(async () => {
    mockDevice!.onPreview({ serviceId: 's-1', serviceCode: 'AC-01', status: 'FIXED_PRICE', bindingReady: true, selectedVariant: { variantCode: 'AC-01-02' } });
    mockDevice!.onChangeVariantCode('AC-01-02');
  });
  api.preview.mockResolvedValueOnce({ quote: quote(200000, 'fp-4'), availability: open });
  await primary();
  expect(api.preview.mock.calls[0][1].data).toMatchObject({ deviceAttributes: { acMounting: 'wall' }, selectedVariantCode: 'AC-01-02' });
});

it('an accepted draft opens its booking; without a stored request (older server) there is nothing to edit', async () => {
  api.detail.mockResolvedValueOnce(draft({ request: null }));
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<AssistedBookingConfirmScreen />); });
  mounted.push(r);
  expect(mockSecondary).toBeUndefined();
  api.detail.mockResolvedValueOnce(draft({ status: 'ACCEPTED', version: 3, bookingId: 'b-7', canAccept: false }));
  await act(async () => { mockDraftEvent?.({ caseId: 'case-1', channel: 'customer', draft: draft({ status: 'ACCEPTED', version: 3 }) }); });
  expect(mockPrimary?.label).toBe('Xem yêu cầu đặt lịch');
  await primary();
  expect(mockReplace).toHaveBeenCalledWith('CustomerBookingDetail', { bookingId: 'b-7' });
});

it('a visit keeps its other fields and patches each device; a tier worked out by the server is not an edit', () => {
  const visit: AssistedRequest = { kind: 'visit_group', data: { addressId: 'a-1', mode: 'scheduled', date: '2030-01-05', slot: 'morning', urgency: 'medium',
    items: [{ serviceId: 's-1', deviceLabel: 'Máy phòng ngủ', deviceAttributes: { acMounting: 'wall' } }, { serviceId: 's-2', description: 'Kêu to' }] } };
  const q = { ...quote(1, 'fp'), lines: [{ ...quote(1, 'fp').lines[0], variantCode: 'AC-01-01' }, { ...quote(1, 'fp').lines[0], serviceId: 's-2', serviceName: 'Sửa máy giặt' }] };
  const form = draftToEdit(visit, q);
  expect(form.items.map((i) => [i.serviceName, i.variantCode])).toEqual([['Vệ sinh điều hòa', 'AC-01-01'], ['Sửa máy giặt', null]]);
  expect(sameEdit(form, { ...form, note: '  ' })).toBe(true);
  const next = { ...form, items: [form.items[0], { ...form.items[1], description: 'Không vắt' }] };
  expect(sameEdit(form, next)).toBe(false);
  expect(applyEdit(visit, next)).toEqual({ kind: 'visit_group', data: { ...visit.data,
    items: [{ serviceId: 's-1', deviceLabel: 'Máy phòng ngủ', deviceAttributes: { acMounting: 'wall' }, selectedVariantCode: 'AC-01-01' }, { serviceId: 's-2', description: 'Không vắt' }] } });
});

it('SM-01: "Tới ngay" and a schedule replace each other whole: no date is left behind, and a change is priced again', async () => {
  const scheduled: AssistedRequest = { kind: 'booking', data: { ...request.data } };
  const now = applyEdit(scheduled, { ...draftToEdit(scheduled, null), schedule: { mode: 'urgent' } });
  expect(now.data).toMatchObject({ mode: 'urgent' });
  expect(now.data).not.toHaveProperty('date');
  expect(now.data).not.toHaveProperty('slot');
  const form = draftToEdit(now, null);
  expect(form.schedule).toEqual({ mode: 'urgent' });
  expect(sameEdit(form, draftToEdit(scheduled, null))).toBe(false);
  expect(applyEdit(now, { ...form, schedule: { mode: 'scheduled', date: '2030-01-06', slot: 'evening' } }).data).toMatchObject({ mode: 'scheduled', date: '2030-01-06', slot: 'evening' });

  const r = await openEditor();
  await act(async () => { mockSession!.onChange({ mode: 'urgent' }); });
  api.preview.mockResolvedValueOnce({ quote: quote(150000, 'fp-1'), availability: open });
  await primary();
  expect(api.preview.mock.calls[0][1].data).toEqual(now.data);
  expect(text(r)).toContain('Tới ngay');
});

it('a send with no reply that did arrive: the draft event replaces the doubt with the way to the booking', async () => {
  api.detail.mockResolvedValueOnce(draft());
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<AssistedBookingConfirmScreen />); });
  mounted.push(r);
  api.accept.mockRejectedValueOnce(httpError(0));
  await primary();
  expect(text(r)).toContain('Chưa chắc đã gửi được');
  api.detail.mockResolvedValueOnce(draft({ status: 'ACCEPTED', version: 3, visitGroupId: 'vg-1', canAccept: false }));
  await act(async () => { mockDraftEvent?.({ caseId: 'case-1', channel: 'customer', draft: draft({ status: 'ACCEPTED', version: 3 }) }); });
  expect(text(r)).not.toContain('Chưa chắc đã gửi được');
  expect(mockPrimary?.label).toBe('Xem yêu cầu đặt lịch');
  expect(api.accept).toHaveBeenCalledTimes(1);
});

it('inspection fee: an edit that brings a price after the inspection asks for the consent; a refusal keeps the edit, FixHome revising the draft drops the tick', async () => {
  mockFeePolicy.mockResolvedValue({ enabled: true, amountVnd: 50000, policyVersion: 'IF1-50000' });
  const onSite = (fingerprint: string) => ({ ...quote(0, fingerprint), lines: [{ ...quote(0, fingerprint).lines[0], pricingMode: 'inspection_required', unitPriceVnd: null }] });
  const checked = (r: ReactTestRenderer) => r.root.findAll((n) => n.props.testID === 'inspection-fee-accept' && !!n.props.accessibilityState)[0]?.props.accessibilityState.checked;
  const r = await openEditor();
  await editAll(r);
  api.preview.mockResolvedValueOnce({ quote: onSite('fp-i'), availability: open });
  await primary();
  expect(checked(r)).toBe(false);
  await act(async () => { byId(r, 'inspection-fee-accept').props.onPress(); });
  api.accept.mockRejectedValueOnce(httpError(409, 'INSPECTION_FEE_POLICY_CHANGED', { policy: { enabled: true, amountVnd: 70000, policyVersion: 'IF1-70000' } }));
  await primary();
  expect(checked(r)).toBe(false);
  expect(text(r)).toContain('Gọi trước');
  await act(async () => { byId(r, 'inspection-fee-accept').props.onPress(); });
  api.accept.mockRejectedValueOnce(httpError(429));
  await primary();
  expect(api.accept.mock.calls[1][1]).toMatchObject({ quoteFingerprint: 'fp-i', request: editedRequest, inspectionFeeConsent: { policyVersion: 'IF1-70000' } });
  expect(checked(r)).toBe(true);
  api.detail.mockResolvedValueOnce(draft({ version: 3, currentQuote: onSite('fp-9') }));
  await act(async () => { mockDraftEvent?.({ caseId: 'case-1', channel: 'customer', draft: draft({ version: 3 }) }); });
  expect(checked(r)).toBe(false);
  expect(mockPrimary?.disabled).toBe(true);
});
