import React from 'react';
import { act, create } from 'react-test-renderer';
import type { OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import { DetailRow } from '../shared/TaskScreenShell';
import PaymentMethodScreen from './PaymentMethodScreen';
import { reserveVoucher, resetVoucherAttempts } from './voucher-attempts';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fundedCheckoutApi } from '../../../api/funded-checkout.api';

let mockSnapshot: OrderSessionSnapshot;
let mockPaymentState: any;
const mockRequestPayment: jest.Mock = jest.fn(async () => {});
const mockSubmitConfirmation: jest.Mock = jest.fn(async () => {});
const mockCancelConfirmation: jest.Mock = jest.fn();
const mockOpenPaymentUrl: jest.Mock = jest.fn(async () => {});
const mockNavigate: jest.Mock = jest.fn();
const mockGoBack: jest.Mock = jest.fn();
const mockRefresh: jest.Mock = jest.fn(async () => {});

jest.mock('../runtime/OrderSessionProvider', () => ({
  useOptionalOrderSession: () => null,
  useOrderSession: () => ({
    key: mockSnapshot.key,
    snapshot: mockSnapshot,
    refresh: (...args: unknown[]) => mockRefresh(...args),
    loadResource: jest.fn(async () => {}),
  }),
}));
jest.mock('./useCustomerOrderPayment', () => ({
  useCustomerOrderPayment: () => ({
    controller: {
      requestPayment: (...args: unknown[]) => mockRequestPayment(...args),
      submitConfirmation: (...args: unknown[]) => mockSubmitConfirmation(...args),
      cancelConfirmation: (...args: unknown[]) => mockCancelConfirmation(...args),
      openPaymentUrl: (...args: unknown[]) => mockOpenPaymentUrl(...args),
      verify: async () => {},
    },
    state: mockPaymentState,
  }),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
}));
jest.mock('react-native-safe-area-context', () => {
  const Native = jest.requireActual('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));
jest.mock('../../../hooks/useLiveRefresh', () => ({ useLiveRefresh: jest.fn() }));
const mockCashGet: jest.Mock = jest.fn();
const mockCashCreate: jest.Mock = jest.fn();
const mockCashCancel: jest.Mock = jest.fn();
jest.mock('../../../api/cash-intents.api', () => ({
  cashIntentsApi: {
    get: (...args: unknown[]) => mockCashGet(...args),
    create: (...args: unknown[]) => mockCashCreate(...args),
    cancel: (...args: unknown[]) => mockCashCancel(...args),
  },
}));

const idleState = {
  phase: 'idle', method: null, target: null, confirmation: null, result: 'unpaid', message: null,
  wallet: { status: 'unloaded', requestSeq: 0 }, urlReady: false,
};

function snapshotWith(cash: unknown): OrderSessionSnapshot {
  const key = { userId: 'customer-1', role: 'customer' as const, sessionGeneration: 1, serviceOrderId: 'order-1' };
  const snapshot = createOrderSessionSnapshot(key);
  snapshot.access = 'current';
  snapshot.order = readyResource({
    id: 'order-1', code: 'SO-1', bookingId: 'booking-1', serviceName: 'Sửa máy lạnh', status: 'UNDER_REPAIR',
    customerName: 'Khách hàng', customerPhone: '0900', addressSummary: 'Địa chỉ',
    scheduledAt: '2026-10-13T02:00:00.000Z', laborTotal: 0, partsTotal: 0, grandTotal: 120000,
    paymentStatus: 'UNPAID', createdAt: '2026-10-13T00:00:00.000Z',
    completionRequestedAt: '2026-10-13T03:00:00.000Z',
    technician: { id: 'tech-1', fullName: 'Kỹ thuật viên', phoneNumber: '0900', averageRating: null },
  } as any, 1, 1);
  snapshot.resources.invoice = readyResource({
    id: 'invoice-1', serviceOrderId: 'order-1', paymentStatus: 'unpaid', grandTotal: '120000',
  } as any, 1, 1);
  snapshot.resources.cash = readyResource(cash as any, 1, 1);
  return snapshot;
}

beforeEach(() => {
  mockNavigate.mockClear(); mockGoBack.mockClear(); mockRefresh.mockClear();
  mockRequestPayment.mockClear(); mockSubmitConfirmation.mockClear(); mockCancelConfirmation.mockClear(); mockOpenPaymentUrl.mockClear();
  mockPaymentState = { ...idleState };
  mockCashGet.mockReset().mockResolvedValue({ cashFirstEnabled: false, intent: null });
  mockCashCreate.mockReset(); mockCashCancel.mockReset();
});

it('wallet choice is navigation-only; vnpay/cash need an explicit frozen confirmation', async () => {
  mockSnapshot = snapshotWith(null);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<PaymentMethodScreen />); });
  expect(JSON.stringify(renderer.toJSON())).toContain('#INVOICE-');
  await act(async () => { renderer.root.findByProps({ testID: 'payment-method-wallet' }).props.onPress(); });
  expect(mockNavigate).toHaveBeenCalledWith('WalletPayment');
  expect(mockRequestPayment).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('unknown lock disables every method and offers only server check', async () => {
  mockSnapshot = snapshotWith(null);
  mockSnapshot.pendingIntent = true;
  mockPaymentState = { ...idleState, phase: 'unknown' };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<PaymentMethodScreen />); });
  expect(renderer.root.findByProps({ testID: 'payment-method-wallet' }).props.disabled).toBe(true);
  expect(renderer.root.findByProps({ testID: 'payment-method-vnpay' }).props.disabled).toBe(true);
  await act(async () => { renderer.root.findByProps({ testID: 'payment-method-wallet' }).props.onPress(); });
  expect(mockNavigate).not.toHaveBeenCalledWith('WalletPayment');
  await act(async () => { renderer.root.findByProps({ testID: 'payment-check-result' }).props.onPress(); });
  expect(mockNavigate).toHaveBeenCalledWith('OrderTask');
  expect(mockRequestPayment).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('back from the VNPay browser with the link still open: the main button reopens it, methods stay locked, one notice only', async () => {
  // Emulator 07/12 (APK 57cfb02): the notice said "Mở cổng thanh toán" while the only button was "Kiểm tra kết quả",
  // because the unresolved marker also counts as pendingIntent; the generic unknown text was shown below as well.
  mockSnapshot = snapshotWith(null);
  mockSnapshot.pendingIntent = true;
  mockPaymentState = { ...idleState, phase: 'pending', method: 'vnpay', urlReady: true, linkExpiresAt: Date.UTC(2026, 11, 7, 14, 7),
    message: 'Chưa xác nhận được kết quả. Vui lòng kiểm tra trạng thái hoặc liên hệ hỗ trợ.' };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<PaymentMethodScreen />); });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('21:07');
  expect(text).not.toContain('Chưa xác nhận được kết quả');
  expect(renderer.root.findAllByProps({ testID: 'payment-check-result' })).toHaveLength(0);
  expect(renderer.root.findByProps({ testID: 'payment-method-wallet' }).props.disabled).toBe(true);
  await act(async () => { renderer.root.findByProps({ testID: 'payment-open-browser' }).props.onPress(); });
  expect(mockOpenPaymentUrl).toHaveBeenCalledTimes(1);
  expect(mockRequestPayment).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('cash without a technician declaration stays blocked with an honest note', async () => {
  mockSnapshot = snapshotWith(null);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<PaymentMethodScreen />); });
  expect(renderer.root.findByProps({ testID: 'payment-method-cash' }).props.disabled).toBe(true);
  expect(JSON.stringify(renderer.toJSON())).toContain('khai báo');
  await act(async () => renderer.unmount());
});

