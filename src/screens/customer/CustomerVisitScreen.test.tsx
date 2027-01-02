import React from 'react';
import { Alert, Text, TouchableOpacity, Linking, ScrollView } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import CustomerVisitScreen from './CustomerVisitScreen';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { checkVoucherHold, releaseVoucher, reserveVoucher, resetVoucherAttempts } from '../../features/order-flow/customer/voucher-attempts';

const mockNavigate = jest.fn();
const mockVisit = { get: jest.fn(), getCheckout: jest.fn(), payWithWallet: jest.fn(), cancel: jest.fn(), confirmCash: jest.fn(), createVnpayUrl: jest.fn(), reschedule: jest.fn() };
const mockOrder = jest.fn();
const mockWallet = jest.fn();

jest.mock('@react-navigation/native', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactModule = require('react');
  return {
    useFocusEffect: (callback: () => void) => ReactModule.useEffect(callback, [callback]),
    useNavigation: () => ({ navigate: (...args: unknown[]) => mockNavigate(...args), goBack: jest.fn() }),
    useRoute: () => ({ params: { visitGroupId: 'v1' } }),
  };
});
jest.mock('react-native-safe-area-context', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
jest.mock('../../components/BackButton', () => ({ __esModule: true, default: () => null, HomeButton: () => null }));
jest.mock('../../components/BookingRescheduleSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('../../components/customer/CustomerSkeleton', () => ({ __esModule: true, default: () => null }));
jest.mock('../../hooks/useLiveRefresh', () => ({ useLiveRefresh: jest.fn() }));
jest.mock('../../hooks/useReduceMotion', () => ({ useReduceMotion: () => false }));
jest.mock('expo-web-browser', () => ({ openAuthSessionAsync: jest.fn(async () => ({})) }));
jest.mock('../../constants/theme', () => {
  const tone = { bg: '#eee', fg: '#111', text: '#222' };
  return {
    ...jest.requireActual('../../constants/theme'),
    useAppTheme: () => ({
      colors: {
        primary: '#2563EB', primaryStrong: '#1D4ED8', primarySoft: '#EFF6FF', background: '#F8FAFC', surface: '#FFFFFF',
        text: '#0F172A', textSecondary: '#64748B', border: '#E2E8F0',
        tone: { success: tone, warning: tone, danger: tone, info: tone, violet: tone, repair: tone, neutral: tone },
      },
    }),
  };
});
// Lazy lookups: the jest.mock factories run before the const above is initialised.
jest.mock('../../api/visit-groups.api', () => ({
  visitGroupsApi: new Proxy({}, { get: (_t, name: string) => (...args: unknown[]) => (mockVisit as Record<string, (...a: unknown[]) => unknown>)[name](...args) }),
}));
const mockFunded = { wallet: jest.fn(), vnpay: jest.fn(), zero: jest.fn(), confirmCash: jest.fn(), reserve: jest.fn(), release: jest.fn(), getHold: jest.fn() };
jest.mock('../../api/client', () => ({ __esModule: true, default: {} }));
jest.mock('../../api/funded-checkout.api', () => ({
  ...jest.requireActual('../../api/funded-checkout.api'),
  fundedCheckoutApi: new Proxy({}, { get: (_t, name: string) => (...args: unknown[]) => (mockFunded as Record<string, (...a: unknown[]) => unknown>)[name](...args) }),
}));
let mockHeld: Record<string, unknown> = {};
// The real section is tested with the order payment screens; here it only reports a held voucher.
jest.mock('../../features/order-flow/customer/VoucherCheckoutSection', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { TouchableOpacity } = require('react-native');
  return {
    __esModule: true,
    default: ({ onApplied, onReleased }: { onApplied: (v: unknown) => void; onReleased: () => void }) => (
      <>
        <TouchableOpacity testID="mock-voucher-apply" onPress={() => onApplied(mockHeld)} />
        <TouchableOpacity testID="mock-voucher-release" onPress={() => onReleased()} />
      </>
    ),
  };
});
// The real card has its own tests; here it only shows which order it got and lets the test answer it.
jest.mock('../../features/order-flow/customer/DelayNoticeCard', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { TouchableOpacity } = require('react-native');
  return {
    __esModule: true,
    default: ({ order, onAnswered }: { order: { id: string; visitGroupId?: string }; onAnswered?: () => void }) => (
      <TouchableOpacity testID="mock-delay-card" accessibilityLabel={`${order.id}/${order.visitGroupId}`} onPress={() => onAnswered?.()} />
    ),
  };
});
const mockCash = { get: jest.fn(), create: jest.fn(), cancel: jest.fn() };
jest.mock('../../api/cash-intents.api', () => ({
  cashIntentsApi: {
    get: (...args: unknown[]) => mockCash.get(...args),
    create: (...args: unknown[]) => mockCash.create(...args),
    cancel: (...args: unknown[]) => mockCash.cancel(...args),
  },
}));
const mockConversations = jest.fn();
jest.mock('../../api/messaging.api', () => ({ messagingApi: { listConversations: () => mockConversations() } }));
const mockPreview = jest.fn(async (..._args: unknown[]): Promise<unknown> => null);
jest.mock('../../api/cancel-preview.api', () => ({ ...jest.requireActual('../../api/cancel-preview.api'), fetchCancelPreview: (...args: unknown[]) => mockPreview(...args) }));
jest.mock('../../api/orders.api', () => ({ ordersApi: { getOrder: (...args: unknown[]) => mockOrder(...args) } }));
jest.mock('../../api/customer-wallet.api', () => ({
  customerWalletApi: { getSummary: (...args: unknown[]) => mockWallet(...args) },
  wholeVnd: (value: unknown) => (typeof value === 'number' ? value : null),
}));


const booking = (id: string, status = 'SUBMITTED') => ({ id, status, description: `mô tả ${id}`, serviceName: `Dịch vụ ${id}`, rescheduleCount: 0 });
const baseVisit = (status = 'SUBMITTED') => ({
  id: 'v1', status: 'submitted', bookingMode: 'scheduled', slot: 'morning',
  preferredStartAt: '2026-10-26T01:00:00.000Z', preferredEndAt: '2026-10-26T05:00:00.000Z', leadBookingId: 'b1',
  items: [
    { id: 'i1', sequence: 1, serviceId: 's1', deviceLabel: null, booking: booking('b1', status) },
    { id: 'i2', sequence: 2, serviceId: 's2', deviceLabel: null, booking: booking('b2', status) },
  ],
});
const device = (sequence: number, over: Record<string, unknown> = {}) => ({
  sequence, deviceLabel: null, bookingId: `b${sequence}`, serviceName: `Dịch vụ b${sequence}`, serviceOrderId: null, orderCode: null,
  state: 'open', invoiceId: null, amount: 0, paid: false, ...over,
});
const baseCheckout = (over: Record<string, unknown> = {}) => ({
  visitGroupId: 'v1', total: 300000, waiting: 0, ready: false, paid: false, pendingCash: null,
  devices: [device(1), device(2)], ...over,
});

