import React from 'react';
import { act, create } from 'react-test-renderer';
import { Text, TextInput, TouchableOpacity } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { TechnicianWarrantyDetailScreen, TechnicianWarrantyStepScreen, TechnicianWarrantyTaskScreen } from './TechnicianWarrantyScreens';
import { technicianWarrantyApi } from '../../../api/technician-warranty.api';
import AsyncStorage from '@react-native-async-storage/async-storage';

jest.mock('../../../api/media.api', () => ({ mediaApi: { uploadPublicImage: jest.fn().mockResolvedValue({ url: 'https://cdn.test/seal.jpg' }) } }));
jest.mock('../../../api/technician-warranty.api', () => ({
  technicianWarrantyApi: {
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
jest.mock('./arrival-proof-production', () => ({ captureFreshOrderPosition: jest.fn().mockResolvedValue({ source: 'os', permission: 'granted', lat: 10.77, lng: 106.7, accuracyMeters: 12, timestamp: Date.now() }) }));
jest.mock('./camera-capture', () => ({ captureCameraPhoto: jest.fn().mockResolvedValue({ ok: true, asset: { source: 'camera', uri: 'file:///cam.jpg', name: 'cam.jpg', type: 'image/jpeg', sizeBytes: 1234 } }) }));
jest.mock('../aftercare/WarrantyPhotos', () => ({
  WarrantyPhotos: ({ onChange, onUploaded }: { onChange: (u: string[]) => void; onUploaded: (u: string[]) => void }) => {
    const R = jest.requireActual('react'); const { Pressable, Text } = jest.requireActual('react-native');
    return R.createElement(Pressable, { testID: 'mock-add-reason-photo', onPress: () => { onUploaded(['https://cdn.test/reason.jpg']); onChange(['https://cdn.test/reason.jpg']); } }, R.createElement(Text, null, 'Thêm ảnh'));
  },
}));
jest.mock('./warranty-location-tracker', () => ({ createProductionWarrantyLocationTracker: jest.fn(() => ({ start: jest.fn(), stop: jest.fn() })) }));

const mockLive: any = { refresh: null, matches: null };
jest.mock('../../../hooks/useLiveRefresh', () => ({ useLiveRefresh: (_names: unknown, refresh: unknown, matches: unknown) => { mockLive.refresh = refresh; mockLive.matches = matches; } }));
const mockRoute: any = { params: { claimId: 'assigned-claim-id' } };
const mockController = { registerUploadedPhotos: jest.fn(), availableCommands: jest.fn((): string[] => []), authorizedEvidenceRefs: jest.fn(() => []), refreshClaim: jest.fn(), cancelConfirmation: jest.fn(), submitConfirmation: jest.fn(), prepare: jest.fn(), depart: jest.fn() };
const mockState: any = { phase: 'idle', access: 'assigned', task: 'TW06', selectedClaimId: 'assigned-claim-id', confirmation: null, message: null, inbox: { status: 'unloaded' }, claim: { status: 'ready', data: { id: 'assigned-claim-id', status: 'resolved', description: 'Kiểm tra lại thiết bị', order: { id: 'order-id', code: 'FH-01', serviceName: 'Sửa máy', addressSummary: 'Quận 1', customerName: 'Khách hàng' }, coverage: null, visit: null } } };
jest.mock('./useTechnicianWarranty', () => ({ useTechnicianWarranty: () => ({ controller: mockController, state: mockState }) }));
const mockNavigate = jest.fn();
const mockReplace = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: jest.fn(), navigate: mockNavigate, replace: mockReplace }), useRoute: () => mockRoute, useFocusEffect: () => undefined }));

beforeEach(() => {
  void AsyncStorage.clear();
  mockRoute.params = { claimId: 'assigned-claim-id' };
  mockState.phase = 'idle'; mockState.task = 'TW06'; mockState.confirmation = null; mockController.availableCommands.mockReturnValue([]);
});