const intent = (status: 'pending' | 'received' | 'cancelled') => ({
  id: '11111111-1111-4111-8111-111111111111', scopeKind: 'SOLO', scopeId: 'order-1', status, grossVnd: 120000, customerDueVnd: 120000,
  technicianId: 'tech-1', createdAt: '2026-10-13T04:00:00.000Z', receivedAt: null, receiptId: null,
});
const text = (renderer: ReturnType<typeof create>) => JSON.stringify(renderer.toJSON());

describe('cash first (web #184)', () => {
  it('asks first, then creates the request for the whole invoice and shows it as waiting for the technician', async () => {
    mockCashGet.mockResolvedValue({ cashFirstEnabled: true, intent: null });
    mockCashCreate.mockResolvedValue(intent('pending'));
    mockSnapshot = snapshotWith(null);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<PaymentMethodScreen />); });
    expect(renderer.root.findByProps({ testID: 'payment-method-cash' }).props.disabled).toBe(false);
    await act(async () => { renderer.root.findByProps({ testID: 'payment-method-cash' }).props.onPress(); });
    expect(mockRequestPayment).not.toHaveBeenCalled();
    expect(mockCashCreate).not.toHaveBeenCalled();
    expect(renderer.root.findAllByProps({ testID: 'cash-intent-sheet' }).length).toBeGreaterThan(0);
    await act(async () => { renderer.root.findByProps({ testID: 'cash-intent-submit' }).props.onPress(); });
    expect(mockCashCreate).toHaveBeenCalledWith('SOLO', 'order-1', { commandId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(renderer.root.findAllByProps({ testID: 'cash-intent-pending' }).length).toBeGreaterThan(0);
    expect(renderer.root.findAllByProps({ testID: 'payment-method-wallet' })).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it('cancels a pending request and offers the methods again', async () => {
    mockCashGet.mockResolvedValue({ cashFirstEnabled: true, intent: intent('pending') });
    mockCashCancel.mockResolvedValue(intent('cancelled'));
    mockSnapshot = snapshotWith(null);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<PaymentMethodScreen />); });
    await act(async () => { renderer.root.findByProps({ testID: 'cash-intent-cancel' }).props.onPress(); });
    expect(mockCashCancel).toHaveBeenCalledWith('SOLO', 'order-1', { intentId: intent('pending').id, commandId: expect.any(String) });
    expect(text(renderer)).toContain('đã được hủy');
    expect(renderer.root.findAllByProps({ testID: 'payment-method-wallet' }).length).toBeGreaterThan(0);
    await act(async () => renderer.unmount());
  });

  it('never calls a received request paid before the invoice says so', async () => {
    mockCashGet.mockResolvedValue({ cashFirstEnabled: true, intent: intent('received') });
    mockSnapshot = snapshotWith(null);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<PaymentMethodScreen />); });
    expect(text(renderer)).toContain('chưa hiển thị là đã thanh toán');
    expect(renderer.root.findAllByProps({ testID: 'cash-intent-cancel' })).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it('explains a pending-payment conflict instead of offering cash again', async () => {
    mockCashGet.mockResolvedValue({ cashFirstEnabled: true, intent: null });
    mockCashCreate.mockRejectedValue({ response: { status: 409, data: { message: 'Có giao dịch thanh toán đang xử lý. Vui lòng kiểm tra lại.' } } });
    mockSnapshot = snapshotWith(null);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<PaymentMethodScreen />); });
    await act(async () => { renderer.root.findByProps({ testID: 'payment-method-cash' }).props.onPress(); });
    await act(async () => { renderer.root.findByProps({ testID: 'cash-intent-submit' }).props.onPress(); });
    expect(text(renderer)).toContain('tránh trả hai lần');
    await act(async () => renderer.unmount());
  });

  it('keeps the older declaration flow while the server flag is off', async () => {
    mockSnapshot = snapshotWith(null);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<PaymentMethodScreen />); });
    expect(renderer.root.findByProps({ testID: 'payment-method-cash' }).props.disabled).toBe(true);
    expect(renderer.root.findAllByProps({ testID: 'cash-intent-sheet' })).toHaveLength(0);
    expect(mockCashCreate).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});

