import React from 'react';
import { act, create } from 'react-test-renderer';
import type { OrderSessionKey, OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';
import QuotationFormScreen from './QuotationFormScreen';

let mockKey: OrderSessionKey;
let mockSnapshot: OrderSessionSnapshot;
let mockJournalList: unknown[] = [];
let mockState: any;
const mockConfirm = jest.fn();
const mockCancelConfirm = jest.fn();
const mockSubmit = jest.fn();
const mockVerify = jest.fn();
const mockRefresh: jest.Mock = jest.fn(async () => {});
const mockLoadResource: jest.Mock = jest.fn(async () => {});
const mockNavigate: jest.Mock = jest.fn();
const mockFetchCatalog: jest.Mock = jest.fn();
const mockFetchPartById: jest.Mock = jest.fn();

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
jest.mock('./useTechnicianQuotation', () => ({
  useTechnicianQuotation: () => ({
    controller: {
      confirm: (...args: unknown[]) => mockConfirm(...args),
      cancelConfirm: (...args: unknown[]) => mockCancelConfirm(...args),
      submit: (...args: unknown[]) => mockSubmit(...args),
      verify: (...args: unknown[]) => mockVerify(...args),
      getState: () => mockState,
    },
    state: mockState,
  }),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: (...args: unknown[]) => mockNavigate(...args), goBack: jest.fn() }),
  useIsFocused: () => true,
}));
jest.mock('react-native-safe-area-context', () => {
  const Native = jest.requireActual('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) };
});
jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));

function formSnapshot(quoteRows: unknown[] = []) {
  const key: OrderSessionKey = { userId: 'tech-1', role: 'technician', sessionGeneration: 1, serviceOrderId: 'order-1' };
  const snapshot = createOrderSessionSnapshot(key);
  snapshot.access = 'current';
  snapshot.order = readyResource(
    {
      id: 'order-1',
      code: 'SO-1',
      bookingId: 'booking-1',
      serviceName: 'Sửa điều hòa',
      status: 'EN_ROUTE',
      arrivalVerified: true,
      pricingMode: 'INSPECTION_REQUIRED',
      customerName: 'Khách hàng',
      customerPhone: '0900000000',
      technician: { id: 'tech-1', fullName: 'Thợ', phoneNumber: '0901111111', averageRating: null },
      laborTotal: 0,
      partsTotal: 0,
      grandTotal: 0,
      paymentStatus: 'UNPAID',
      createdAt: '2026-10-13T00:00:00Z',
    } as any,
    1,
    1,
  );
  snapshot.resources.quotations = readyResource(quoteRows as any, 1, 1);
  return { key, snapshot };
}

function idleState() {
  return { phase: 'idle', message: null, confirmDraft: null };
}

function bySuffix(root: any, suffix: string) {
  return root.findAll((node: any) => new RegExp(`${suffix}$`).test(String(node.props?.testID ?? '')));
}

function uniqIds(nodes: any[]): string[] {
  return [...new Set(nodes.map((node: any) => String(node.props.testID)))];
}

beforeEach(() => {
  const fixture = formSnapshot();
  mockKey = fixture.key;
  mockSnapshot = fixture.snapshot;
  mockJournalList = [];
  mockState = idleState();
  mockConfirm.mockImplementation(() => true);
  mockFetchCatalog.mockResolvedValue({ data: [], meta: { page: 1, limit: 50, total: 0, totalPages: 1 } });
  mockFetchPartById.mockRejectedValue(new Error('Catalog part ID mismatch'));
  for (const mock of [mockConfirm, mockCancelConfirm, mockSubmit, mockVerify, mockNavigate, mockRefresh, mockLoadResource, mockFetchCatalog, mockFetchPartById]) {
    mock.mockClear();
  }
  mockConfirm.mockImplementation(() => true);
  mockFetchCatalog.mockResolvedValue({ data: [], meta: { page: 1, limit: 50, total: 0, totalPages: 1 } });
  mockFetchPartById.mockRejectedValue(new Error('Catalog part ID mismatch'));
});

