// VNPay top-up from the booking review and back, on the real navigator: the customer lands on the same step with the form
// as it was, nothing is booked on its own, and what the way back can break (lists, choice, draft) is checked here.
import React from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import CustomerBookingCreateScreen, { clearBookingCreateRuntimeForTest } from './CustomerBookingCreateScreen';
import CustomerWalletScreen from '../../features/order-flow/customer/CustomerWalletScreen';
import { handleWalletUrl } from '../../navigation/customer-wallet-return';
import { bookingDraftsApi } from '../../api/booking-drafts.api';
import { visitGroupsApi } from '../../api/visit-groups.api';
import { vnWallClockToDate } from '../../utils/vn-time';

const mockAuthState = { isAuthenticated: true, user: { id: 'customer-a', role: 'customer' }, sessionGeneration: 1 };
const mockGetServices = jest.fn();
const mockGetAddresses = jest.fn();
const mockCreateBooking = jest.fn();
const mockPolicy = jest.fn();

jest.mock('../../store', () => ({ useAuthStore: Object.assign((select: (s: unknown) => unknown) => select(mockAuthState), { getState: () => mockAuthState }) }));
jest.mock('../../store/auth.store', () => ({ useAuthStore: Object.assign((select: (s: unknown) => unknown) => select(mockAuthState), { getState: () => mockAuthState, subscribe: () => () => undefined }) }));
jest.mock('../../features/order-flow/runtime/entry-attempt-production', () => ({
  entryAttemptJournal: { restore: async () => undefined, blocked: () => false, list: () => [], subscribe: () => () => undefined },
  createProductionBookingAttempt: (_isCurrent: unknown, viaDraft?: (dto: unknown) => Promise<{ id: string }>) => ({
    create: async (_owner: string, dto: unknown) => ({ phase: 'resolved', bookingId: (await (viaDraft ?? mockCreateBooking)(dto)).id }),
  }),
}));
jest.mock('../../api/bookings.api', () => ({ bookingsApi: { getMyBookingsPage: async () => ({ data: [], total: 0 }) } }));
jest.mock('../../api/services.api', () => ({ servicesApi: { getServices: () => mockGetServices(), getCategories: async () => [], getServiceById: jest.fn() } }));
jest.mock('../../api/users.api', () => ({ usersApi: { getAddresses: () => mockGetAddresses() } }));
jest.mock('../../api/media.api', () => ({ mediaApi: { uploadBookingPhoto: jest.fn() } }));
jest.mock('../../api/geo.api', () => ({ geoApi: { autocomplete: jest.fn(), reverse: jest.fn() } }));
jest.mock('../../api/booking-guarantee.api', () => ({ ...jest.requireActual('../../api/booking-guarantee.api'), bookingGuaranteeApi: { policy: () => mockPolicy() } }));
jest.mock('../../components/InspectionFeeConsent', () => ({
  useInspectionFeeConsent: () => ({ blocked: () => false, consentFor: () => undefined, onPolicyChanged: async () => undefined }), InspectionFeeConsent: () => null,
}));
jest.mock('../../components/AddressMap', () => ({ __esModule: true, default: () => null, Marker: () => null }));
jest.mock('../../components/CategoryPills', () => ({ __esModule: true, default: () => null }));
jest.mock('../../features/order-flow/customer/useCustomerWallet', () => ({
  useCustomerWallet: () => ({ controller: { verify: async () => undefined }, state: { phase: 'idle', confirmation: null, summary: { status: 'unloaded', requestSeq: 0 }, urlReady: false, message: null } }),
}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-location', () => ({ Accuracy: { Balanced: 3 } }));
jest.mock('@expo/ui/community/datetime-picker', () => ({ DateTimePicker: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));
jest.mock('react-native-safe-area-context', () => {
  const actual = jest.requireActual('react-native-safe-area-context');
  return { ...actual, SafeAreaView: jest.requireActual('react-native').View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
jest.mock('@gorhom/bottom-sheet', () => {
  const R = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  const BottomSheetModal = R.forwardRef((props: { children?: React.ReactNode }, ref: React.Ref<unknown>) => {
    R.useImperativeHandle(ref, () => ({ present: () => undefined, dismiss: () => undefined }));
    return R.createElement(Native.View, null, props.children);
  });
  BottomSheetModal.displayName = 'BottomSheetModal';
  return { BottomSheetBackdrop: () => null, BottomSheetFlatList: Native.FlatList, BottomSheetModal, BottomSheetScrollView: Native.ScrollView, BottomSheetTextInput: Native.TextInput };
});

const SERVICE = { id: '11111111-1111-4111-8111-111111111111', name: 'Sửa máy lạnh', categoryId: 'c', pricingMode: 'fixed_price', basePrice: 250000, fixedPrice: 250000, isActive: true, sortOrder: 1 };
const WASHER = { ...SERVICE, id: 'cccccccc-3333-4333-8333-cccccccccccc', name: 'Sửa máy giặt', sortOrder: 2 };
const ADDRESS = { id: '22222222-2222-4222-8222-222222222222', userId: 'customer-a', label: 'Nhà riêng', line1: '12 Đường Hoa', ward: 'Phường 1', district: 'Quận 3', province: 'TP. Hồ Chí Minh', lat: 10.7769, lng: 106.7009, isDefault: true };
const enough = { offered: true, amountVnd: 50000, policyVersion: 'BG1-50000', availableBalanceVnd: 60000, shortfallVnd: 0, minTopUpVnd: 10000 };
const short = { ...enough, availableBalanceVnd: 20000, shortfallVnd: 30000 };
const offers = (policy: unknown) => mockPolicy.mockResolvedValue({ policy, invitedContact: false });
const savedDraft = (version: number) => ({ id: 'draft-1', version, expiresAt: '2026-10-27T01:00:00.000Z', snapshot: {} });
const draftConflict = { response: { status: 409, data: { error: { code: 'CONFLICT' } } } };

const Stack = createNativeStackNavigator();
const nav = createNavigationContainerRef<Record<string, object | undefined>>();
let tree: ReactTestRenderer;
let current: jest.SpyInstance; let save: jest.SpyInstance; let submit: jest.SpyInstance; let createVisit: jest.SpyInstance;

const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
const words = (node: ReactTestInstance = tree.root) => node.findAllByType(Text).map((n) => [n.props.children].flat(3).filter((c) => typeof c !== 'object').join('')).join('\n');
const byId = (id: string) => tree.root.findAll((n) => n.props.testID === id && typeof n.props.onPress === 'function')[0];
const button = (label: string) => tree.root.findAll((n) => n.type === TouchableOpacity && words(n).trim() === label)[0];
const press = (node: ReactTestInstance) => act(async () => { node.props.onPress(); await settle(); });
const routes = () => nav.getRootState()?.routes.map((r) => r.name);
const onReview = () => tree.root.findAll((n) => /^(visit|booking)-review-full-screen$/.test(String(n.props.testID))).length > 0;

/** From the form to the last review: one device, or two when `visit`. */
async function toReview(visit = false) {
  const devices = [{ serviceId: SERVICE.id, description: 'Máy lạnh chảy nước' }, { serviceId: WASHER.id, description: 'Máy giặt không vắt' }];
  const prefill = { serviceId: SERVICE.id, description: 'Máy lạnh chảy nước', ...(visit ? { aiSessionId: 'session-1', devices } : {}) };
  await act(async () => {
    tree = create(
      <NavigationContainer ref={nav}>
        <Stack.Navigator screenOptions={{ headerShown: false }}>
          <Stack.Screen name="CustomerBookingCreate" component={CustomerBookingCreateScreen as React.ComponentType<object>} initialParams={{ prefill }} />
          <Stack.Screen name="CustomerWallet" component={CustomerWalletScreen as React.ComponentType<object>} />
          <Stack.Screen name="CustomerMain">{() => null}</Stack.Screen>
          <Stack.Screen name="CustomerMatching">{() => null}</Stack.Screen>
          <Stack.Screen name="CustomerVisit">{() => null}</Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>,
    );
    await settle();
  });
  await press(button('Tiếp tục: Chọn địa chỉ'));
  await press(byId('session-slot-afternoon'));
  await press(button(visit ? 'Xem lại 2 thiết bị' : 'Xem lại yêu cầu'));
  expect(onReview()).toBe(true);
}
/** Taps "Nạp thêm qua VNPay", then VNPay sends the customer back through the wallet link. */
async function topUpAndReturnToWallet() {
  await press(byId('guarantee-hold'));
  await press(byId('guarantee-top-up'));
  await act(async () => {
    handleWalletUrl('fixhome://app/wallet?payment=success', { authenticated: true, role: 'customer' },
      { ready: true, hasWalletRoute: true, navigate: (name) => nav.navigate(name) });
    await settle();
  });
}
const back = () => act(async () => { nav.goBack(); await settle(); });

beforeEach(() => {
  jest.useFakeTimers().setSystemTime(vnWallClockToDate(2026, 9, 27, 8, 0));
  jest.clearAllMocks();
  mockGetServices.mockReset().mockResolvedValue({ data: [SERVICE, WASHER], total: 2 });
  mockGetAddresses.mockReset().mockResolvedValue([ADDRESS]);
  mockCreateBooking.mockResolvedValue({ id: 'booking-1' });
  jest.spyOn(visitGroupsApi, 'contact').mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: null });
  createVisit = jest.spyOn(visitGroupsApi, 'create').mockResolvedValue({ id: 'visit-1', leadBookingId: 'booking-1' } as never);
  current = jest.spyOn(bookingDraftsApi, 'current').mockResolvedValue(null);
  save = jest.spyOn(bookingDraftsApi, 'save').mockImplementation(async (_s, version) => savedDraft((version ?? 0) + 1));
  submit = jest.spyOn(bookingDraftsApi, 'submit').mockResolvedValue({ kind: 'booking', bookingId: 'booking-1', visitGroupId: null });
  offers(short);
});
afterEach(async () => {
  await act(async () => tree.unmount());
  clearBookingCreateRuntimeForTest('customer-a');
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('one device: the wallet opens over the booking, and coming back shows the same review with the new balance', async () => {
  await toReview();
  await topUpAndReturnToWallet();
  // The return link opened the same wallet, which still says how to go on.
  expect(routes()).toEqual(['CustomerBookingCreate', 'CustomerWallet']);
  expect(words()).toContain('Nạp xong, bấm quay lại để tiếp tục đặt lịch.');
  offers(enough);
  await back();
  expect(routes()).toEqual(['CustomerBookingCreate']);
  expect(onReview()).toBe(true);
  expect(words()).toContain('Máy lạnh chảy nước');
  expect(byId('guarantee-hold').props.selected).toBe(true);
  expect(words(tree.root.findByProps({ testID: 'guarantee-amounts' }))).toMatch(/Còn lại sau khi giữ\n10\.000/);
  // Nothing is sent by itself; one confirmation books once, with the consent, through the draft kept on the way out.
  expect(mockCreateBooking).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  await press(button('Xác nhận đặt lịch'));
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0]).toEqual(['draft-1', expect.objectContaining({ expectedVersion: 1, request: { kind: 'booking', data: expect.objectContaining({ description: 'Máy lạnh chảy nước', guaranteeConsent: { policyVersion: 'BG1-50000' } }) } })]);
  expect(mockCreateBooking).not.toHaveBeenCalled();
});

it('the form is kept as a draft on the way out; a second top-up writes the same draft again', async () => {
  await toReview();
  await topUpAndReturnToWallet();
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0]).toEqual([expect.objectContaining({ addressId: ADDRESS.id, items: [expect.objectContaining({ serviceId: SERVICE.id, description: 'Máy lạnh chảy nước' })] }), null]);
  await back();
  await press(byId('guarantee-top-up'));
  expect(save.mock.calls[1][1]).toBe(1);
  expect(routes()).toEqual(['CustomerBookingCreate', 'CustomerWallet']);
});

it('another draft already waiting is never replaced, and the top-up opens all the same', async () => {
  current.mockResolvedValue({ ...savedDraft(7), id: 'other-draft' });
  await toReview();
  await topUpAndReturnToWallet();
  expect(save).not.toHaveBeenCalled();
  expect(routes()).toEqual(['CustomerBookingCreate', 'CustomerWallet']);
  offers(enough);
  await back();
  await press(button('Xác nhận đặt lịch'));
  expect(mockCreateBooking).toHaveBeenCalledTimes(1);
});

it.each([['the server refuses it', draftConflict], ['it cannot be reached', new Error('Network Error')]])('a draft that is not saved (%s) never stops the top-up or the booking', async (_case, error) => {
  save.mockRejectedValue(error);
  await toReview();
  await topUpAndReturnToWallet();
  expect(routes()).toEqual(['CustomerBookingCreate', 'CustomerWallet']);
  offers(enough);
  await back();
  expect(onReview()).toBe(true);
  expect(words()).not.toMatch(/bản nháp/i);
  await press(button('Xác nhận đặt lịch'));
  expect(mockCreateBooking).toHaveBeenCalledTimes(1);
});

it('sending waits while the draft is still being saved', async () => {
  let done!: (draft: unknown) => void;
  save.mockReturnValue(new Promise((resolve) => { done = resolve; }));
  await toReview();
  await topUpAndReturnToWallet();
  offers(enough);
  await back();
  expect(button('Xác nhận đặt lịch').props.disabled).toBe(true);
  await act(async () => { done(savedDraft(1)); await settle(); });
  expect(button('Xác nhận đặt lịch').props.disabled).toBe(false);
});

describe('several devices', () => {
  const sentVisit = () => (submit.mock.calls[0]?.[1].request.data ?? createVisit.mock.calls[0]?.[0]) as { items: { serviceId: string }[]; addressId: string };
  beforeEach(() => submit.mockResolvedValue({ kind: 'visit_group', bookingId: 'booking-1', visitGroupId: 'visit-1' }));

  it.each(['services', 'addresses'])('a failed read of the %s on the way back keeps every device and the address', async (list) => {
    await toReview(true);
    await topUpAndReturnToWallet();
    offers(enough);
    (list === 'services' ? mockGetServices : mockGetAddresses).mockRejectedValue(new Error('Network Error'));
    await back();
    expect(words()).toContain('Thiết bị trong lượt (2)');
    expect(words()).toContain('12 Đường Hoa');
    await press(button('Xác nhận đặt lịch'));
    expect(sentVisit()).toMatchObject({ addressId: ADDRESS.id, items: [{ serviceId: SERVICE.id }, { serviceId: WASHER.id }] });
  });

  it('a service really gone from the list stops the send and names the device', async () => {
    await toReview(true);
    await topUpAndReturnToWallet();
    offers(enough);
    mockGetServices.mockResolvedValue({ data: [WASHER], total: 1 });
    await back();
    await press(button('Xác nhận đặt lịch'));
    expect(submit).not.toHaveBeenCalled();
    expect(createVisit).not.toHaveBeenCalled();
    expect(words()).toContain('Vui lòng chọn lại dịch vụ của máy 1.');
  });

  it('a 5xx may have booked it: the choice is locked as sent and the retry carries the same key', async () => {
    offers(enough);
    createVisit.mockReset().mockRejectedValueOnce({ response: { status: 502, data: {} } }).mockResolvedValueOnce({ id: 'visit-1', leadBookingId: null });
    await toReview(true);
    await press(byId('guarantee-hold'));
    await press(button('Xác nhận đặt lịch'));
    expect(byId('guarantee-none').props.disabled).toBe(true);
    expect(words()).toContain('Chưa chắc đã gửi được. Bấm gửi lại, hệ thống sẽ không tạo trùng yêu cầu.');
    await press(button('Xác nhận đặt lịch'));
    const [first, second] = createVisit.mock.calls.map((c) => c[0]);
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    expect(second.guaranteeConsent).toEqual({ policyVersion: 'BG1-50000' });
  });

  it('a 5xx without a guarantee on offer reads as before', async () => {
    offers(null);
    createVisit.mockReset().mockRejectedValueOnce({ response: { status: 502, data: {} } });
    await toReview(true);
    await press(button('Xác nhận đặt lịch'));
    expect(words()).toContain('Chưa gửi được lượt sửa');
    expect(words()).not.toContain('Chưa chắc đã gửi được');
    expect(button('Xác nhận đặt lịch').props.disabled).toBe(false);
  });
});