it('handover review stays reachable from payment for inspection before paying', async () => {
  mockSnapshot = snapshotWith(null);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<PaymentMethodScreen />); });
  await act(async () => { renderer.root.findByProps({ testID: 'payment-handover-link' }).props.onPress(); });
  expect(mockNavigate).toHaveBeenCalledWith('HandoverReview');
  expect(mockRequestPayment).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('a zero invoice offers only the free confirmation, not wallet, VNPay or cash', async () => {
  mockSnapshot = snapshotWith(null);
  (mockSnapshot.resources.invoice as any).data.grandTotal = '0';
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<PaymentMethodScreen />); });
  expect(renderer.root.findAllByProps({ testID: 'payment-method-wallet' })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ testID: 'payment-method-vnpay' })).toHaveLength(0);
  await act(async () => { renderer.root.findByProps({ testID: 'payment-method-no_charge' }).props.onPress(); });
  expect(mockRequestPayment).toHaveBeenCalledWith('no_charge');
  await act(async () => renderer.unmount());
});

it('VNPay stays off below 5.000 and says so, while the wallet stays on', async () => {
  mockSnapshot = snapshotWith(null);
  (mockSnapshot.resources.invoice as any).data.grandTotal = '4999';
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<PaymentMethodScreen />); });
  expect(renderer.root.findByProps({ testID: 'payment-method-vnpay' }).props.disabled).toBe(true);
  expect(JSON.stringify(renderer.toJSON())).toContain('VNPay chỉ nhận từ 5.000');
  expect(renderer.root.findByProps({ testID: 'payment-method-wallet' }).props.disabled).toBe(false);
  await act(async () => renderer.unmount());
});

