import React from 'react';
import { act, create } from 'react-test-renderer';
import { Text, TextInput, TouchableOpacity } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import OrderExceptionScreen from './OrderExceptionScreen';

const mockController = { canCancel: jest.fn(() => false), prepareCancellation: jest.fn(), submitConfirmation: jest.fn(), cancelConfirmation: jest.fn() };
const mockState: any = { phase: 'idle', result: 'unverified', confirmation: null, message: null, stale: { count: 0, token: null } };
const mockView = { access: 'current', summary: null };
let mockRole: string | undefined;
let mockVersion: string | null = 'v1';
jest.mock('../aftercare/useOrderException', () => ({ useOrderException: () => ({ controller: mockController, state: mockState, view: mockView, role: mockRole, orderId: 'o-1', version: mockVersion }) }));
const mockFetch = jest.fn(async (..._args: unknown[]): Promise<unknown> => null);
jest.mock('../../../api/client', () => ({ __esModule: true, default: {} }));
jest.mock('../../../api/cancel-preview.api', () => ({ ...jest.requireActual('../../../api/cancel-preview.api'), fetchCancelPreview: (...args: unknown[]) => mockFetch(...args) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: jest.fn() }) }));

it('keeps cancellation disabled when the frozen controller denies it', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><OrderExceptionScreen /></SafeAreaProvider>); });
  const button = renderer.root.findAllByType(TouchableOpacity).find(node => node.findAllByType(Text).some(text => text.props.children === 'Kiểm tra điều kiện hủy'));
  expect(button?.props.disabled).toBe(true);
  expect(renderer.root.findAllByType(Text).some(text => String(text.props.children).includes('Chỉ có thể hủy'))).toBe(true);
  act(() => button?.props.onPress?.());
  expect(mockController.prepareCancellation).not.toHaveBeenCalled();
  await act(async () => renderer.unmount());
});

it('freezes the cancellation reason until the user explicitly edits the prepared request', async () => {
  mockState.phase = 'confirming'; mockState.confirmation = { reason: 'Giáº£i thÃ­ch báº£n Ä‘Ã£ xem' };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><OrderExceptionScreen /></SafeAreaProvider>); });
  expect(renderer.root.findByType(TextInput).props.editable).toBe(false);
  expect(renderer.root.findAllByType(Text).some(text => text.props.children === 'Sửa nội dung')).toBe(true);
  await act(async () => renderer.unmount());
});

it('after the server confirmed the cancellation it only says so and leads back to the cancelled order (M-29)', async () => {
  mockState.phase = 'resolved'; mockState.result = 'cancelled'; mockState.confirmation = null;
  mockController.canCancel.mockReturnValue(false);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><OrderExceptionScreen /></SafeAreaProvider>); });
  const texts = renderer.root.findAllByType(Text).map(text => String(text.props.children));
  expect(texts.some(text => text.includes('Đã hủy đơn'))).toBe(true);
  expect(texts.some(text => text.includes('Chỉ có thể hủy'))).toBe(false);
  expect(renderer.root.findAllByType(TextInput)).toHaveLength(0);
  const back = renderer.root.findAllByType(TouchableOpacity).find(node => node.findAllByType(Text).some(text => text.props.children === 'Xem đơn đã hủy'));
  expect(back?.props.disabled).toBeFalsy();
  await act(async () => renderer.unmount());
});

