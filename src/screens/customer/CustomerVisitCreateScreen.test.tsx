import React from 'react';
import { Text, TextInput } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import CustomerVisitCreateScreen from './CustomerVisitCreateScreen';

const mockReplace = jest.fn();
const mockNavigate = jest.fn();
const mockAddListener = jest.fn();
const mockVisit = { contact: jest.fn(), create: jest.fn(), consultation: jest.fn() };
const mockServices = jest.fn();
const mockAddresses = jest.fn();
let mockParams: unknown;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ replace: (...a: unknown[]) => mockReplace(...a), goBack: jest.fn(), navigate: (...a: unknown[]) => mockNavigate(...a), addListener: (...a: unknown[]) => mockAddListener(...a) }),
  useRoute: () => ({ params: mockParams }),
  useFocusEffect: jest.fn(),
}));
jest.mock('react-native-safe-area-context', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return { SafeAreaView: Native.View };
});
jest.mock('expo-image-picker', () => ({}));
jest.mock('lucide-react-native', () => new Proxy({}, { get: () => () => null }));
jest.mock('../../components/BackButton', () => ({ __esModule: true, default: () => null }));
jest.mock('../../components/BookingSessionPicker', () => ({
  __esModule: true,
  default: ({ onChange }: { onChange: (v: unknown) => void }) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Text: T, TouchableOpacity: B } = require('react-native');
    return <B testID="pick-session" onPress={() => onChange({ mode: 'scheduled', date: '2026-10-27', slot: 'morning' })}><T>chọn buổi</T></B>;
  },
}));
jest.mock('../../constants/theme', () => {
  const tone = { bg: '#eee', fg: '#111', text: '#222' };
  return { ...jest.requireActual('../../constants/theme'), iconSize: { sm: 16, md: 20, lg: 24 }, iconStroke: 1.75, useAppTheme: () => ({ colors: { primary: '#2563EB', primaryStrong: '#1D4ED8', primarySoft: '#EFF6FF', background: '#fff', surface: '#fff', text: '#000', textSecondary: '#666', muted: '#999', border: '#ddd', tone: { danger: tone, success: tone, warning: tone } } }) };
});
jest.mock('../../api/visit-groups.api', () => ({
  VISIT_DEVICE_LIMIT: 3,
  visitGroupsApi: new Proxy({}, { get: (_t, n: string) => (...a: unknown[]) => (mockVisit as Record<string, (...x: unknown[]) => unknown>)[n](...a) }),
}));
jest.mock('../../api/services.api', () => ({ servicesApi: { getServices: (...a: unknown[]) => mockServices(...a) } }));
jest.mock('../../api/users.api', () => ({ usersApi: { getAddresses: (...a: unknown[]) => mockAddresses(...a) } }));
// The optional guarantee: null = not offered, as on an older server.
let mockGuaranteePolicy: unknown = null;
let mockInvitedContact = false;
jest.mock('../../api/booking-guarantee.api', () => ({ ...jest.requireActual('../../api/booking-guarantee.api'), bookingGuaranteeApi: { policy: async () => ({ policy: mockGuaranteePolicy, invitedContact: mockInvitedContact }) } }));
jest.mock('../../api/media.api', () => ({ mediaApi: { uploadBookingPhoto: jest.fn() } }));
// The fee consent block reads the server policy; here its answer is set per test.
const mockFee = { blocked: false, consent: undefined as { policyVersion: string } | undefined, changed: 0 };
// With `mockFeePolicy.current` set, the real consent block runs on that server policy.
const mockFeePolicy: { current: unknown; reads: number } = { current: null, reads: 0 };
jest.mock('../../components/InspectionFeeConsent', () => {
  const actual = jest.requireActual('../../components/InspectionFeeConsent');
  const realHook = actual.useInspectionFeeConsent;
  return {
    useInspectionFeeConsent: (...args: unknown[]) => (mockFeePolicy.current ? realHook(...args) : {
      blocked: (required: boolean) => required && mockFee.blocked,
      consentFor: (required: boolean) => (required ? mockFee.consent : undefined),
      onPolicyChanged: async () => { mockFee.changed += 1; },
    }),
    InspectionFeeConsent: (props: unknown) => (mockFeePolicy.current ? actual.InspectionFeeConsent(props) : null),
  };
});
jest.mock('../../api/inspection-fee.api', () => ({
  inspectionFeeApi: { policy: async () => { mockFeePolicy.reads += 1; return mockFeePolicy.current; } },
  deviceNeedsInspectionFee: (d: { pricingMode?: string }) => d.pricingMode !== 'fixed_price',
  isInspectionFeeConsentError: (e: { response?: { data?: { error?: { code?: string } } } }) =>
    ['INSPECTION_FEE_CONSENT_REQUIRED', 'INSPECTION_FEE_POLICY_CHANGED'].includes(e?.response?.data?.error?.code ?? ''),
  inspectionFeePolicyFromError: () => null,
  readInspectionPolicy: () => { throw new Error('not a policy'); },
}));

