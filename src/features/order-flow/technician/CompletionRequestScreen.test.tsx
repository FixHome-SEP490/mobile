import React from 'react';
import { act, create } from 'react-test-renderer';
import type { OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import CompletionRequestScreen from './CompletionRequestScreen';

let mockSnapshot: OrderSessionSnapshot;
let mockCompletionState: any;
const mockRequestCompletion: jest.Mock = jest.fn(async () => {});
const mockSubmitConfirmation: jest.Mock = jest.fn(async () => {});
const mockCancelConfirmation: jest.Mock = jest.fn();
const mockVerify: jest.Mock = jest.fn(async () => {});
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
jest.mock('./useTechnicianCompletion', () => ({
  useTechnicianCompletion: () => ({
    controller: {
      requestCompletion: (...args: unknown[]) => mockRequestCompletion(...args),
      submitConfirmation: (...args: unknown[]) => mockSubmitConfirmation(...args),
      cancelConfirmation: (...args: unknown[]) => mockCancelConfirmation(...args),
      verify: (...args: unknown[]) => mockVerify(...args),
      getState: () => mockCompletionState,
    },
    state: mockCompletionState,
    captureAfter: jest.fn(async () => ({ ok: false, message: 'x' })),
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

const idleState = { phase: 'idle', operation: null, confirmation: null, confirmedUpload: null, message: null };

function snapshotWith(extras: unknown[], quotations: unknown[]): OrderSessionSnapshot {
  const key = { userId: 'tech-1', role: 'technician' as const, sessionGeneration: 1, serviceOrderId: 'order-1' };
  const snapshot = createOrderSessionSnapshot(key);
  snapshot.access = 'current';
  snapshot.order = readyResource({
    id: 'order-1', code: 'SO-1', bookingId: 'booking-1', serviceName: 'Sửa máy lạnh', status: 'UNDER_REPAIR',
    customerName: 'Khách hàng', customerPhone: '0900', addressSummary: 'Địa chỉ',
    scheduledAt: '2026-10-13T02:00:00.000Z', laborTotal: 0, partsTotal: 0, grandTotal: 120000,
    paymentStatus: 'UNPAID', createdAt: '2026-10-13T00:00:00.000Z', pricingMode: 'FIXED_PRICE', fixedUnitPrice: 120000,
    technician: { id: 'tech-1', fullName: 'Kỹ thuật viên', phoneNumber: '0900', averageRating: null },
  } as any, 1, 1);
  snapshot.resources.evidence = readyResource([
    { id: 'after-1', serviceOrderId: 'order-1', type: 'AFTER', uploaderId: 'tech-1', mediaUrl: 'https://res.cloudinary.com/demo/image/authenticated/s--sig--/v1/after-1.jpg', createdAt: '2026-10-13T03:00:00.000Z' },
  ] as any, 1, 1);
  snapshot.resources.quotations = readyResource(quotations as any, 1, 1);
  snapshot.resources.extras = readyResource(extras as any, 1, 1);
  snapshot.resources.parts = readyResource([] as any, 1, 1);
  snapshot.resources.invoice = readyResource({ id: 'invoice-1', serviceOrderId: 'order-1', paymentStatus: 'unpaid', grandTotal: 120000 } as any, 1, 1);
  return snapshot;
}

beforeEach(() => {
  mockNavigate.mockClear(); mockRequestCompletion.mockClear(); mockSubmitConfirmation.mockClear(); mockRefresh.mockClear();
  mockSnapshot = snapshotWith([], []);
  mockCompletionState = { ...idleState };
});

it('known blockers disable sending with zero writes', async () => {
  mockSnapshot = snapshotWith([{
    id: 'extra-1', serviceOrderId: 'order-1', status: 'pending_approval', reason: 'Thêm linh kiện',
    totalLaborDelta: 0, totalPartsDelta: 10, createdAt: '', items: [],
  }], []);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletionRequestScreen />); });
  expect(renderer.root.findByProps({ testID: 'completion-open-sheet' }).props.disabled).toBe(true);
  expect(JSON.stringify(renderer.toJSON())).toContain('chi phí phát sinh');
  await act(async () => { renderer.root.findByProps({ testID: 'completion-open-sheet' }).props.onPress(); });
  expect(mockRequestCompletion).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('approved part blocks handover with part name; afterMinimum shows after-photo blocker only when below minimum', async () => {
  mockSnapshot.resources.parts = readyResource([{
    id: 'pd-1', serviceOrderId: 'order-1', quotationId: 'q1', additionalCostRequestId: null, name: 'Tụ đề 35uF',
    brandModel: null, quantity: 1, source: 'technician_bought', referencePriceVnd: 500000, note: null, status: 'approved',
    serial: null, noSerial: false, noOldPart: false, noOldPartReason: null, oldPartDisposition: null,
    receiptRequired: true, receiptAmountVnd: null, notUsedReason: null, installedAt: null,
    photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] }, missing: ['PART_NEW_PHOTO'],
  }] as any, 1, 1);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletionRequestScreen />); });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('Linh kiện Tụ đề 35uF chưa hoàn tất hồ sơ.');
  expect(text).not.toContain('Ảnh sau sửa chữa chưa đạt điều kiện gửi bàn giao.');
  expect(renderer.root.findByProps({ testID: 'completion-open-sheet' }).props.disabled).toBe(true);
  await act(async () => renderer.unmount());
});

