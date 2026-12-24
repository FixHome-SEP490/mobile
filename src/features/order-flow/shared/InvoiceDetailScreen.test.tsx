import React from 'react';
import { Text } from 'react-native';
import { act, create } from 'react-test-renderer';
import type { OrderInvoice, OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import InvoiceDetailScreen from './InvoiceDetailScreen';

let mockSnapshot: OrderSessionSnapshot;
jest.mock('../runtime/OrderSessionProvider', () => ({
  useOptionalOrderSession: () => null,
  useOrderSession: () => ({
    key: mockSnapshot.key,
    snapshot: mockSnapshot,
    refresh: jest.fn(async () => {}),
    loadResource: jest.fn(async () => {}),
  }),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn(), canGoBack: () => true }),
}));
jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn(async () => {}),
}));
jest.mock('react-native-safe-area-context', () => {
  const Native = jest.requireActual('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));

function buildSnapshot(invoice: OrderInvoice | null): OrderSessionSnapshot {
  const key = { userId: 'customer-1', role: 'customer' as const, sessionGeneration: 1, serviceOrderId: 'order-1' };
  const snapshot = createOrderSessionSnapshot(key);
  snapshot.access = 'current';
  snapshot.order = readyResource({
    id: key.serviceOrderId,
    code: 'SO-1',
    bookingId: 'b-1',
    serviceName: 'Repair',
    status: 'COMPLETED',
    customerName: 'Customer',
    customerPhone: '0900',
    addressSummary: 'Address',
    scheduledAt: '',
    laborTotal: 350000,
    partsTotal: 150000,
    grandTotal: 500000,
    paymentStatus: 'PAID',
    createdAt: '',
  }, 1, 1);
  snapshot.resources.invoice = readyResource(invoice, 1, 1);
  return snapshot;
}

const getText = (renderer: ReturnType<typeof create>) =>
  renderer.root.findAllByType(Text).map(node => {
    const c = node.props.children;
    return Array.isArray(c) ? c.join('') : String(c ?? '');
  }).join(' ');

it('renders paid invoice hero, labor/parts sections, and subtotals without developer copy', async () => {
  mockSnapshot = buildSnapshot({
    id: '503343c2-aaaa-bbbb-cccc-ddddeeeeffff',
    serviceOrderId: 'order-1',
    paymentStatus: 'PAID',
    grandTotal: 700000,
    laborTotal: 350000,
    partsTotal: 150000,
    items: [
      { id: 'l1', type: 'labor', description: 'thay dầu', quantity: 1, lineTotal: 150000 },
      { id: 'l2', type: 'labor', description: 'Thay tụ', quantity: 1, lineTotal: 200000 },
      { id: 'p1', type: 'part', description: 'Dầu A', quantity: 1, lineTotal: 150000 },
    ],
  });
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<InvoiceDetailScreen />); });
  const text = getText(renderer);
  expect(text).toContain('Hóa đơn sửa chữa');
  expect(text).toContain('#503343C2');
  expect(text).toContain('Tổng thanh toán');
  expect(text).not.toContain('Tổng tiền do máy chủ trả về');
  expect(text).toContain('Đã thanh toán');
  expect(text).toContain('Tiền công');
  expect(text).toContain('Tổng tiền công');
  expect(text).toContain('Linh kiện');
  expect(text).toContain('Tổng linh kiện');
  await act(async () => renderer.unmount());
});

it('shows voucher breakdown and inspection fee heading when present', async () => {
  mockSnapshot = buildSnapshot({
    id: 'ab12cd34-0000-0000-0000-000000000000',
    serviceOrderId: 'order-1',
    kind: 'INSPECTION',
    paymentStatus: 'UNPAID',
    grandTotal: '200000',
    voucherDiscount: 50000,
    amountDue: 150000,
    items: [],
  });
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<InvoiceDetailScreen />); });
  const text = getText(renderer);
  expect(text).toContain('Hóa đơn phí kiểm tra');
  expect(text).toContain('Cần trả');
  expect(text).toContain('150.000');
  expect(text).toContain('Tổng hóa đơn');
  expect(text).toContain('200.000');
  expect(text).toContain('Giảm voucher');
  expect(text).toContain('Hóa đơn không có dòng hàng chi tiết.');
  await act(async () => renderer.unmount());
});

describe('voucher and guarantee on one invoice', () => {
  const open = async (over: object) => {
    mockSnapshot = buildSnapshot({
      id: 'ab12cd34-0000-0000-0000-000000000000', serviceOrderId: 'order-1', paymentStatus: 'PAID', grandTotal: 200000, items: [],
      voucherDiscount: 30000, amountDue: 170000, guaranteeAppliedVnd: 50000, amountDueVnd: 0, ...over,
    } as OrderInvoice);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<InvoiceDetailScreen />); });
    const text = getText(renderer).replace(/\s/g, ' ');
    await act(async () => renderer.unmount());
    return text;
  };

  it('paid: total, voucher, then the part that came from the guarantee', async () => {
    const text = await open({});
    expect(text).toMatch(/Thực trả 170\.000/);
    expect(text).toMatch(/Tổng hóa đơn 200\.000.*Giảm voucher -30\.000.*Trong đó từ khoản đảm bảo 50\.000/);
    expect(text).not.toMatch(/Đã trừ khoản đảm bảo|Còn phải trả/);
  });
  it('unpaid: the guarantee is taken off and the server says what is left', async () => {
    const text = await open({ paymentStatus: 'UNPAID', amountDueVnd: 120000 });
    expect(text).toMatch(/Còn phải trả 120\.000/);
    expect(text).toMatch(/Giảm voucher -30\.000.*Đã trừ khoản đảm bảo -50\.000/);
    expect(text).not.toContain('Trong đó từ khoản đảm bảo');
  });
  it('refunded: nothing is left to pay', async () => {
    expect(await open({ paymentStatus: 'REFUNDED', amountDueVnd: 120000 })).not.toContain('Còn phải trả');
  });
});