const svc = (id: string, name: string) => ({ id, name, isActive: true, categoryId: 'c', pricingMode: 'inspection_required' });
const texts = (t: ReactTestRenderer) => t.root.findAllByType(Text).map((n) => [n.props.children].flat().join(''));
const byId = (t: ReactTestRenderer, id: string) => t.root.findAll((n) => n.props.testID === id && typeof n.props.onPress === 'function')[0];
async function mount() {
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<CustomerVisitCreateScreen />); });
  await act(async () => { await Promise.resolve(); });
  return tree;
}
async function addDevice(tree: ReactTestRenderer, serviceId: string, description: string) {
  await act(async () => { byId(tree, 'visit-add-device').props.onPress(); });
  await act(async () => { byId(tree, `visit-service-${serviceId}`).props.onPress(); });
  await act(async () => { tree.root.findByProps({ accessibilityLabel: 'Mô tả tình trạng' }).props.onChangeText(description); });
}

beforeEach(() => {
  jest.resetAllMocks();
  mockParams = undefined;
  mockFee.blocked = false; mockFee.consent = undefined; mockFee.changed = 0;
  mockVisit.contact.mockResolvedValue({ enabled: true, deviceLimit: 3, hotline: '1900' });
  mockServices.mockResolvedValue({ data: [svc('s1', 'Điều hòa'), svc('s2', 'Tủ lạnh')], total: 2 });
  mockAddresses.mockResolvedValue([{ id: 'a1', userId: 'u', label: 'Nhà', line1: '1', ward: '', district: 'Q1', province: 'HCM', lat: 10, lng: 106, isDefault: true }]);
});

it('says so when several devices cannot be booked now', async () => {
  mockVisit.contact.mockResolvedValue({ enabled: false, deviceLimit: 3, hotline: null });
  expect(texts(await mount()).some((t) => t.startsWith('Hiện chưa đặt được nhiều thiết bị'))).toBe(true);
});

it('needs two devices before it can continue, then sends one request with the idempotency key', async () => {
  mockVisit.create.mockResolvedValue({ id: 'v9' });
  const tree = await mount();
  await addDevice(tree, 's1', 'không lạnh');
  expect(byId(tree, 'visit-submit').props.disabled).toBe(true);
  expect(texts(tree).some((t) => t.startsWith('Hiện có 1 thiết bị'))).toBe(true);
  await addDevice(tree, 's2', 'đóng tuyết');
  await act(async () => { byId(tree, 'pick-session').props.onPress(); });
  expect(byId(tree, 'visit-submit').props.disabled).toBe(false);
  await act(async () => { byId(tree, 'visit-submit').props.onPress(); });
  expect(mockVisit.create).not.toHaveBeenCalled();
  expect(texts(tree)).toContain('Xem lại yêu cầu');
  expect(texts(tree).some((t) => t.includes('Máy 2'))).toBe(true);
  await act(async () => { byId(tree, 'visit-review-edit').props.onPress(); });
  expect(byId(tree, 'visit-submit')).toBeDefined();
  await act(async () => { byId(tree, 'visit-submit').props.onPress(); });
  await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
  expect(mockVisit.create).toHaveBeenCalledTimes(1);
  expect(mockVisit.create.mock.calls[0][0]).toMatchObject({ addressId: 'a1', idempotencyKey: expect.stringMatching(/^visit-/), items: [{ serviceId: 's1' }, { serviceId: 's2' }] });
  expect(mockReplace).toHaveBeenCalledWith('CustomerVisit', { visitGroupId: 'v9' });
});