const texts = (tree: ReactTestRenderer) => tree.root.findAllByType(Text).map((node) => [node.props.children].flat().join('').replace(/ /g, ' '));
const press = (tree: ReactTestRenderer, testID: string) => tree.root.findAll((n) => n.props.testID === testID && typeof n.props.onPress === 'function')[0];
/** Bug 450: cancelling the whole visit first asks why; the first preset reason is chosen here. */
const FIRST_REASON = 'Tôi muốn đổi sang thời gian khác';
async function startCancel(tree: ReactTestRenderer) {
  await act(async () => { press(tree, 'visit-cancel').props.onPress(); });
  await act(async () => { press(tree, 'visit-cancel-reason-0').props.onPress(); });
  await act(async () => { press(tree, 'visit-cancel-continue').props.onPress(); });
}
async function mount() {
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<CustomerVisitScreen />); });
  await act(async () => { await Promise.resolve(); });
  return tree;
}

beforeEach(() => {
  jest.resetAllMocks();
  mockHeld = { reservationId: 'hold-1', claimId: 'claim-1', scopeId: 'v1', expiresAt: new Date(Date.now() + 600_000).toISOString(), originalGrossVnd: 300000, discountVnd: 100000, customerDueVnd: 200000 };
  mockWallet.mockResolvedValue({ balance: 1_000_000 });
  mockCash.get.mockResolvedValue({ cashFirstEnabled: false, intent: null });
  mockOrder.mockImplementation(async (id: string) => ({ id, status: 'ACCEPTED' }));
  // Bug 450: a wallet payment is confirmed first; the tests below confirm it unless they say otherwise.
  jest.spyOn(Alert, 'alert').mockImplementation((title, _message, buttons) => {
    if (title === 'Xác nhận thanh toán bằng ví') buttons?.find((b) => b.text === 'Thanh toán')?.onPress?.();
  });
});

it('asks before paying the whole visit from the wallet and pays nothing when the customer says later (bug 450)', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(baseCheckout({ ready: true, devices: [device(1, { serviceOrderId: 'o1', state: 'succeeded', amount: 300000 }), device(2, { serviceOrderId: 'o2', state: 'failed' })] }));
  const tree = await mount();
  await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
  expect(alert.mock.calls[0][0]).toBe('Xác nhận thanh toán bằng ví');
  expect(String(alert.mock.calls[0][1])).toContain('300.000');
  alert.mock.calls[0][2]!.find((b) => b.text === 'Để sau')?.onPress?.();
  await act(async () => { await Promise.resolve(); });
  expect(mockVisit.payWithWallet).not.toHaveBeenCalled();
});

it('lists every device with its own status and lets the customer pick a technician', async () => {
  mockVisit.get.mockResolvedValue(baseVisit());
  mockVisit.getCheckout.mockResolvedValue(baseCheckout());
  const tree = await mount();
  const all = texts(tree);
  expect(all).toContain('Thiết bị trong lượt (2)');
  expect(all.filter((t) => t === 'Chưa chọn thợ')).toHaveLength(2);
  expect(all).toContain('Kết quả 0/2 máy');
  expect(all.some((t) => t.startsWith('Chờ kết quả các thiết bị'))).toBe(true);
  act(() => { press(tree, 'visit-choose-technician').props.onPress(); });
  expect(mockNavigate).toHaveBeenCalledWith('CustomerMatching', { bookingId: 'b1', visitGroupId: 'v1' });
});

it('hides actions that are not allowed once repair has started', async () => {
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(baseCheckout({ devices: [device(1, { serviceOrderId: 'o1' }), device(2, { serviceOrderId: 'o2' })] }));
  mockOrder.mockImplementation(async (id: string) => ({ id, status: 'UNDER_REPAIR' }));
  const tree = await mount();
  expect(press(tree, 'visit-choose-technician')).toBeUndefined();
  expect(press(tree, 'visit-reschedule')).toBeUndefined();
  expect(press(tree, 'visit-cancel')).toBeUndefined();
});

it('points to a quotation that waits for the customer', async () => {
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(baseCheckout({ devices: [device(1, { serviceOrderId: 'o1' }), device(2, { serviceOrderId: 'o2' })] }));
  mockOrder.mockImplementation(async (id: string) => ({ id, status: 'EN_ROUTE', quotation: id === 'o2' ? { status: 'SENT' } : undefined }));
  const tree = await mount();
  // The device that waits has its own approve button; the one action at the bottom opens the same order.
  expect(press(tree, 'visit-quote-2')).toBeDefined();
  expect(press(tree, 'visit-quote-1')).toBeUndefined();
  act(() => { press(tree, 'visit-quote-shortcut').props.onPress(); });
  expect(mockNavigate).toHaveBeenCalledWith('CustomerOrderDetail', { serviceOrderId: 'o2' });
});

it('keeps the visit summary, five steps and the technician contacts on the page', async () => {
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(baseCheckout({ devices: [device(1, { serviceOrderId: 'o1' }), device(2, { serviceOrderId: 'o2' })] }));
  mockOrder.mockImplementation(async (id: string) => ({ id, status: 'UNDER_REPAIR', technician: { id: 't1', fullName: 'Lê Quốc Bảo', phoneNumber: '0900' } }));
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const tree = await mount();
  const all = texts(tree);
  expect(all).toContain('Lượt sửa · 2 thiết bị');
  expect(all).toContain('Lê Quốc Bảo');
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Tiến độ bước 4 trên 5: Sửa chữa' }).length).toBeGreaterThan(0);
  act(() => { press(tree, 'visit-call').props.onPress(); });
  expect(openURL).toHaveBeenCalledWith('tel:0900');
  expect(press(tree, 'visit-chat')).toBeDefined();
  openURL.mockRestore();
});

it('shows no bottom action while there is nothing to do yet', async () => {
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(baseCheckout({ devices: [device(1, { serviceOrderId: 'o1' }), device(2, { serviceOrderId: 'o2' })] }));
  mockOrder.mockImplementation(async (id: string) => ({ id, status: 'UNDER_REPAIR' }));
  const tree = await mount();
  expect(tree.root.findAllByProps({ testID: 'visit-footer' })).toHaveLength(0);
});

it('pays the whole visit from the wallet once every device has a result, then reads the visit again', async () => {
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(baseCheckout({ ready: true, devices: [device(1, { serviceOrderId: 'o1', state: 'succeeded', amount: 300000 }), device(2, { serviceOrderId: 'o2', state: 'failed' })] }));
  mockVisit.payWithWallet.mockResolvedValue({ amount: 300000, balance: 700000 });
  const tree = await mount();
  expect(texts(tree)).toContain('Số dư 1.000.000 ₫');
  await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
  await act(async () => { await Promise.resolve(); });
  expect(mockVisit.payWithWallet).toHaveBeenCalledWith('v1');
  expect(texts(tree).some((t) => t.startsWith('Đã thanh toán 300.000'))).toBe(true);
  expect(mockVisit.getCheckout.mock.calls.length).toBeGreaterThan(1);
});

it('does not start a wallet payment the wallet cannot cover', async () => {
  mockWallet.mockResolvedValue({ balance: 1000 });
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(baseCheckout({ ready: true, devices: [device(1, { serviceOrderId: 'o1', state: 'succeeded', amount: 300000 }), device(2, { serviceOrderId: 'o2', state: 'failed' })] }));
  const tree = await mount();
  expect(texts(tree).some((t) => t.startsWith('Ví chưa đủ'))).toBe(true);
  const submit = tree.root.findAll((n) => n.props.testID === 'visit-pay-submit')[0];
  expect(submit.props.disabled).toBe(true);
  expect(mockVisit.payWithWallet).not.toHaveBeenCalled();
});