// The invoice's own amount (70.000) knows the guarantee but not the voucher.
const withGuarantee = (snapshot: OrderSessionSnapshot) => {
  const invoice = snapshot.resources.invoice as { data?: object };
  Object.assign(invoice.data!, { guaranteeAppliedVnd: 50000, amountDueVnd: 70000 });
  return snapshot;
};
const rows = (r: ReturnType<typeof create>, label: string) => r.root.findAllByType(DetailRow).filter((n) => n.props.label === label).map((n) => String(n.props.value).replace(/\s/g, ' '));

it('guarantee and voucher together: "Còn phải trả" is what the server charges with both', async () => {
  mockSnapshot = withGuarantee(snapshotWith(null));
  mockPaymentState = { ...idleState, voucher: { reservationId: 'hold-1', claimId: 'claim-1', scopeId: 'order-1', expiresAt: new Date(Date.now() + 600_000).toISOString(), originalGrossVnd: 120000, discountVnd: 30000, customerDueVnd: 40000 } };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<PaymentMethodScreen />); });
  expect(rows(renderer, 'Còn phải trả')).toEqual([expect.stringMatching(/^40\.000/)]);
  await act(async () => renderer.unmount());
});

// FH-P03: the inspection fee of a refused quote. The server refuses a cash request for it.
describe('inspection fee of a refused quote', () => {
  const feeSnapshot = (cash: unknown = null) => {
    const snapshot = snapshotWith(cash);
    Object.assign((snapshot.order as any).data, { status: 'CANCELLED', completionRequestedAt: null });
    Object.assign((snapshot.resources.invoice as any).data, { kind: 'INSPECTION', grandTotal: '50000' });
    return snapshot;
  };
  const mountFee = async (cash?: unknown) => {
    mockSnapshot = feeSnapshot(cash);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<PaymentMethodScreen />); });
    return renderer;
  };
  it('cash-first on: no cash choice, the reason is shown, nothing is requested', async () => {
    mockCashGet.mockResolvedValue({ cashFirstEnabled: true, intent: null });
    const renderer = await mountFee();
    expect(renderer.root.findAllByProps({ testID: 'payment-method-wallet' }).length).toBeGreaterThan(0);
    expect(renderer.root.findAllByProps({ testID: 'payment-method-vnpay' }).length).toBeGreaterThan(0);
    expect(renderer.root.findAllByProps({ testID: 'payment-method-cash' })).toHaveLength(0);
    expect(text(renderer)).toContain('không nhận tiền mặt');
    expect(mockCashCreate).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
  it('cash-first off: cash still waits for the technician to report it', async () => {
    const renderer = await mountFee();
    expect(renderer.root.findByProps({ testID: 'payment-method-cash' }).props.disabled).toBe(true);
    expect(text(renderer)).toContain('sau khi kỹ thuật viên báo đã nhận tiền mặt');
    expect(text(renderer)).not.toContain('không nhận tiền mặt');
    await act(async () => renderer.unmount());
  });
  it('cash the technician already reported can still be answered after cash-first is turned on', async () => {
    mockCashGet.mockResolvedValue({ cashFirstEnabled: true, intent: null });
    const renderer = await mountFee({ id: 'cash-1', serviceOrderId: 'order-1', status: 'pending_confirmation', declaredAmount: '50000', declaredByTechnicianId: 'tech-1', declaredAt: '2026-10-13T04:00:00.000Z' });
    expect(renderer.root.findByProps({ testID: 'payment-method-cash' }).props.disabled).toBe(false);
    expect(mockCashCreate).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});

// FH-P04: due 0 because the guarantee covers the bill, not because the invoice is 0 đ.
describe('invoice fully covered by the booking guarantee', () => {
  it('offers no method and no free confirmation, only reading the invoice again', async () => {
    mockSnapshot = snapshotWith(null);
    Object.assign((mockSnapshot.resources.invoice as any).data, { grandTotal: '40000', guaranteeAppliedVnd: 40000, amountDueVnd: 0 });
    mockCashGet.mockResolvedValue({ cashFirstEnabled: true, intent: null });
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<PaymentMethodScreen />); });
    for (const method of ['no_charge', 'wallet', 'vnpay', 'cash']) expect(renderer.root.findAllByProps({ testID: `payment-method-${method}` })).toHaveLength(0);
    expect(text(renderer)).toContain('Khoản đảm bảo đã đủ trả hóa đơn');
    await act(async () => { renderer.root.findByProps({ testID: 'payment-guarantee-check' }).props.onPress(); });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRequestPayment).not.toHaveBeenCalled();
    expect(mockCashCreate).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});