it('shows a read-only waiting state without technician approval or close actions', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
  expect(renderer.root.findAllByType(Text).some(text => String(text.props.children).includes('Yêu cầu bảo hành đã hoàn tất.'))).toBe(true);
  expect(renderer.root.findAllByType(Text).some(text => /Duyệt|Đóng yêu cầu/.test(String(text.props.children)))).toBe(false);
  expect(mockController.availableCommands).toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

const frameOf = (node: React.ReactElement) => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>{node}</SafeAreaProvider>;

it('a claim opens straight on its current step; the details are a separate, read-only screen', async () => {
  mockNavigate.mockClear(); mockReplace.mockClear();
  mockState.claim.data.status = 'submitted'; mockState.claim.data.visit = null; mockState.task = 'TW02';

  // The entry point only forwards to the step.
  let entry!: ReturnType<typeof create>;
  await act(async () => { entry = create(frameOf(<TechnicianWarrantyTaskScreen />)); });
  expect(mockReplace).toHaveBeenCalledWith('TechnicianWarrantyStep', { claimId: 'assigned-claim-id' });
  await act(async () => entry.unmount());

  // The step: the bar of steps under the header, the step named as the title, a details row at the foot that opens its own screen.
  let step!: ReturnType<typeof create>;
  await act(async () => { step = create(frameOf(<TechnicianWarrantyStepScreen />)); });
  expect(step.root.findByProps({ testID: 'task-progress-bar' }).props.accessibilityLabel).toBe('Bước 1 trên 7');
  expect(step.root.findAllByType(Text).map(t => String(t.props.children))).toContain('Nhận yêu cầu và hẹn lịch');
  await act(async () => { step.root.findByProps({ testID: 'warranty-details-link' }).props.onPress(); });
  expect(mockNavigate).toHaveBeenCalledWith('TechnicianWarrantyDetail', { claimId: 'assigned-claim-id' });
  await act(async () => step.unmount());

  // The details: information only, no step bar and no action to continue.
  let detail!: ReturnType<typeof create>;
  await act(async () => { detail = create(frameOf(<TechnicianWarrantyDetailScreen />)); });
  expect(detail.root.findAllByProps({ testID: 'task-progress-bar' })).toHaveLength(0);
  expect(detail.root.findAllByProps({ testID: 'technician-warranty-open-step' })).toHaveLength(0);
  expect(detail.root.findAllByProps({ testID: 'technician-warranty-primary-action' })).toHaveLength(0);
  expect(mockReplace).toHaveBeenCalledTimes(1);
  await act(async () => detail.unmount());
});

it('places check-in preparation in the fixed footer', async () => {
  mockState.task = 'TW03'; mockState.phase = 'idle'; mockController.availableCommands.mockReturnValue(['check-in']);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
  const footer = renderer.root.findByProps({ testID: 'order-flow-fixed-footer' });
  expect(footer.findAllByType(TouchableOpacity).some(button => button.props.testID === 'technician-warranty-primary-action')).toBe(true);
  await act(async () => renderer.unmount());
});

it('locks technician inputs and exposes edit while confirmation is pending', async () => {
  mockState.task = 'TW04'; mockState.phase = 'confirming'; mockState.confirmation = { operation: 'propose' }; mockController.availableCommands.mockReturnValue(['propose']);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
  expect(renderer.root.findAllByType(TextInput).every(input => input.props.editable === false)).toBe(true);
  expect(renderer.root.findAllByProps({ accessibilityRole: 'radio' }).every(input => input.props.accessibilityState.disabled === true)).toBe(true);
  expect(renderer.root.findAllByType(Text).some(text => text.props.children === 'Sửa nội dung')).toBe(true);
  await act(async () => renderer.unmount());
});

it('places only acceptance in the fixed footer for an assigned claim', async () => {
  mockState.task = 'TW02'; mockController.availableCommands.mockReturnValue(['accept', 'decline']);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
  const footer = renderer.root.findByProps({ testID: 'order-flow-fixed-footer' });
  const buttons = footer.findAllByType(TouchableOpacity);
  expect(buttons.some(button => button.props.testID === 'technician-warranty-primary-action')).toBe(true);
  expect(buttons.some(button => button.props.testID === 'technician-warranty-secondary-action')).toBe(false);
  expect(footer.findAllByType(Text).some(text => String(text.props.children).includes('Chọn ngày và buổi kiểm tra để bật nút nhận yêu cầu'))).toBe(true);
  await act(async () => renderer.unmount());
});

it('says why the primary button is held when the claim is waiting on a manager or the customer', async () => {
  mockState.task = 'TW02'; mockController.availableCommands.mockReturnValue(['accept']);
  const saved = mockState.claim;
  mockState.claim = { ...saved, data: { ...saved.data, customerSlotRequired: true } };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
  const texts = renderer.root.findAllByType(Text).map(text => String(text.props.children));
  mockState.claim = saved;
  expect(texts.some(text => text.includes('Chờ khách chọn buổi hẹn mới'))).toBe(true);
  // The customer picks the new session: the technician is not offered a date.
  expect(texts.some(text => text.includes('Khách sẽ chọn buổi hẹn mới'))).toBe(true);
  expect(texts.some(text => text.includes('Chọn ngày và buổi kiểm tra đã hẹn'))).toBe(false);
  await act(async () => renderer.unmount());
});

it('clears technician drafts when the assigned claim ID changes', async () => {
  mockState.task = 'TW05'; mockController.availableCommands.mockReturnValue(['complete']);
  let renderer!: ReturnType<typeof create>;
  const screen = () => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>;
  await act(async () => { renderer = create(screen()); });
  act(() => renderer.root.findByType(TextInput).props.onChangeText('Old claim completion note'));
  mockRoute.params = { claimId: 'other-assigned-claim' };
  await act(async () => renderer.update(screen()));
  expect(renderer.root.findByType(TextInput).props.value).toBe('');
  expect(mockController.cancelConfirmation).toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('lets the technician tick the faulty labour lines under "Được bảo hành", with nothing ticked for them', async () => {
  mockState.task = 'TW04'; mockController.availableCommands.mockReturnValue(['propose']);
  const LABOR = '22222222-2222-4222-8222-222222222222', PART = '33333333-3333-4333-8333-333333333333', OLD = '44444444-4444-4444-8444-444444444444';
  mockState.claim.data.order.warrantyLines = [
    { id: LABOR, kind: 'labor', name: 'Việc 1', invoiceItemId: null, quantity: 1, warrantyDays: 30, expiresAt: '2099-01-01T00:00:00.000Z', status: 'active', eligible: true },
    { id: PART, kind: 'part', name: 'Bạc đạn quạt trần', invoiceItemId: '11111111-1111-4111-8111-111111111111', quantity: 2, warrantyDays: 90, expiresAt: '2099-01-01T00:00:00.000Z', status: 'active', eligible: true },
    { id: OLD, kind: 'part', name: 'Hết hạn lúc gửi', invoiceItemId: null, quantity: 1, warrantyDays: 7, expiresAt: '2020-01-01T00:00:00.000Z', status: 'expired', eligible: false },
  ];
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
  const radio = (needle: string) => renderer.root.findAll(node => node.props.accessibilityRole === 'radio' && node.findAllByType(Text).some(text => String(text.props.children).includes(needle)))[0];
  // Pressable renders nested nodes with the same props: read only the host views, one per tick box.
  const checked = () => renderer.root.findByProps({ testID: 'covered-lines' }).findAll(node => typeof node.type === 'string' && node.props.accessibilityRole === 'checkbox').map(node => node.props.accessibilityState.checked);

  act(() => radio('Được bảo hành').props.onPress());
  const text = () => renderer.root.findAllByType(Text).map(t => [t.props.children].flat().join(''));
  expect(text().some(t => t.includes('Hạng mục nào bị lỗi?'))).toBe(true);
  expect(text()).toContain('Công');
  expect(text().some(t => t.includes('Bạc đạn quạt trần'))).toBe(false); // workmanship only: part lines are not offered
  expect(text().some(t => t.includes('Hết hạn lúc gửi'))).toBe(false); // out of warranty when the claim was filed
  expect(checked()).toEqual([false]);
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(true);
  expect(text().some(t => t.includes('Hãy chọn ít nhất 1 hạng mục bị lỗi'))).toBe(true);
  await act(async () => { renderer.root.findByProps({ testID: 'covered-lines' }).findAll(node => node.props.accessibilityRole === 'checkbox' && typeof node.props.onPress === 'function')[0].props.onPress(); });
  expect(checked()).toEqual([true]);
  mockState.claim.data.order.warrantyLines = undefined;
  await act(async () => renderer.unmount());
});

it('confirming acceptance says it accepts and does not show a decline reason as chosen (M-30)', async () => {
  mockState.task = 'TW02'; mockState.phase = 'confirming'; mockState.confirmation = { operation: 'accept' }; mockController.availableCommands.mockReturnValue(['accept', 'decline']);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
  const primary = renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(primary.findAllByType(Text).map(text => text.props.children)).toContain('Xác nhận nhận bảo hành');
  expect(renderer.root.findAllByType(Text).some(text => text.props.children === 'Xác nhận thao tác')).toBe(false);
  expect(renderer.root.findAllByType(Text).some(text => String(text.props.children).includes('Nếu từ chối'))).toBe(false);
  const declineReasons = ['Đang bận', 'Đang nghỉ', 'Ngoài khu vực', 'Lý do khác'];
  expect(renderer.root.findAllByType(Text).filter(text => declineReasons.includes(String(text.props.children)))).toHaveLength(0);
  await act(async () => renderer.unmount());
});

it('keeps the step screen once nothing is left, without a send button, and offers it again when work comes back', async () => {
  mockReplace.mockClear(); mockNavigate.mockClear();
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(frameOf(<TechnicianWarrantyStepScreen />)); });
  expect(renderer.root.findByProps({ testID: 'task-progress-bar' })).toBeTruthy();
  expect(renderer.root.findAllByProps({ testID: 'technician-warranty-primary-action' })).toHaveLength(0);
  expect(mockReplace).not.toHaveBeenCalled();
  expect(mockNavigate).not.toHaveBeenCalled();
  mockState.task = 'TW05'; mockController.availableCommands.mockReturnValue(['complete']);
  await act(async () => renderer.update(frameOf(<TechnicianWarrantyStepScreen />)));
  expect(renderer.root.findAllByProps({ testID: 'technician-warranty-primary-action' }).length).toBeGreaterThan(0);
  await act(async () => renderer.unmount());
});

it('follows the server live instead of offering a refresh button, and stays out of the way of an open command', async () => {
  const frame = () => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>;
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
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyDetailScreen /></SafeAreaProvider>); });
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
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
  const departBtn = renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(departBtn.findAllByType(Text).map(t => t.props.children)).toContain('Bắt đầu di chuyển');
  act(() => departBtn.props.onPress());
  expect(mockController.depart).toHaveBeenCalledTimes(1);

  // TW03b face pending notice suppresses primary capture button
  mockState.task = 'TW03b';
  mockState.claim.data.visit.proof = { ...baseProof, enRouteAt: '2026-11-28T08:00:00.000Z', arrivalVerifiedAt: '2026-11-28T08:15:00.000Z', faceStatus: 'pending' };
  mockController.availableCommands.mockReturnValue([]);
  await act(async () => { renderer.update(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
  expect(renderer.root.findAllByType(Text).some(t => String(t.props.children).includes('chờ Quản lý dịch vụ xét duyệt'))).toBe(true);
  expect(renderer.root.findAllByProps({ testID: 'technician-warranty-primary-action' })).toHaveLength(0);

  // TW03c uses camera-only evidence upload
  mockState.task = 'TW03c';
  mockState.claim.data.visit = { id: 'visit-1', status: 'checked_in', proof: { ...baseProof, enRouteAt: '2026-11-28T08:00:00.000Z', arrivalVerifiedAt: '2026-11-28T08:15:00.000Z', faceClearedAt: '2026-11-28T08:16:00.000Z', beforeCount: 0 } };
  await act(async () => { renderer.update(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
  const beforeBtn = renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(beforeBtn.findAllByType(Text).map(t => t.props.children)).toContain('Chụp ảnh trước kiểm tra');
  await act(async () => { await beforeBtn.props.onPress(); });
  // A photo is only a draft until sent: nothing uploaded yet, and it can be retaken or dropped.
  expect(technicianWarrantyApi.uploadEvidence).not.toHaveBeenCalled();
  expect(renderer.root.findByProps({ testID: 'warranty-draft-before' })).toBeTruthy();
  expect(renderer.root.findByProps({ accessibilityLabel: 'Chụp lại ảnh' })).toBeTruthy();
  const sendBtn = renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(sendBtn.findAllByType(Text).map(t => t.props.children)).toContain('Gửi ảnh');
  await act(async () => { await sendBtn.props.onPress(); });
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
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
  let primary = renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(primary.props.disabled).toBe(true);
  expect(primary.findAllByType(Text).map(t => t.props.children)).toContain('Đang kiểm tra…');

  mockState.phase = 'submitting';
  mockState.confirmation = null;
  await act(async () => { renderer.update(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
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
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(true);
  expect(renderer.root.findAllByType(Text).some(t => String(t.props.children).includes('Cần chụp ít nhất 1 ảnh sau bảo hành'))).toBe(true);

  mockState.claim.data.visit.proof.afterCount = 1;
  mockState.phase = 'confirming';
  mockState.confirmation = { operation: 'complete' };
  await act(async () => { renderer.update(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });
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
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyStepScreen /></SafeAreaProvider>); });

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
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><TechnicianWarrantyDetailScreen /></SafeAreaProvider>); });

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

it('requires partChecks for installed parts, auto-suggests not_covered/third_party_repair on broken seal, and sends partChecks in propose dto', async () => {
  const PART_ID = '55555555-5555-4555-8555-555555555555';
  mockState.claim.data.status = 'accepted';
  mockState.claim.data.visit = { id: 'visit-1', status: 'checked_in', proof: null };
  mockState.claim.data.originalPartRecords = [
    {
      id: PART_ID,
      serviceOrderId: 'order-id',
      quotationId: 'q1',
      additionalCostRequestId: null,
      name: 'Tụ đề 35uF',
      brandModel: 'Daikin',
      quantity: 1,
      source: 'technician_bought',
      referencePriceVnd: 600000,
      note: null,
      status: 'installed',
      serial: 'SN-123',
      noSerial: false,
      noOldPart: false,
      noOldPartReason: null,
      oldPartDisposition: 'customer_kept',
      receiptRequired: true,
      receiptAmountVnd: 500000,
      notUsedReason: null,
      installedAt: '2026-12-10T00:00:00.000Z',
      photos: {
        partOld: [],
        partNew: [],
        partInstalled: [{ id: 'ev-inst', serviceOrderId: 'order-id', type: 'PART_INSTALLED', mediaUrl: 'https://example.com/inst.jpg', createdAt: '' }],
        partReceipt: [],
      },
      missing: [],
    },
  ];
  mockState.task = 'TW04';
  mockState.phase = 'idle';
  mockState.confirmation = null;
  mockController.availableCommands.mockReturnValue(['propose']);
  mockController.prepare.mockClear();

  let renderer!: ReturnType<typeof create>;
  await act(async () => {
    renderer = create(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
        <TechnicianWarrantyStepScreen />
      </SafeAreaProvider>,
    );
  });

  // Missing part check disables primary propose button
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(true);

  // Pick broken seal -> auto-selects not_covered & third_party_repair
  await act(async () => {
    renderer.root.findByProps({ testID: `warranty-part-${PART_ID}-seal-broken` }).props.onPress();
  });
  await act(async () => {
    renderer.root.findByProps({ testID: `warranty-part-${PART_ID}-observed-serial` }).props.onChangeText('SN-999');
  });
  const uploadsBefore = (technicianWarrantyApi.uploadEvidence as jest.Mock).mock.calls.length;
  await act(async () => {
    await renderer.root.findByProps({ testID: `warranty-part-${PART_ID}-capture-seal` }).props.onPress();
  });
  // The seal photo is a draft until accepted: the part is not checked yet.
  expect((technicianWarrantyApi.uploadEvidence as jest.Mock).mock.calls.length).toBe(uploadsBefore);
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(true);
  await act(async () => {
    await renderer.root.findByProps({ testID: `warranty-part-${PART_ID}-send-seal` }).props.onPress();
  });
  // The seal check is its own screen: once every part is checked the footer continues to the conclusion.
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(false);
  await act(async () => { renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.onPress(); });
  const texts = renderer.root.findAllByType(Text).map((t) => [t.props.children].flat().join(''));
  expect(texts.some((t) => t.includes('Tem hoặc serial không khớp'))).toBe(true);
  expect(renderer.root.findByProps({ testID: 'warranty-not-covered-reason-trigger' }).findAllByType(Text).map((t) => t.props.children)).toContain('Đã có người khác sửa');
  await act(async () => {
    renderer.root.findByProps({ accessibilityLabel: 'Kết quả kiểm tra' }).props.onChangeText('Tem bảo hành đã bị rách do người khác mở máy.');
  });
  mockState.claim.data.visit.proof = { proofRequired: true, enRouteAt: 'x', departAvailableAt: null, arrivalVerifiedAt: 'x', arrivalResult: 'on_site', distanceMeters: 5, faceStatus: 'approved', faceClearedAt: 'x', beforeCount: 1, afterCount: 0, completeDistanceMeters: null };
  await act(async () => {
    renderer.update(
      <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}>
        <TechnicianWarrantyStepScreen />
      </SafeAreaProvider>,
    );
  });

  // "Not covered" always needs a reason photo, also on a visit with field proof.
  const proposeBtn = renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(proposeBtn.props.disabled).toBe(true);
  await act(async () => { renderer.root.findByProps({ testID: 'mock-add-reason-photo' }).props.onPress(); });
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(false);
  await act(async () => {
    await renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.onPress();
  });
  expect(mockController.prepare).toHaveBeenCalledWith(
    'propose',
    expect.objectContaining({
      result: 'not_covered',
      notCoveredReasonCode: 'third_party_repair',
      evidenceRefs: ['https://cdn.test/reason.jpg'],
      partChecks: [
        {
          declarationId: PART_ID,
          sealStatus: 'broken',
          observedSerial: 'SN-999',
          photoRef: 'https://cdn.test/seal.jpg',
        },
      ],
    }),
  );

  delete mockState.claim.data.originalPartRecords;
  mockState.claim.data.status = 'resolved';
  mockState.claim.data.visit = null;
  mockState.task = 'TW06';
  mockController.availableCommands.mockReturnValue([]);
  await act(async () => renderer.unmount());
});

it('offers "Đã thay" for the installed parts only once the conclusion is in, whatever the conclusion was', async () => {
  const PART_ID = '66666666-6666-4666-8666-666666666666';
  mockState.claim.data.originalPartRecords = [{
    id: PART_ID, serviceOrderId: 'order-id', quotationId: 'q1', additionalCostRequestId: null, name: 'Tụ quạt', brandModel: null, quantity: 1, source: 'technician_bought',
    referencePriceVnd: 1000, note: null, status: 'installed', serial: 'SN-9', noSerial: false, noOldPart: true, noOldPartReason: 'x', oldPartDisposition: null,
    receiptRequired: false, receiptAmountVnd: null, notUsedReason: null, installedAt: null, missing: [], photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] },
  }];
  mockState.claim.data.visit = { id: 'visit-1', status: 'inspected', proof: null };
  const mount = async (status: string, task: string) => {
    mockState.claim.data.status = status; mockState.task = task;
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(frameOf(<TechnicianWarrantyStepScreen />)); });
    return r;
  };
  let renderer = await mount('in_progress', 'TW05');
  expect(renderer.root.findAllByProps({ testID: `warranty-replace-${PART_ID}` }).length).toBeGreaterThan(0);
  await act(async () => renderer.unmount());
  renderer = await mount('awaiting_customer', 'TW06');
  expect(renderer.root.findAllByProps({ testID: `warranty-replace-${PART_ID}` }).length).toBeGreaterThan(0);
  await act(async () => renderer.unmount());
  renderer = await mount('accepted', 'TW04');
  expect(renderer.root.findAllByProps({ testID: `warranty-replace-${PART_ID}` })).toHaveLength(0);
  await act(async () => renderer.unmount());
  delete mockState.claim.data.originalPartRecords;
  mockState.claim.data.visit = null; mockState.task = 'TW06';
});