// PO 27/12 network rule: an unanswered send never locks for good. The server replays the idempotency key,
// so "Kiểm tra lại" sends the same request again; edits wait until the outcome is settled.
it('locks the add button at the limit; an unanswered send offers "Kiểm tra lại" with the same key', async () => {
  mockVisit.contact.mockResolvedValue({ enabled: true, deviceLimit: 2, hotline: '1900' });
  mockVisit.create.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({ id: 'v5' });
  const tree = await mount();
  await addDevice(tree, 's1', 'a');
  await addDevice(tree, 's2', 'b');
  expect(byId(tree, 'visit-add-device')).toBeUndefined();
  expect(texts(tree)).toContain('Đã đủ 2/2 thiết bị');
  await act(async () => { byId(tree, 'pick-session').props.onPress(); });
  await act(async () => { byId(tree, 'visit-submit').props.onPress(); });
  await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
  expect(texts(tree).some((t) => t.startsWith('Chưa xác nhận được kết quả'))).toBe(true);
  expect(byId(tree, 'visit-review-send').props.disabled).toBe(false);
  expect(texts(tree)).toContain('Kiểm tra lại');
  expect(byId(tree, 'visit-review-edit').props.disabled).toBe(true);
  await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
  const [first, second] = mockVisit.create.mock.calls.map((c) => c[0]);
  expect(second.idempotencyKey).toBe(first.idempotencyKey);
  expect(mockReplace).toHaveBeenCalledWith('CustomerVisit', { visitGroupId: 'v5' });
});

it('a server answer after an unanswered send settles it: the reason shows and editing opens again', async () => {
  mockVisit.create.mockRejectedValueOnce(new Error('network'))
    .mockRejectedValueOnce({ response: { status: 400, data: { error: { code: 'VALIDATION_ERROR', message: 'Buổi hẹn đã qua, vui lòng chọn buổi khác.' } } } });
  const tree = await mount();
  await addDevice(tree, 's1', 'a');
  await addDevice(tree, 's2', 'b');
  await act(async () => { byId(tree, 'pick-session').props.onPress(); });
  await act(async () => { byId(tree, 'visit-submit').props.onPress(); });
  await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
  await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
  expect(texts(tree)).toContain('Buổi hẹn đã qua, vui lòng chọn buổi khác.');
  expect(texts(tree)).toContain('Gửi yêu cầu');
  expect(byId(tree, 'visit-review-edit').props.disabled).toBe(false);
});

it('two quick taps on send while offline still send one request', async () => {
  let fail!: (e: unknown) => void;
  mockVisit.create.mockImplementationOnce(() => new Promise((_r, reject) => { fail = reject; }));
  const tree = await mount();
  await addDevice(tree, 's1', 'a');
  await addDevice(tree, 's2', 'b');
  await act(async () => { byId(tree, 'pick-session').props.onPress(); });
  await act(async () => { byId(tree, 'visit-submit').props.onPress(); });
  await act(async () => { const { onPress } = byId(tree, 'visit-review-send').props; onPress(); onPress(); });
  expect(mockVisit.create).toHaveBeenCalledTimes(1);
  await act(async () => { fail(new Error('network')); });
  expect(byId(tree, 'visit-review-send').props.disabled).toBe(false);
});

it('offline on open: says it could not load (not that the feature is off) and loads again on retry', async () => {
  mockVisit.contact.mockRejectedValueOnce(new Error('network'));
  const tree = await mount();
  expect(texts(tree).some((t) => t.startsWith('Chưa tải được thông tin đặt nhiều thiết bị'))).toBe(true);
  expect(texts(tree).some((t) => t.startsWith('Hiện chưa đặt được nhiều thiết bị'))).toBe(false);
  await act(async () => { byId(tree, 'visit-load-retry').props.onPress(); });
  await act(async () => { await Promise.resolve(); });
  expect(mockVisit.contact).toHaveBeenCalledTimes(2);
  expect(byId(tree, 'visit-add-device')).toBeDefined();
});

it('loads every device the assistant suggested as a chip that must be confirmed before sending', async () => {
  mockParams = { prefill: { aiSessionId: 'ai1', devices: [{ serviceId: 's2', description: 'tủ lạnh không mát' }, { serviceId: 's1', description: 'máy lạnh chảy nước' }] } };
  const tree = await mount();
  expect(tree.root.findAllByType(TextInput).some((i) => i.props.value === 'tủ lạnh không mát')).toBe(true);
  expect(byId(tree, 'visit-chip-2')).toBeDefined();
  await act(async () => { byId(tree, 'pick-session').props.onPress(); });
  expect(byId(tree, 'visit-submit').props.disabled).toBe(true);
  expect(texts(tree).some((t) => t.includes('xác nhận'))).toBe(true);
  await act(async () => { byId(tree, 'visit-device-confirm').props.onPress(); });
  await act(async () => { byId(tree, 'visit-chip-2').props.onPress(); });
  await act(async () => { byId(tree, 'visit-device-confirm').props.onPress(); });
  expect(byId(tree, 'visit-submit').props.disabled).toBe(false);
});