it('UAT 28/12: the "could not open payment" notice sits above the methods, not below the handover link', async () => {
  // Emulator 28/12 (APK a552422): choosing VNPay offline kept the invoice, but the notice rendered under "Bàn giao",
  // off-screen on a phone, so the tap looked like it did nothing.
  mockSnapshot = snapshotWith(null);
  mockPaymentState = { ...idleState, phase: 'denied',
    message: 'Chưa kết nối được máy chủ nên chưa mở thanh toán. Kiểm tra mạng rồi chọn lại cách thanh toán.' };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<PaymentMethodScreen />); });
  const text = JSON.stringify(renderer.toJSON());
  const notice = text.indexOf('Chưa kết nối được máy chủ');
  expect(notice).toBeGreaterThan(-1);
  expect(notice).toBeLessThan(text.indexOf('Phương thức thanh toán'));
  expect(notice).toBeLessThan(text.indexOf('Xem lại bàn giao'));
  await act(async () => renderer.unmount());
});

it('P1-C4: an unanswered voucher request locks wallet, VNPay and the cash request, and offers the check', async () => {
  jest.spyOn(fundedCheckoutApi, 'reserve').mockRejectedValue(new Error('timeout'));
  jest.spyOn(fundedCheckoutApi, 'getHold').mockResolvedValue(null);
  mockCashGet.mockResolvedValue({ cashFirstEnabled: true, intent: null });
  mockSnapshot = snapshotWith(null);
  await reserveVoucher('order-1', 'claim-1', {} as never);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<PaymentMethodScreen />); });
  for (const id of ['wallet', 'vnpay', 'cash']) {
    expect(renderer.root.findByProps({ testID: `payment-method-${id}` }).props.disabled).toBe(true);
    await act(async () => { renderer.root.findByProps({ testID: `payment-method-${id}` }).props.onPress(); });
  }
  expect(mockNavigate).not.toHaveBeenCalled(); expect(mockRequestPayment).not.toHaveBeenCalled(); expect(mockCashCreate).not.toHaveBeenCalled();
  expect(renderer.root.findAllByProps({ testID: 'voucher-recheck' }).length).toBeGreaterThan(0);
  await act(async () => renderer.unmount());
  await resetVoucherAttempts(); jest.restoreAllMocks();
});