const installedPart = (id: string, name = 'Tụ đề 35uF') => ({
  id, serviceOrderId: 'order-id', quotationId: 'q1', additionalCostRequestId: null, name, brandModel: null, quantity: 1, source: 'customer_supplied', referencePriceVnd: 0,
  note: null, status: 'installed', serial: 'SN-1', noSerial: false, noOldPart: true, noOldPartReason: 'Khách đã vứt', oldPartDisposition: null, receiptRequired: false,
  receiptAmountVnd: null, notUsedReason: null, installedAt: '2026-12-10T00:00:00.000Z', photos: { partOld: [], partNew: [], partInstalled: [], partReceipt: [] }, missing: [],
});

describe('covered conclusion without a labour line in warranty', () => {
  const LABOR = '22222222-2222-4222-8222-222222222222';
  const line = (eligible: boolean) => ({ id: LABOR, kind: 'labor', name: 'Việc 1', invoiceItemId: null, quantity: 1, warrantyDays: 30, expiresAt: '2026-01-01T00:00:00.000Z', status: eligible ? 'active' : 'expired', eligible });
  const radio = (renderer: ReturnType<typeof create>, needle: string) => renderer.root.findAll(n => n.props.accessibilityRole === 'radio' && n.findAllByType(Text).some(t => String(t.props.children).includes(needle)))[0];
  const open = async (warrantyLines: unknown) => {
    mockState.claim.data.status = 'accepted';
    mockState.claim.data.visit = { id: 'visit-1', status: 'checked_in', proof: null };
    mockState.claim.data.originalPartRecords = [];
    mockState.claim.data.order.warrantyLines = warrantyLines;
    mockState.task = 'TW04'; mockState.phase = 'idle'; mockState.confirmation = null;
    mockController.availableCommands.mockReturnValue(['propose']); mockController.prepare.mockClear();
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(frameOf(<TechnicianWarrantyStepScreen />)); });
    return renderer;
  };

  it.each([['no line at all', () => []], ['only an expired line', () => [line(false)]]])('locks it with a reason and keeps "not covered": %s', async (_name, lines) => {
    const renderer = await open(lines());
    expect(radio(renderer, 'Được bảo hành').props.accessibilityState).toEqual({ disabled: true, checked: false });
    const reason = renderer.root.findByProps({ testID: 'warranty-covered-locked' }).findAllByType(Text).map(t => String(t.props.children)).join(' ');
    expect(reason).toContain('không còn hạng mục công nào trong hạn bảo hành');
    expect(radio(renderer, 'Không được bảo hành').props.accessibilityState.disabled).toBe(false);
    await act(async () => { radio(renderer, 'Không được bảo hành').props.onPress(); });
    expect(radio(renderer, 'Không được bảo hành').props.accessibilityState.checked).toBe(true);
    act(() => renderer.unmount());
  });

  it('drops a covered choice when a refresh shows the line is no longer in warranty', async () => {
    const renderer = await open([line(true)]);
    expect(renderer.root.findAllByProps({ testID: 'warranty-covered-locked' })).toHaveLength(0);
    await act(async () => { radio(renderer, 'Được bảo hành').props.onPress(); });
    expect(radio(renderer, 'Được bảo hành').props.accessibilityState.checked).toBe(true);
    mockState.claim.data.order.warrantyLines = [line(false)];
    await act(async () => { renderer.update(frameOf(<TechnicianWarrantyStepScreen />)); });
    expect(radio(renderer, 'Được bảo hành').props.accessibilityState).toEqual({ disabled: true, checked: false });
    expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(true);
    act(() => renderer.unmount());
  });

  it('locks nothing when an older server sends no line list', async () => {
    const renderer = await open(undefined);
    expect(radio(renderer, 'Được bảo hành').props.accessibilityState.disabled).toBe(false);
    expect(renderer.root.findAllByProps({ testID: 'warranty-covered-locked' })).toHaveLength(0);
    act(() => renderer.unmount());
  });
});