it('lists the installed parts with their prices and the total the customer will pay', async () => {
  const part = (id: string, name: string, price: number, status: string, extra: object = {}) => ({
    id, serviceOrderId: 'order-1', quotationId: 'q1', additionalCostRequestId: null, name, brandModel: null, quantity: 1, source: 'technician_bought',
    referencePriceVnd: price, note: null, status, billed: true, serial: null, noSerial: false, noOldPart: false, noOldPartReason: null, oldPartDisposition: null,
    receiptRequired: false, receiptAmountVnd: null, notUsedReason: null, installedAt: null, photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] }, missing: [], ...extra,
  });
  mockSnapshot.order = readyResource({ ...(mockSnapshot.order as any).data, laborTotal: 150000 } as any, 1, 1);
  mockSnapshot.resources.parts = readyResource([part('p1', 'Tụ 1A', 400000, 'installed'), part('p2', 'Dây điện', 90000, 'not_used')] as any, 1, 1);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletionRequestScreen />); });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('Tụ 1A');
  expect(text).not.toContain('Dây điện');
  expect(text).toContain('550.000');
  await act(async () => renderer.unmount());
});
it('manual after next never requests; explicit confirm sends once', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletionRequestScreen />); });
  expect(mockRequestCompletion).not.toHaveBeenCalled();
  await act(async () => { renderer.root.findByProps({ testID: 'completion-note' }).props.onChangeText('Đã thay xong'); });
  await act(async () => { renderer.root.findByProps({ testID: 'completion-open-sheet' }).props.onPress(); });
  expect(mockRequestCompletion).toHaveBeenCalledWith('Đã thay xong');
  expect(mockSubmitConfirmation).not.toHaveBeenCalled();
  mockCompletionState = { ...idleState, phase: 'confirming', confirmation: { key: mockSnapshot.key, operation: 'request-completion', entityId: 'order-1', completionNote: 'Đã thay xong' } };
  await act(async () => { renderer.update(<CompletionRequestScreen />); });
  await act(async () => { renderer.root.findByProps({ testID: 'completion-confirm-submit' }).props.onPress(); });
  expect(mockSubmitConfirmation).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});

it('oversized note is denied locally and cancel sends nothing', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletionRequestScreen />); });
  await act(async () => { renderer.root.findByProps({ testID: 'completion-note' }).props.onChangeText('x'.repeat(2001)); });
  expect(renderer.root.findByProps({ testID: 'completion-open-sheet' }).props.disabled).toBe(true);
  expect(mockRequestCompletion).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('approved part blocks handover with part name; afterMinimum shows after-photo blocker only when below minimum', async () => {
  mockSnapshot.resources.parts = readyResource([{
    id: 'pd-1', serviceOrderId: 'order-1', quotationId: 'q1', additionalCostRequestId: null, name: 'Tụ đề 35uF',
    brandModel: null, quantity: 1, source: 'technician_bought', referencePriceVnd: 500000, note: null, status: 'approved',
    serial: null, noSerial: false, noOldPart: false, noOldPartReason: null, oldPartDisposition: null,
    receiptRequired: true, receiptAmountVnd: null, notUsedReason: null, installedAt: null,
    photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] }, missing: ['PART_NEW_PHOTO'],
  }] as any, 1, 1);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletionRequestScreen />); });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('Linh kiện Tụ đề 35uF chưa hoàn tất hồ sơ.');
  expect(text).not.toContain('Ảnh sau sửa chữa chưa đạt điều kiện gửi bàn giao.');
  expect(renderer.root.findByProps({ testID: 'completion-open-sheet' }).props.disabled).toBe(true);
  await act(async () => renderer.unmount());
});

