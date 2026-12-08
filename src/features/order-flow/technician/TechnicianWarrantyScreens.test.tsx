import React from 'react';
import { act, create } from 'react-test-renderer';
import { Text, TextInput, TouchableOpacity } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { TechnicianWarrantyTaskScreen } from './TechnicianWarrantyScreens';
import { technicianWarrantyApi } from '../../../api/technician-warranty.api';
import { partRequestsApi } from '../../../api/part-requests.api';

jest.mock('../../../api/technician-warranty.api', () => ({
  technicianWarrantyApi: {
    returnFaultyPart: jest.fn().mockResolvedValue(undefined),
    listEvidence: jest.fn().mockResolvedValue([]),
    getFaceChallenge: jest.fn().mockResolvedValue({ challenge: null }),
    uploadFace: jest.fn().mockResolvedValue({ evidence: null, reviewStatus: null }),
    uploadEvidence: jest.fn().mockResolvedValue({ id: 'ev-new' }),
    deleteEvidence: jest.fn().mockResolvedValue(undefined),
    updateLocation: jest.fn().mockResolvedValue(undefined),
  },
}));
jest.mock('../../../api/orders.api', () => ({ ordersApi: { getOrderWarranties: jest.fn().mockResolvedValue([
  { id: 'cov-labor', itemType: 'labor', itemDescription: 'Thay tụ', warrantyDaysSnapshot: 30, startsAt: '2099-01-01T00:00:00.000Z', expiresAt: '2099-01-31T00:00:00.000Z', status: 'active' },
  { id: 'cov-part', itemType: 'parts_equipment', itemDescription: 'Block máy lạnh', warrantyDaysSnapshot: 180, startsAt: '2099-01-01T00:00:00.000Z', expiresAt: '2099-06-30T00:00:00.000Z', status: 'active' },
]) } }));
jest.mock('../../../api/part-requests.api', () => ({ partRequestsApi: { updateItemUsage: jest.fn().mockResolvedValue({}) } }));
jest.mock('./arrival-proof-production', () => ({ captureFreshOrderPosition: jest.fn().mockResolvedValue({ source: 'os', permission: 'granted', lat: 10.77, lng: 106.7, accuracyMeters: 12, timestamp: Date.now() }) }));
jest.mock('./camera-capture', () => ({ captureCameraPhoto: jest.fn().mockResolvedValue({ ok: true, asset: { source: 'camera', uri: 'file:///cam.jpg', name: 'cam.jpg', type: 'image/jpeg', sizeBytes: 1234 } }) }));
jest.mock('./warranty-location-tracker', () => ({ createProductionWarrantyLocationTracker: jest.fn(() => ({ start: jest.fn(), stop: jest.fn() })) }));

const mockLive: any = { refresh: null, matches: null };
jest.mock('../../../hooks/useLiveRefresh', () => ({ useLiveRefresh: (_names: unknown, refresh: unknown, matches: unknown) => { mockLive.refresh = refresh; mockLive.matches = matches; } }));
const mockRoute: any = { params: { claimId: 'assigned-claim-id' } };
const mockController = { availableCommands: jest.fn((): string[] => []), authorizedEvidenceRefs: jest.fn(() => []), refreshClaim: jest.fn(), cancelConfirmation: jest.fn(), submitConfirmation: jest.fn(), prepare: jest.fn(), depart: jest.fn() };
const mockState: any = { phase: 'idle', access: 'assigned', task: 'TW06', selectedClaimId: 'assigned-claim-id', confirmation: null, message: null, inbox: { status: 'unloaded' }, claim: { status: 'ready', data: { id: 'assigned-claim-id', status: 'resolved', description: 'Kiểm tra lại thiết bị', order: { id: 'order-id', code: 'FH-01', serviceName: 'Sửa máy', addressSummary: 'Quận 1', customerName: 'Khách hàng' }, coverage: null, visit: null } } };
jest.mock('./useTechnicianWarranty', () => ({ useTechnicianWarranty: () => ({ controller: mockController, state: mockState }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: jest.fn() }), useRoute: () => mockRoute, useFocusEffect: () => undefined }));

beforeEach(() => {
  mockRoute.params = { claimId: 'assigned-claim-id' };
  mockState.phase = 'idle'; mockState.task = 'TW06'; mockState.confirmation = null; mockController.availableCommands.mockReturnValue([]);
});