it('covers a part fault when only a part is ticked: the result follows from what was ticked, and no labour line is sent', async () => {
  const PART_ID = '77777777-7777-4777-8777-777777777777', LABOR = '22222222-2222-4222-8222-222222222222';
  mockState.claim.data.status = 'accepted';
  mockState.claim.data.visit = { id: 'visit-1', status: 'checked_in', proof: null };
  mockState.claim.data.originalPartRecords = [installedPart(PART_ID)];
  mockState.claim.data.order.warrantyLines = [{ id: LABOR, kind: 'labor', name: 'Việc 1', invoiceItemId: null, quantity: 1, warrantyDays: 30, expiresAt: '2099-01-01T00:00:00.000Z', status: 'active', eligible: true }];
  mockState.task = 'TW04'; mockState.phase = 'idle'; mockState.confirmation = null;
  mockController.availableCommands.mockReturnValue(['propose']); mockController.prepare.mockClear();
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(frameOf(<TechnicianWarrantyStepScreen />)); });
  // Seal check first, then the conclusion.
  await act(async () => { renderer.root.findByProps({ testID: `warranty-part-${PART_ID}-seal-intact` }).props.onPress(); });
  await act(async () => { await renderer.root.findByProps({ testID: `warranty-part-${PART_ID}-capture-seal` }).props.onPress(); });
  await act(async () => { await renderer.root.findByProps({ testID: `warranty-part-${PART_ID}-send-seal` }).props.onPress(); });
  await act(async () => { renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.onPress(); });

  const tick = (testID: string, at = 0) => renderer.root.findByProps({ testID }).findAll(n => n.props.accessibilityRole === 'checkbox' && typeof n.props.onPress === 'function')[at].props.onPress();
  const radio = (needle: string) => renderer.root.findAll(n => n.props.accessibilityRole === 'radio' && n.findAllByType(Text).some(t => String(t.props.children).includes(needle)))[0];
  await act(async () => { radio('Được bảo hành').props.onPress(); });
  expect(renderer.root.findByProps({ testID: 'faulty-labor' })).toBeTruthy();
  expect(renderer.root.findByProps({ testID: 'faulty-parts' })).toBeTruthy();
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Kết quả kiểm tra' }).props.onChangeText('Tụ đề phồng, không do khách'); });
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(true); // nothing ticked yet
  await act(async () => { tick('faulty-parts'); });
  // Each ticked line needs its own reason and photo before the button opens.
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(true);
  const fillLine = async (key: string) => {
    await act(async () => { renderer.root.findByProps({ testID: `line-reason-${key}` }).props.onChangeText('Linh kiện phồng, rò điện'); });
    await act(async () => { renderer.root.findByProps({ testID: `line-finding-${key}` }).findByProps({ testID: 'mock-add-reason-photo' }).props.onPress(); });
  };
  // A part needs its photo as well as its reason (PO 23/12/2026): the reason alone does not open the button.
  await act(async () => { renderer.root.findByProps({ testID: `line-reason-part:${PART_ID}` }).props.onChangeText('Linh kiện phồng, rò điện'); });
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(true);
  await fillLine(`part:${PART_ID}`);
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(false);
  await act(async () => { await renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.onPress(); });
  const dto = mockController.prepare.mock.calls.at(-1)![1] as Record<string, unknown>;
  expect(mockController.prepare).toHaveBeenLastCalledWith('propose', expect.objectContaining({ result: 'covered_part', faultyPartIds: [PART_ID], lineFindings: [{ kind: 'part', id: PART_ID, reason: 'Linh kiện phồng, rò điện', evidenceRefs: ['https://cdn.test/reason.jpg'] }] }));
  expect(dto).not.toHaveProperty('coveredCoverageIds');
  expect(dto).not.toHaveProperty('findings'); // the line reasons replace the general description

  // Ticking a labour line too makes it a workmanship fault that still names the part.
  await act(async () => { tick('faulty-labor'); });
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(true); // the labour line has no reason yet
  // A labour line needs only its reason: no photo is sent, and the part (mixed conclusion) keeps its own photo.
  await act(async () => { renderer.root.findByProps({ testID: `line-reason-labor:${LABOR}` }).props.onChangeText('Mối nối lỏng, rò nước'); });
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(false);
  await act(async () => { await renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.onPress(); });
  expect(mockController.prepare).toHaveBeenLastCalledWith('propose', expect.objectContaining({ result: 'covered_workmanship', coveredCoverageIds: [LABOR], faultyPartIds: [PART_ID], lineFindings: expect.arrayContaining([
    { kind: 'labor', id: LABOR, reason: 'Mối nối lỏng, rò nước', evidenceRefs: [] },
    { kind: 'part', id: PART_ID, reason: 'Linh kiện phồng, rò điện', evidenceRefs: ['https://cdn.test/reason.jpg'] },
  ]) }));

  delete mockState.claim.data.originalPartRecords; mockState.claim.data.order.warrantyLines = undefined;
  mockState.claim.data.status = 'resolved'; mockState.claim.data.visit = null; mockState.task = 'TW06';
  await act(async () => renderer.unmount());
});

