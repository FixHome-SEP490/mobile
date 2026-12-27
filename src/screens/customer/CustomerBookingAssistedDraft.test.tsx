import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import CustomerBookingCreateScreen from './CustomerBookingCreateScreen';
import { assistedBookingDraftsApi } from '../../api/assisted-booking-drafts.api';
import { vnWallClockToDate } from '../../utils/vn-time';

// SM-02 (27/12/2026): "Đặt dịch vụ" on FixHome's draft opens the ordinary booking form, filled in; confirming only
// accepts that draft. The form's own behaviour for a customer booking alone is covered by the other suites.
const SERVICE = '11111111-1111-4111-8111-111111111111';
const HOME = '22222222-2222-4222-8222-222222222222';
const OFFICE = '44444444-4444-4444-8444-444444444444';
const UPLOAD = '8f9c9a41-bc0e-4a25-99a6-16e8d11c2c9a';

const mockNavigation = { goBack: jest.fn(), navigate: jest.fn(), replace: jest.fn(), reset: jest.fn(), addListener: jest.fn(() => () => undefined), isFocused: () => true };
jest.mock('@react-navigation/native', () => {
  const R = jest.requireActual('react');
  return {
    useFocusEffect: (run: () => void | (() => void)) => R.useEffect(run, [run]), usePreventRemove: jest.fn(),
    useNavigation: () => mockNavigation, useRoute: () => ({ key: 'r-1', params: { assistedDraft: 'd-1' } }),
  };
});
// An ordinary create of this customer is unsettled: it must neither block the draft nor be touched by it.
const mockCreateAttempt = jest.fn();
jest.mock('../../features/order-flow/runtime/entry-attempt-production', () => ({
  entryAttemptJournal: { restore: async () => undefined, blocked: () => true, list: () => [], subscribe: () => () => undefined },
  createProductionBookingAttempt: (...args: unknown[]) => mockCreateAttempt(...args),
}));
const mockCreateBooking = jest.fn();
jest.mock('../../api/bookings.api', () => ({ bookingsApi: { createBooking: (...a: unknown[]) => mockCreateBooking(...a), getMyBookingsPage: jest.fn(), getBooking: jest.fn() } }));
const mockSaveDraft = jest.fn();
jest.mock('../../api/booking-drafts.api', () => ({ ...jest.requireActual('../../api/booking-drafts.api'), bookingDraftsApi: { save: (...a: unknown[]) => mockSaveDraft(...a), submit: jest.fn() }, fetchCurrentBookingDraft: jest.fn() }));
const mockAuth = { isAuthenticated: true, user: { id: 'customer-a', role: 'customer' }, sessionGeneration: 1 };
jest.mock('../../store', () => ({ useAuthStore: Object.assign((pick: (s: typeof mockAuth) => unknown) => pick(mockAuth), { getState: () => mockAuth }) }));
const mockService = { id: SERVICE, name: 'Vệ sinh máy lạnh', categoryId: 'c-1', pricingMode: 'fixed_price', basePrice: 250000, fixedPrice: 250000, isActive: true, sortOrder: 1 };
const mockGetServices = jest.fn();
jest.mock('../../api/services.api', () => ({ servicesApi: { getServices: (...a: unknown[]) => mockGetServices(...a), getCategories: jest.fn(async () => []), getServiceById: jest.fn(async () => null) } }));
const mockAddress = (id: string, label: string, isDefault: boolean) => ({ id, userId: 'customer-a', label, line1: '12 Lê Lợi', ward: '', district: 'Quận 1', province: 'TP. Hồ Chí Minh', lat: 10.77, lng: 106.7, isDefault });
const mockGetAddresses = jest.fn();
jest.mock('../../api/users.api', () => ({ usersApi: { getAddresses: (...a: unknown[]) => mockGetAddresses(...a) } }));
const mockUpload = jest.fn();
jest.mock('../../api/media.api', () => ({ mediaApi: { uploadBookingPhoto: (...a: unknown[]) => mockUpload(...a) } }));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: async () => ({ granted: true }),
  launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: 'file:///a.jpg', fileName: 'a.jpg', mimeType: 'image/jpeg', fileSize: 1000 }] }),
}));
jest.mock('../../api/visit-groups.api', () => ({ ...jest.requireActual('../../api/visit-groups.api'), visitGroupsApi: { contact: async () => ({ enabled: true, deviceLimit: 3 }) } }));
let mockGuarantee: unknown = null;
jest.mock('../../api/booking-guarantee.api', () => ({ ...jest.requireActual('../../api/booking-guarantee.api'), bookingGuaranteeApi: { policy: async () => ({ policy: mockGuarantee, invitedContact: false }) } }));
let mockDraftEvent: ((payload: unknown) => void) | null = null;
jest.mock('../../services/chat-socket.service', () => ({ chatSocketService: { subscribe: (h: { onSupportChatDraft?: (p: unknown) => void }) => { if (h.onSupportChatDraft) mockDraftEvent = h.onSupportChatDraft; return () => undefined; } } }));
jest.mock('../../utils/command-id', () => { let n = 0; return { newCommandId: () => `key-${++n}` }; });
jest.mock('../../components/account/PhoneVerifyNotice', () => ({ __esModule: true, default: () => null }));
jest.mock('./CustomerBookingAddressEditor', () => ({ __esModule: true, default: () => null, getBookingAddressAttempt: () => undefined, clearBookingAddressAttempt: jest.fn(), rememberBookingAddressAttempt: jest.fn() }));
let mockSession: { value: unknown; onChange: (next: unknown) => void } | null = null;
jest.mock('../../components/BookingSessionPicker', () => ({ __esModule: true, default: (p: typeof mockSession) => { mockSession = p; return null; } }));
const mockPicker = jest.fn();
jest.mock('@gorhom/bottom-sheet', () => {
  const R = jest.requireActual('react'); const N = jest.requireActual('react-native');
  const BottomSheetModal = R.forwardRef((props: { children?: React.ReactNode }, ref: React.Ref<unknown>) => {
    R.useImperativeHandle(ref, () => ({ present: () => mockPicker(), dismiss: () => undefined })); return R.createElement(N.View, null, props.children);
  });
  return { BottomSheetBackdrop: () => null, BottomSheetFlatList: () => null, BottomSheetModal, BottomSheetScrollView: N.ScrollView, BottomSheetTextInput: N.TextInput };
});
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: jest.requireActual('react-native').View }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));
jest.mock('../../api/assisted-booking-drafts.api', () => ({
  ...jest.requireActual('../../api/assisted-booking-drafts.api'),
  assistedBookingDraftsApi: { detail: jest.fn(), preview: jest.fn(), accept: jest.fn() },
}));
const api = assistedBookingDraftsApi as unknown as Record<'detail' | 'preview' | 'accept', jest.Mock>;