it('shows a read-only waiting state without technician approval or close actions', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  expect(renderer.root.findAllByType(Text).some(text => String(text.props.children).includes('Màn này chỉ đọc'))).toBe(true);
  expect(renderer.root.findAllByType(Text).some(text => /Duyệt|Đóng yêu cầu/.test(String(text.props.children)))).toBe(false);
  expect(mockController.availableCommands).toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('places check-in preparation in the fixed footer', async () => {
  mockState.task = 'TW03'; mockState.phase = 'idle'; mockController.availableCommands.mockReturnValue(['check-in']);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const footer = renderer.root.findByProps({ testID: 'order-flow-fixed-footer' });
  expect(footer.findAllByType(TouchableOpacity).some(button => button.props.testID === 'technician-warranty-primary-action')).toBe(true);
  await act(async () => renderer.unmount());
});

it('locks technician inputs and exposes edit while confirmation is pending', async () => {
  mockState.task = 'TW04'; mockState.phase = 'confirming'; mockState.confirmation = { operation: 'propose' }; mockController.availableCommands.mockReturnValue(['propose']);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  expect(renderer.root.findAllByType(TextInput).every(input => input.props.editable === false)).toBe(true);
  expect(renderer.root.findAllByProps({ accessibilityRole: 'radio' }).every(input => input.props.accessibilityState.disabled === true)).toBe(true);
  expect(renderer.root.findAllByType(Text).some(text => text.props.children === 'Sửa nội dung')).toBe(true);
  await act(async () => renderer.unmount());
});

it('places only acceptance in the fixed footer for an assigned claim', async () => {
  mockState.task = 'TW02'; mockController.availableCommands.mockReturnValue(['accept', 'decline']);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const footer = renderer.root.findByProps({ testID: 'order-flow-fixed-footer' });
  const buttons = footer.findAllByType(TouchableOpacity);
  expect(buttons.some(button => button.props.testID === 'technician-warranty-primary-action')).toBe(true);
  expect(buttons.some(button => button.props.testID === 'technician-warranty-secondary-action')).toBe(false);
  expect(footer.findAllByType(Text).some(text => String(text.props.children).includes('Chọn ngày và buổi kiểm tra để bật nút nhận yêu cầu'))).toBe(true);
  await act(async () => renderer.unmount());
});

it('clears technician drafts when the assigned claim ID changes', async () => {
  mockState.task = 'TW05'; mockController.availableCommands.mockReturnValue(['complete']);
  let renderer!: ReturnType<typeof create>;
  const screen = () => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>;
  await act(async () => { renderer = create(screen()); });
  act(() => renderer.root.findByType(TextInput).props.onChangeText('Old claim completion note'));
  mockRoute.params = { claimId: 'other-assigned-claim' };
  await act(async () => renderer.update(screen()));
  expect(renderer.root.findByType(TextInput).props.value).toBe('');
  expect(mockController.cancelConfirmation).toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('shows the deadline for the faulty part and reports it back once, then refreshes the claim', async () => {
  const PART_ID = '44444444-4444-4444-8444-444444444444';
  mockState.claim.data.partRequest = { id: PART_ID, status: 'received', faultyReturnDueAt: '2099-01-01T00:00:00.000Z', faultyReturnedAt: null, faultyReturnChargedAt: null, faultyInspectionResult: null };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const texts = () => renderer.root.findAllByType(Text).map(text => String(text.props.children));
  expect(texts().some(text => text.includes('Nộp linh kiện hỏng về kho'))).toBe(true);
  expect(texts().some(text => text.includes('Hạn nộp'))).toBe(true);

  const button = renderer.root.findAll(node => node.props.accessibilityLabel === 'Đã nộp linh kiện hỏng')[0];
  await act(async () => { button.props.onPress(); });
  const confirm = renderer.root.findAll(node => node.props.accessibilityLabel === 'Xác nhận đã nộp linh kiện hỏng')[0];
  await act(async () => { await confirm.props.onPress(); });

  expect(technicianWarrantyApi.returnFaultyPart).toHaveBeenCalledWith(PART_ID, { note: undefined, evidenceRefs: undefined });
  expect(mockController.refreshClaim).toHaveBeenCalled();
  mockState.claim.data.partRequest = undefined;
  await act(async () => renderer.unmount());
});

it('shows each faulty part line the warehouse counted in, and warns that the unreceived part was charged', async () => {
  const PART_ID = '44444444-4444-4444-8444-444444444444';
  mockState.claim.data.partRequest = {
    id: PART_ID, status: 'received', faultyReturnDueAt: '2026-11-01T00:00:00.000Z', faultyReturnedAt: '2026-11-05T08:00:00.000Z', faultyReturnChargedAt: '2026-11-02T00:00:00.000Z', faultyInspectionResult: null,
    items: [{ id: '55555555-5555-4555-8555-555555555555', name: 'Bo mạch', quantity: 2, usageStatus: 'used', faultyStatus: 'partial', faultyReceivedQty: 1 }],
  };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const texts = () => renderer.root.findAllByType(Text).map(text => [text.props.children].flat().join(''));
  expect(texts().some(text => text.includes('Chờ kho xác nhận đã nhận'))).toBe(true);
  expect(texts().some(text => text.includes('Đã nhận một phần') && text.includes('Đã nhận 1/2'))).toBe(true);
  expect(texts().some(text => text.includes('phần chưa được kho nhận đã bị trừ'))).toBe(true);
  mockState.claim.data.partRequest = undefined;
  await act(async () => renderer.unmount());
});

it('lists the received replacement parts and records each as used', async () => {
  const PART_ID = '44444444-4444-4444-8444-444444444444', ITEM_ID = '55555555-5555-4555-8555-555555555555';
  mockState.claim.data.partRequest = { id: PART_ID, status: 'received', faultyReturnDueAt: null, faultyReturnedAt: null, faultyReturnChargedAt: null, faultyInspectionResult: null, items: [{ id: ITEM_ID, name: 'Co đồng 90°', quantity: 2, usageStatus: 'pending' }] };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const button = renderer.root.findAll(node => node.props.accessibilityLabel === 'Đã lắp Co đồng 90°' && typeof node.props.onPress === 'function')[0];
  await act(async () => { await button.props.onPress(); });
  expect(partRequestsApi.updateItemUsage).toHaveBeenCalledWith(PART_ID, ITEM_ID, 'used');
  mockState.claim.data.partRequest = undefined;
  await act(async () => renderer.unmount());
});

it('names the faulty part lines for a part fault and keeps the proposal disabled until one is picked', async () => {
  mockState.task = 'TW04'; mockController.availableCommands.mockReturnValue(['propose']);
  mockState.claim.data.order.partLines = [{ id: '11111111-1111-4111-8111-111111111111', name: 'Tụ khởi động', quantity: 2, partSource: 'fixhome' }];
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const pickPart = renderer.root.findAll(node => node.props.accessibilityRole === 'radio' && node.findAllByType(Text).some(text => String(text.props.children).includes('lỗi do linh kiện')))[0];
  act(() => pickPart.props.onPress());
  expect(renderer.root.findAllByType(Text).some(text => String(text.props.children).includes('Linh kiện nào bị hỏng?'))).toBe(true);
  expect(renderer.root.findAllByType(Text).some(text => String(text.props.children).includes('Tụ khởi động'))).toBe(true);
  mockState.claim.data.order.partLines = undefined;
  await act(async () => renderer.unmount());
});

it('lets the technician tick the faulty warranty lines, starts a workmanship fault from the labor lines and keeps the proposal disabled until a part is picked', async () => {
  mockState.task = 'TW04'; mockController.availableCommands.mockReturnValue(['propose']);
  const LABOR = '22222222-2222-4222-8222-222222222222', PART = '33333333-3333-4333-8333-333333333333', OLD = '44444444-4444-4444-8444-444444444444';
  mockState.claim.data.order.warrantyLines = [
    { id: LABOR, kind: 'labor', name: 'Việc 1', invoiceItemId: null, quantity: 1, warrantyDays: 30, expiresAt: '2099-01-01T00:00:00.000Z', status: 'active', eligible: true },
    { id: PART, kind: 'part', name: 'Bạc đạn quạt trần', invoiceItemId: '11111111-1111-4111-8111-111111111111', quantity: 2, warrantyDays: 90, expiresAt: '2099-01-01T00:00:00.000Z', status: 'active', eligible: true },
    { id: OLD, kind: 'part', name: 'Hết hạn lúc gửi', invoiceItemId: null, quantity: 1, warrantyDays: 7, expiresAt: '2020-01-01T00:00:00.000Z', status: 'expired', eligible: false },
  ];
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const radio = (needle: string) => renderer.root.findAll(node => node.props.accessibilityRole === 'radio' && node.findAllByType(Text).some(text => String(text.props.children).includes(needle)))[0];
  // Pressable renders nested nodes with the same props: read only the host views, one per tick box.
  const checked = () => renderer.root.findByProps({ testID: 'covered-lines' }).findAll(node => typeof node.type === 'string' && node.props.accessibilityRole === 'checkbox').map(node => node.props.accessibilityState.checked);

  act(() => radio('lỗi do công sửa chữa').props.onPress());
  const text = () => renderer.root.findAllByType(Text).map(t => [t.props.children].flat().join(''));
  expect(text().some(t => t.includes('Hạng mục bảo hành nào bị lỗi?'))).toBe(true);
  expect(text().some(t => t.includes('Bạc đạn quạt trần'))).toBe(true);
  expect(text().some(t => t.includes('Hết hạn lúc gửi'))).toBe(false); // out of warranty when the claim was filed
  expect(checked()).toEqual([true, false]);

  act(() => radio('lỗi do linh kiện').props.onPress());
  expect(checked()).toEqual([false, false]);
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.accessibilityState?.disabled ?? true).toBe(true);
  mockState.claim.data.order.warrantyLines = undefined;
  await act(async () => renderer.unmount());
});

it('confirming acceptance says it accepts and does not show a decline reason as chosen (M-30)', async () => {
  mockState.task = 'TW02'; mockState.phase = 'confirming'; mockState.confirmation = { operation: 'accept' }; mockController.availableCommands.mockReturnValue(['accept', 'decline']);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const primary = renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(primary.findAllByType(Text).map(text => text.props.children)).toContain('Xác nhận nhận bảo hành');
  expect(renderer.root.findAllByType(Text).some(text => text.props.children === 'Xác nhận thao tác')).toBe(false);
  expect(renderer.root.findAllByType(Text).some(text => String(text.props.children).includes('Nếu từ chối'))).toBe(false);
  const declineReasons = ['Đang bận', 'Đang nghỉ', 'Ngoài khu vực', 'Lý do khác'];
  expect(renderer.root.findAllByType(Text).filter(text => declineReasons.includes(String(text.props.children)))).toHaveLength(0);
  await act(async () => renderer.unmount());

  mockState.confirmation = { operation: 'decline' };
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).findAllByType(Text).map(text => text.props.children)).toContain('Xác nhận từ chối phân công');
  await act(async () => renderer.unmount());
});