describe('L02 cancel preview', () => {
  const TOKEN = 'a'.repeat(64);
  const preview = (over: object = {}) => ({
    scope: 'order', allowed: true, blockedReason: null, technicianHolds: true, orders: [], waivers: [], previewToken: TOKEN,
    penalty: { penaltyKnown: true, applies: true, rule: 'CUSTOMER_CANCEL_HELD_ORDER', pointsBefore: 90, delta: -10, pointsAfter: 80, consequence: null }, ...over,
  });
  const ui = () => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><OrderExceptionScreen /></SafeAreaProvider>;
  const mount = async () => { let r!: ReturnType<typeof create>; await act(async () => { r = create(ui()); }); return r; };
  const texts = (r: ReturnType<typeof create>) => r.root.findAllByType(Text).map(t => [t.props.children].flat().join(''));
  const button = (r: ReturnType<typeof create>, label: string) => r.root.findAllByType(TouchableOpacity).find(n => n.findAllByType(Text).some(t => t.props.children === label));
  beforeEach(() => {
    mockFetch.mockReset(); mockController.submitConfirmation.mockReset(); mockController.prepareCancellation.mockReset();
    mockController.canCancel.mockReturnValue(true); mockRole = 'customer'; mockVersion = 'v1';
    Object.assign(mockState, { phase: 'idle', result: 'unverified', confirmation: null, stale: { count: 0, token: null } });
  });

  it.each(['customer', 'technician'])('the %s sees the cost and confirms it with its token', async (role) => {
    mockRole = role; mockFetch.mockResolvedValue(preview());
    Object.assign(mockState, { phase: 'confirming', confirmation: { reason: 'Bận' } });
    const r = await mount();
    expect(mockFetch).toHaveBeenCalledWith('order', 'o-1');
    expect(texts(r)).toContain('Trừ 10 điểm uy tín: 90 → 80.');
    act(() => button(r, 'Xác nhận hủy đơn')!.props.onPress());
    expect(mockController.submitConfirmation).toHaveBeenCalledWith(TOKEN);
    await act(async () => r.unmount());
  });

  it('a failed preview leaves the cancel as it was, without a token', async () => {
    mockFetch.mockResolvedValue(null);
    Object.assign(mockState, { phase: 'confirming', confirmation: { reason: 'Bận' } });
    const r = await mount();
    expect(texts(r)).toContain('Hủy đơn có thể bị trừ điểm uy tín của bạn.');
    act(() => button(r, 'Xác nhận hủy đơn')!.props.onPress());
    expect(mockController.submitConfirmation).toHaveBeenCalledWith(undefined);
    await act(async () => r.unmount());
  });

  it('a refusal of the server disables the button and says why', async () => {
    mockRole = 'technician'; mockFetch.mockResolvedValue(preview({ allowed: false, blockedReason: 'TECHNICIAN_ARRIVED' }));
    const r = await mount();
    act(() => r.root.findByType(TextInput).props.onChangeText('Bận việc'));
    expect(texts(r)).toContain('Bạn đã đến nơi nên không rút khỏi đơn được.');
    expect(button(r, 'Kiểm tra điều kiện hủy')!.props.disabled).toBe(true);
    await act(async () => r.unmount());
  });

  it('reads again when the order changes, not while it is only being refreshed', async () => {
    mockFetch.mockResolvedValue(preview());
    const r = await mount();
    mockVersion = null; await act(async () => r.update(ui()));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    mockVersion = 'v2'; await act(async () => r.update(ui()));
    expect(mockFetch).toHaveBeenCalledTimes(2);
    await act(async () => r.unmount());
  });

  it('after a stale confirm reads again and says so; nothing can be sent until that read works', async () => {
    mockFetch.mockResolvedValueOnce(preview());
    const r = await mount();
    mockFetch.mockResolvedValueOnce(null);
    mockState.stale = { count: 1, token: TOKEN }; await act(async () => r.update(ui()));
    expect(texts(r).some(t => t.includes('chưa tải lại được'))).toBe(true);
    expect(button(r, 'Kiểm tra điều kiện hủy')).toBeUndefined();
    mockFetch.mockResolvedValueOnce(preview({ previewToken: 'b'.repeat(64) }));
    await act(async () => { button(r, 'Tải lại thông tin hủy')!.props.onPress(); });
    expect(texts(r)).toContain('Thông tin vừa thay đổi, vui lòng xem lại và xác nhận lần nữa.');
    expect(button(r, 'Kiểm tra điều kiện hủy')).toBeDefined();
    await act(async () => r.unmount());
  });
});

it('says why the cancel check stays off for a blank or emoji-only reason (bug 380)', async () => {
  mockState.phase = 'idle'; mockState.result = 'unverified'; mockState.confirmation = null;
  mockController.canCancel.mockReturnValue(true); mockRole = 'customer'; mockFetch.mockResolvedValue(null);
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><OrderExceptionScreen /></SafeAreaProvider>); });
  const texts = () => renderer.root.findAllByType(Text).map(text => String(text.props.children));
  const button = () => renderer.root.findAllByType(TouchableOpacity).find(node => node.findAllByType(Text).some(text => text.props.children === 'Kiểm tra điều kiện hủy'));
  await act(async () => renderer.root.findByType(TextInput).props.onChangeText('   '));
  expect(texts()).toContain('Nhập lý do hủy để kiểm tra điều kiện hủy.');
  act(() => button()?.props.onPress?.());
  expect(mockController.prepareCancellation).not.toHaveBeenCalled();
  await act(async () => renderer.root.findByType(TextInput).props.onChangeText('😀😀😀'));
  expect(texts().some(text => text.startsWith('Lý do hủy cần có chữ hoặc số'))).toBe(true);
  act(() => button()?.props.onPress?.());
  expect(mockController.prepareCancellation).not.toHaveBeenCalled();
  await act(async () => renderer.root.findByType(TextInput).props.onChangeText('Đổi lịch khác'));
  expect(texts().some(text => text.includes('Lý do hủy cần') || text.startsWith('Nhập lý do hủy'))).toBe(false);
  await act(async () => renderer.unmount());
});
