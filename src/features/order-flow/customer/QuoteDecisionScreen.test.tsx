import React from 'react';
import { act, create } from 'react-test-renderer';
import type { OrderSessionKey, OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import { ordersApi } from '../../../api/orders.api';
import QuoteDecisionScreen, { rejectInspectionFeeText } from './QuoteDecisionScreen';

const QUOTE_ID = 'quote-1';

let mockKey: OrderSessionKey;
let mockSnapshot: OrderSessionSnapshot;
let mockJournalList: unknown[] = [];
let mockFocused = true;
// App in the foreground; the hook reports active = focused && foreground.
let mockForeground = true;
let mockState: any;
const mockConfirm = jest.fn();
const mockCancelConfirm = jest.fn();
const mockSubmit = jest.fn();
const mockVerify = jest.fn();
const mockGetState = jest.fn();
const mockRefresh: jest.Mock = jest.fn(async () => {});
const mockLoadResource: jest.Mock = jest.fn(async () => {});
const mockNavigate: jest.Mock = jest.fn();
const mockGoBack: jest.Mock = jest.fn();

jest.mock('../runtime/OrderSessionProvider', () => ({
  useOptionalOrderSession: () => null,
  useOrderSession: () => ({
    key: mockKey,
    snapshot: mockSnapshot,
    refresh: (...args: unknown[]) => mockRefresh(...args),
    loadResource: (...args: unknown[]) => mockLoadResource(...args),
    journal: { list: () => mockJournalList },
  }),
}));
jest.mock('./useCustomerQuotationDecision', () => ({
  useCustomerQuotationDecision: () => ({
    controller: {
      confirm: (...args: unknown[]) => mockConfirm(...args),
      cancelConfirm: (...args: unknown[]) => mockCancelConfirm(...args),
      submit: (...args: unknown[]) => mockSubmit(...args),
      verify: (...args: unknown[]) => mockVerify(...args),
      getState: (...args: unknown[]) => mockGetState(...args),
    },
    state: mockState,
    active: mockFocused && mockForeground,
  }),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: (...args: unknown[]) => mockNavigate(...args), goBack: (...args: unknown[]) => mockGoBack(...args) }),
  useIsFocused: () => mockFocused,
}));
jest.mock('react-native-safe-area-context', () => {
  const Native = jest.requireActual('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));
// The booking's frozen inspection fee terms; none unless a test sets them.
let mockBookingTerms: unknown = null;
const mockGetBooking: jest.Mock = jest.fn(async (id: string) => ({ id, customerId: 'cust-1', inspectionFeeTerms: mockBookingTerms }));
jest.mock('../../../api/bookings.api', () => ({ bookingsApi: { getBooking: (...args: unknown[]) => mockGetBooking(...args) } }));

function decisionSnapshot(overrides: { pricingMode?: string; quoteVersion?: number; quoteStatus?: string } = {}) {
  const key: OrderSessionKey = { userId: 'cust-1', role: 'customer', sessionGeneration: 1, serviceOrderId: 'order-1' };
  const snapshot = createOrderSessionSnapshot(key);
  snapshot.access = 'current';
  snapshot.order = readyResource(
    {
      id: 'order-1',
      code: 'SO-1',
      bookingId: 'booking-1',
      serviceName: 'Sửa điều hòa',
      status: 'EN_ROUTE',
      pricingMode: overrides.pricingMode ?? 'INSPECTION_REQUIRED',
      customerName: 'Khách hàng',
      customerPhone: '0900000000',
      technician: { id: 'tech-1', fullName: 'Kỹ thuật viên' },
      laborTotal: 150000,
      partsTotal: 100000,
      grandTotal: 250000,
      paymentStatus: 'UNPAID',
      createdAt: '2026-10-13T00:00:00Z',
    } as any,
    1,
    1,
  );
  snapshot.resources.quotations = readyResource(
    [
      {
        id: QUOTE_ID,
        serviceOrderId: 'order-1',
        technicianId: 'tech-1',
        status: overrides.quoteStatus ?? 'SENT',
        version: overrides.quoteVersion ?? 1,
        laborTotal: 150000,
        partsTotal: 0,
        items: [{ id: 'labor-1', type: 'labor', description: 'Công thợ', quantity: 1, unitPrice: 150000 }],
      },
    ] as any,
    1,
    1,
  );
  return { key, snapshot };
}

function idleState() {
  return { phase: 'idle', message: null, confirmDraft: null };
}

function sheetCount(renderer: any): number {
  const ids = renderer.root
    .findAll((node: any) => node.props?.testID === 'quote-confirm-sheet')
    .map((node: any) => String(node.props.testID));
  return [...new Set(ids)].length;
}

beforeEach(() => {
  const fixture = decisionSnapshot();
  mockKey = fixture.key;
  mockSnapshot = fixture.snapshot;
  mockJournalList = [];
  mockFocused = true;
  mockForeground = true;
  mockState = idleState();
  mockGetState.mockImplementation(() => mockState);
  mockConfirm.mockImplementation((action: string) => {
    mockState = {
      ...mockState,
      confirmDraft: {
        owner: 'cust-1/1/order-1',
        target: { orderId: 'order-1', quoteId: QUOTE_ID, quoteVersion: 1, technicianId: 'tech-1' },
        action,
      },
    };
    return true;
  });
  mockBookingTerms = null;
  mockGetBooking.mockClear();
  for (const mock of [mockConfirm, mockCancelConfirm, mockSubmit, mockVerify, mockNavigate, mockGoBack, mockRefresh, mockLoadResource]) {
    mock.mockClear();
  }
});

it('approve freezes the exact target in a sheet and posts once on explicit confirm', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  await act(async () => {
    renderer.root.findByProps({ testID: 'quote-approve' }).props.onPress();
  });
  expect(mockConfirm).toHaveBeenCalledWith('APPROVE');
  await act(async () => {
    renderer.update(<QuoteDecisionScreen />);
  });
  expect(sheetCount(renderer)).toBe(1);
  expect(JSON.stringify(renderer.toJSON())).toMatch(/Xác nhận duyệt báo giá/);
  expect(mockSubmit).not.toHaveBeenCalled();

  await act(async () => {
    renderer.root.findByProps({ testID: 'quote-confirm-submit' }).props.onPress();
  });
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});

it('reject opens a separate destructive warning and cancel sends no POST', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  await act(async () => {
    renderer.root.findByProps({ testID: 'quote-reject' }).props.onPress();
  });
  expect(mockConfirm).toHaveBeenCalledWith('REJECT');
  await act(async () => {
    renderer.update(<QuoteDecisionScreen />);
  });
  expect(JSON.stringify(renderer.toJSON())).toMatch(/hủy toàn bộ đơn/);

  await act(async () => {
    renderer.root.findByProps({ testID: 'quote-confirm-cancel' }).props.onPress();
  });
  expect(mockCancelConfirm).toHaveBeenCalledTimes(1);
  expect(mockSubmit).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('unknown offers GET-only verify and back/detail never write', async () => {
  mockState = { ...idleState(), phase: 'unknown', message: 'Kết quả chưa xác định.' };
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  await act(async () => {
    renderer.root.findByProps({ testID: 'quote-verify' }).props.onPress();
  });
  expect(mockVerify).toHaveBeenCalledTimes(1);
  expect(mockSubmit).not.toHaveBeenCalled();

  expect(mockSubmit).not.toHaveBeenCalled();
  expect(mockRefresh).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('fixed-price bypasses the quote UI without a quote prerequisite', async () => {
  const fixture = decisionSnapshot({ pricingMode: 'FIXED_PRICE' });
  mockKey = fixture.key;
  mockSnapshot = fixture.snapshot;
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  expect(JSON.stringify(renderer.toJSON())).toMatch(/giá cố định/);
  expect(renderer.root.findAllByProps({ testID: 'quote-approve' })).toHaveLength(0);
  await act(async () => {
    renderer.root.findByProps({ testID: 'quote-bypass-continue' }).props.onPress();
  });
  expect(mockNavigate).toHaveBeenCalledWith('OrderTask');
  expect(mockSubmit).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('restored pending offers GET verify even when the fresh phase is idle', async () => {
  mockJournalList = [{
    userId: 'cust-1', role: 'customer', serviceOrderId: 'order-1', intentId: 'intent-1',
    entityId: QUOTE_ID, operation: 'quote-decision', dispatchedAt: Date.now(), status: 'unknown',
  }];
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  await act(async () => {
    renderer.root.findByProps({ testID: 'quote-recovery-verify' }).props.onPress();
  });
  // One automatic GET check on open, then the manual one; never a POST.
  expect(mockVerify).toHaveBeenCalledTimes(2);
  expect(mockSubmit).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('an approval whose read-back was cut short is checked from the server once, without a tap', async () => {
  // The device run of 07/12: the server already held APPROVED, yet the screen
  // showed "Chưa rõ quyết định báo giá" until the customer pressed "Kiểm tra lại".
  mockJournalList = [{
    userId: 'cust-1', role: 'customer', serviceOrderId: 'order-1', intentId: 'intent-1',
    entityId: QUOTE_ID, operation: 'quote-decision', dispatchedAt: Date.now(), status: 'unknown',
  }];
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  expect(mockVerify).toHaveBeenCalledTimes(1);
  // Re-renders for the same pending decision do not repeat the check.
  await act(async () => {
    renderer.update(<QuoteDecisionScreen />);
  });
  expect(mockVerify).toHaveBeenCalledTimes(1);
  expect(mockSubmit).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('no automatic check while the screen is out of focus, one when it comes back', async () => {
  mockFocused = false;
  mockJournalList = [{
    userId: 'cust-1', role: 'customer', serviceOrderId: 'order-1', intentId: 'intent-1',
    entityId: QUOTE_ID, operation: 'quote-decision', dispatchedAt: Date.now(), status: 'unknown',
  }];
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  expect(mockVerify).not.toHaveBeenCalled();
  mockFocused = true;
  await act(async () => {
    renderer.update(<QuoteDecisionScreen />);
  });
  expect(mockVerify).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});

it('cold start: focused but the app not yet in the foreground makes no check; one once it is', async () => {
  // Emulator 07/12: a check fired before the app was active stopped short and left "Đang xử lý…" on screen.
  mockForeground = false;
  mockJournalList = [{
    userId: 'cust-1', role: 'customer', serviceOrderId: 'order-1', intentId: 'intent-1',
    entityId: QUOTE_ID, operation: 'quote-decision', dispatchedAt: Date.now(), status: 'submitting',
  }];
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  expect(mockVerify).not.toHaveBeenCalled();
  mockForeground = true;
  await act(async () => {
    renderer.update(<QuoteDecisionScreen />);
  });
  expect(mockVerify).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});

it('no automatic check without a pending decision or after it is resolved', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  await act(async () => renderer.unmount());
  mockJournalList = [{
    userId: 'cust-1', role: 'customer', serviceOrderId: 'order-1', intentId: 'intent-1',
    entityId: QUOTE_ID, operation: 'quote-decision', dispatchedAt: Date.now(), status: 'unknown',
  }];
  mockState = { ...idleState(), phase: 'resolved', resolvedQuotation: null };
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  expect(mockVerify).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('quote version change invalidates the frozen sheet', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  await act(async () => {
    renderer.root.findByProps({ testID: 'quote-approve' }).props.onPress();
  });
  await act(async () => {
    renderer.update(<QuoteDecisionScreen />);
  });
  expect(sheetCount(renderer)).toBe(1);

  const fixture = decisionSnapshot({ quoteVersion: 2 });
  mockSnapshot = fixture.snapshot;
  await act(async () => {
    renderer.update(<QuoteDecisionScreen />);
  });
  expect(sheetCount(renderer)).toBe(0);
  expect(mockSubmit).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('unknown freezes destructive confirms while keeping GET verify', async () => {
  mockState = { ...idleState(), phase: 'unknown', message: 'Kết quả chưa xác định.' };
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  expect(renderer.root.findAllByProps({ testID: 'quote-reject' })).toHaveLength(0);
  expect(renderer.root.findAllByProps({ testID: 'quote-approve' })).toHaveLength(0);
  await act(async () => {
    renderer.root.findByProps({ testID: 'quote-verify' }).props.onPress();
  });
  expect(mockVerify).toHaveBeenCalledTimes(1);
  expect(mockSubmit).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('back cancels the confirmation with zero POST', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(<QuoteDecisionScreen />);
  });
  await act(async () => {
    renderer.root.findByProps({ testID: 'quote-approve' }).props.onPress();
  });
  await act(async () => {
    renderer.update(<QuoteDecisionScreen />);
  });
  expect(sheetCount(renderer)).toBe(1);
  await act(async () => {
    renderer.root.findAll(node => node.props?.accessibilityLabel === 'Quay lại')[0].props.onPress();
  });
  expect(mockCancelConfirm).toHaveBeenCalledTimes(1);
  expect(mockSubmit).not.toHaveBeenCalled();
  expect(mockGoBack).not.toHaveBeenCalled();
  await act(async () => {
    renderer.update(<QuoteDecisionScreen />);
  });
  expect(sheetCount(renderer)).toBe(0);
  await act(async () => renderer.unmount());
});

const FEE_TERMS = { enabled: true, amountVnd: 50000, policyVersion: 'IF1-50000', acceptedAt: '2026-12-01T00:00:00Z' };
const flat = (renderer: any) => JSON.stringify(renderer.toJSON());

it('reject with agreed fee terms needs the fee tick and sends the acknowledgement', async () => {
  mockBookingTerms = FEE_TERMS;
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<QuoteDecisionScreen />); });
  expect(mockGetBooking).toHaveBeenCalledWith('booking-1');
  await act(async () => { renderer.root.findByProps({ testID: 'quote-reject' }).props.onPress(); });
  await act(async () => { renderer.update(<QuoteDecisionScreen />); });
  expect(flat(renderer)).toMatch(/Phí kiểm tra 50\.000/);
  expect(flat(renderer)).toMatch(/hóa đơn FixHome/);
  expect(flat(renderer)).not.toMatch(/trả trực tiếp/);
  const submitBtn = () => renderer.root.findByProps({ testID: 'quote-confirm-submit' });
  expect(submitBtn().props.disabled).toBe(true);
  // Even a forced press while unticked sends nothing and keeps the confirmation (with its box) open.
  await act(async () => { submitBtn().props.onPress(); });
  expect(mockSubmit).not.toHaveBeenCalled();
  expect(renderer.root.findAll((n: any) => n.props?.testID === 'quote-confirm-sheet').length).toBeGreaterThan(0);
  await act(async () => { renderer.root.findByProps({ testID: 'quote-fee-ack' }).props.onToggle(); });
  expect(submitBtn().props.disabled).toBe(false);
  await act(async () => { submitBtn().props.onPress(); });
  expect(mockSubmit).toHaveBeenCalledWith(true);
  await act(async () => renderer.unmount());
});

it('reject without fee terms keeps the old warning and sends no acknowledgement', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<QuoteDecisionScreen />); });
  await act(async () => { renderer.root.findByProps({ testID: 'quote-reject' }).props.onPress(); });
  await act(async () => { renderer.update(<QuoteDecisionScreen />); });
  expect(renderer.root.findAll((n: any) => n.props?.testID === 'quote-fee-ack')).toHaveLength(0);
  await act(async () => { renderer.root.findByProps({ testID: 'quote-confirm-submit' }).props.onPress(); });
  expect(mockSubmit).toHaveBeenCalledWith(false);
  await act(async () => renderer.unmount());
});

it('a 422 INSPECTION_FEE_ACK_REQUIRED reopens the refusal with the fee box and the amount from the server', async () => {
  mockGetBooking.mockImplementationOnce(async () => { throw new Error('offline'); });
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<QuoteDecisionScreen />); });
  mockState = { ...idleState(), inspectionFeeAck: { amountVnd: 70000 } };
  await act(async () => { renderer.update(<QuoteDecisionScreen />); });
  expect(mockConfirm).toHaveBeenCalledWith('REJECT');
  await act(async () => { renderer.update(<QuoteDecisionScreen />); });
  expect(flat(renderer)).toMatch(/70\.000/);
  expect(renderer.root.findByProps({ testID: 'quote-confirm-submit' }).props.disabled).toBe(true);
  await act(async () => renderer.unmount());
});

it('the reason typed before that 422 is still there and goes with the second confirm', async () => {
  (mockSnapshot.resources.quotations as any).data[0].dispute = null;
  const redraw = async () => { await act(async () => { renderer.update(<QuoteDecisionScreen />); }); };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<QuoteDecisionScreen />); });
  await act(async () => { renderer.root.findByProps({ testID: 'quote-reject' }).props.onPress(); });
  await redraw();
  await act(async () => { renderer.root.findByProps({ testID: 'quote-reject-reason' }).props.onChangeText('Giá cao'); });
  await act(async () => { renderer.root.findByProps({ testID: 'quote-confirm-submit' }).props.onPress(); });
  expect(mockSubmit).toHaveBeenLastCalledWith(false, 'Giá cao');
  mockState = { ...idleState(), inspectionFeeAck: { amountVnd: 70000 } };
  await redraw(); await redraw();
  expect(renderer.root.findByProps({ testID: 'quote-reject-reason' }).props.value).toBe('Giá cao');
  await act(async () => { renderer.root.findByProps({ testID: 'quote-fee-ack' }).props.onToggle(); });
  await act(async () => { renderer.root.findByProps({ testID: 'quote-confirm-submit' }).props.onPress(); });
  expect(mockSubmit).toHaveBeenLastCalledWith(true, 'Giá cao');
  // Opening the refusal again by hand starts with an empty reason.
  mockState = idleState();
  await redraw();
  await act(async () => { renderer.root.findByProps({ testID: 'quote-reject' }).props.onPress(); });
  await redraw();
  expect(renderer.root.findByProps({ testID: 'quote-reject-reason' }).props.value).toBe('');
  await act(async () => renderer.unmount());
});

