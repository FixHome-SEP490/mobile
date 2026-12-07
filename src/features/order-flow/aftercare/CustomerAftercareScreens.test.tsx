import React from 'react';
import { act, create } from 'react-test-renderer';
import { Text, TextInput, TouchableOpacity } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { CustomerReviewScreen, CustomerWarrantyClaimScreen, CustomerWarrantyScreen, WarrantyClaimCreateScreen } from './CustomerAftercareScreens';
import { ordersApi } from '../../../api/orders.api';

jest.mock('../../../api/orders.api', () => ({
  ordersApi: {
    getWarrantyClaimTracking: jest.fn().mockResolvedValue({ technicianLocation: null, destination: null }),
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
jest.mock('../runtime/OrderSessionProvider', () => ({ ...jest.requireActual('../runtime/OrderSessionProvider'), useOrderSession: () => ({ snapshot: { order: { status: 'ready', data: { code: 'FH-01', serviceName: 'Sửa máy giặt' } } } }) }));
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

it('clears the warranty claim draft when its coverage target changes', async () => {
  mockRoute.params = { coverageId: 'coverage-one' };
  mockState.coverages = { status: 'ready', data: [{ id: 'coverage-one', status: 'active', note: 'First' }, { id: 'coverage-two', status: 'active', note: 'Second' }] };
  mockState.claims = { status: 'ready', data: [] };
  mockController.canClaim.mockReturnValue(true);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><WarrantyClaimCreateScreen /></SafeAreaProvider>); });
  act(() => renderer.root.findByType(TextInput).props.onChangeText('Old coverage details'));
  mockRoute.params = { coverageId: 'coverage-two' };
  await act(async () => renderer.update(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><WarrantyClaimCreateScreen /></SafeAreaProvider>));
  expect(renderer.root.findByType(TextInput).props.value).toBe('');
  expect(mockController.cancelConfirmation).toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('clears the customer response draft when the claim target changes', async () => {
  mockRoute.params = { claimId: 'claim-one' };
  mockState.claims = { status: 'ready', data: [{ id: 'claim-one', status: 'awaiting_customer', description: 'First' }, { id: 'claim-two', status: 'awaiting_customer', description: 'Second' }] };
  mockController.canRespond.mockReturnValue(true);
  let renderer!: ReturnType<typeof create>;
  const screen = () => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerWarrantyClaimScreen /></SafeAreaProvider>;
  await act(async () => { renderer = create(screen()); });
  act(() => renderer.root.findAll(n => n.props.accessibilityRole === 'radio' && typeof n.props.onPress === 'function')[1].props.onPress());
  act(() => renderer.root.findByType(TextInput).props.onChangeText('Old claim note'));
  mockRoute.params = { claimId: 'claim-two' };
  await act(async () => renderer.update(screen()));
  expect(renderer.root.findAllByType(TextInput)).toHaveLength(0);
  expect(mockController.cancelConfirmation).toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('shows the coverages and a create button for the item covered longest, so the customer never picks labor or part', async () => {
  const day = 86_400_000;
  mockState.coverages = { status: 'ready', data: [
    { id: 'labor', status: 'active', itemDescription: 'Công thay tụ', expiresAt: new Date(Date.now() + 10 * day).toISOString() },
    { id: 'part', status: 'active', itemDescription: 'Tụ khởi động', expiresAt: new Date(Date.now() + 60 * day).toISOString() }] };
  mockState.claims = { status: 'ready', data: [] };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerWarrantyScreen /></SafeAreaProvider>); });
  expect(mockReplace).not.toHaveBeenCalled();
  act(() => renderer.root.findAll(n => n.props.accessibilityLabel === 'Tạo yêu cầu bảo hành' && typeof n.props.onPress === 'function')[0].props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('WarrantyClaimCreate', expect.objectContaining({ coverageId: 'part' }));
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

it('shows the customer what the technician found and did once the claim is decided', async () => {
  mockRoute.params = { claimId: 'claim-done' };
  mockState.claims = { status: 'ready', data: [{ id: 'claim-done', status: 'resolved', description: 'Vẫn bị như cũ', submittedAt: '2026-11-22T00:07:00.000Z', outcomeCode: 'fixed',
    inspection: { result: 'covered_part', reasonCode: null, findings: 'Van xả bị hỏng', evidenceRefs: ['https://cdn.test/a.jpg'], reServiceNotes: 'Đã thay van mới', reServiceEvidenceRefs: null, completedAt: null } }] };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerWarrantyClaimScreen /></SafeAreaProvider>); });
  const text = JSON.stringify(renderer.toJSON());
  for (const expected of ['Kết quả kiểm tra', 'Được bảo hành: lỗi do linh kiện đã thay', 'Van xả bị hỏng', 'Đã thay van mới', 'Đã khắc phục']) expect(text).toContain(expected);
  await act(async () => renderer.unmount());
});

it('shows no result block while the claim has none', async () => {
  mockRoute.params = { claimId: 'claim-open' };
  mockState.claims = { status: 'ready', data: [{ id: 'claim-open', status: 'inspected', description: 'Vẫn bị như cũ', submittedAt: '2026-11-22T00:07:00.000Z' }] };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerWarrantyClaimScreen /></SafeAreaProvider>); });
  expect(JSON.stringify(renderer.toJSON())).not.toContain('Kết quả kiểm tra');
  await act(async () => renderer.unmount());
});