it('answers a declared cash amount for the whole visit', async () => {
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(baseCheckout({ ready: true, pendingCash: { id: 'c1', amount: 300000, declaredAt: 'x' }, devices: [device(1, { serviceOrderId: 'o1', state: 'succeeded' }), device(2, { serviceOrderId: 'o2', state: 'failed' })] }));
  mockVisit.confirmCash.mockResolvedValue(undefined);
  const tree = await mount();
  const yes = tree.root.findAllByType(TouchableOpacity).find((b) => texts({ root: b } as unknown as ReactTestRenderer).includes('Đúng, tôi đã trả'))!;
  await act(async () => { yes.props.onPress(); });
  expect(mockVisit.confirmCash).toHaveBeenCalledWith('v1', true, undefined);
});

it('asks before cancelling the whole visit and reads again if the cancel fails', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockVisit.get.mockResolvedValue(baseVisit());
  mockVisit.getCheckout.mockResolvedValue(baseCheckout());
  mockVisit.cancel.mockRejectedValue(new Error('boom'));
  const tree = await mount();
  await startCancel(tree);
  const buttons = alert.mock.calls[0][2]!;
  expect(alert.mock.calls[0][0]).toBe('Hủy cả lượt sửa?');
  expect(mockPreview).toHaveBeenCalledWith('visit', 'v1');
  expect(alert.mock.calls[0][1]).not.toContain('phí kiểm tra');
  expect(mockVisit.cancel).not.toHaveBeenCalled();
  const readsBefore = mockVisit.get.mock.calls.length;
  await act(async () => { buttons.find((b) => b.text === 'Hủy lượt sửa')!.onPress!(); });
  await act(async () => { await Promise.resolve(); });
  expect(mockVisit.cancel).toHaveBeenCalledWith('v1', FIRST_REASON);
  expect(mockVisit.get.mock.calls.length).toBeGreaterThan(readsBefore);
  alert.mockRestore();
});

it('night 27/12: a failed cancel scrolls back to its message instead of looking like nothing happened', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  mockVisit.get.mockResolvedValue(baseVisit());
  mockVisit.getCheckout.mockResolvedValue(baseCheckout());
  mockVisit.cancel.mockRejectedValue(new Error('Network Error'));
  const tree = await mount();
  await startCancel(tree);
  const list = tree.root.findAllByType(ScrollView).find((node) => typeof node.instance?.scrollTo === 'function')!.instance;
  const scrollTo = jest.spyOn(list, 'scrollTo').mockImplementation(() => undefined);
  await act(async () => { alert.mock.calls[0][2]!.find((b) => b.text === 'Hủy lượt sửa')!.onPress!(); });
  await act(async () => { await Promise.resolve(); });
  expect(tree.root.findByProps({ testID: 'visit-message' })).toBeTruthy();
  expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: true });
  alert.mockRestore();
});

describe('L02 cancel preview of the visit', () => {
  const preview = (over: object = {}) => ({
    scope: 'visit_group', allowed: true, blockedReason: null, technicianHolds: true, orders: [], waivers: [], previewToken: 'a'.repeat(64),
    penalty: { penaltyKnown: true, applies: true, rule: 'CUSTOMER_CANCEL_HELD_ORDER', pointsBefore: 90, delta: -10, pointsAfter: 80, consequence: null }, ...over,
  });
  let alert: jest.SpyInstance;
  beforeEach(() => {
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockVisit.get.mockResolvedValue(baseVisit());
    mockVisit.getCheckout.mockResolvedValue(baseCheckout());
  });
  afterEach(() => alert.mockRestore());
  const confirm = async (call: number) => { await act(async () => { alert.mock.calls[call][2].find((b: { text: string }) => b.text === 'Hủy lượt sửa').onPress(); }); await act(async () => { await Promise.resolve(); }); };

  it('shows the points and the fee, sends the token, and asks again after a stale refusal', async () => {
    mockPreview.mockResolvedValueOnce(preview({ inspectionFee: { agreedAmountVnd: 50000 } })).mockResolvedValueOnce(preview({ previewToken: 'b'.repeat(64) }));
    mockVisit.cancel.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'CANCEL_PREVIEW_STALE' } } } }).mockResolvedValueOnce(baseVisit());
    const tree = await mount();
    await startCancel(tree);
    expect(alert.mock.calls[0][1]).toContain('Trừ 10 điểm uy tín: 90 → 80.');
    expect(alert.mock.calls[0][1]).toContain('Hủy lịch không mất phí kiểm tra. Phí 50.000');
    await confirm(0);
    expect(mockVisit.cancel).toHaveBeenLastCalledWith('v1', FIRST_REASON, 'a'.repeat(64));
    // Never sent again by itself: a new question, with the new preview.
    expect(mockVisit.cancel).toHaveBeenCalledTimes(1);
    expect(alert.mock.calls[1][1]).toContain('Thông tin vừa thay đổi');
    await confirm(1);
    expect(mockVisit.cancel).toHaveBeenLastCalledWith('v1', FIRST_REASON, 'b'.repeat(64));
  });

  it('a stale refusal whose preview cannot be read again asks nothing and sends nothing', async () => {
    mockPreview.mockResolvedValueOnce(preview()).mockResolvedValueOnce(null);
    mockVisit.cancel.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'CANCEL_PREVIEW_STALE' } } } });
    const tree = await mount();
    await startCancel(tree);
    await confirm(0);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(texts(tree).some((t) => t.includes('chưa tải lại được'))).toBe(true);
  });

  it('a refusal disables the button with its reason', async () => {
    mockPreview.mockResolvedValueOnce(preview({ allowed: false, blockedReason: 'CUSTOMER_UNDER_REPAIR' }));
    const tree = await mount();
    await startCancel(tree);
    expect(alert).not.toHaveBeenCalled();
    expect(texts(tree)).toContain('Thợ đang sửa nên chưa hủy được. Vui lòng liên hệ hỗ trợ.');
    expect(press(tree, 'visit-cancel').props.disabled).toBe(true);
  });
});

it('shows the late notice of one device for the whole visit, and the ordinary cancel only once it is answered', async () => {
  let decision: string | null = null;
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(baseCheckout({ devices: [device(1, { serviceOrderId: 'o1' }), device(2, { serviceOrderId: 'o2' })] }));
  mockOrder.mockImplementation(async (id: string) => ({
    id, status: 'ACCEPTED',
    delayNotice: id === 'o2' ? { minutes: 60, noticedAt: '2026-10-26T00:00:00.000Z', decision, reasonCode: 'waiting_parts' } : null,
  }));
  const tree = await mount();
  expect(press(tree, 'mock-delay-card').props.accessibilityLabel).toBe('o2/v1');
  expect(press(tree, 'visit-cancel')).toBeUndefined();
  decision = 'wait';
  await act(async () => { press(tree, 'mock-delay-card').props.onPress(); });
  await act(async () => { await Promise.resolve(); });
  expect(press(tree, 'visit-cancel')).toBeDefined();
});