it('asks what was redone, with photos, for each faulty labour line instead of one general note', async () => {
  const LABOR = '77777777-7777-4777-8777-777777777777';
  mockState.claim.data.status = 'in_progress';
  mockState.claim.data.visit = { id: 'visit-1', status: 'inspected', proof: null, lineFindings: [{ kind: 'labor', id: LABOR, reason: 'Mối nối lỏng rõ rệt', evidenceRefs: ['https://cdn.test/a.jpg'] }] };
  mockState.claim.data.order.warrantyLines = [{ id: LABOR, kind: 'labor', name: 'Việc 1', invoiceItemId: null, quantity: 1, warrantyDays: 30, expiresAt: '2099-01-01T00:00:00.000Z', status: 'active', eligible: true }];
  mockState.task = 'TW05'; mockState.phase = 'idle'; mockState.confirmation = null;
  mockController.availableCommands.mockReturnValue(['complete']); mockController.prepare.mockClear();
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(frameOf(<TechnicianWarrantyStepScreen />)); });
  expect(renderer.root.findAllByProps({ accessibilityLabel: 'Ghi chú hoàn tất bảo hành' }).length).toBe(0); // no general note
  const primary = () => renderer.root.findByProps({ testID: 'technician-warranty-primary-action' });
  expect(primary().props.disabled).toBe(true);
  await act(async () => { renderer.root.findByProps({ testID: `line-done-notes-${LABOR}` }).props.onChangeText('Siết lại mối nối'); });
  expect(primary().props.disabled).toBe(true); // still no photo
  await act(async () => { renderer.root.findByProps({ testID: `line-done-${LABOR}` }).findByProps({ testID: 'mock-add-reason-photo' }).props.onPress(); });
  expect(primary().props.disabled).toBe(false);
  await act(async () => { await primary().props.onPress(); });
  const dto = mockController.prepare.mock.calls.at(-1)![1] as Record<string, unknown>;
  expect(dto).toMatchObject({ lineCompletions: [{ id: LABOR, notes: 'Siết lại mối nối', evidenceRefs: ['https://cdn.test/reason.jpg'] }] });
  expect(dto).not.toHaveProperty('notes');
  mockState.claim.data.order.warrantyLines = undefined; mockState.claim.data.status = 'resolved'; mockState.claim.data.visit = null; mockState.task = 'TW06';
  await act(async () => renderer.unmount());
});

