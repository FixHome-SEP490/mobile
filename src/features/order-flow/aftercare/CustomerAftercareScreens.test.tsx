import React from 'react';
import { act, create } from 'react-test-renderer';
import { Text, TextInput, TouchableOpacity } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CustomerReviewScreen, CustomerWarrantyScreen, WarrantyClaimCreateScreen } from './CustomerAftercareScreens';

import { ordersApi } from '../../../api/orders.api';

jest.mock('../../../api/orders.api', () => ({
  ordersApi: {
    getWarrantyClaimTracking: jest.fn().mockResolvedValue({ technicianLocation: null, destination: null }),
    getPartDeclarations: jest.fn().mockResolvedValue([]),
  },
}));
jest.mock('../../../screens/guest/PublicOrderTrackingMap', () => {
  return function MockPublicOrderTrackingMap(props: Record<string, unknown>) {
    const ReactActual = jest.requireActual('react');
    const { View } = jest.requireActual('react-native');
    return ReactActual.createElement(View, { testID: 'mock-warranty-tracking-map', ...props });
  };
});

const mockController = { canSubmitReview: jest.fn(() => true), canClaim: jest.fn(() => false), canRespond: jest.fn(() => false),
  prepareReview: jest.fn(), prepareClaim: jest.fn(), prepareResponse: jest.fn(), submitConfirmation: jest.fn(), cancelConfirmation: jest.fn(), loadReview: jest.fn(), loadWarranty: jest.fn(), verify: jest.fn() };
let mockState: any;
const mockGoBack = jest.fn();
const mockReplace = jest.fn(); const mockNavigate = jest.fn();
const mockRoute: any = { params: {} };
jest.mock('../runtime/OrderSessionProvider', () => ({ ...jest.requireActual('../runtime/OrderSessionProvider'), useOrderSession: () => ({ key: { serviceOrderId: 'order-1' }, snapshot: { order: { status: 'ready', data: { code: 'FH-01', serviceName: 'Sửa máy giặt' } } } }) }));
jest.mock('../customer/useCustomerAftercare', () => ({ useCustomerAftercare: () => ({ controller: mockController, state: mockState }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: mockGoBack, replace: mockReplace, navigate: mockNavigate }), useRoute: () => mockRoute }));

function pressByText(tree: ReturnType<typeof create>, value: string) {
  const text = tree.root.findAllByType(Text).find(node => node.props.children === value);
  if (!text) throw new Error(`Missing text: ${value}`);
  let pressable: any = text;
  while (pressable && pressable.type !== TouchableOpacity) pressable = pressable.parent;
  if (!pressable || pressable.type !== TouchableOpacity) throw new Error(`${value} is not an accessible button`);
  act(() => pressable.props.onPress?.());
}

beforeEach(() => {
  jest.clearAllMocks();
  mockRoute.params = {};
  mockState = { phase: 'idle', confirmation: null, message: null, review: { status: 'ready', data: null }, coverages: { status: 'unloaded' }, claims: { status: 'unloaded' } };
});

it('keeps review optional and requires a separate prepare step before submission', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerReviewScreen /></SafeAreaProvider>); });
  pressByText(renderer, 'Để sau');
  expect(mockController.prepareReview).not.toHaveBeenCalled();
  expect(mockController.submitConfirmation).not.toHaveBeenCalled();

  pressByText(renderer, 'Chuẩn bị gửi đánh giá');
  expect(mockController.prepareReview).toHaveBeenCalledWith({ rating: 5 });
  mockState = { ...mockState, phase: 'confirming', confirmation: { operation: 'review-create' } };
  await act(async () => renderer.update(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerReviewScreen /></SafeAreaProvider>));
  pressByText(renderer, 'Xác nhận gửi đánh giá');
  expect(mockController.submitConfirmation).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});

it('locks the prepared review draft and exposes an explicit edit action', async () => {
  mockState = { ...mockState, phase: 'confirming', confirmation: { operation: 'review-create' } };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerReviewScreen /></SafeAreaProvider>); });
  expect(renderer.root.findByType(TextInput).props.editable).toBe(false);
  const rating = renderer.root.findAllByProps({ accessibilityRole: 'radio' });
  expect(rating.every(item => item.props.accessibilityState.disabled === true)).toBe(true);
  expect(renderer.root.findAllByType(Text).some(text => text.props.children === 'Sửa nội dung')).toBe(true);
  await act(async () => renderer.unmount());
});