it('shows a retry when the visit cannot be loaded', async () => {
  mockVisit.get.mockRejectedValue(new Error('offline'));
  const tree = await mount();
  expect(texts(tree)).toContain('Thử lại');
});

const readyCheckout = () => baseCheckout({ ready: true, devices: [device(1, { serviceOrderId: 'o1', state: 'succeeded', amount: 300000 }), device(2, { serviceOrderId: 'o2', state: 'failed' })] });

it('pays the whole visit through the funded wallet route at the held due', async () => {
  mockWallet.mockResolvedValue({ balance: 250000 });
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(readyCheckout());
  mockFunded.wallet.mockResolvedValue({ amount: 200000, balance: 50000 });
  const tree = await mount();
  expect(texts(tree).some((t) => t.startsWith('Ví chưa đủ'))).toBe(true);
  await act(async () => { press(tree, 'mock-voucher-apply').props.onPress(); });
  expect(texts(tree).some((t) => t.startsWith('Ví chưa đủ'))).toBe(false);
  expect(String(tree.root.findAll((n) => n.props.testID === 'visit-due')[0].props.children).replace(/\s/g, ' ')).toBe('200.000 ₫');
  await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
  await act(async () => { await Promise.resolve(); });
  expect(mockFunded.wallet).toHaveBeenCalledWith({ kind: 'VISIT_GROUP', id: 'v1' }, 'hold-1');
  expect(mockVisit.payWithWallet).not.toHaveBeenCalled();
});

it('closes a fully funded visit in one funded call and offers no other method', async () => {
  mockHeld = { ...mockHeld, discountVnd: 300000, customerDueVnd: 0 };
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(readyCheckout());
  mockFunded.zero.mockResolvedValue(undefined);
  const tree = await mount();
  await act(async () => { press(tree, 'mock-voucher-apply').props.onPress(); });
  expect(press(tree, 'visit-pay-wallet')).toBeUndefined();
  expect(press(tree, 'visit-pay-vnpay')).toBeUndefined();
  await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
  await act(async () => { await Promise.resolve(); });
  expect(mockFunded.zero).toHaveBeenCalledWith({ kind: 'VISIT_GROUP', id: 'v1' }, 'hold-1');
  expect(mockVisit.payWithWallet).not.toHaveBeenCalled();
});

it('goes back to the full total when the voucher is released', async () => {
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(readyCheckout());
  mockVisit.payWithWallet.mockResolvedValue({ amount: 300000, balance: 700000 });
  const tree = await mount();
  await act(async () => { press(tree, 'mock-voucher-apply').props.onPress(); });
  await act(async () => { press(tree, 'mock-voucher-release').props.onPress(); });
  expect(tree.root.findAll((n) => n.props.testID === 'visit-due')).toHaveLength(0);
  await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
  await act(async () => { await Promise.resolve(); });
  expect(mockVisit.payWithWallet).toHaveBeenCalledWith('v1');
  expect(mockFunded.wallet).not.toHaveBeenCalled();
});

const cashVisit = () => {
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(baseCheckout({ ready: true, pendingCash: { id: 'c1', amount: 300000, declaredAt: 'x' }, devices: [device(1, { serviceOrderId: 'o1', state: 'succeeded', amount: 300000 })] }));
};
const cashNote = (tree: ReactTestRenderer) => tree.root.findAll((n) => n.props.testID === 'visit-cash-dispute-reason' && typeof n.props.onChangeText === 'function')[0];

it('sends the note the customer typed when the cash amount is wrong, then clears it', async () => {
  cashVisit();
  mockVisit.confirmCash.mockResolvedValue(undefined);
  const tree = await mount();
  expect(cashNote(tree).props.maxLength).toBe(2000);
  await act(async () => { cashNote(tree).props.onChangeText('  Tôi chỉ trả 200.000 ₫  '); });
  await act(async () => { press(tree, 'visit-cash-disagree').props.onPress(); });
  expect(mockVisit.confirmCash).toHaveBeenCalledWith('v1', false, 'Tôi chỉ trả 200.000 ₫');
  expect(cashNote(tree).props.value).toBe('');
});

it('keeps the default cash dispute text when the note is empty or only spaces', async () => {
  cashVisit();
  mockVisit.confirmCash.mockResolvedValue(undefined);
  const tree = await mount();
  await act(async () => { cashNote(tree).props.onChangeText('   '); });
  await act(async () => { press(tree, 'visit-cash-disagree').props.onPress(); });
  expect(mockVisit.confirmCash).toHaveBeenCalledWith('v1', false, 'Số tiền mặt chưa đúng');
});

it('keeps the cash note on screen when sending it fails', async () => {
  cashVisit();
  mockVisit.confirmCash.mockRejectedValue(new Error('offline'));
  const tree = await mount();
  await act(async () => { cashNote(tree).props.onChangeText('Tôi chưa trả tiền'); });
  await act(async () => { press(tree, 'visit-cash-disagree').props.onPress(); });
  expect(cashNote(tree).props.value).toBe('Tôi chưa trả tiền');
});

it('sends the cash note through the hold when a voucher is held', async () => {
  cashVisit();
  mockFunded.confirmCash.mockResolvedValue(undefined);
  const tree = await mount();
  await act(async () => { press(tree, 'mock-voucher-apply').props.onPress(); });
  await act(async () => { cashNote(tree).props.onChangeText('Tôi chưa trả tiền'); });
  await act(async () => { press(tree, 'visit-cash-disagree').props.onPress(); });
  expect(mockFunded.confirmCash).toHaveBeenCalledWith({ kind: 'VISIT_GROUP', id: 'v1' }, 'hold-1', { agreed: false, disputeReason: 'Tôi chưa trả tiền' });
  expect(mockVisit.confirmCash).not.toHaveBeenCalled();
});

it('confirms the technician cash through the hold when a voucher is held', async () => {
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(baseCheckout({ ready: true, pendingCash: { amount: 200000 }, devices: [device(1, { serviceOrderId: 'o1', state: 'succeeded', amount: 300000 })] }));
  mockFunded.confirmCash.mockResolvedValue(undefined);
  const tree = await mount();
  await act(async () => { press(tree, 'mock-voucher-apply').props.onPress(); });
  const yes = tree.root.findAll((n) => n.props.accessibilityRole === 'button' && [n.props.children].flat().some((c: unknown) => typeof c === 'object' && c !== null && 'props' in (c as object) && (c as { props: { children?: unknown } }).props.children === 'Đúng, tôi đã trả'))[0];
  await act(async () => { yes.props.onPress(); });
  await act(async () => { await Promise.resolve(); });
  expect(mockFunded.confirmCash).toHaveBeenCalledWith({ kind: 'VISIT_GROUP', id: 'v1' }, 'hold-1', { agreed: true });
  expect(mockVisit.confirmCash).not.toHaveBeenCalled();
});