it('switches the form between devices with the chips and drops a device with its remove button', async () => {
  const tree = await mount();
  await addDevice(tree, 's1', 'không lạnh');
  await addDevice(tree, 's2', 'đóng tuyết');
  const description = () => tree.root.findByProps({ accessibilityLabel: 'Mô tả tình trạng' }).props.value;
  expect(description()).toBe('đóng tuyết');
  await act(async () => { byId(tree, 'visit-chip-1').props.onPress(); });
  expect(description()).toBe('không lạnh');
  expect(byId(tree, 'visit-chip-1').props.accessibilityState.selected).toBe(true);
  await act(async () => { byId(tree, 'visit-device-remove').props.onPress(); });
  expect(byId(tree, 'visit-chip-2')).toBeUndefined();
  expect(description()).toBe('đóng tuyết');
});

describe('inspection fee consent', () => {
  async function toReview() {
    const tree = await mount();
    await addDevice(tree, 's1', 'không lạnh');
    await addDevice(tree, 's2', 'đóng tuyết');
    await act(async () => { byId(tree, 'pick-session').props.onPress(); });
    await act(async () => { byId(tree, 'visit-submit').props.onPress(); });
    return tree;
  }
  it('keeps send locked until the fee is agreed, then sends only the policy version', async () => {
    mockFee.blocked = true;
    mockVisit.create.mockResolvedValue({ id: 'v9' });
    const tree = await toReview();
    expect(byId(tree, 'visit-review-send').props.disabled).toBe(true);
    await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
    expect(mockVisit.create).not.toHaveBeenCalled();
    mockFee.blocked = false; mockFee.consent = { policyVersion: 'IF1-50000' };
    await act(async () => { tree.update(<CustomerVisitCreateScreen />); });
    await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
    expect(mockVisit.create.mock.calls[0][0].inspectionFeeConsent).toEqual({ policyVersion: 'IF1-50000' });
  });
  it('a changed policy (409) asks again instead of reporting an unknown result', async () => {
    mockFee.consent = { policyVersion: 'IF1-50000' };
    mockVisit.create.mockRejectedValue({ response: { status: 409, data: { error: { code: 'INSPECTION_FEE_POLICY_CHANGED', details: {} } } } });
    const tree = await toReview();
    await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
    expect(mockFee.changed).toBe(1);
    expect(texts(tree).some((t) => t.startsWith('Chưa xác nhận được kết quả'))).toBe(false);
    expect(byId(tree, 'visit-review-send').props.disabled).toBe(false);
  });
});

it('FINAL F05: a paused area keeps every device, marks the address and lets the customer send from another one', async () => {
  mockAddresses.mockResolvedValue([
    { id: 'a1', userId: 'u', label: 'Nhà', line1: '1', ward: '', district: 'Q1', province: 'HCM', lat: 10, lng: 106, isDefault: true },
    { id: 'a2', userId: 'u', label: 'Văn phòng', line1: '2', ward: '', district: 'Q3', province: 'HCM', lat: 10, lng: 106 },
  ]);
  mockVisit.create.mockRejectedValueOnce({ response: { status: 422, data: { error: { code: 'SERVICE_AREA_PAUSED',
    message: 'Khu vực của địa chỉ này đang tạm dừng nhận đơn sửa chữa mới. Vui lòng chọn địa chỉ khác.' } } } });
  mockVisit.create.mockResolvedValueOnce({ id: 'v7' });
  const tree = await mount();
  await addDevice(tree, 's1', 'không lạnh');
  await addDevice(tree, 's2', 'đóng tuyết');
  await act(async () => { byId(tree, 'pick-session').props.onPress(); });
  await act(async () => { byId(tree, 'visit-submit').props.onPress(); });
  await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
  expect(tree.root.findAllByProps({ testID: 'service-area-paused-banner' }).length).toBeGreaterThan(0);
  expect(texts(tree).some((t) => t.startsWith('Khu vực của địa chỉ này đang tạm dừng'))).toBe(true);
  expect(tree.root.findAllByProps({ testID: 'visit-address-paused-a1' }).length).toBeGreaterThan(0);
  expect(texts(tree).some((t) => t.includes('chưa xác nhận'))).toBe(false);
  // Another address: the banner goes, the two devices are still there and the next send uses it.
  await act(async () => { tree.root.findAll((n) => n.props.accessibilityRole === 'radio' && typeof n.props.onPress === 'function')
    .find((n) => [n.props.children].flat().some((c: { props?: { children?: unknown } }) => c?.props?.children === 'Văn phòng'))!.props.onPress(); });
  expect(tree.root.findAllByProps({ testID: 'service-area-paused-banner' })).toHaveLength(0);
  await act(async () => { byId(tree, 'visit-submit').props.onPress(); });
  await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
  expect(mockVisit.create).toHaveBeenCalledTimes(2);
  expect(mockVisit.create.mock.calls[1][0]).toMatchObject({ addressId: 'a2', items: [{ serviceId: 's1' }, { serviceId: 's2' }] });
  expect(mockReplace).toHaveBeenCalledWith('CustomerVisit', { visitGroupId: 'v7' });
});