describe('#421 payout estimate follows the parts list', () => {
  const part = (id: string, price: number) => ({
    id, serviceOrderId: 'order-1', quotationId: 'q1', additionalCostRequestId: null, name: `Linh kiện ${id}`, brandModel: null, quantity: 1, source: 'technician_bought',
    referencePriceVnd: price, note: null, status: 'installed', billed: true, serial: null, noSerial: false, noOldPart: false, noOldPartReason: null, oldPartDisposition: null,
    receiptRequired: false, receiptAmountVnd: null, notUsedReason: null, installedAt: null, photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] }, missing: [],
  });
  const withPreview = (partsTotal: number) => {
    mockSnapshot.order = readyResource({
      ...(mockSnapshot.order as any).data, laborTotal: 200000,
      technicianNetPreview: { laborTotal: 200000, partsTotal, commissionAmount: 20000, partsWarrantyOpsFee: 0, net: 180000 + partsTotal },
    } as any, 1, 1);
  };

  it('shows the estimate when it was computed from the same parts', async () => {
    withPreview(300000);
    mockSnapshot.resources.parts = readyResource([part('p1', 300000)] as any, 1, 1);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<CompletionRequestScreen />); });
    const text = JSON.stringify(renderer.toJSON());
    expect(text).toContain('480.000');
    expect(text).not.toContain('Đang cập nhật');
    expect(mockRefresh).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });

  it('(d) PO 30/12/2026: says the payout is an estimate until the invoice fixes the rates', async () => {
    withPreview(300000);
    mockSnapshot.resources.parts = readyResource([part('p1', 300000)] as any, 1, 1);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<CompletionRequestScreen />); });
    let text = JSON.stringify(renderer.toJSON());
    expect(text).toContain('Bạn nhận (ước tính)');
    expect(renderer.root.findAllByProps({ testID: 'completion-net-estimate' }).length).toBeGreaterThan(0);
    await act(async () => renderer.unmount());
    mockSnapshot.order = readyResource({ ...(mockSnapshot.order as any).data, technicianNetPreview: { laborTotal: 200000, partsTotal: 300000, commissionAmount: 20000, partsWarrantyOpsFee: 0, net: 480000, estimate: false } } as any, 1, 1);
    await act(async () => { renderer = create(<CompletionRequestScreen />); });
    text = JSON.stringify(renderer.toJSON());
    expect(text).not.toContain('ước tính');
    expect(text).toContain('Bạn nhận');
    expect(renderer.root.findAllByProps({ testID: 'completion-net-estimate' })).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it('hides a stale estimate and reloads the order once', async () => {
    withPreview(0);
    mockSnapshot.resources.parts = readyResource([part('p1', 300000)] as any, 1, 1);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<CompletionRequestScreen />); });
    let text = JSON.stringify(renderer.toJSON());
    expect(text).toContain('500.000');
    expect(text).toContain('Đang cập nhật…');
    expect(text).not.toContain('180.000');
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    await act(async () => { renderer.update(<CompletionRequestScreen />); });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    withPreview(300000);
    await act(async () => { renderer.update(<CompletionRequestScreen />); });
    text = JSON.stringify(renderer.toJSON());
    expect(text).toContain('480.000');
    expect(text).not.toContain('Đang cập nhật');
    await act(async () => renderer.unmount());
  });

  it('reloads the order when a part is added while the screen is open', async () => {
    mockSnapshot.order = readyResource({
      ...(mockSnapshot.order as any).data, laborTotal: 200000,
      technicianNetPreview: { commissionAmount: 20000, partsWarrantyOpsFee: 0, net: 180000 },
    } as any, 1, 1);
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<CompletionRequestScreen />); });
    expect(mockRefresh).not.toHaveBeenCalled();
    mockSnapshot = { ...mockSnapshot, resources: { ...mockSnapshot.resources, parts: readyResource([part('p1', 300000)] as any, 2, 2) } };
    await act(async () => { renderer.update(<CompletionRequestScreen />); });
    expect(mockRefresh).toHaveBeenCalledWith('parts-changed');
    expect(JSON.stringify(renderer.toJSON())).toContain('Đang cập nhật…');
    await act(async () => renderer.unmount());
  });
});

it('T4: a handover that did not go through stays on the screen with its reason; only a confirmed one moves on', async () => {
  mockSubmitConfirmation.mockImplementationOnce(async () => { mockCompletionState = { ...idleState, phase: 'failed-known', message: 'Còn linh kiện chưa hoàn tất hồ sơ' }; });
  let renderer!: ReturnType<typeof create>;
  mockCompletionState = { ...idleState, phase: 'confirming', confirmation: { key: mockSnapshot.key, operation: 'request-completion', entityId: 'order-1' } };
  await act(async () => { renderer = create(<CompletionRequestScreen />); });
  await act(async () => { renderer.root.findByProps({ testID: 'completion-open-sheet' }).props.onPress(); });
  await act(async () => { renderer.update(<CompletionRequestScreen />); });
  await act(async () => { renderer.root.findByProps({ testID: 'completion-confirm-submit' }).props.onPress(); });
  await act(async () => { renderer.update(<CompletionRequestScreen />); });
  expect(mockNavigate).not.toHaveBeenCalledWith('OrderTask');
  expect(JSON.stringify(renderer.toJSON())).toContain('Còn linh kiện chưa hoàn tất hồ sơ');
  mockSubmitConfirmation.mockImplementationOnce(async () => { mockCompletionState = { ...idleState, phase: 'resolved' }; });
  mockCompletionState = { ...idleState, phase: 'confirming', confirmation: { key: mockSnapshot.key, operation: 'request-completion', entityId: 'order-1' } };
  await act(async () => { renderer.root.findByProps({ testID: 'completion-open-sheet' }).props.onPress(); });
  await act(async () => { renderer.update(<CompletionRequestScreen />); });
  await act(async () => { renderer.root.findByProps({ testID: 'completion-confirm-submit' }).props.onPress(); });
  expect(mockNavigate).toHaveBeenCalledWith('OrderTask');
  await act(async () => renderer.unmount());
});