const quote = (price: number, fingerprint: string, quantity = 2) => ({
  lines: [{ serviceId: SERVICE, serviceName: 'Vệ sinh máy lạnh', pricingMode: 'fixed_price', unitPriceVnd: price, quantity, variantCode: null, scope: null }], computedAt: null, fingerprint,
});
const open = { slotValid: true, areaPaused: false, pendingVisitQuotaOk: true, customerSuspended: false };
const urgentData = { serviceId: SERVICE, addressId: OFFICE, mode: 'urgent', quantity: 2, description: 'Máy chảy nước', customerNote: 'Gọi trước' };
const draft = (over: Record<string, unknown> = {}) => ({
  id: 'd-1', caseId: 'case-1', status: 'PENDING', version: 1, kind: 'booking', schedule: { mode: 'urgent', date: null, slot: null }, quote: quote(250000, 'fp-1'),
  contextNote: 'Anh xem giúp em', expiresAt: null, decidedAt: null, declineNote: null, invalidatedReason: null, bookingId: null, visitGroupId: null,
  request: { kind: 'booking', data: urgentData }, canAccept: true, canDecline: true, itemCount: null, address: null, currentQuote: quote(250000, 'fp-1'),
  availability: open, quoteChanged: false, ...over,
});
const httpError = (status: number, code?: string, details?: unknown, message?: string) => Object.assign(new Error('http'), { response: status ? { status, data: { error: { code, details, message } } } : undefined });
const booked = { draft: null, bookingId: 'b-1', visitGroupId: null, replayed: false };

