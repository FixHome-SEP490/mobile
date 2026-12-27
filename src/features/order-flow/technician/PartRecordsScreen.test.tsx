import React from 'react';
import { act, create } from 'react-test-renderer';
import type { OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import type { PartDeclarationView } from '../../../api/orders.api';
import PartRecordsScreen, { PartRecordDetailScreen } from './PartRecordsScreen';

let mockSnapshot: OrderSessionSnapshot;
const mockLoadResource: jest.Mock = jest.fn(async () => {});
const mockNavigate: jest.Mock = jest.fn();
const mockGoBack: jest.Mock = jest.fn();
const mockCaptureCameraPhoto: jest.Mock = jest.fn();
const mockUploadPartPhoto: jest.Mock = jest.fn(async () => ({ id: 'ev-1' }));
const mockPatchPartDeclaration: jest.Mock = jest.fn();
const mockInstallPartDeclaration: jest.Mock = jest.fn();
const mockMarkPartNotUsed: jest.Mock = jest.fn();
const mockReopenPartDeclaration: jest.Mock = jest.fn();
const mockDeleteEvidence: jest.Mock = jest.fn(async () => {});
const mockGetPartDeclarations: jest.Mock = jest.fn(async () => []);

jest.mock('../runtime/OrderSessionProvider', () => ({
  useOptionalOrderSession: () => null,
  useOrderSession: () => ({
    key: mockSnapshot.key,
    snapshot: mockSnapshot,
    refresh: jest.fn(async () => {}),
    loadResource: (...args: unknown[]) => mockLoadResource(...args),
  }),
}));
jest.mock('./camera-capture', () => ({
  captureCameraPhoto: (...args: unknown[]) => mockCaptureCameraPhoto(...args),
}));
jest.mock('../../../api/orders.api', () => {
  const actual = jest.requireActual('../../../api/orders.api');
  return {
    ...actual,
    ordersApi: {
      ...actual.ordersApi,
      uploadPartPhoto: (...args: unknown[]) => mockUploadPartPhoto(...args),
      patchPartDeclaration: (...args: unknown[]) => mockPatchPartDeclaration(...args),
      installPartDeclaration: (...args: unknown[]) => mockInstallPartDeclaration(...args),
      markPartNotUsed: (...args: unknown[]) => mockMarkPartNotUsed(...args),
      reopenPartDeclaration: (...args: unknown[]) => mockReopenPartDeclaration(...args),
      deleteEvidence: (...args: unknown[]) => mockDeleteEvidence(...args),
      getPartDeclarations: (...args: unknown[]) => mockGetPartDeclarations(...args),
    },
  };
});
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
  useRoute: () => ({ params: { declarationId: 'decl-1' } }),
  useIsFocused: () => true,
}));
jest.mock('react-native-safe-area-context', () => {
  const Native = jest.requireActual('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));

function makePart(overrides: Partial<PartDeclarationView> = {}): PartDeclarationView {
  return {
    id: 'decl-1',
    serviceOrderId: 'order-1',
    quotationId: 'q-1',
    additionalCostRequestId: null,
    name: 'Tụ đề 35uF',
    brandModel: 'Daikin',
    quantity: 1,
    source: 'technician_bought',
    referencePriceVnd: 200000,
    note: null,
    status: 'approved',
    serial: null,
    noSerial: false,
    noOldPart: false,
    noOldPartReason: null,
    oldPartDisposition: null,
    receiptRequired: false,
    receiptAmountVnd: null,
    notUsedReason: null,
    installedAt: null,
    photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] },
    missing: ['PART_OLD_PHOTO', 'OLD_PART_DISPOSITION', 'PART_NEW_PHOTO', 'SERIAL', 'PART_INSTALLED_PHOTO'],
    ...overrides,
  };
}

function makeSnapshot(parts: PartDeclarationView[], opts: { status?: string; completionRequestedAt?: string } = {}): OrderSessionSnapshot {
  const key = { userId: 'tech-1', role: 'technician' as const, sessionGeneration: 1, serviceOrderId: 'order-1' };
  const s = createOrderSessionSnapshot(key);
  s.access = 'current';
  s.order = readyResource({
    id: 'order-1',
    code: 'SO-1',
    bookingId: 'booking-1',
    serviceName: 'Sửa điều hòa',
    status: opts.status ?? 'UNDER_REPAIR',
    customerName: 'Khách hàng',
    customerPhone: '0900',
    addressSummary: 'Địa chỉ',
    scheduledAt: '2026-12-11T02:00:00.000Z',
    laborTotal: 150000,
    partsTotal: 0,
    grandTotal: 150000,
    paymentStatus: 'UNPAID',
    createdAt: '2026-12-11T00:00:00.000Z',
    ...(opts.completionRequestedAt ? { completionRequestedAt: opts.completionRequestedAt } : {}),
    technician: { id: 'tech-1', fullName: 'Kỹ thuật viên', phoneNumber: '0900', averageRating: null },
  } as any, 1, 1);
  s.resources.parts = readyResource(parts, 1, 1);
  return s;
}

beforeEach(() => {
  mockLoadResource.mockClear();
  mockCaptureCameraPhoto.mockReset();
  mockUploadPartPhoto.mockClear();
  mockPatchPartDeclaration.mockReset();
  mockInstallPartDeclaration.mockReset();
  mockMarkPartNotUsed.mockReset();
  mockReopenPartDeclaration.mockReset();
  mockGetPartDeclarations.mockReset().mockResolvedValue([]);
  mockGoBack.mockClear();
  mockSnapshot = makeSnapshot([makePart()]);
});

it('renders the 3 standard blocks and hides receipt block when receiptRequired is false', async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<PartRecordDetailScreen />); });
  expect(r.root.findByProps({ testID: 'part-decl-1-block-old' })).toBeTruthy();
  expect(r.root.findByProps({ testID: 'part-decl-1-block-new' })).toBeTruthy();
  expect(r.root.findByProps({ testID: 'part-decl-1-block-installed' })).toBeTruthy();
  expect(r.root.findAllByProps({ testID: 'part-decl-1-block-receipt' })).toHaveLength(0);
  await act(async () => r.unmount());
});