const render = async () => { let r!: ReturnType<typeof create>; await act(async () => { r = create(<QuotationFormScreen />); }); return r; };
const press = async (r: ReturnType<typeof create>, testID: string) => {
  await act(async () => { r.root.findByProps({ testID }).props.onPress(); });
  await act(async () => {});
};
async function fillLabor(r: ReturnType<typeof create>) {
  await act(async () => { bySuffix(r.root, '-description')[0].props.onChangeText('Vệ sinh dàn lạnh'); });
  await act(async () => { bySuffix(r.root, '-unitprice')[0].props.onChangeText('150000'); });
}

it('review shapes rows through the controller validator and sends once on explicit confirm', async () => {
  const r = await render();
  await fillLabor(r);
  await press(r, 'quote-review');
  expect(mockConfirm).toHaveBeenCalledTimes(1);
  expect(mockConfirm.mock.calls[0][0]).toEqual({ items: [{ type: 'labor', description: 'Vệ sinh dàn lạnh', quantity: '1', unitPrice: '150000' }] });
  expect(uniqIds(r.root.findAllByProps({ testID: 'quote-review-sheet' }))).toHaveLength(1);
  expect(mockSubmit).not.toHaveBeenCalled();
  await press(r, 'quote-send');
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  await act(async () => r.unmount());
});

it('an empty form marks the fields and never reaches the controller', async () => {
  const r = await render();
  await press(r, 'quote-review');
  expect(mockConfirm).not.toHaveBeenCalled();
  expect(r.root.findByProps({ testID: 'quote-form-error' })).toBeTruthy();
  expect(JSON.stringify(r.toJSON())).toMatch(/Nhập mô tả hạng mục/);
  await act(async () => r.unmount());
});

it('denied validation surfaces the controller message and sends nothing', async () => {
  mockConfirm.mockImplementation(() => {
    mockState = { ...idleState(), phase: 'denied', message: 'Số lượng phải là số nguyên.' };
    return false;
  });
  const r = await render();
  await fillLabor(r);
  await press(r, 'quote-review');
  expect(r.root.findByProps({ testID: 'quote-form-error' })).toBeTruthy();
  expect(r.root.findAllByProps({ testID: 'quote-review-sheet' })).toHaveLength(0);
  expect(mockSubmit).not.toHaveBeenCalled();
  await act(async () => r.unmount());
});

it('unknown offers GET-only verify and an approved quote keeps the form read-only', async () => {
  mockState = { ...idleState(), phase: 'unknown', message: 'Kết quả chưa xác định.' };
  let r = await render();
  await press(r, 'quote-verify');
  expect(mockVerify).toHaveBeenCalledTimes(1);
  expect(mockSubmit).not.toHaveBeenCalled();
  await act(async () => r.unmount());

  mockState = idleState();
  mockSnapshot = formSnapshot([{ id: 'q-old', serviceOrderId: 'order-1', technicianId: 'tech-1', status: 'APPROVED', version: 1 }]).snapshot;
  r = await render();
  expect(r.root.findByProps({ testID: 'quote-review' }).props.disabled).toBe(true);
  expect(bySuffix(r.root, '-description')).toHaveLength(0);
  await act(async () => r.unmount());
});

it('busy and unknown deny draft review and sends, keeping verify usable', async () => {
  const r = await render();
  expect(bySuffix(r.root, '-description').length).toBeGreaterThan(0);

  mockState = { ...idleState(), phase: 'submitting' };
  await act(async () => { r.update(<QuotationFormScreen />); });
  expect(bySuffix(r.root, '-description')).toHaveLength(0);
  expect(r.root.findByProps({ testID: 'quote-review' }).props.disabled).toBe(true);
  await press(r, 'quote-review');
  expect(mockSubmit).not.toHaveBeenCalled();
  await act(async () => r.unmount());

  mockState = { ...idleState(), phase: 'unknown', message: 'Kết quả chưa xác định.' };
  const u = await render();
  expect(u.root.findAllByProps({ testID: 'quote-review' })).toHaveLength(0);
  expect(u.root.findByProps({ testID: 'quote-verify' }).props.disabled).toBe(false);
  await press(u, 'quote-verify');
  expect(mockVerify).toHaveBeenCalledTimes(1);
  expect(mockSubmit).not.toHaveBeenCalled();
  await act(async () => u.unmount());
});