it('polls live warranty tracking map while en-route and renders safe proof timeline/photos without exposing raw coords', async () => {
  (ordersApi.getWarrantyClaimTracking as jest.Mock).mockResolvedValue({
    technicianLocation: { lat: 10.771234, lng: 106.705678, updatedAt: '2026-11-28T08:01:00.000Z' },
    destination: { lat: 10.78, lng: 106.71 },
  });
  mockRoute.params = { claimId: 'claim-track' };
  mockState.claims = {
    status: 'ready',
    data: [{
      id: 'claim-track', status: 'accepted', description: 'Kỹ thuật viên đang tới',
      submittedAt: '2026-11-28T08:00:00.000Z',
      proof: { enRouteAt: '2026-11-28T08:00:30.000Z', arrivedAt: null, distanceMeters: null, faceVerified: false, beforePhotos: [], afterPhotos: [] },
    }],
  };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerWarrantyClaimScreen /></SafeAreaProvider>); });
  expect(ordersApi.getWarrantyClaimTracking).toHaveBeenCalledWith('claim-track');
  expect(renderer.root.findAllByProps({ testID: 'mock-warranty-tracking-map' }).length).toBeGreaterThan(0);
  const renderedText = renderer.root.findAllByType(Text).map(t => String(t.props.children)).join('|');
  expect(renderedText).not.toContain('10.771234');
  expect(renderedText).not.toContain('106.705678');

  // Once arrived + face + before/after photos exist, stops map and renders timeline & photos safely
  (ordersApi.getWarrantyClaimTracking as jest.Mock).mockClear();
  mockState.claims = {
    status: 'ready',
    data: [{
      id: 'claim-track', status: 'in_progress', description: 'Đã tới kiểm tra',
      submittedAt: '2026-11-28T08:00:00.000Z',
      proof: {
        enRouteAt: '2026-11-28T08:00:30.000Z', arrivedAt: '2026-11-28T08:20:00.000Z',
        distanceMeters: 28, faceVerified: true,
        beforePhotos: ['https://cdn.test/b.jpg'], afterPhotos: ['https://cdn.test/a.jpg'],
      },
    }],
  };
  await act(async () => { renderer.update(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><CustomerWarrantyClaimScreen /></SafeAreaProvider>); });
  expect(ordersApi.getWarrantyClaimTracking).not.toHaveBeenCalled();
  const afterText = renderer.root.findAllByType(Text).map(t => String(t.props.children)).join('|');
  expect(afterText).toContain('Đã xác minh khuôn mặt tại điểm hẹn');
  expect(afterText).toContain('cách điểm hẹn 28 m');
  expect(afterText).toContain('Ảnh hiện trường trước sửa');
  expect(afterText).toContain('Ảnh sau khi bảo hành');
  await act(async () => renderer.unmount());
});
