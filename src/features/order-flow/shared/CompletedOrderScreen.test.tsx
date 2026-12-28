import React from 'react';
import { Text } from 'react-native';
import { act, create } from 'react-test-renderer';
import type { OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import CompletedOrderScreen from './CompletedOrderScreen';
import { DetailRow } from './TaskScreenShell';
import { ordersApi } from '../../../api/orders.api';

let mockSnapshot: OrderSessionSnapshot;
const mockNavigate: jest.Mock = jest.fn();
const mockGoBack: jest.Mock = jest.fn();
const mockRefresh: jest.Mock = jest.fn(async () => {});
const mockClipboardSetString: jest.Mock = jest.fn(async () => {});
jest.mock('../../../api/technician-warranty.api', () => ({ technicianWarrantyApi: { listMine: jest.fn() } }));

jest.mock('expo-clipboard', () => ({ setStringAsync: (value: string) => mockClipboardSetString(value) }));

jest.mock('../runtime/OrderSessionProvider', () => ({
  useOptionalOrderSession: () => null,
  useOrderSession: () => ({
    key: mockSnapshot.key,
    snapshot: mockSnapshot,
    refresh: (...args: unknown[]) => mockRefresh(...args),
    loadResource: jest.fn(async () => {}),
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

function snapshotFor(role: 'customer' | 'technician', status: string): OrderSessionSnapshot {
  const key = { userId: 'user-1', role, sessionGeneration: 1, serviceOrderId: 'order-1' };
  const snapshot = createOrderSessionSnapshot(key);
  snapshot.access = 'current';
  snapshot.order = readyResource({
    id: 'order-1', code: 'SO-1', bookingId: 'booking-1', serviceName: 'Sửa máy lạnh', status,
    customerName: 'Khách hàng', customerPhone: '0900', addressSummary: 'Địa chỉ',
    scheduledAt: '2026-10-13T02:00:00.000Z', laborTotal: 0, partsTotal: 0, grandTotal: 120000,
    paymentStatus: 'PAID', createdAt: '2026-10-13T00:00:00.000Z',
    completionRequestedAt: '2026-10-13T03:00:00.000Z', completionNote: 'Đã bàn giao',
    technician: { id: role === 'technician' ? 'user-1' : 'tech-1', fullName: 'Kỹ thuật viên', phoneNumber: '0900', averageRating: null },
  } as any, 1, 1);
  snapshot.resources.invoice = readyResource({
    id: 'invoice-1', serviceOrderId: 'order-1', paymentStatus: 'paid', grandTotal: 120000,
  } as any, 1, 1);
  return snapshot;
}

let mockCashSettlement: jest.SpyInstance;
beforeEach(() => {
  mockCashSettlement?.mockRestore();
  mockCashSettlement = jest.spyOn(ordersApi, 'getCashSettlement').mockRejectedValue(new Error('offline'));
  mockNavigate.mockClear(); mockGoBack.mockClear(); mockRefresh.mockClear(); mockClipboardSetString.mockClear(); });

it.each(['customer', 'technician'] as const)('completed order shows server facts and role-safe links without writes (%s)', async role => {
  mockSnapshot = snapshotFor(role, 'COMPLETED');
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletedOrderScreen role={role} />); });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('SO-1');
  expect(text).toContain('Đã bàn giao');
  expect(text).not.toMatch(/POST|GET/);
  for (const screen of ['OrderInformation', 'InvoiceDetail', 'EvidenceGallery', 'OrderProgressHistory']) {
    await act(async () => { renderer.root.findByProps({ testID: `task-link-${screen}` }).props.onPress(); });
    expect(mockNavigate).toHaveBeenCalledWith(screen);
  }
  expect(mockRefresh).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('adds the Hồ sơ linh kiện row, only when parts were installed', async () => {
  const part = { id: 'decl-1', serviceOrderId: 'order-1', name: 'Tụ đề 35uF', status: 'installed', source: 'technician_bought', photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] }, missing: [] };
  mockSnapshot = snapshotFor('customer', 'COMPLETED');
  mockSnapshot.resources.parts = readyResource([part, { ...part, id: 'decl-2', status: 'not_used' }] as any, 1, 1);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletedOrderScreen role="customer" />); });
  await act(async () => { renderer.root.findByProps({ testID: 'task-link-InstalledParts' }).props.onPress(); });
  expect(mockNavigate).toHaveBeenCalledWith('InstalledParts');
  await act(async () => renderer.unmount());

  mockSnapshot = snapshotFor('customer', 'COMPLETED');
  await act(async () => { renderer = create(<CompletedOrderScreen role="customer" />); });
  expect(renderer.root.findAllByProps({ testID: 'task-link-InstalledParts' })).toHaveLength(0);
  await act(async () => renderer.unmount());
});

it('lets only the Customer copy the full backend order code and reports success', async () => {
  mockSnapshot = snapshotFor('customer', 'COMPLETED');
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletedOrderScreen role="customer" />); });

  const copy = renderer.root.findByProps({ testID: 'completed-copy-order-code' });
  expect(copy.props.accessibilityRole).toBe('button');
  expect(copy.props.accessibilityLabel).toBe('Sao chép mã đơn');
  expect(copy.findAllByType(Text).some(node => node.props.children === 'Sao chép')).toBe(true);
  await act(async () => { await copy.props.onPress(); });

  expect(mockClipboardSetString).toHaveBeenCalledWith('SO-1');
  expect(JSON.stringify(renderer.toJSON())).toContain('Đã sao chép mã đơn.');
  await act(async () => renderer.unmount());
});