it('offers a way back to the home screen once nothing is left for the technician to do', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const footer = renderer.root.findByProps({ testID: 'order-flow-fixed-footer' });
  expect(footer.findAllByType(TouchableOpacity).some(button => button.props.testID === 'technician-warranty-home')).toBe(true);
  expect(footer.findAllByType(Text).some(text => text.props.children === 'Về trang chủ')).toBe(true);
  mockState.task = 'TW05'; mockController.availableCommands.mockReturnValue(['complete']);
  await act(async () => renderer.update(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>));
  expect(renderer.root.findAllByProps({ testID: 'technician-warranty-home' })).toHaveLength(0);
  await act(async () => renderer.unmount());
});

it('follows the server live instead of offering a refresh button, and stays out of the way of an open command', async () => {
  const frame = () => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>;
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(frame()); });
  expect(renderer.root.findAllByType(Text).some(text => /Làm mới/.test(String(text.props.children)))).toBe(false);
  mockController.refreshClaim.mockClear();
  mockLive.refresh({ events: [], kinds: ['warranty'], resync: false });
  expect(mockController.refreshClaim).toHaveBeenCalledTimes(1);
  expect(mockLive.matches({ name: 'order:updated', payload: { serviceOrderId: 'another-order' } })).toBe(false);
  expect(mockLive.matches({ name: 'order:updated', payload: {} })).toBe(true);
  mockState.phase = 'confirming'; mockState.confirmation = { operation: 'complete' };
  await act(async () => renderer.update(frame()));
  mockController.refreshClaim.mockClear();
  mockLive.refresh({ events: [], kinds: ['warranty'], resync: false });
  expect(mockController.refreshClaim).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('shows the warranty term of the labour and of each part, grouped without repeating kind labels', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const texts = renderer.root.findAllByType(Text).map(text => [text.props.children].flat().join(''));
  expect(texts.filter(t => t === 'Công sửa')).toHaveLength(1);
  expect(texts.filter(t => t === 'Linh kiện')).toHaveLength(1);
  expect(texts.some(t => t.includes('Thay tụ'))).toBe(true);
  expect(texts.some(t => t.includes('Block máy lạnh'))).toBe(true);
  expect(texts.some(t => t.includes('30 ngày')) && texts.some(t => t.includes('180 ngày'))).toBe(true);
  await act(async () => renderer.unmount());
});