it('keeps "Đề xuất hoàn tất" shut until every faulty part has a new record in its place', async () => {
  const PART_ID = '88888888-8888-4888-8888-888888888888';
  mockState.claim.data.status = 'in_progress';
  mockState.claim.data.visit = { id: 'visit-1', status: 'inspected', proof: null, faultyPartIds: [PART_ID] };
  mockState.claim.data.originalPartRecords = [installedPart(PART_ID, 'Tụ đề 35uF')];
  mockState.task = 'TW05'; mockState.phase = 'idle'; mockState.confirmation = null;
  mockController.availableCommands.mockReturnValue(['complete']);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(frameOf(<TechnicianWarrantyStepScreen />)); });
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Ghi chú hoàn tất bảo hành' }).props.onChangeText('Đã thay tụ và kiểm tra lại'); });
  const texts = () => renderer.root.findAllByType(Text).map(t => [t.props.children].flat().join(''));
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(true);
  expect(texts().some(t => t.includes('Hãy ghi linh kiện mới thay cho: Tụ đề 35uF'))).toBe(true);
  await act(async () => renderer.unmount());

  // The replaced part leaves the installed list: the gate opens.
  mockState.claim.data.originalPartRecords = [];
  await act(async () => { renderer = create(frameOf(<TechnicianWarrantyStepScreen />)); });
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: 'Ghi chú hoàn tất bảo hành' }).props.onChangeText('Đã thay tụ và kiểm tra lại'); });
  expect(renderer.root.findByProps({ testID: 'technician-warranty-primary-action' }).props.disabled).toBe(false);

  delete mockState.claim.data.originalPartRecords;
  mockState.claim.data.status = 'resolved'; mockState.claim.data.visit = null; mockState.task = 'TW06';
  await act(async () => renderer.unmount());
});