describe('cash first (web #184)', () => {
  const intent = (status: 'pending' | 'received' | 'cancelled') => ({
    id: '11111111-1111-4111-8111-111111111111', scopeKind: 'VISIT_GROUP', scopeId: 'v1', status, grossVnd: 300000, customerDueVnd: 300000,
    technicianId: 't1', createdAt: '2026-10-26T04:00:00.000Z', receivedAt: null, receiptId: null,
  });
  const ready = () => {
    mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
    mockVisit.getCheckout.mockResolvedValue(baseCheckout({ ready: true, devices: [device(1, { serviceOrderId: 'o1', state: 'succeeded', amount: 300000 }), device(2, { serviceOrderId: 'o2', state: 'failed' })] }));
  };
  const chooseCash = async (tree: ReactTestRenderer) => { await act(async () => { press(tree, 'visit-pay-cash').props.onPress(); }); };

  it('asks for cash for the whole visit instead of pretending it is paid', async () => {
    mockCash.get.mockResolvedValue({ cashFirstEnabled: true, intent: null });
    mockCash.create.mockResolvedValue(intent('pending'));
    ready();
    const tree = await mount();
    await chooseCash(tree);
    expect(texts(tree).some((t) => t.startsWith('Hệ thống sẽ chốt số tiền của cả lượt'))).toBe(true);
    await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
    expect(mockCash.create).toHaveBeenCalledWith('VISIT_GROUP', 'v1', { commandId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(tree.root.findAllByProps({ testID: 'cash-intent-pending' }).length).toBeGreaterThan(0);
    expect(press(tree, 'visit-pay-wallet')).toBeUndefined();
    expect(press(tree, 'visit-pay-submit')).toBeUndefined();
  });

  it('cancels a pending request', async () => {
    mockCash.get.mockResolvedValue({ cashFirstEnabled: true, intent: intent('pending') });
    mockCash.cancel.mockResolvedValue(intent('cancelled'));
    ready();
    const tree = await mount();
    await act(async () => { press(tree, 'cash-intent-cancel').props.onPress(); });
    expect(mockCash.cancel).toHaveBeenCalledWith('VISIT_GROUP', 'v1', { intentId: intent('pending').id, commandId: expect.any(String) });
    expect(texts(tree).some((t) => t.includes('đã được hủy'))).toBe(true);
    expect(press(tree, 'visit-pay-wallet')).toBeDefined();
  });

  it('explains a pending-payment conflict', async () => {
    mockCash.get.mockResolvedValue({ cashFirstEnabled: true, intent: null });
    mockCash.create.mockRejectedValue({ response: { status: 409, data: { message: 'Lượt sửa có thanh toán đang xử lý.' } } });
    ready();
    const tree = await mount();
    await chooseCash(tree);
    await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
    expect(texts(tree).some((t) => t.includes('tránh trả hai lần'))).toBe(true);
  });

  it('keeps the older declaration flow while the server flag is off', async () => {
    ready();
    const tree = await mount();
    await chooseCash(tree);
    expect(press(tree, 'visit-pay-submit')).toBeUndefined();
    expect(mockCash.create).not.toHaveBeenCalled();
  });
});

describe('inspection fee of a visit whose devices were refused', () => {
  const declined = (over: Record<string, unknown> = {}) => baseCheckout({
    total: 50000, ready: true,
    devices: [device(1, { serviceOrderId: 'o1', state: 'quote_declined', amount: 50000, charge: 'inspection' }), device(2, { serviceOrderId: 'o2', state: 'quote_declined', charge: 'none' })],
    inspectionFee: { status: 'due', amountVnd: 50000, serviceOrderId: 'o1', invoiceId: 'inv1' },
    ...over,
  });
  it('a cancelled visit still shows the payment of its due fee, once, with no voucher', async () => {
    mockVisit.get.mockResolvedValue({ ...baseVisit('CLOSED'), status: 'cancelled' });
    mockVisit.getCheckout.mockResolvedValue(declined());
    mockOrder.mockImplementation(async (id: string) => ({ id, status: 'CANCELLED' }));
    const tree = await mount();
    const all = texts(tree);
    expect(tree.root.findAll((n) => n.props.testID === 'visit-payment').length).toBeGreaterThan(0);
    expect(all.filter((t) => /^Phí kiểm tra 50\.000/.test(t))).toHaveLength(1);
    expect(all).toContain('Bạn không duyệt báo giá');
    expect(all).not.toContain('Bạn không duyệt báo giá, không tính tiền');
    expect(press(tree, 'mock-voucher-apply')).toBeUndefined();
  });
  // FH-P03: the server refuses a cash request for the inspection fee of a cancelled visit, so the app must not offer one.
  const refusedVisit = () => {
    mockVisit.get.mockResolvedValue({ ...baseVisit('CLOSED'), status: 'submitted' });
    mockVisit.getCheckout.mockResolvedValue(declined());
    mockOrder.mockImplementation(async (id: string) => ({ id, status: 'CANCELLED' }));
  };
  it('cash-first on: only the wallet and VNPay, with the reason, and no cash request', async () => {
    mockCash.get.mockResolvedValue({ cashFirstEnabled: true, intent: null });
    refusedVisit();
    const tree = await mount();
    expect(press(tree, 'visit-pay-wallet')).toBeDefined();
    expect(press(tree, 'visit-pay-vnpay')).toBeDefined();
    expect(press(tree, 'visit-pay-cash')).toBeUndefined();
    expect(texts(tree).some((t) => t.includes('không nhận tiền mặt'))).toBe(true);
    await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
    expect(mockCash.create).not.toHaveBeenCalled();
    expect(mockVisit.payWithWallet).toHaveBeenCalledWith('v1');
  });
  it('the cash setting could not be read: cash is not offered for the fee', async () => {
    mockCash.get.mockRejectedValue(new Error('offline'));
    refusedVisit();
    const tree = await mount();
    expect(press(tree, 'visit-pay-wallet')).toBeDefined();
    expect(press(tree, 'visit-pay-cash')).toBeUndefined();
  });
  it('cash-first off: the older cash instructions stay', async () => {
    refusedVisit();
    const tree = await mount();
    await act(async () => { press(tree, 'visit-pay-cash').props.onPress(); });
    expect(texts(tree).some((t) => t.startsWith('Trả tiền trực tiếp cho kỹ thuật viên'))).toBe(true);
    expect(texts(tree).some((t) => t.includes('không nhận tiền mặt'))).toBe(false);
    expect(mockCash.create).not.toHaveBeenCalled();
  });
  it('a paid fee says so; no fee keeps the old wording and a cancelled visit shows no payment', async () => {
    mockVisit.get.mockResolvedValue({ ...baseVisit('CLOSED'), status: 'cancelled' });
    mockVisit.getCheckout.mockResolvedValue(declined({ total: 0, paid: true, inspectionFee: { status: 'paid', amountVnd: 50000, serviceOrderId: 'o1', invoiceId: 'inv1' } }));
    mockOrder.mockImplementation(async (id: string) => ({ id, status: 'CANCELLED' }));
    let tree = await mount();
    expect(texts(tree)).toContain('Đã thanh toán phí kiểm tra');
    await act(async () => tree.unmount());
    mockVisit.getCheckout.mockResolvedValue(declined({ total: 0, ready: false, inspectionFee: null,
      devices: [device(1, { serviceOrderId: 'o1', state: 'quote_declined' }), device(2, { serviceOrderId: 'o2', state: 'quote_declined' })] }));
    tree = await mount();
    expect(texts(tree)).toContain('Bạn không duyệt báo giá, không tính tiền');
    expect(tree.root.findAll((n) => n.props.testID === 'visit-payment')).toHaveLength(0);
  });
});

describe('bug 450: the reason for cancelling the whole visit, and who had accepted it', () => {
  it('a typed reason of only emoji is refused and nothing is asked or sent; a real one is sent', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    mockVisit.get.mockResolvedValue(baseVisit());
    mockVisit.getCheckout.mockResolvedValue(baseCheckout());
    mockVisit.cancel.mockResolvedValue(baseVisit());
    const tree = await mount();
    await act(async () => { press(tree, 'visit-cancel').props.onPress(); });
    await act(async () => { press(tree, 'visit-cancel-continue').props.onPress(); });
    expect(texts(tree)).toContain('Chọn lý do hủy lượt sửa.');
    await act(async () => { press(tree, 'visit-cancel-reason-4').props.onPress(); });
    const other = tree.root.findAll((n) => n.props.testID === 'visit-cancel-other' && typeof n.props.onChangeText === 'function')[0];
    await act(async () => { other.props.onChangeText('😀😀😀😀😀'); });
    await act(async () => { press(tree, 'visit-cancel-continue').props.onPress(); });
    expect(texts(tree).some((t) => t.includes('chữ hoặc số'))).toBe(true);
    expect(alert).not.toHaveBeenCalled();
    await act(async () => { other.props.onChangeText('Nhà tôi có việc đột xuất'); });
    await act(async () => { press(tree, 'visit-cancel-continue').props.onPress(); });
    await act(async () => { alert.mock.calls[0][2]!.find((b) => b.text === 'Hủy lượt sửa')!.onPress!(); });
    await act(async () => { await Promise.resolve(); });
    expect(mockVisit.cancel.mock.calls[0].slice(0, 2)).toEqual(['v1', 'Nhà tôi có việc đột xuất']);
    alert.mockRestore();
  });

  it('a cancelled visit still names the technician who had accepted it', async () => {
    const cancelled = baseVisit('CANCELLED');
    (cancelled as { status: string }).status = 'cancelled';
    (cancelled.items[0].booking as Record<string, unknown>).invitations = [
      { id: 'inv1', bookingId: 'b1', priorityOrder: 1, status: 'ACCEPTED', invitedAt: 'x', expiresAt: null,
        technician: { id: 't1', fullName: 'Trần Văn Thợ', avatarUrl: null, ratingAverage: null, ratingCount: 0, trades: [] } },
    ];
    mockVisit.get.mockResolvedValue(cancelled);
    mockVisit.getCheckout.mockResolvedValue(baseCheckout());
    const tree = await mount();
    expect(texts(tree)).toContain('Trần Văn Thợ');
    expect(texts(tree)).not.toContain('Chưa có kỹ thuật viên');
  });
});

it('two quick taps on a fully funded visit settle it once (night 27/12)', async () => {
  mockHeld = { ...mockHeld, discountVnd: 300000, customerDueVnd: 0 };
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(readyCheckout());
  let release!: () => void;
  mockFunded.zero.mockImplementation(() => new Promise<void>((resolve) => { release = resolve; }));
  const tree = await mount();
  await act(async () => { press(tree, 'mock-voucher-apply').props.onPress(); });
  const submit = press(tree, 'visit-pay-submit').props.onPress;
  await act(async () => { submit(); submit(); });
  expect(mockFunded.zero).toHaveBeenCalledTimes(1);
  await act(async () => { release(); });
});

it('a refused zero settlement shows the reason and can be tried again (night 27/12)', async () => {
  mockHeld = { ...mockHeld, discountVnd: 300000, customerDueVnd: 0 };
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(readyCheckout());
  mockFunded.zero.mockRejectedValueOnce({ response: { status: 409, data: { success: false, error: { code: 'CONFLICT', message: 'Voucher đã hết hạn giữ.' } } } }).mockResolvedValueOnce(undefined);
  const tree = await mount();
  await act(async () => { press(tree, 'mock-voucher-apply').props.onPress(); });
  await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
  expect(texts(tree)).toContain('Voucher đã hết hạn giữ.');
  await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
  expect(mockFunded.zero).toHaveBeenCalledTimes(2);
});

it('FH-P04: a visit the guarantee fully covers says so and sends no payment', async () => {
  mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
  mockVisit.getCheckout.mockResolvedValue(baseCheckout({ total: 40000, ready: true, guaranteeAppliedVnd: 40000, amountDueVnd: 0,
    devices: [device(1, { serviceOrderId: 'o1', state: 'succeeded', amount: 40000 }), device(2, { serviceOrderId: 'o2', state: 'failed' })] }));
  const tree = await mount();
  expect(texts(tree).some((t) => t.startsWith('Khoản đảm bảo đã đủ trả hóa đơn'))).toBe(true);
  expect(texts(tree)).not.toContain('Không phát sinh khoản cần thanh toán.');
  expect(press(tree, 'visit-pay-submit')).toBeUndefined();
  expect(mockVisit.payWithWallet).not.toHaveBeenCalled();
});

describe('P1-C4: a voucher request without a clear answer', () => {
  const HELD = () => ({
    reservation: { id: 'hold-1', claimId: 'claim-1', scopeId: 'v1', attemptId: 'a1', state: 'RESERVED', reservedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString() },
    preview: { scopeId: 'v1', claimId: 'claim-1', previewOnly: true, paymentAvailable: true, reason: null, originalGrossVnd: 300000, eligibleBaseVnd: 300000, fixHomeDiscountSubsidyVnd: 100000, customerDueVnd: 200000, reasonCodes: [] },
  });
  const paidReady = (over: Record<string, unknown> = {}) => baseCheckout({ ready: true, devices: [device(1, { serviceOrderId: 'o1', state: 'succeeded', amount: 300000 }), device(2, { serviceOrderId: 'o2', state: 'failed' })], ...over });
  /** A hold request whose answer never came, as the real voucher section leaves it. */
  async function loseTheAnswer() {
    mockFunded.reserve.mockRejectedValue(new Error('timeout'));
    mockFunded.getHold.mockResolvedValue(null);
    await act(async () => { await reserveVoucher('v1', 'claim-1', HELD().preview as never); });
  }
  beforeEach(async () => { await act(async () => { await resetVoucherAttempts(); }); mockVisit.get.mockResolvedValue(baseVisit('MATCHED')); });
  afterEach(async () => { await act(async () => { await resetVoucherAttempts(); }); });

  it('locks the wallet, VNPay and cash and sends nothing, also when the screen is opened again', async () => {
    mockCash.get.mockResolvedValue({ cashFirstEnabled: true, intent: null });
    mockVisit.getCheckout.mockResolvedValue(paidReady());
    await loseTheAnswer();
    for (let opened = 0; opened < 2; opened++) {
      const tree = await mount();
      for (const method of ['wallet', 'vnpay', 'cash']) {
        expect(press(tree, `visit-pay-${method}`).props.disabled).toBe(true);
        await act(async () => { press(tree, `visit-pay-${method}`).props.onPress(); });
        expect(press(tree, 'visit-pay-submit').props.disabled).toBe(true);
        await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
      }
      await act(async () => { tree.unmount(); });
    }
    expect(mockVisit.payWithWallet).not.toHaveBeenCalled();
    expect(mockVisit.createVnpayUrl).not.toHaveBeenCalled();
    expect(mockCash.create).not.toHaveBeenCalled();
  });

  it.each([[300000, {}], [0, {}], [300000, { pendingCash: { id: 'c1', amount: 300000, declaredAt: 'x' } }]])(
    'TH-02: sends nothing before the saved records are read (due %i, %o), then opens when there are none', async (customerDueVnd, over) => {
      await act(async () => { await resetVoucherAttempts(false); });
      let answer!: (raw: string | null) => void;
      (AsyncStorage.getItem as jest.Mock).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      mockCash.get.mockResolvedValue({ cashFirstEnabled: true, intent: null });
      mockVisit.getCheckout.mockResolvedValue(paidReady(over));
      const tree = await mount();
      if (!customerDueVnd) {
        mockHeld = { ...mockHeld, discountVnd: 300000, customerDueVnd: 0 };
        await act(async () => { press(tree, 'mock-voucher-apply').props.onPress(); });
      }
      const ids = 'pendingCash' in over ? ['visit-cash-agree', 'visit-cash-disagree'] : ['visit-pay-submit'];
      for (const method of customerDueVnd && !('pendingCash' in over) ? ['wallet', 'vnpay', 'cash'] : ['']) {
        if (method) await act(async () => { press(tree, `visit-pay-${method}`).props.onPress(); });
        for (const id of ids) {
          expect(press(tree, id).props.disabled).toBe(true);
          await act(async () => { press(tree, id).props.onPress(); });
        }
      }
      for (const call of [mockVisit.payWithWallet, mockVisit.createVnpayUrl, mockVisit.confirmCash, mockCash.create, mockFunded.zero, mockFunded.reserve]) expect(call).not.toHaveBeenCalled();
      await act(async () => { answer(null); });
      expect(press(tree, ids[0]).props.disabled).toBe(false);
    });

  it('locks the 0 ₫ confirmation while a release is not settled', async () => {
    mockHeld = { ...mockHeld, discountVnd: 300000, customerDueVnd: 0 };
    mockVisit.getCheckout.mockResolvedValue(paidReady());
    const tree = await mount();
    await act(async () => { press(tree, 'mock-voucher-apply').props.onPress(); });
    expect(texts(tree)).toContain('Xác nhận thanh toán 0 ₫');
    mockFunded.release.mockRejectedValue(new Error('timeout'));
    mockFunded.getHold.mockRejectedValue(new Error('timeout'));
    await act(async () => { await releaseVoucher(mockHeld as never); });
    expect(press(tree, 'visit-pay-submit').props.disabled).toBe(true);
    await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
    expect(mockFunded.zero).not.toHaveBeenCalled();
  });

  it('locks both answers to a cash amount the technician reported', async () => {
    mockVisit.getCheckout.mockResolvedValue(paidReady({ pendingCash: { id: 'c1', amount: 300000, declaredAt: 'x' } }));
    await loseTheAnswer();
    const tree = await mount();
    for (const id of ['visit-cash-agree', 'visit-cash-disagree']) await act(async () => { press(tree, id).props.onPress(); });
    expect(mockVisit.confirmCash).not.toHaveBeenCalled();
  });

  it('pays the held due once the hold is known, and the full total never', async () => {
    mockVisit.getCheckout.mockResolvedValue(paidReady());
    await loseTheAnswer();
    const tree = await mount();
    mockFunded.getHold.mockResolvedValue(HELD());
    let outcome!: Awaited<ReturnType<typeof checkVoucherHold>>;
    await act(async () => { outcome = await checkVoucherHold('v1'); });
    mockHeld = (outcome as unknown as { voucher: Record<string, unknown> }).voucher;
    await act(async () => { press(tree, 'mock-voucher-apply').props.onPress(); });
    mockFunded.wallet.mockResolvedValue({ amount: 200000, balance: 800000 });
    await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
    expect(mockFunded.wallet).toHaveBeenCalledWith({ kind: 'VISIT_GROUP', id: 'v1' }, 'hold-1');
    expect(mockVisit.payWithWallet).not.toHaveBeenCalled();
  });

  it('a payment refused because the server holds a voucher shows that voucher instead of the full total', async () => {
    mockVisit.getCheckout.mockResolvedValue(paidReady());
    mockVisit.payWithWallet.mockRejectedValue({ response: { status: 409, data: { success: false, error: { code: 'VOUCHER_HOLD_ACTIVE', message: 'Đơn đang áp dụng ưu đãi.' } } } });
    mockFunded.getHold.mockResolvedValue(HELD());
    const tree = await mount();
    await act(async () => { press(tree, 'visit-pay-submit').props.onPress(); });
    expect(texts(tree)).toContain('Thanh toán 200.000 ₫');
  });
});

describe('P1-05: the checkout could not be read', () => {
  const working = () => baseCheckout({ devices: [device(1, { serviceOrderId: 'o1' }), device(2, { serviceOrderId: 'o2' })] });
  const actionsShown = (tree: ReactTestRenderer) => ['visit-choose-technician', 'visit-reschedule', 'visit-cancel', 'visit-pay-submit'].filter((id) => !!press(tree, id));

  it('a visit under way offers nothing at first and is right after a retry', async () => {
    mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
    mockVisit.getCheckout.mockRejectedValueOnce(new Error('500'));
    const tree = await mount();
    expect(actionsShown(tree)).toEqual([]);
    expect(texts(tree)).toContain('Chưa tải được thông tin thanh toán của lượt sửa.');
    expect(texts(tree)).not.toContain('Chưa có kỹ thuật viên');
    mockVisit.getCheckout.mockResolvedValue(working());
    await act(async () => { press(tree, 'visit-checkout-retry').props.onPress(); });
    expect(press(tree, 'visit-checkout-retry')).toBeUndefined();
    expect(actionsShown(tree)).toEqual(['visit-reschedule', 'visit-cancel']);
  });

  it('a refresh that fails during the repair keeps what was shown and never offers another technician', async () => {
    mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
    mockVisit.getCheckout.mockResolvedValueOnce(working()).mockRejectedValue(new Error('500'));
    mockOrder.mockImplementation(async (id: string) => ({ id, status: 'UNDER_REPAIR', technician: { id: 't1', fullName: 'Lê Quốc Bảo', phoneNumber: '0900' } }));
    const tree = await mount();
    await act(async () => { (tree.root.findByType(ScrollView).props.refreshControl as React.ReactElement<{ onRefresh: () => void }>).props.onRefresh(); });
    expect(press(tree, 'visit-checkout-retry')).toBeDefined();
    expect(texts(tree)).toContain('Lê Quốc Bảo');
    expect(actionsShown(tree)).toEqual([]);
  });

  it('a refresh that fails when the bill was ready takes no payment on the old amount', async () => {
    mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
    mockVisit.getCheckout.mockResolvedValueOnce(baseCheckout({ ready: true, devices: [device(1, { serviceOrderId: 'o1', state: 'succeeded', amount: 300000 }), device(2, { serviceOrderId: 'o2', state: 'failed' })] })).mockRejectedValue(new Error('500'));
    const tree = await mount();
    expect(press(tree, 'visit-pay-submit')).toBeDefined();
    await act(async () => { (tree.root.findByType(ScrollView).props.refreshControl as React.ReactElement<{ onRefresh: () => void }>).props.onRefresh(); });
    expect(actionsShown(tree)).toEqual([]);
    expect(press(tree, 'visit-pay-wallet')).toBeUndefined();
  });

  it('a visit nobody has taken can still choose, move and cancel', async () => {
    mockVisit.get.mockResolvedValue(baseVisit());
    mockVisit.getCheckout.mockRejectedValue(new Error('500'));
    const tree = await mount();
    expect(actionsShown(tree)).toEqual(['visit-choose-technician', 'visit-reschedule', 'visit-cancel']);
  });
});

describe('P2-03: the chat button of a visit', () => {
  const thread = (id: string, bookingId: string, canSend: boolean) => ({ id, bookingId, canSend, counterpart: { fullName: 'Lê Quốc Bảo' }, serviceName: `Dịch vụ ${bookingId}` });
  async function openedChat(threads: unknown[], phones: Record<string, string | undefined> = {}) {
    mockVisit.get.mockResolvedValue(baseVisit('MATCHED'));
    mockVisit.getCheckout.mockResolvedValue(baseCheckout({ devices: [device(1, { serviceOrderId: 'o1', state: 'cancelled' }), device(2, { serviceOrderId: 'o2' })] }));
    mockOrder.mockImplementation(async (id: string) => ({ id, status: 'UNDER_REPAIR', technician: { id: 't1', fullName: 'Lê Quốc Bảo', phoneNumber: phones[id] } }));
    mockConversations.mockResolvedValue(threads);
    const tree = await mount();
    await act(async () => { press(tree, 'visit-chat').props.onPress(); });
    return mockNavigate.mock.calls.find(([screen]) => screen === 'ChatThread')?.[1].conversationId;
  }
  it('opens the device being worked on when the lead is closed, with or without a phone number', async () => {
    const threads = [thread('c1', 'b1', false), thread('c2', 'b2', true)];
    expect(await openedChat(threads, { o2: '0900' })).toBe('c2');
    mockNavigate.mockReset();
    expect(await openedChat(threads)).toBe('c2');
  });
  it('several threads: the device the call button uses comes first, and a former technician\'s thread is passed over', async () => {
    expect(await openedChat([thread('c1', 'b1', true), thread('old', 'b2', false), thread('c2', 'b2', true)], { o2: '0900' })).toBe('c2');
  });
  it('a lead reopened by a warranty claim wins over a closed device', async () => {
    expect(await openedChat([thread('c2', 'b2', false), thread('c1', 'b1', true)])).toBe('c1');
  });
  it('all closed: the history of the lead, and never another visit\'s chat', async () => {
    expect(await openedChat([thread('other', 'b9', true), thread('c2', 'b2', false), thread('c1', 'b1', false)])).toBe('c1');
  });
});

describe('TH-03: contact needs the order read again, the name does not', () => {
  const visitNow = (status = 'submitted', bookingStatus = 'MATCHED') => ({ ...baseVisit(bookingStatus), status });
  const working = () => baseCheckout({ devices: [device(1, { serviceOrderId: 'o1' }), device(2, { serviceOrderId: 'o2' })] });
  const contact = (tree: ReactTestRenderer) => ['visit-call', 'visit-chat'].filter((id) => !!press(tree, id));
  const refresh = (tree: ReactTestRenderer) => act(async () => { (tree.root.findByType(ScrollView).props.refreshControl as React.ReactElement<{ onRefresh: () => void }>).props.onRefresh(); });
  const orders = (phones: Record<string, string | undefined>, status = 'UNDER_REPAIR') => mockOrder.mockImplementation(async (id: string) => ({ id, status, technician: { id: 't1', fullName: 'Lê Quốc Bảo', phoneNumber: phones[id] } }));
  async function working0900() {
    mockVisit.get.mockResolvedValue(visitNow());
    mockVisit.getCheckout.mockResolvedValue(working());
    orders({ o1: '0900' });
    const tree = await mount();
    expect(contact(tree)).toEqual(['visit-call', 'visit-chat']);
    return tree;
  }

  it('cancelled while the checkout cannot be read: the name stays, no call and no message with the old number', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const tree = await working0900();
    mockVisit.get.mockResolvedValue(visitNow('cancelled', 'CANCELLED'));
    mockVisit.getCheckout.mockRejectedValue(new Error('500'));
    await refresh(tree);
    expect(contact(tree)).toEqual([]);
    expect(texts(tree)).toContain('Lê Quốc Bảo');
    expect(texts(tree).join('|')).not.toContain('0900');
    expect(openURL).not.toHaveBeenCalled();
    openURL.mockRestore();
  });

  it('cancelled or handed over: locked as soon as the visit says so, before the checkout answers', async () => {
    const handedOver = visitNow();
    (handedOver.items[0].booking as Record<string, unknown>).invitations = [{ id: 'inv2', status: 'ACCEPTED', technicianId: 't2' }];
    for (const next of [visitNow('cancelled', 'CANCELLED'), handedOver]) {
      const tree = await working0900();
      mockVisit.get.mockResolvedValue(next);
      let answer!: (value: unknown) => void;
      mockVisit.getCheckout.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
      await refresh(tree);
      expect(contact(tree)).toEqual([]);
      await act(async () => { answer(working()); });
      expect(contact(tree)).toEqual(['visit-call', 'visit-chat']);
      await act(async () => { tree.unmount(); });
    }
  });

  it('an unchanged visit keeps its contact while a refresh is still running', async () => {
    const tree = await working0900();
    mockVisit.getCheckout.mockImplementation(() => new Promise(() => undefined));
    await refresh(tree);
    expect(contact(tree)).toEqual(['visit-call', 'visit-chat']);
  });

  it('the visit itself cannot be read again: no contact until it is', async () => {
    const tree = await working0900();
    mockVisit.get.mockRejectedValueOnce(new Error('500'));
    await refresh(tree);
    expect(contact(tree)).toEqual([]);
    await refresh(tree);
    expect(contact(tree)).toEqual(['visit-call', 'visit-chat']);
  });

  it('a retry opens what the server still allows: a live warranty claim, or another device of the visit', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const tree = await working0900();
    mockVisit.get.mockResolvedValue(visitNow('cancelled', 'CANCELLED'));
    mockVisit.getCheckout.mockRejectedValueOnce(new Error('500')).mockResolvedValue(working());
    orders({ o2: '0911' }, 'COMPLETED');
    await refresh(tree);
    expect(contact(tree)).toEqual([]);
    await act(async () => { press(tree, 'visit-checkout-retry').props.onPress(); });
    act(() => { press(tree, 'visit-call').props.onPress(); });
    expect(openURL).toHaveBeenCalledTimes(1);
    expect(openURL).toHaveBeenCalledWith('tel:0911');
    openURL.mockRestore();
  });

  it('a retry after which the server gives no number: no call', async () => {
    const tree = await working0900();
    mockVisit.get.mockResolvedValue(visitNow('cancelled', 'CANCELLED'));
    mockVisit.getCheckout.mockRejectedValueOnce(new Error('500')).mockResolvedValue(working());
    orders({}, 'CANCELLED');
    await refresh(tree);
    await act(async () => { press(tree, 'visit-checkout-retry').props.onPress(); });
    expect(press(tree, 'visit-call')).toBeUndefined();
    expect(texts(tree)).toContain('Lê Quốc Bảo');
  });
});