it('shows receipt block only when receiptRequired is true', async () => {
  mockSnapshot = makeSnapshot([makePart({ receiptRequired: true, referencePriceVnd: 600000 })]);
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<PartRecordDetailScreen />); });
  expect(r.root.findByProps({ testID: 'part-decl-1-block-receipt' })).toBeTruthy();
  await act(async () => r.unmount());
});

it('disables install button while missing is non-empty and enables it when missing is empty', async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<PartRecordDetailScreen />); });
  expect(r.root.findByProps({ testID: 'part-decl-1-install' }).props.disabled).toBe(true);
  const missingOut = JSON.stringify(r.toJSON()).replace(/","/g, '');
  expect(missingOut).toContain('Còn thiếu 5 mục bên trên để xác nhận đã lắp');
  expect(missingOut).toContain('Còn thiếu');

  mockSnapshot = makeSnapshot([makePart({ missing: [] })]);
  await act(async () => { r.update(<PartRecordDetailScreen />); });
  expect(r.root.findByProps({ testID: 'part-decl-1-install' }).props.disabled).toBe(false);
  const readyOut = JSON.stringify(r.toJSON()).replace(/","/g, '');
  expect(readyOut).toContain('Đã đủ thông tin — bấm Xác nhận đã lắp để hoàn tất');
  expect(readyOut).toContain('Đã đủ');
  await act(async () => r.unmount());
});

it('calls uploadPartPhoto with exact kind and reloads parts resource', async () => {
  const asset = { source: 'camera', uri: 'file:///new.jpg', name: 'new.jpg', type: 'image/jpeg', sizeBytes: 1024 };
  mockCaptureCameraPhoto.mockResolvedValue({ ok: true, asset });
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<PartRecordDetailScreen />); });
  await act(async () => { r.root.findByProps({ testID: 'part-decl-1-capture-new' }).props.onPress(); });
  expect(mockUploadPartPhoto).toHaveBeenCalledWith('order-1', 'decl-1', 'part_new', asset);
  expect(mockLoadResource).toHaveBeenCalledWith('parts');
  await act(async () => r.unmount());
});

it('renders read-only and hides camera/edit buttons after handover is requested', async () => {
  mockSnapshot = makeSnapshot([makePart({ status: 'installed', missing: [] })], {
    completionRequestedAt: '2026-12-11T05:00:00.000Z',
  });
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<PartRecordDetailScreen />); });
  expect(r.root.findByProps({ testID: 'part-records-locked-notice' })).toBeTruthy();
  expect(r.root.findAllByProps({ testID: 'part-decl-1-capture-new' })).toHaveLength(0);
  expect(r.root.findByProps({ testID: 'part-decl-1-reopen' }).props.disabled).toBe(true);
  await act(async () => r.unmount());
});

it('lists the parts with labeled fields, exact missing items, and opens one record on tap', async () => {
  mockSnapshot = makeSnapshot([makePart(), makePart({ id: 'decl-2', name: 'Quạt dàn lạnh', status: 'installed', missing: [] })]);
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<PartRecordsScreen />); });
  expect(r.root.findAllByProps({ testID: 'part-decl-1-block-old' })).toHaveLength(0);
  const out = JSON.stringify(r.toJSON()).replace(/","/g, '');
  expect(out).toContain('1/2 linh kiện đã hoàn tất');
  expect(out).toContain('Hãng / model');
  expect(out).toContain('Số lượng');
  expect(out).toContain('Nguồn linh kiện');
  expect(out).toContain('Thành tiền');
  expect(out).not.toContain('Giá linh kiện');
  expect(out).toContain('Còn thiếu 5 mục');
  expect(out).toContain('Ảnh linh kiện cũ');
  await act(async () => { r.root.findByProps({ testID: 'part-row-decl-1' }).props.onPress(); });
  expect(mockNavigate).toHaveBeenCalledWith('PartRecordDetail', { declarationId: 'decl-1' });
  await act(async () => r.unmount());
});