it('shows a sent review read-only, without the draft actions in the footer', async () => {
  mockState = { ...mockState, review: { status: 'ready', data: { id: 'r1', rating: 5, comment: 'Tốt', createdAt: '2026-11-12T06:54:15.489Z' } } };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerReviewScreen /></SafeAreaProvider>); });
  const texts = renderer.root.findAllByType(Text).map(text => text.props.children);
  expect(texts).toContain('Bạn đã gửi đánh giá cho đơn này.');
  expect(texts).not.toContain('Chuẩn bị gửi đánh giá');
  expect(texts).not.toContain('Để sau');
  pressByText(renderer, 'Quay lại');
  expect(mockGoBack).toHaveBeenCalledTimes(1);
  expect(mockController.prepareReview).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('forwards suggestion chip selection and comment formatted cleanly like Web into prepareReview', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerReviewScreen /></SafeAreaProvider>); });
  const chip = renderer.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel === 'Xuất sắc')!;
  act(() => { chip.props.onPress(); });
  act(() => { renderer.root.findByType(TextInput).props.onChangeText('Rất tận tâm'); });
  pressByText(renderer, 'Chuẩn bị gửi đánh giá');
  expect(mockController.prepareReview).toHaveBeenCalledWith({ rating: 5, comment: '[Xuất sắc] Rất tận tâm' });
  await act(async () => renderer.unmount());
});

it('shows the coverages and a create button that names no line: the technician finds the fault', async () => {
  const day = 86_400_000;
  mockState.coverages = { status: 'ready', data: [
    { id: 'labor', status: 'active', itemDescription: 'Công thay tụ', expiresAt: new Date(Date.now() + 10 * day).toISOString() },
    { id: 'part', status: 'active', itemDescription: 'Tụ khởi động', expiresAt: new Date(Date.now() + 60 * day).toISOString() }] };
  mockState.claims = { status: 'ready', data: [] };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerWarrantyScreen /></SafeAreaProvider>); });
  expect(mockReplace).not.toHaveBeenCalled();
  act(() => renderer.root.findAll(n => n.props.accessibilityLabel === 'Tạo yêu cầu bảo hành' && typeof n.props.onPress === 'function')[0].props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('WarrantyClaimCreate', expect.anything());
  expect(mockNavigate.mock.calls[0][1]).not.toHaveProperty('coverageId');
  await act(async () => renderer.unmount());
});

it('shows each item with its own term and caps a long order at three items plus a count', async () => {
  mockRoute.params = { coverageId: 'c0' };
  mockState.coverages = { status: 'ready', data: [
    { id: 'c0', status: 'active', itemDescription: 'Công thay tụ', warrantyDaysSnapshot: 30, expiresAt: '2026-12-05T00:00:00Z' },
    { id: 'c1', status: 'active', itemDescription: 'Tụ khởi động', warrantyDaysSnapshot: 90, expiresAt: '2027-02-03T00:00:00Z' },
    ...Array.from({ length: 8 }, (_, i) => ({ id: `x${i}`, status: 'active', itemDescription: `Linh kiện ${i + 3}` }))] };
  mockState.claims = { status: 'ready', data: [] };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><WarrantyClaimCreateScreen /></SafeAreaProvider>); });
  const texts = renderer.root.findAllByType(Text).map(text => String(text.props.children));
  const joined = texts.join('|');
  // Labor keeps its 30 days and the part its 90: never one merged term.
  expect(joined).toContain('Bảo hành 30 ngày');
  expect(joined).toContain('Bảo hành 90 ngày');
  expect(texts).toContain('#FH-01 · Sửa máy giặt');
  expect(texts.some(text => text.includes('Linh kiện 4'))).toBe(false);
  expect(joined).toContain('hạng mục khác');
  await act(async () => renderer.unmount());
});

it('an empty claim form asks for a 10-character description, not to refresh the coverage (M-26)', async () => {
  mockRoute.params = { coverageId: 'c0' };
  mockState.coverages = { status: 'ready', data: [{ id: 'c0', status: 'active', itemDescription: 'Công sửa' }] };
  mockState.claims = { status: 'ready', data: [] };
  mockController.canClaim.mockReturnValue(true);
  const wrap = () => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><WarrantyClaimCreateScreen /></SafeAreaProvider>;
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(wrap()); });
  const joined = () => renderer.root.findAllByType(Text).map(text => String(text.props.children)).join('|');
  expect(joined()).toContain('Nhập mô tả sự cố từ 10 ký tự');
  expect(joined()).not.toContain('Chưa thể tạo yêu cầu');
  act(() => renderer.root.findByType(TextInput).props.onChangeText('Máy vẫn kêu to khi chạy'));
  expect(joined()).not.toContain('Nhập mô tả sự cố từ 10 ký tự');
  expect(joined()).not.toContain('Chưa thể tạo yêu cầu');
  // A real refusal (open claim, not ready) still says so once the description is long enough.
  mockController.canClaim.mockReturnValue(false);
  await act(async () => renderer.update(wrap()));
  expect(joined()).toContain('Chưa thể tạo yêu cầu');
  await act(async () => renderer.unmount());
});