describe('P1-03: the customer contact follows the number the server sends', () => {
  const contacts = (r: ReturnType<typeof create>) => ['Gọi khách hàng', 'Nhắn tin cho khách hàng'].filter(label => r.root.findAllByProps({ accessibilityLabel: label }).length > 0);
  const nameLine = (r: ReturnType<typeof create>) => r.root.findAllByType(Text).map(t => [t.props.children].flat().join('')).find(t => t.startsWith('Khách A'));
  const saved = { ...mockState.claim };
  const claimWith = (over: Record<string, unknown>, customerPhone: string) => ({ ...saved, status: 'ready', data: { ...saved.data, visit: null, ...over,
    order: { ...saved.data.order, bookingId: 'b0000000-0000-4000-8000-000000000001', customerName: 'Khách A', customerPhone } } });
  afterEach(() => { mockState.claim = saved; });
  async function detail() {
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(frameOf(<TechnicianWarrantyDetailScreen />)); });
    return r;
  }
  it.each([['resolved', {}], ['rejected', {}], ['accepted', { reassignedAway: true }]])('%s with an empty number: name only, no call and no message', async (status, over) => {
    mockState.claim = claimWith({ status, ...over }, '');
    const r = await detail();
    expect(contacts(r)).toEqual([]);
    expect(nameLine(r)).toBe('Khách A');
    await act(async () => r.unmount());
  });
  it('an active claim keeps both actions, and a number read earlier is gone while the claim is read again', async () => {
    mockState.claim = claimWith({ status: 'accepted' }, '0911222333');
    const r = await detail();
    expect(contacts(r)).toHaveLength(2);
    expect(nameLine(r)).toBe('Khách A · 0911222333');
    mockState.claim = { status: 'loading', requestSeq: 2 };
    await act(async () => { r.update(frameOf(<TechnicianWarrantyDetailScreen />)); });
    expect(nameLine(r)).toBe('Khách A');
    expect(contacts(r)).toEqual([]);
    await act(async () => r.unmount());
  });
});