let r: ReactTestRenderer;
const shown = () => r.root.findAllByType(Text).map((t) => [t.props.children].flat(5).filter((c) => typeof c === 'string' || typeof c === 'number').join('')).join('\n');
const button = (label: string) => r.root.findAll((n) => typeof n.props.onPress === 'function' && (n.props.accessibilityLabel === label || n.props.testID === label))[0];
const tap = (label: string) => act(async () => { await button(label).props.onPress(); });
const start = async (first = draft()) => {
  api.detail.mockResolvedValue(first);
  await act(async () => { r = create(<CustomerBookingCreateScreen />); });
};
const CONFIRM = 'Xác nhận đặt dịch vụ';
/** From the first step to the last one, where the price of what will be sent is read. */
const toReview = async () => { await tap('Tiếp tục: Chọn địa chỉ'); await tap('Xem lại yêu cầu'); };

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(vnWallClockToDate(2026, 12, 27, 8, 0));
  jest.clearAllMocks();
  Object.values(api).forEach((fn) => fn.mockReset());
  mockGuarantee = null; mockSession = null;
  mockGetServices.mockResolvedValue({ data: [mockService], total: 1 });
  mockGetAddresses.mockResolvedValue([mockAddress(HOME, 'Nhà', true), mockAddress(OFFICE, 'Công ty', false)]);
  mockUpload.mockResolvedValue({ uploadId: UPLOAD });
  api.preview.mockResolvedValue({ quote: quote(250000, 'fp-1'), availability: open });
});
afterEach(async () => {
  await act(async () => { r.unmount(); });
  // Whatever happened, this form never creates a booking or a draft of its own.
  expect(mockCreateBooking).not.toHaveBeenCalled();
  expect(mockCreateAttempt).not.toHaveBeenCalled();
  expect(mockSaveDraft).not.toHaveBeenCalled();
  jest.useRealTimers();
});

it('opens filled from the server, "Tới ngay" included, and accepts the draft as FixHome wrote it', async () => {
  await start();
  expect(api.detail).toHaveBeenCalledWith('d-1');
  expect(shown()).toContain('FixHome đã điền sẵn đơn này');
  expect(shown()).toContain('Anh xem giúp em');
  expect(r.root.findByProps({ accessibilityLabel: 'Mô tả sự cố' }).props.value).toBe('Máy chảy nước');
  // The service is fixed, one device only, and the customer's own draft is not offered.
  expect(button('Dịch vụ FixHome đã chọn: Vệ sinh máy lạnh').props.disabled).toBe(true);
  for (const id of ['booking-multi-device', 'booking-draft-save']) expect(button(id)).toBeUndefined();
  expect(mockPicker).not.toHaveBeenCalled();
  expect(api.accept).not.toHaveBeenCalled();
  await tap('Tiếp tục: Chọn địa chỉ');
  expect(shown()).toContain('Công ty'); // the draft's address, not the default one
  expect(mockSession!.value).toEqual({ mode: 'urgent' });
  await tap('Xem lại yêu cầu');
  expect(api.preview).toHaveBeenCalledWith('d-1', { kind: 'booking', data: urgentData });
  expect(shown()).toContain('Tới ngay');
  expect(shown()).toMatch(/2 × 250\.000/);
  api.accept.mockResolvedValueOnce(booked);
  await tap(CONFIRM);
  expect(api.accept).toHaveBeenCalledWith('d-1', { operationKey: expect.any(String), expectedVersion: 1, quoteFingerprint: 'fp-1' });
  expect(mockNavigation.replace).toHaveBeenCalledWith('CustomerBookingDetail', { bookingId: 'b-1' });
});

it('sends what the customer changed, the new schedule and the photo; the photo is not part of the price', async () => {
  await start();
  await tap('assisted-quantity-plus');
  await tap('Thêm ảnh sự cố');
  await tap('Tiếp tục: Chọn địa chỉ');
  await act(async () => { mockSession!.onChange({ mode: 'scheduled', date: '2026-12-29', slot: 'morning' }); });
  api.preview.mockResolvedValueOnce({ quote: quote(250000, 'fp-3', 3), availability: open });
  await tap('Xem lại yêu cầu');
  const data = { ...urgentData, mode: 'scheduled', date: '2026-12-29', slot: 'morning', quantity: 3 };
  expect(api.preview).toHaveBeenCalledWith('d-1', { kind: 'booking', data });
  expect(mockUpload).not.toHaveBeenCalled();
  api.accept.mockResolvedValueOnce(booked);
  await tap(CONFIRM);
  expect(api.accept.mock.calls[0][1]).toMatchObject({ quoteFingerprint: 'fp-3', request: { kind: 'booking', data: { ...data, photoUploadIds: [UPLOAD] } } });
});