it('the claim form is three screens: incident, session, then review, and Back goes one screen back', async () => {
  mockRoute.params = { coverageId: 'c0' };
  mockState.coverages = { status: 'ready', data: [{ id: 'c0', status: 'active', itemDescription: 'Công sửa' }] };
  mockState.claims = { status: 'ready', data: [] };
  mockController.canClaim.mockReturnValue(true);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><WarrantyClaimCreateScreen /></SafeAreaProvider>); });
  const texts = () => renderer.root.findAllByType(Text).map(text => String(text.props.children));
  const press = (label: string) => act(() => renderer.root.findAll(n => typeof n.props.onPress === 'function' && n.findAllByType(Text).some(t => t.props.children === label))[0].props.onPress());
  expect(texts()).toContain('Sự cố');
  act(() => renderer.root.findByType(TextInput).props.onChangeText('Máy vẫn kêu to khi chạy'));
  await press('Tiếp tục');
  expect(texts()).toContain('Lịch hẹn');
  expect(renderer.root.findAllByType(TextInput)).toHaveLength(0);
  expect(renderer.root.findAllByProps({ testID: 'warranty-pick-session' }).length).toBeGreaterThan(0);
  await press('Quay lại');
  expect(texts()).toContain('Sự cố');
  expect(renderer.root.findByType(TextInput).props.value).toBe('Máy vẫn kêu to khi chạy');
  await act(async () => renderer.unmount());
});

it('shows estimated warranty end date on replaced parts using installedAt and warrantyDays', async () => {
  (ordersApi.getPartDeclarations as jest.Mock).mockResolvedValueOnce([
    { id: 'p1', name: 'Dầu A', quantity: 1, source: 'technician', status: 'installed', warrantyDays: 30, installedAt: '2026-12-23T05:00:00.000Z' },
  ]);
  mockState.coverages = { status: 'ready', data: [{ id: 'c0', status: 'active', itemDescription: 'Công sửa' }] };
  mockState.claims = { status: 'ready', data: [] };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerWarrantyScreen /></SafeAreaProvider>); });
  const joined = renderer.root.findAllByType(Text).map(t => String(t.props.children)).join('|');
  expect(joined).toContain('Dầu A');
  expect(joined).toContain('30 ngày');
  expect(joined).toContain('Thợ cam kết · Đến 22/01/2027');
  await act(async () => renderer.unmount());
});

it('bug 412: a failed warranty scope read on the claim form shows the error and a retry, not an endless spinner', async () => {
  mockState.coverages = { status: 'error', error: 'unavailable' };
  mockState.claims = { status: 'ready', data: [] };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><WarrantyClaimCreateScreen /></SafeAreaProvider>); });
  const texts = renderer.root.findAllByType(Text).map(text => String(text.props.children));
  expect(texts).toContain('Chưa tải được phạm vi bảo hành của đơn. Hãy thử lại.');
  expect(texts).not.toContain('Đang xác minh phạm vi bảo hành…');
  pressByText(renderer, 'Thử lại');
  expect(mockController.loadWarranty).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});

it('K9: a failed review load offers "Thử lại" that reads the review again', async () => {
  mockState = { ...mockState, review: { status: 'error', error: 'unavailable' } };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerReviewScreen /></SafeAreaProvider>); });
  pressByText(renderer, 'Thử lại');
  expect(mockController.loadReview).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());
});

const shell = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
const footerButton = (renderer: ReturnType<typeof create>, label: string) => renderer.root.findAllByType(TouchableOpacity).find(n => n.props.accessibilityLabel === label);

it('night 2: after a refused or not-sent review the prepare button works again (was stuck until leaving the screen)', async () => {
  mockState = { ...mockState, phase: 'failed-known', message: 'Đơn này đã được đánh giá.' };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={shell}><CustomerReviewScreen /></SafeAreaProvider>); });
  expect(footerButton(renderer, 'Chuẩn bị gửi đánh giá')?.props.disabled).toBe(false);
  pressByText(renderer, 'Chuẩn bị gửi đánh giá');
  expect(mockController.prepareReview).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});

it('night 2: a review still denied by the server stays blocked (unhappy)', async () => {
  mockState = { ...mockState, phase: 'denied', message: 'Điều kiện hiện tại chưa cho phép gửi nội dung này.' };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={shell}><CustomerReviewScreen /></SafeAreaProvider>); });
  expect(footerButton(renderer, 'Chuẩn bị gửi đánh giá')?.props.disabled).toBe(true);
  await act(async () => renderer.unmount());
});

it('night 2: an unclear review send offers "Kiểm tra lại" that reads the result back', async () => {
  mockState = { ...mockState, phase: 'unknown', message: 'Chưa xác nhận được kết quả.' };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={shell}><CustomerReviewScreen /></SafeAreaProvider>); });
  expect(footerButton(renderer, 'Kiểm tra lại')?.props.disabled).toBe(false);
  pressByText(renderer, 'Kiểm tra lại');
  expect(mockController.verify).toHaveBeenCalledTimes(1);
  expect(mockController.prepareReview).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('night 2: an unclear warranty claim send offers "Kiểm tra lại" instead of a dead "Tiếp tục"', async () => {
  mockState.coverages = { status: 'ready', data: [{ id: 'c0', status: 'active', itemDescription: 'Công sửa' }] };
  mockState.claims = { status: 'ready', data: [] };
  mockState.phase = 'unknown';
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={shell}><WarrantyClaimCreateScreen /></SafeAreaProvider>); });
  pressByText(renderer, 'Kiểm tra lại');
  expect(mockController.verify).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});