describe('optional guarantee', () => {
  const policy = { offered: true, amountVnd: 50000, policyVersion: 'BG1-50000', availableBalanceVnd: 80000, shortfallVnd: 0, minTopUpVnd: 10000 };
  const CONTACT = 'Kỹ thuật viên được mời có thể gọi hoặc nhắn tin để xác nhận lịch với bạn.';
  const tap = (tree: ReactTestRenderer, id: string) => act(async () => { byId(tree, id).props.onPress(); });
  const httpError = (status: number, code?: string) => ({ response: { status, data: { error: { code } } } });
  afterEach(() => { mockGuaranteePolicy = null; mockInvitedContact = false; });
  async function toReview() {
    const tree = await mount();
    await addDevice(tree, 's1', 'không lạnh');
    await addDevice(tree, 's2', 'đóng tuyết');
    await act(async () => { byId(tree, 'pick-session').props.onPress(); });
    await act(async () => { byId(tree, 'visit-submit').props.onPress(); });
    return tree;
  }
  it('not offered: no block and nothing sent; without that permission no contact line either', async () => {
    mockVisit.create.mockResolvedValue({ id: 'v9' });
    const tree = await toReview();
    expect(byId(tree, 'booking-guarantee')).toBeUndefined();
    expect(texts(tree)).not.toContain(CONTACT);
    await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
    expect(mockVisit.create.mock.calls[0][0].guaranteeConsent).toBeUndefined();
  });
  it('the contact line follows the server, also when no guarantee is offered', async () => {
    mockInvitedContact = true;
    const tree = await toReview();
    expect(byId(tree, 'booking-guarantee')).toBeUndefined();
    expect(texts(tree)).toContain(CONTACT);
  });
  it('offered: without it is the default; choosing it shows the money and sends one consent', async () => {
    mockGuaranteePolicy = policy;
    mockVisit.create.mockResolvedValue({ id: 'v9' });
    const tree = await toReview();
    expect(tree.root.findAll((n) => n.props.testID === 'guarantee-none' && n.props.accessibilityState?.checked === true).length).toBeGreaterThan(0);
    expect(texts(tree).join(' ')).not.toMatch(/rủi ro/i);
    await act(async () => { byId(tree, 'guarantee-hold').props.onPress(); });
    expect(texts(tree).join(' ')).toMatch(/Còn lại sau khi giữ 30\.000/);
    await act(async () => { const { onPress } = byId(tree, 'visit-review-send').props; onPress(); onPress(); });
    expect(mockVisit.create).toHaveBeenCalledTimes(1);
    expect(mockVisit.create.mock.calls[0][0].guaranteeConsent).toEqual({ policyVersion: 'BG1-50000' });
  });
  it('short wallet: sending waits, and going on without the guarantee always works', async () => {
    mockGuaranteePolicy = { ...policy, availableBalanceVnd: 20000, shortfallVnd: 30000 };
    mockVisit.create.mockResolvedValue({ id: 'v9' });
    const tree = await toReview();
    await act(async () => { byId(tree, 'guarantee-hold').props.onPress(); });
    expect(byId(tree, 'visit-review-send').props.disabled).toBe(true);
    expect(byId(tree, 'guarantee-top-up')).toBeDefined();
    await act(async () => { byId(tree, 'guarantee-continue-without').props.onPress(); });
    await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
    expect(mockVisit.create.mock.calls[0][0].guaranteeConsent).toBeUndefined();
  });
  it('refused by the server: nothing was booked, the customer chooses again', async () => {
    mockGuaranteePolicy = policy;
    mockVisit.create.mockRejectedValue({ response: { status: 409, data: { error: { code: 'GUARANTEE_NOT_OFFERED' } } } });
    const tree = await toReview();
    await act(async () => { byId(tree, 'guarantee-hold').props.onPress(); });
    await act(async () => { byId(tree, 'visit-review-send').props.onPress(); });
    expect(texts(tree).join(' ')).toContain('yêu cầu chưa được gửi');
    expect(byId(tree, 'visit-review-send').props.disabled).toBe(false);
    expect(mockReplace).not.toHaveBeenCalled();
  });
  it('a 5xx may have booked it: the choice stays as sent and the retry carries the same key and consent', async () => {
    mockGuaranteePolicy = policy;
    mockVisit.create.mockRejectedValueOnce(httpError(503)).mockResolvedValueOnce({ id: 'v9' });
    const tree = await toReview();
    await tap(tree, 'guarantee-hold');
    await tap(tree, 'visit-review-send');
    expect(byId(tree, 'guarantee-none').props.disabled).toBe(true);
    expect(byId(tree, 'guarantee-hold').props.disabled).toBe(true);
    expect(texts(tree).join(' ')).toContain('Chưa chắc đã gửi được. Bấm gửi lại, hệ thống sẽ không tạo trùng yêu cầu.');
    expect(byId(tree, 'visit-review-send').props.disabled).toBe(false);
    await tap(tree, 'visit-review-send');
    const [first, second] = mockVisit.create.mock.calls.map((c) => c[0]);
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    expect(second.guaranteeConsent).toEqual({ policyVersion: 'BG1-50000' });
    expect(mockReplace).toHaveBeenCalledWith('CustomerVisit', { visitGroupId: 'v9' });
  });
  it('an answer that proves nothing was booked opens the choice again', async () => {
    mockGuaranteePolicy = policy;
    mockVisit.create.mockRejectedValueOnce(httpError(500)).mockRejectedValueOnce(httpError(400, 'VALIDATION_ERROR'));
    const tree = await toReview();
    await tap(tree, 'visit-review-send');
    expect(byId(tree, 'guarantee-hold').props.disabled).toBe(true);
    await tap(tree, 'visit-review-send');
    expect(byId(tree, 'guarantee-hold').props.disabled).toBe(false);
  });
  it('a 5xx without a guarantee on offer reads as before', async () => {
    mockVisit.create.mockRejectedValueOnce(httpError(503));
    const tree = await toReview();
    await tap(tree, 'visit-review-send');
    expect(texts(tree).join(' ')).toContain('Chưa gửi được lượt sửa');
    expect(texts(tree).join(' ')).not.toContain('Chưa chắc đã gửi được');
  });
  it('top-up and back: the wallet opens with the missing amount, the balance is read again and the same review is still there', async () => {
    mockGuaranteePolicy = { ...policy, availableBalanceVnd: 45000, shortfallVnd: 5000 };
    mockVisit.create.mockResolvedValue({ id: 'v9' });
    const off = jest.fn();
    mockAddListener.mockReturnValue(off);
    const tree = await toReview();
    await tap(tree, 'guarantee-hold');
    await tap(tree, 'guarantee-top-up');
    expect(mockNavigate).toHaveBeenCalledWith('CustomerWallet', { topUpAmount: 10000 });
    const [event, onFocus] = mockAddListener.mock.calls[0];
    expect(event).toBe('focus');
    mockGuaranteePolicy = { ...policy, availableBalanceVnd: 55000, shortfallVnd: 0 };
    await act(async () => { onFocus(); });
    expect(off).toHaveBeenCalledTimes(1);
    expect(tree.root.findAllByProps({ testID: 'visit-review' }).length).toBeGreaterThan(0);
    expect(texts(tree)).toEqual(expect.arrayContaining(['không lạnh', 'đóng tuyết']));
    expect(mockVisit.create).not.toHaveBeenCalled();
    expect(byId(tree, 'visit-review-send').props.disabled).toBe(false);
    await tap(tree, 'visit-review-send');
    expect(mockVisit.create).toHaveBeenCalledTimes(1);
    expect(mockVisit.create.mock.calls[0][0].guaranteeConsent).toEqual({ policyVersion: 'BG1-50000' });
  });
});