it('T5: a fixed-price order shows the package price as labour and the server estimate with wallet labels', async () => {
  mockSnapshot.order = readyResource({ ...(mockSnapshot.order as any).data, quantity: 2,
    technicianNetPreview: { laborTotal: 240000, partsTotal: 0, commissionAmount: 24000, partsWarrantyOpsFee: 0, net: 216000 } } as any, 1, 1);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletionRequestScreen />); });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('240.000'); expect(text).toContain('216.000'); expect(text).toContain('Phí dịch vụ');
  expect(text).not.toContain('Đang cập nhật'); expect(text).not.toContain('Hoa hồng');
  expect(mockRefresh).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('T5: an older server estimate built on 0 labour for a fixed-price order is not shown, labour falls back to price x quantity', async () => {
  mockSnapshot.order = readyResource({ ...(mockSnapshot.order as any).data,
    technicianNetPreview: { laborTotal: 0, partsTotal: 0, commissionAmount: 0, partsWarrantyOpsFee: 0, net: 0 } } as any, 1, 1);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<CompletionRequestScreen />); });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).toContain('120.000'); expect(text).not.toContain('Bạn nhận'); expect(text).not.toContain('Đang cập nhật');
  await act(async () => renderer.unmount());
});

it('offline: an order that cannot be read is not "no longer yours"; it offers retry, re-reads by itself and keeps the note', async () => {
  jest.useFakeTimers();
  try {
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<CompletionRequestScreen />); });
    await act(async () => { renderer.root.findByProps({ testID: 'completion-note' }).props.onChangeText('Đã vệ sinh dàn lạnh'); });
    const ready = mockSnapshot;

    mockSnapshot = { ...ready, order: { status: 'error', requestSeq: 2, error: 'unavailable' } as any };
    await act(async () => { renderer.update(<CompletionRequestScreen />); });
    const text = JSON.stringify(renderer.toJSON());
    expect(text).not.toContain('thuộc về bạn');
    expect(text).toContain('Mạng chập chờn');
    mockRefresh.mockClear();
    await act(async () => { renderer.root.findByProps({ testID: 'completion-retry-read' }).props.onPress(); });
    expect(mockRefresh).toHaveBeenCalledWith('manual');
    mockRefresh.mockClear();
    await act(async () => { jest.advanceTimersByTime(8000); });
    expect(mockRefresh).toHaveBeenCalledWith('focus');

    mockSnapshot = { ...ready, order: { status: 'loading', requestSeq: 3 } as any };
    await act(async () => { renderer.update(<CompletionRequestScreen />); });
    expect(JSON.stringify(renderer.toJSON())).toContain('Đang tải đơn');

    mockSnapshot = ready;
    await act(async () => { renderer.update(<CompletionRequestScreen />); });
    expect(renderer.root.findByProps({ testID: 'completion-note' }).props.value).toBe('Đã vệ sinh dàn lạnh');
    mockRefresh.mockClear();
    await act(async () => { jest.advanceTimersByTime(16000); });
    expect(mockRefresh).not.toHaveBeenCalledWith('focus');
    await act(async () => renderer.unmount());
  } finally {
    jest.useRealTimers();
  }
});

it('SM-03: an additional cost under review blocks the handover and is not said to wait for the customer', async () => {
  mockSnapshot = snapshotWith([{ id: 'c1', serviceOrderId: 'order-1', status: 'pending_approval', expiresAt: '2020-01-01T00:00:00Z', items: [],
    dispute: { supportCaseId: 'case-1', caseCode: null, status: 'OPEN', conclusionText: null, decidedAt: null } }], []);
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<CompletionRequestScreen />); });
  const out = JSON.stringify(r.toJSON());
  expect(out).toContain('1 chi phí phát sinh đang được FixHome xem xét.');
  expect(out).not.toContain('chi phí phát sinh đang chờ khách duyệt');
});