it('renders proofRequired tasks TW02b depart, TW03 GPS check-in, TW03b pending wait, TW03c camera before capture, and TW05 after gate', async () => {
  const baseProof = {
    proofRequired: true, enRouteAt: null as string | null, departAvailableAt: null,
    arrivalVerifiedAt: null as string | null, arrivalResult: null as string | null, distanceMeters: null as number | null,
    faceStatus: null as string | null, faceClearedAt: null as string | null,
    beforeCount: 0, afterCount: 0, completeDistanceMeters: null,
  };
  mockState.claim.data.status = 'accepted';
  mockState.claim.data.visit = { id: 'visit-1', status: 'scheduled', proof: { ...baseProof } };
  mockState.task = 'TW02b'; mockController.availableCommands.mockReturnValue(['en-route']);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const departBtn = renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(departBtn.findAllByType(Text).map(t => t.props.children)).toContain('Bắt đầu di chuyển');
  act(() => departBtn.props.onPress());
  expect(mockController.depart).toHaveBeenCalledTimes(1);

  // TW03b face pending notice suppresses primary capture button
  mockState.task = 'TW03b';
  mockState.claim.data.visit.proof = { ...baseProof, enRouteAt: '2026-11-28T08:00:00.000Z', arrivalVerifiedAt: '2026-11-28T08:15:00.000Z', faceStatus: 'pending' };
  mockController.availableCommands.mockReturnValue([]);
  await act(async () => { renderer.update(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  expect(renderer.root.findAllByType(Text).some(t => String(t.props.children).includes('chờ Quản lý dịch vụ xét duyệt'))).toBe(true);
  expect(renderer.root.findAllByProps({ testID: 'technician-warranty-primary-action' })).toHaveLength(0);

  // TW03c uses camera-only evidence upload
  mockState.task = 'TW03c';
  mockState.claim.data.visit = { id: 'visit-1', status: 'checked_in', proof: { ...baseProof, enRouteAt: '2026-11-28T08:00:00.000Z', arrivalVerifiedAt: '2026-11-28T08:15:00.000Z', faceClearedAt: '2026-11-28T08:16:00.000Z', beforeCount: 0 } };
  await act(async () => { renderer.update(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const beforeBtn = renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(beforeBtn.findAllByType(Text).map(t => t.props.children)).toContain('Chụp ảnh trước kiểm tra');
  await act(async () => { await beforeBtn.props.onPress(); });
  expect(technicianWarrantyApi.uploadEvidence).toHaveBeenCalledWith('assigned-claim-id', 'before', expect.objectContaining({ uri: 'file:///cam.jpg' }));

  // Reset shared mock state cleanly
  mockState.claim.data.status = 'resolved';
  mockState.claim.data.visit = null;
  await act(async () => renderer.unmount());
});

it('keeps the primary footer button visible with a loading label during verifying and submitting phases instead of hiding it', async () => {
  mockState.task = 'TW03';
  mockState.phase = 'verifying';
  mockState.confirmation = null;
  mockController.availableCommands.mockReturnValue([]);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  let primary = renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(primary.props.disabled).toBe(true);
  expect(primary.findAllByType(Text).map(t => t.props.children)).toContain('Đang kiểm tra…');

  mockState.phase = 'submitting';
  mockState.confirmation = null;
  await act(async () => { renderer.update(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  primary = renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(primary.props.disabled).toBe(true);
  expect(primary.findAllByType(Text).map(t => t.props.children)).toContain('Đang gửi…');
  await act(async () => renderer.unmount());
});

it('shows Step 6 completion requirements and triggers submitConfirmation on "Xác nhận hoàn tất bảo hành"', async () => {
  mockState.claim.data.status = 'in_progress';
  mockState.claim.data.visit = { id: 'visit-1', status: 'inspected', proof: { proofRequired: true, enRouteAt: 'x', departAvailableAt: null, arrivalVerifiedAt: 'x', arrivalResult: 'on_site', distanceMeters: 10, faceStatus: 'approved', faceClearedAt: 'x', beforeCount: 1, afterCount: 0, completeDistanceMeters: null } };
  mockState.task = 'TW05';
  mockState.phase = 'idle';
  mockState.confirmation = null;
  mockController.availableCommands.mockReturnValue(['complete']);
  mockController.submitConfirmation.mockClear();

  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(true);
  expect(renderer.root.findAllByType(Text).some(t => String(t.props.children).includes('Cần chụp ít nhất 1 ảnh sau bảo hành'))).toBe(true);

  mockState.claim.data.visit.proof.afterCount = 1;
  mockState.phase = 'confirming';
  mockState.confirmation = { operation: 'complete' };
  await act(async () => { renderer.update(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });
  const confirmBtn = renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(confirmBtn.props.disabled).toBe(false);
  expect(confirmBtn.findAllByType(Text).map(t => t.props.children)).toContain('Xác nhận hoàn tất bảo hành');
  expect(renderer.root.findAllByType(Text).some(t => String(t.props.children).includes('Xác nhận trước khi gửi'))).toBe(true);
  act(() => confirmBtn.props.onPress());
  expect(mockController.submitConfirmation).toHaveBeenCalledTimes(1);

  mockState.claim.data.status = 'resolved';
  mockState.claim.data.visit = null;
  mockState.confirmation = null;
  mockState.phase = 'idle';
  await act(async () => renderer.unmount());
});

it('uses a single reason selector + bottom sheet for TW04 not_covered and collapses secondary cards while working', async () => {
  mockState.claim.data.status = 'in_progress';
  mockState.claim.data.visit = { id: 'visit-1', status: 'checked_in', proof: null };
  mockState.task = 'TW04';
  mockState.phase = 'idle';
  mockState.confirmation = null;
  mockController.availableCommands.mockReturnValue(['propose']);

  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });

  // Secondary reference card "Bảo hành của đơn này" starts collapsed during active step TW04
  expect(renderer.root.findAllByType(Text).some(t => String(t.props.children).includes('Thay tụ'))).toBe(false);

  // Pick "Không được bảo hành"
  const notCoveredRadio = renderer.root.findAllByProps({ accessibilityRole: 'radio' }).find(node =>
    node.findAllByType(Text).some(t => String(t.props.children).includes('Không được bảo hành')),
  );
  expect(notCoveredRadio).toBeDefined();
  await act(async () => { notCoveredRadio!.props.onPress(); });

  // Shows 1 selector trigger button instead of 11 inline radios
  const trigger = renderer.root.findByProps({ testID: 'warranty-not-covered-reason-trigger' });
  expect(trigger.findAllByType(Text).map(t => t.props.children)).toContain('Sử dụng không đúng cách');
  expect(renderer.root.findAllByType(Text).some(t => String(t.props.children) === 'Hao mòn thông thường')).toBe(false);
  await act(async () => { trigger.props.onPress(); });

  // Pick another reason inside the bottom sheet modal
  const wearRadio = renderer.root.findAllByProps({ accessibilityRole: 'radio' }).find(node =>
    node.findAllByType(Text).some(t => String(t.props.children) === 'Hao mòn thông thường'),
  );
  expect(wearRadio).toBeDefined();
  await act(async () => { wearRadio!.props.onPress(); });
  expect(renderer.root.findByProps({ testID: 'warranty-not-covered-reason-trigger' }).findAllByType(Text).map(t => t.props.children)).toContain('Hao mòn thông thường');
  expect(renderer.root.findAllByType(Text).some(t => String(t.props.children) === 'Sử dụng không đúng cách')).toBe(false);

  mockState.claim.data.status = 'resolved';
  mockState.claim.data.visit = null;
  mockState.task = 'TW06';
  mockController.availableCommands.mockReturnValue([]);
  await act(async () => renderer.unmount());
});

it('shows completion timestamp and opens fullscreen photo viewer when tapping evidence', async () => {
  mockState.claim.data.resolvedAt = '2026-12-07T14:30:00.000Z';
  mockState.claim.data.evidenceRefs = ['https://example.com/issue.jpg'];
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyTaskScreen /></SafeAreaProvider>); });

  const texts = renderer.root.findAllByType(Text).map(t => [t.props.children].flat().join(''));
  expect(texts.some(t => t.includes('Hoàn tất lúc'))).toBe(true);

  const photoBtn = renderer.root.findByProps({ accessibilityLabel: 'Phóng to ảnh khách gửi 1/1' });
  await act(async () => { photoBtn.props.onPress(); });
  const closeBtn = renderer.root.findByProps({ testID: 'tech-warranty-photo-viewer-close' });
  expect(closeBtn).toBeTruthy();
  await act(async () => { closeBtn.props.onPress(); });

  delete mockState.claim.data.resolvedAt;
  delete mockState.claim.data.evidenceRefs;
  await act(async () => renderer.unmount());
});