describe('FH-P02: the guarantee replaces the inspection fee', () => {
  const GUARANTEE = { offered: true, amountVnd: 50000, policyVersion: 'BG1-50000', availableBalanceVnd: 80000, shortfallVnd: 0, minTopUpVnd: 10000 };
  const press = (tree: ReactTestRenderer, id: string) => act(async () => { byId(tree, id).props.onPress(); });
  const feeBox = (tree: ReactTestRenderer) => tree.root.findAll((n) => n.props.testID === 'inspection-fee-accept' && typeof n.props.onPress === 'function')[0];
  afterEach(() => { mockGuaranteePolicy = null; mockFeePolicy.current = null; });
  async function toReview() {
    mockFeePolicy.current = { enabled: true, amountVnd: 50000, policyVersion: 'IF1-50000' }; mockFeePolicy.reads = 0;
    mockGuaranteePolicy = GUARANTEE;
    mockVisit.create.mockResolvedValue({ id: 'v9' });
    const tree = await mount();
    await addDevice(tree, 's1', 'không lạnh');
    await addDevice(tree, 's2', 'đóng tuyết');
    await press(tree, 'pick-session');
    await press(tree, 'visit-submit');
    return tree;
  }
  it('with it: nothing about the fee is asked or sent, and a double tap sends one visit', async () => {
    const tree = await toReview();
    expect(feeBox(tree)).toBeDefined();
    expect(byId(tree, 'visit-review-send').props.disabled).toBe(true);
    await press(tree, 'guarantee-hold');
    expect(feeBox(tree)).toBeUndefined();
    expect(byId(tree, 'visit-review-send').props.disabled).toBe(false);
    await act(async () => { const { onPress } = byId(tree, 'visit-review-send').props; onPress(); onPress(); });
    expect(mockVisit.create).toHaveBeenCalledTimes(1);
    expect(mockVisit.create.mock.calls[0][0].guaranteeConsent).toEqual({ policyVersion: 'BG1-50000' });
    expect(mockVisit.create.mock.calls[0][0].inspectionFeeConsent).toBeUndefined();
  });
  it('without it again: the fee is read again and agreed again, whatever was ticked before', async () => {
    const tree = await toReview();
    await act(async () => { feeBox(tree).props.onPress(); });
    expect(byId(tree, 'visit-review-send').props.disabled).toBe(false);
    await press(tree, 'guarantee-hold');
    mockFeePolicy.current = { enabled: true, amountVnd: 70000, policyVersion: 'IF1-70000' };
    await press(tree, 'guarantee-none');
    expect(mockFeePolicy.reads).toBe(2);
    expect(texts(tree).join(' ')).toMatch(/70\.000/);
    expect(byId(tree, 'visit-review-send').props.disabled).toBe(true);
    await act(async () => { feeBox(tree).props.onPress(); });
    await press(tree, 'visit-review-send');
    expect(mockVisit.create.mock.calls[0][0].inspectionFeeConsent).toEqual({ policyVersion: 'IF1-70000' });
    expect(mockVisit.create.mock.calls[0][0].guaranteeConsent).toBeUndefined();
  });
});

it('UAT 28/12: the description field says which device it belongs to, and follows the chip', async () => {
  const tree = await mount();
  await addDevice(tree, 's1', 'không lạnh');
  await addDevice(tree, 's2', 'đóng tuyết');
  const label = () => [tree.root.findByProps({ testID: 'visit-description-label' }).props.children].flat().join('');
  const field = () => tree.root.findByProps({ accessibilityLabel: 'Mô tả tình trạng' });
  expect(label()).toBe('Mô tả tình trạng máy 2 (Tủ lạnh)');
  expect(field().props.placeholder).toBe('Máy 2 đang gặp vấn đề gì?');
  await act(async () => { byId(tree, 'visit-chip-1').props.onPress(); });
  expect(label()).toBe('Mô tả tình trạng máy 1 (Điều hòa)');
  expect(field().props.accessibilityHint).toBe('Cho máy 1, Điều hòa');
});