describe('TH-02: a cold start, before the saved voucher records are read', () => {
  const saved = JSON.stringify({ '/order-1': { scopeId: 'order-1', claimId: 'claim-1', phase: 'reserving', attemptId: 'same-key', at: Date.now() } });
  let answer!: (raw: string | null) => void, fail!: (error: Error) => void;
  let renderer!: ReturnType<typeof create>;
  const method = (id: string) => renderer.root.findByProps({ testID: `payment-method-${id}` }).props;
  const locked = async () => {
    for (const id of ['wallet', 'vnpay', 'cash']) {
      expect(method(id).disabled).toBe(true);
      await act(async () => { method(id).onPress(); });
    }
    expect(mockNavigate).not.toHaveBeenCalled(); expect(mockRequestPayment).not.toHaveBeenCalled(); expect(mockCashCreate).not.toHaveBeenCalled();
  };
  let reserve: jest.SpyInstance, getHold: jest.SpyInstance;
  beforeEach(async () => {
    await resetVoucherAttempts(false);
    jest.clearAllMocks();
    (AsyncStorage.getItem as jest.Mock).mockReturnValueOnce(new Promise((resolve, reject) => { answer = resolve; fail = reject; }));
    reserve = jest.spyOn(fundedCheckoutApi, 'reserve').mockRejectedValue(new Error('timeout'));
    getHold = jest.spyOn(fundedCheckoutApi, 'getHold').mockResolvedValue(null);
    mockCashGet.mockResolvedValue({ cashFirstEnabled: true, intent: null });
    mockPaymentState = idleState;
    mockSnapshot = snapshotWith(null);
    await act(async () => { renderer = create(<PaymentMethodScreen />); });
  });
  afterEach(async () => {
    await act(async () => renderer.unmount());
    reserve.mockRestore(); getHold.mockRestore(); await resetVoucherAttempts();
  });

  it('no method starts; a saved request then stays locked and is repeated with its own key', async () => {
    await locked();
    expect(reserve).not.toHaveBeenCalled(); expect(getHold).not.toHaveBeenCalled();
    await act(async () => { answer(saved); });
    await locked();
    await act(async () => { renderer.root.findByProps({ testID: 'voucher-recheck' }).props.onPress(); });
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(reserve).toHaveBeenCalledWith('claim-1', 'order-1', 'same-key');
  });

  it('nothing saved: the methods open', async () => {
    await locked();
    await act(async () => { answer(null); });
    await act(async () => { method('vnpay').onPress(); });
    expect(mockRequestPayment).toHaveBeenCalledWith('vnpay');
  });

  it('unreadable and the server silent: stays locked, and the check opens it once the server answers', async () => {
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    getHold.mockRejectedValue(new Error('timeout'));
    await act(async () => { fail(new Error('disk')); });
    await locked();
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(new Error('disk'));
    getHold.mockResolvedValue(null);
    await act(async () => { renderer.root.findByProps({ testID: 'voucher-recheck' }).props.onPress(); });
    expect(method('vnpay').disabled).toBe(false);
    expect(reserve).not.toHaveBeenCalled();
  });
});

it('TH-02: a free invoice also waits for the records, and offers the check when they cannot be read', async () => {
  await resetVoucherAttempts(false);
  const getItem = AsyncStorage.getItem as jest.Mock, works = getItem.getMockImplementation()!;
  getItem.mockRejectedValue(new Error('disk'));
  const getHold = jest.spyOn(fundedCheckoutApi, 'getHold').mockRejectedValue(new Error('timeout'));
  mockRequestPayment.mockClear(); mockPaymentState = idleState;
  mockSnapshot = snapshotWith(null);
  const invoice = (mockSnapshot.resources.invoice as { data?: unknown }).data as object;
  Object.assign(invoice, { totalAmount: 0, grandTotal: 0, amount: 0, laborTotal: 0, partsTotal: 0 });
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<PaymentMethodScreen />); });
  const free = () => renderer.root.findByProps({ testID: 'payment-method-no_charge' }).props;
  expect(free().disabled).toBe(true);
  await act(async () => { free().onPress(); });
  expect(mockRequestPayment).not.toHaveBeenCalled();
  getItem.mockImplementation(works); getHold.mockResolvedValue(null);
  await act(async () => { renderer.root.findByProps({ testID: 'voucher-recheck' }).props.onPress(); });
  await act(async () => { free().onPress(); });
  expect(mockRequestPayment).toHaveBeenCalledWith('no_charge');
  await act(async () => renderer.unmount());
  getHold.mockRestore();
});