it('a double tap with no photo to upload sends one accept', async () => {
  await start();
  await toReview();
  let done!: (v: unknown) => void;
  api.accept.mockReturnValue(new Promise((resolve) => { done = resolve; }));
  const press = button(CONFIRM).props.onPress;
  await act(async () => { press(); press(); });
  await act(async () => { done(booked); });
  expect(api.accept).toHaveBeenCalledTimes(1);
  expect(mockNavigation.replace).toHaveBeenCalledTimes(1);
});

it('two taps send once; a lost reply is sent again with the same key, content and photo', async () => {
  await start();
  await tap('Thêm ảnh sự cố');
  await toReview();
  let fail!: (e: unknown) => void;
  api.accept.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
  const press = button(CONFIRM).props.onPress;
  await act(async () => { press(); press(); });
  expect(api.accept).toHaveBeenCalledTimes(1);
  await act(async () => { fail(httpError(0)); });
  expect(shown()).toContain('Chưa chắc đã gửi được');
  expect(button('Chỉnh sửa').props.disabled).toBe(true);
  api.accept.mockResolvedValueOnce({ ...booked, replayed: true });
  await tap('Gửi lại');
  expect(api.accept.mock.calls[1]).toEqual(api.accept.mock.calls[0]);
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockNavigation.replace).toHaveBeenCalledTimes(1);
});

it('opened again after a reply that was lost: the draft reads as booked and only leads to the booking', async () => {
  await start(draft({ status: 'ACCEPTED', version: 2, canAccept: false, bookingId: 'b-1' }));
  expect(button(CONFIRM)).toBeUndefined();
  expect(button('Tiếp tục: Chọn địa chỉ')).toBeUndefined();
  await tap('assisted-booking-open');
  expect(mockNavigation.replace).toHaveBeenCalledWith('CustomerBookingDetail', { bookingId: 'b-1' });
  expect(api.accept).not.toHaveBeenCalled();
});

it('a draft confirmed elsewhere meanwhile: 409 reads it again and shows the booking instead of trying once more', async () => {
  await start();
  await toReview();
  api.detail.mockResolvedValue(draft({ status: 'ACCEPTED', version: 2, canAccept: false, bookingId: 'b-9' }));
  api.accept.mockRejectedValueOnce(httpError(409, 'SUPPORT_ACTION_UNAVAILABLE'));
  await tap(CONFIRM);
  expect(button(CONFIRM)).toBeUndefined();
  expect(button('assisted-booking-open')).toBeDefined();
});

it.each([['WITHDRAWN', 'đã rút lại'], ['EXPIRED', 'đã hết hạn'], ['DECLINED', 'đã từ chối'], ['INVALIDATED', 'không còn hiệu lực']])('%s: says so and offers no way to book', async (status, words) => {
  await start(draft({ status, canAccept: false }));
  expect(shown()).toContain(words);
  for (const id of ['Tiếp tục: Chọn địa chỉ', 'assisted-booking-open', CONFIRM]) expect(button(id)).toBeUndefined();
});

it('a new price books nothing: it is shown and confirmed again with a new key', async () => {
  await start();
  await toReview();
  api.accept.mockRejectedValueOnce(httpError(409, 'ASSISTED_DRAFT_QUOTE_CHANGED', { version: 1, quote: quote(300000, 'fp-2') }));
  await tap(CONFIRM);
  expect(mockNavigation.replace).not.toHaveBeenCalled();
  expect(shown()).toMatch(/Giá đã thay đổi[\s\S]*250\.000[\s\S]*→[\s\S]*300\.000/);
  api.accept.mockResolvedValueOnce(booked);
  await tap('Xác nhận với giá mới');
  const [first, second] = api.accept.mock.calls.map((c) => c[1]);
  expect(second.quoteFingerprint).toBe('fp-2');
  expect(second.operationKey).not.toBe(first.operationKey);
});