it('visit refusal copy names the one fee for the whole visit', () => {
  expect(rejectInspectionFeeText(50000, true)).toMatch(/tối đa .* cho cả lượt/);
  expect(rejectInspectionFeeText(50000, false)).toMatch(/Đơn sẽ được hủy/);
  for (const visit of [true, false]) {
    expect(rejectInspectionFeeText(50000, visit)).toMatch(/thanh toán qua hóa đơn FixHome/);
    expect(rejectInspectionFeeText(50000, visit)).not.toMatch(/trả trực tiếp|thợ thu|Chỉ thu/);
  }
});

describe('unreasonable quote and guarantee', () => {
  const quote = () => (mockSnapshot.resources.quotations as any).data[0];
  const has = (r: any, id: string) => r.root.findAll((n: any) => n.props?.testID === id).length > 0;
  const mountScreen = async () => { let r!: ReturnType<typeof create>; await act(async () => { r = create(<QuoteDecisionScreen />); }); return r; };

  it('an older server (no dispute field) offers no report and no reason', async () => {
    const r = await mountScreen();
    expect(has(r, 'quote-report')).toBe(false);
    await act(async () => { r.root.findByProps({ testID: 'quote-reject' }).props.onPress(); });
    await act(async () => { r.update(<QuoteDecisionScreen />); });
    expect(has(r, 'quote-reject-reason')).toBe(false);
    await act(async () => r.unmount());
  });

  it('refuses with an optional reason and says the guarantee is not taken by itself', async () => {
    quote().dispute = null;
    (mockSnapshot.order as any).data.guarantee = { id: 'g', status: 'HELD', amountVnd: 50000 };
    const r = await mountScreen();
    await act(async () => { r.root.findByProps({ testID: 'quote-reject' }).props.onPress(); });
    await act(async () => { r.update(<QuoteDecisionScreen />); });
    expect(flat(r)).toContain('chưa tự động bị thu');
    await act(async () => { r.root.findByProps({ testID: 'quote-reject-reason' }).props.onChangeText('Giá cao'); });
    await act(async () => { r.root.findByProps({ testID: 'quote-confirm-submit' }).props.onPress(); });
    expect(mockSubmit).toHaveBeenCalledWith(false, 'Giá cao');
    await act(async () => r.unmount());
  });

  it.each([[false, 'sẽ được giữ lại.'], [true, 'chỉ có thể được giữ lại khi không thiết bị nào trong lượt được sửa']])(
    'after "hợp lý" the refusal says what happens to the guarantee (visit: %s)', async (visit, words) => {
      quote().dispute = { supportCaseId: 'c', caseCode: 'HS-1', status: 'REASONABLE', conclusionText: null, decidedAt: null };
      Object.assign((mockSnapshot.order as any).data, { guarantee: { id: 'g', status: 'REVIEW_PENDING', amountVnd: 50000 }, ...(visit ? { visitGroupId: 'v-1' } : {}) });
      const r = await mountScreen();
      await act(async () => { r.root.findByProps({ testID: 'quote-reject' }).props.onPress(); });
      await act(async () => { r.update(<QuoteDecisionScreen />); });
      const text = String([r.root.findByProps({ testID: 'quote-reject-guarantee' }).props.children].flat().join(''));
      expect(text).toContain(words);
      // One refused device of a visit does not lose the money of the whole visit.
      if (visit) expect(text).not.toContain('Nếu bạn từ chối, khoản đảm bảo');
      await act(async () => r.unmount());
    });

  it('reports the quote with chosen items, shows the case code and shuts both decisions at once', async () => {
    quote().dispute = null;
    const report = jest.spyOn(ordersApi, 'reportQuotation').mockResolvedValue({ supportCaseId: 'case-1', caseCode: 'HS-1' });
    const r = await mountScreen();
    await act(async () => { r.root.findByProps({ testID: 'quote-report' }).props.onPress(); });
    await act(async () => { r.root.findByProps({ testID: 'quote-report-reason' }).props.onChangeText('Giá công thợ quá cao'); });
    await act(async () => { r.root.findByProps({ testID: 'quote-report-item-labor-1' }).props.onToggle(); });
    await act(async () => { const { onPress } = r.root.findByProps({ testID: 'quote-report-send' }).props; onPress(); onPress(); });
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(QUOTE_ID, expect.objectContaining({ reason: 'Giá công thợ quá cao', itemIds: ['labor-1'] }));
    expect(flat(r)).toContain('HS-1');
    expect(flat(r)).toContain('FixHome đang xem xét');
    expect(has(r, 'quote-approve') && !r.root.findByProps({ testID: 'quote-approve' }).props.disabled).toBe(false);
    expect(has(r, 'quote-report')).toBe(false);
    await act(async () => { r.root.findByProps({ testID: 'quote-case-chat' }).props.onPress(); });
    expect(mockNavigate).toHaveBeenCalledWith('SupportCaseChat', { caseId: 'case-1' });
    report.mockRestore();
    await act(async () => r.unmount());
  });

  it('after "hợp lý" shows the conclusion and lets the customer decide; a new version says it is new', async () => {
    quote().dispute = { supportCaseId: 'c', caseCode: 'HS-1', status: 'REASONABLE', conclusionText: 'Giá đúng thị trường', decidedAt: null };
    quote().supersedesId = 'quote-0'; quote().version = 2;
    const r = await mountScreen();
    expect(flat(r)).toContain('Giá đúng thị trường');
    expect(flat(r)).toContain('báo giá mới (lần 2)');
    expect(r.root.findByProps({ testID: 'quote-approve' }).props.disabled).toBeFalsy();
    await act(async () => r.unmount());
  });
});