it('keeps the part card on screen while the parts resource reloads', async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<PartRecordDetailScreen />); });
  const cards = () => r.root.findAllByProps({ testID: 'part-decl-1-block-old' }).length;
  const before = cards();
  expect(before).toBeGreaterThan(0);
  mockSnapshot = { ...mockSnapshot, resources: { ...mockSnapshot.resources, parts: { status: 'loading', requestSeq: 2 } } } as OrderSessionSnapshot;
  await act(async () => { r.update(<PartRecordDetailScreen />); });
  expect(cards()).toBe(before);
  await act(async () => r.unmount());
});

it('keeps the serial input editable while the field is being saved', async () => {
  mockPatchPartDeclaration.mockReturnValue(new Promise(() => {}));
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<PartRecordDetailScreen />); });
  const inputs = () => r.root.findAllByProps({ testID: 'part-decl-1-serial' });
  await act(async () => { inputs()[0].props.onChangeText('SN-12'); });
  await act(async () => { inputs()[0].props.onBlur(); });
  expect(mockPatchPartDeclaration).toHaveBeenCalled();
  expect(inputs().every((n) => n.props.editable === undefined || n.props.editable === true)).toBe(true);
  await act(async () => r.unmount());
});

describe('network rule on part actions (night 27/12)', () => {
  const ready = () => makeSnapshot([makePart({ missing: [] })]);
  it('two quick taps on install send one request', async () => {
    mockSnapshot = ready();
    mockInstallPartDeclaration.mockReturnValue(new Promise(() => {}));
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(<PartRecordDetailScreen />); });
    const press = r.root.findByProps({ testID: 'part-decl-1-install' }).props.onPress;
    await act(async () => { press(); press(); });
    expect(mockInstallPartDeclaration).toHaveBeenCalledTimes(1);
    await act(async () => r.unmount());
  });
  it('install with no answer but already installed on the server goes back as done, without an error', async () => {
    mockSnapshot = ready();
    mockInstallPartDeclaration.mockRejectedValue(new Error('Network Error'));
    mockGetPartDeclarations.mockResolvedValue([makePart({ status: 'installed', missing: [] })]);
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(<PartRecordDetailScreen />); });
    await act(async () => { r.root.findByProps({ testID: 'part-decl-1-install' }).props.onPress(); });
    expect(mockGoBack).toHaveBeenCalled();
    expect(r.root.findAllByProps({ testID: 'part-records-error' })).toHaveLength(0);
    await act(async () => r.unmount());
  });
  it('install with no answer and still open on the server shows an error and can be pressed again', async () => {
    mockSnapshot = ready();
    mockInstallPartDeclaration.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce(makePart({ status: 'installed', missing: [] }));
    mockGetPartDeclarations.mockResolvedValue([makePart({ missing: [] })]);
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(<PartRecordDetailScreen />); });
    await act(async () => { r.root.findByProps({ testID: 'part-decl-1-install' }).props.onPress(); });
    expect(JSON.stringify(r.toJSON())).toContain('Kiểm tra kết nối rồi thử lại');
    expect(mockGoBack).not.toHaveBeenCalled();
    await act(async () => { r.root.findByProps({ testID: 'part-decl-1-install' }).props.onPress(); });
    expect(mockInstallPartDeclaration).toHaveBeenCalledTimes(2);
    expect(mockGoBack).toHaveBeenCalled();
    await act(async () => r.unmount());
  });
  it('a clear 4xx on install shows the server reason without a read-back', async () => {
    mockSnapshot = ready();
    mockInstallPartDeclaration.mockRejectedValue({ response: { status: 409, data: { success: false, error: { code: 'PART_RECORD_INCOMPLETE', message: 'x' } } } });
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(<PartRecordDetailScreen />); });
    await act(async () => { r.root.findByProps({ testID: 'part-decl-1-install' }).props.onPress(); });
    expect(JSON.stringify(r.toJSON())).toContain('Còn linh kiện chưa hoàn tất hồ sơ');
    expect(mockGetPartDeclarations).not.toHaveBeenCalled();
    await act(async () => r.unmount());
  });
  it('a failed serial save keeps what was typed and Thử lại sends the same value again', async () => {
    mockPatchPartDeclaration.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce(makePart({ serial: 'SN-12' }));
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(<PartRecordDetailScreen />); });
    const input = () => r.root.findAllByProps({ testID: 'part-decl-1-serial' })[0];
    await act(async () => { input().props.onChangeText('SN-12'); });
    await act(async () => { input().props.onBlur(); });
    expect(input().props.value).toBe('SN-12');
    await act(async () => { r.root.findByProps({ testID: 'part-records-patch-retry' }).props.onPress(); });
    expect(mockPatchPartDeclaration).toHaveBeenCalledTimes(2);
    expect(mockPatchPartDeclaration.mock.calls[1]).toEqual(mockPatchPartDeclaration.mock.calls[0]);
    expect(r.root.findAllByProps({ testID: 'part-records-patch-retry' })).toHaveLength(0);
    await act(async () => r.unmount());
  });
});