it('FixHome sends another version while the form is open: the new content is filled in and has to be reviewed', async () => {
  await start();
  await toReview();
  const next = draft({ version: 2, request: { kind: 'booking', data: { ...urgentData, mode: 'scheduled', date: '2026-12-30', slot: 'evening', description: 'Máy kêu to' } } });
  api.detail.mockResolvedValue(next);
  await act(async () => { mockDraftEvent!({ caseId: 'case-1', channel: 'customer', draft: next }); });
  expect(button(CONFIRM)).toBeUndefined();
  expect(shown()).toContain('FixHome vừa cập nhật đơn nháp');
  expect(r.root.findByProps({ accessibilityLabel: 'Mô tả sự cố' }).props.value).toBe('Máy kêu to');
  await tap('Tiếp tục: Chọn địa chỉ');
  expect(mockSession!.value).toEqual({ mode: 'scheduled', date: '2026-12-30', slot: 'evening' });
});

it('says why it cannot be confirmed: two visits already waiting, a locked account, a session that is gone', async () => {
  await start();
  await tap('Tiếp tục: Chọn địa chỉ');
  for (const [check, words] of [[{ pendingVisitQuotaOk: false }, 'đủ số lịch chờ'], [{ customerSuspended: true }, 'tạm khóa đặt lịch'], [{ slotValid: false }, 'chọn buổi khác']] as const) {
    api.preview.mockResolvedValueOnce({ quote: quote(250000, 'fp-1'), availability: { ...open, ...check } });
    await tap('Xem lại yêu cầu');
    expect(shown()).toContain(words);
    expect(button(CONFIRM).props.disabled).toBe(true);
    await tap('Chỉnh sửa');
  }
  api.preview.mockResolvedValueOnce({ quote: quote(250000, 'fp-1'), availability: open });
  await tap('Xem lại yêu cầu');
  api.accept.mockRejectedValueOnce(httpError(409, 'PENDING_VISIT_LIMIT_REACHED', undefined, 'Bạn đã có 2 lịch đang chờ.'));
  await tap(CONFIRM);
  expect(shown()).toContain('Bạn đã có 2 lịch đang chờ.');
  expect(mockNavigation.replace).not.toHaveBeenCalled();
});

it('the guarantee stays the customer\'s choice: sent only when chosen', async () => {
  mockGuarantee = { offered: true, amountVnd: 50000, policyVersion: 'BG1-50000', availableBalanceVnd: 80000, shortfallVnd: 0, minTopUpVnd: 10000 };
  await start();
  await toReview();
  await tap('guarantee-hold');
  api.accept.mockResolvedValueOnce(booked);
  await tap(CONFIRM);
  expect(api.accept.mock.calls[0][1]).toMatchObject({ guaranteeConsent: { policyVersion: 'BG1-50000' } });
});

it('a removed address is not replaced by another one, and a failed price can be read again', async () => {
  mockGetAddresses.mockResolvedValue([mockAddress(HOME, 'Nhà', true)]);
  await start();
  await tap('Tiếp tục: Chọn địa chỉ');
  expect(shown()).toContain('Chọn địa chỉ...');
  await tap('Xem lại yêu cầu');
  expect(api.preview).not.toHaveBeenCalled();
  await act(async () => { r.unmount(); });
  mockGetAddresses.mockResolvedValue([mockAddress(OFFICE, 'Công ty', false)]);
  await start();
  await tap('Tiếp tục: Chọn địa chỉ');
  api.preview.mockRejectedValueOnce(httpError(0));
  await tap('Xem lại yêu cầu');
  expect(button(CONFIRM).props.disabled).toBe(true);
  await tap('assisted-booking-price-retry');
  expect(button(CONFIRM).props.disabled).toBe(false);
});

it('several devices go to their own review; someone else\'s draft and a failed read never show a form', async () => {
  await start(draft({ kind: 'visit_group', request: { kind: 'visit_group', data: { items: [] } } }));
  await tap('assisted-booking-several');
  expect(mockNavigation.replace).toHaveBeenCalledWith('AssistedBookingConfirm', { draftId: 'd-1' });
  await act(async () => { r.unmount(); });
  api.detail.mockReset(); api.detail.mockRejectedValueOnce(httpError(404));
  await act(async () => { r = create(<CustomerBookingCreateScreen />); });
  expect(shown()).toContain('Không tìm thấy đơn nháp này');
  await act(async () => { r.unmount(); });
  api.detail.mockRejectedValueOnce(httpError(0)).mockResolvedValue(draft());
  await act(async () => { r = create(<CustomerBookingCreateScreen />); });
  await tap('assisted-booking-retry');
  expect(shown()).toContain('FixHome đã điền sẵn đơn này');
});