it('does not expose copy for Technician or when the real order code is missing', async () => {
  mockSnapshot = snapshotFor('technician', 'COMPLETED');
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletedOrderScreen role="technician" />); });
  expect(renderer.root.findAllByProps({ testID: 'completed-copy-order-code' })).toHaveLength(0);
  await act(async () => renderer.unmount());

  mockSnapshot = snapshotFor('customer', 'COMPLETED');
  mockSnapshot.order.status === 'ready' && (mockSnapshot.order.data.code = '');
  await act(async () => { renderer = create(<CompletedOrderScreen role="customer" />); });
  expect(renderer.root.findAllByProps({ testID: 'completed-copy-order-code' })).toHaveLength(0);
  expect(JSON.stringify(renderer.toJSON())).toContain('Chưa có mã đơn');
  expect(JSON.stringify(renderer.toJSON())).not.toContain('order-1');
  await act(async () => renderer.unmount());
  expect(mockClipboardSetString).not.toHaveBeenCalled();
});

it('shows a safe error when the clipboard cannot copy the order code', async () => {
  mockSnapshot = snapshotFor('customer', 'COMPLETED');
  mockClipboardSetString.mockRejectedValueOnce(new Error('clipboard unavailable'));
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletedOrderScreen role="customer" />); });
  await act(async () => { await renderer.root.findByProps({ testID: 'completed-copy-order-code' }).props.onPress(); });
  expect(JSON.stringify(renderer.toJSON())).toContain('Chưa sao chép được mã đơn. Vui lòng thử lại.');
  expect(JSON.stringify(renderer.toJSON())).not.toContain('clipboard unavailable');
  await act(async () => renderer.unmount());
});

it('non-completed order keeps an honest shell and back never writes', async () => {
  mockSnapshot = snapshotFor('customer', 'UNDER_REPAIR');
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletedOrderScreen role="customer" />); });
  expect(JSON.stringify(renderer.toJSON())).toContain('Không mở được bước này.');
  expect(mockRefresh).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

describe('technician warranty link from the order', () => {
  const press = async () => {
    mockSnapshot = snapshotFor('technician', 'COMPLETED');
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<CompletedOrderScreen role="technician" />); });
    await act(async () => { renderer.root.findByProps({ testID: 'task-link-TechnicianWarrantyInbox' }).props.onPress(); });
    await act(async () => renderer.unmount());
  };
  it('opens the order warranty overview, not a claim', async () => {
    await press();
    expect(mockNavigate).toHaveBeenCalledWith('TechnicianOrderWarranty', { serviceOrderId: 'order-1' });
  });
});

it('paid with a voucher and a guarantee: the guarantee is part of what was paid, not taken off again', async () => {
  mockSnapshot = snapshotFor('customer', 'COMPLETED');
  Object.assign((mockSnapshot.resources.invoice as { data?: object }).data!, { voucherDiscount: 30000, amountDue: 90000, guaranteeAppliedVnd: 50000, amountDueVnd: 0 });
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletedOrderScreen role="customer" />); });
  const rows = renderer.root.findAllByType(DetailRow).map((n) => `${n.props.label}: ${String(n.props.value).replace(/\s/g, ' ')}`);
  expect(rows).toEqual(expect.arrayContaining([expect.stringMatching(/^Thực trả: 90\.000/), expect.stringMatching(/^Trong đó từ khoản đảm bảo: 50\.000/)]));
  expect(rows.join('\n')).not.toMatch(/Đã trừ khoản đảm bảo|Còn phải trả/);
  await act(async () => renderer.unmount());
});

it('technician wallet line: cash says the customer paid in hand and only the fee left the wallet; online says the net went to the wallet', async () => {
  mockSnapshot = snapshotFor('technician', 'COMPLETED');
  mockCashSettlement.mockResolvedValue({ status: 'confirmed', declaredAmount: 120000 });
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletedOrderScreen role="technician" />); });
  let text = JSON.stringify(renderer.toJSON());
  expect(mockCashSettlement).toHaveBeenCalledWith('order-1');
  expect(text).toContain('Khách đã trả tiền mặt trực tiếp cho bạn');
  expect(text).not.toContain('đã được ghi nhận vào ví');
  await act(async () => renderer.unmount());

  mockCashSettlement.mockResolvedValue(null);
  await act(async () => { renderer = create(<CompletedOrderScreen role="technician" />); });
  text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('đã được ghi nhận vào ví của bạn');
  expect(text).not.toContain('tiền mặt');
  await act(async () => renderer.unmount());

  // Unknown (read failed): claims neither.
  mockCashSettlement.mockRejectedValue(new Error('offline'));
  await act(async () => { renderer = create(<CompletedOrderScreen role="technician" />); });
  text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('Đơn đã thanh toán xong');
  expect(text).not.toContain('đã được ghi nhận vào ví');
  await act(async () => renderer.unmount());
});

it('the customer screen never reads the cash settlement', async () => {
  mockSnapshot = snapshotFor('customer', 'COMPLETED');
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletedOrderScreen role="customer" />); });
  expect(mockCashSettlement).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});