it('back cancels the review with zero POST', async () => {
  const r = await render();
  await fillLabor(r);
  await press(r, 'quote-review');
  expect(uniqIds(r.root.findAllByProps({ testID: 'quote-review-sheet' }))).toHaveLength(1);
  await act(async () => { r.root.findAll(node => node.props?.accessibilityLabel === 'Quay lại')[0].props.onPress(); });
  expect(mockCancelConfirm).toHaveBeenCalledTimes(1);
  expect(mockSubmit).not.toHaveBeenCalled();
  await act(async () => { r.update(<QuotationFormScreen />); });
  expect(r.root.findAllByProps({ testID: 'quote-review-sheet' })).toHaveLength(0);
  await act(async () => r.unmount());
});

it('sends the warranty days of every one of several parts', async () => {
  const r = await render();
  await fillLabor(r);
  for (const i of [0, 1]) {
    await press(r, 'quote-part-add');
    await act(async () => { r.root.findByProps({ testID: `quote-part-${i}-name` }).props.onChangeText(`Linh kiện ${i}`); });
    await act(async () => { r.root.findByProps({ testID: `quote-part-${i}-price` }).props.onChangeText('200000'); });
    await act(async () => { r.root.findByProps({ testID: `quote-part-${i}-warranty-days` }).props.onChangeText('30'); });
  }
  await press(r, 'quote-review');
  const sent = mockConfirm.mock.calls[0][0] as { partDeclarations: { warrantyDays?: number }[] };
  expect(sent.partDeclarations.map(p => p.warrantyDays)).toEqual([30, 30]);
  await act(async () => r.unmount());
});

it('declares parts separately without adding to labor estimate, shows receipt hint >= 500k, and displays LABOR_BELOW_SERVICE_MINIMUM', async () => {
  const r = await render();
  await fillLabor(r);
  await press(r, 'quote-part-add');
  await act(async () => {
    r.root.findByProps({ testID: 'quote-part-0-name' }).props.onChangeText('Tụ máy nén');
  });
  await act(async () => {
    r.root.findByProps({ testID: 'quote-part-0-price' }).props.onChangeText('500000');
  });
  await act(async () => {
    r.root.findByProps({ testID: 'quote-part-0-warranty-days' }).props.onChangeText('90');
  });
  expect(r.root.findByProps({ testID: 'quote-part-0-receipt-hint' })).toBeTruthy();
  // Bugs 389/424/443: the price is the line total for the quantity beside it, not a unit price.
  const price = r.root.findByProps({ testID: 'quote-part-0-price' });
  expect(price.props.accessibilityLabel).toBe('Thành tiền linh kiện 1, tổng tiền cho số lượng bên cạnh');
  expect(r.root.findByProps({ testID: 'quote-part-0-price-help' }).props.children).toBe('Tổng tiền cho số lượng bên cạnh');
  const editorJson = JSON.stringify(r.toJSON());
  expect(editorJson).toContain('Thành tiền linh kiện (đ)');
  expect(editorJson).not.toContain('Giá linh kiện');
  await press(r, 'quote-review');
  expect(mockConfirm).toHaveBeenCalledWith({
    items: [{ type: 'labor', description: 'Vệ sinh dàn lạnh', quantity: '1', unitPrice: '150000' }],
    partDeclarations: [{ name: 'Tụ máy nén', quantity: 1, source: 'technician_bought', referencePriceVnd: 500000, warrantyDays: 90 }],
  });
  expect(r.root.findByProps({ testID: 'quote-review-parts' })).toBeTruthy();
  const reviewJson = JSON.stringify(r.toJSON());
  expect(reviewJson).toContain('150.000');

  mockState = { ...idleState(), phase: 'denied', deniedCode: 'LABOR_BELOW_SERVICE_MINIMUM', message: 'Tiền công tối thiểu cho dịch vụ này là 200.000\u00a0₫' };
  await press(r, 'quote-review-cancel');
  await act(async () => { r.update(<QuotationFormScreen />); });
  expect(r.root.findByProps({ testID: 'quote-labor-minimum-error' })).toBeTruthy();
  await act(async () => r.unmount());
});

it('a quote the manager asked to send again: says so with the conclusion, and only while a new one can be sent', async () => {
  const old = { id: 'q1', serviceOrderId: 'order-1', technicianId: 'tech-1', status: 'SUPERSEDED', version: 1, items: [],
    dispute: { supportCaseId: 'c', caseCode: 'HS-1', status: 'REVISION_REQUESTED', conclusionText: 'Tiền công cao hơn mức chung', decidedAt: null } };
  const text = async (quotes: unknown[]) => {
    const fixture = formSnapshot(quotes);
    mockKey = fixture.key; mockSnapshot = fixture.snapshot;
    const r = await render();
    const shown = JSON.stringify(r.toJSON());
    await act(async () => r.unmount());
    return shown;
  };
  const asked = await text([old]);
  expect(asked).toContain('Bộ phận hỗ trợ FixHome yêu cầu bạn gửi báo giá mới cho đơn này.');
  expect(asked).toContain('Tiền công cao hơn mức chung');
  expect(await text([{ ...old, technicianId: 'tech-0' }])).not.toContain('Bộ phận hỗ trợ FixHome yêu cầu bạn gửi báo giá mới');
  expect(await text([old, { ...old, id: 'q2', version: 2, status: 'APPROVED', dispute: null }])).not.toContain('Bộ phận hỗ trợ FixHome yêu cầu bạn gửi báo giá mới');
  expect(await text([])).not.toContain('Bộ phận hỗ trợ FixHome yêu cầu bạn gửi báo giá mới');
});

it('T6: editing a waiting quote starts from its lines, note and parts, sends them as the new version, and back leaves edit mode', async () => {
  const onExitEdit = jest.fn();
  const editFrom = { id: 'quote-1', serviceOrderId: 'order-1', technicianId: 'tech-1', status: 'SENT', version: 2, note: 'Thay tụ',
    items: [{ type: 'labor' as const, description: 'Công thay tụ', quantity: 1, unitPrice: 250000, warrantyDaysSnapshot: 30 }],
    partDeclarations: [{ name: 'Tụ 35uF', brandModel: null, quantity: 1, source: 'technician_bought', referencePriceVnd: 180000, note: null, warrantyDays: 90 }] } as any;
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<QuotationFormScreen editFrom={editFrom} onExitEdit={onExitEdit} />); });
  const text = JSON.stringify(r.toJSON());
  expect(text).toContain('Sửa báo giá'); expect(text).toContain('Bản sửa sẽ thay cho báo giá lần');
  await act(async () => { r.root.findByProps({ testID: 'quote-review' }).props.onPress(); });
  expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
    note: 'Thay tụ',
    items: [expect.objectContaining({ description: 'Công thay tụ', quantity: '1', unitPrice: '250000', warrantyDays: '30' })],
    partDeclarations: [expect.objectContaining({ name: 'Tụ 35uF', referencePriceVnd: 180000 })],
  }));
  await act(async () => { r.root.findByProps({ testID: 'quote-review-cancel' }).props.onPress(); });
  await act(async () => { r.root.findAll(node => node.props?.accessibilityLabel === 'Quay lại')[0].props.onPress(); });
  expect(onExitEdit).toHaveBeenCalledTimes(1); expect(mockNavigate).not.toHaveBeenCalled();
  await act(async () => r.unmount());
});
