import React from 'react';
import { act, create } from 'react-test-renderer';
import { Text, TextInput, TouchableOpacity } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import OrderExceptionScreen from './OrderExceptionScreen';

const mockController = { canCancel: jest.fn(() => false), prepareCancellation: jest.fn(), submitConfirmation: jest.fn(), cancelConfirmation: jest.fn() };
const mockState: any = { phase: 'idle', result: 'unverified', confirmation: null, message: null };
const mockView = { access: 'current', summary: null };
let mockRole: string | undefined;
jest.mock('../aftercare/useOrderException', () => ({ useOrderException: () => ({ controller: mockController, state: mockState, view: mockView, role: mockRole, orderId: 'o-1' }) }));
const mockFeeNote = jest.fn(async (..._args: unknown[]): Promise<string | null> => null);
jest.mock('../../../api/inspection-fee.api', () => ({ cancelPreviewInspectionNote: (...args: unknown[]) => mockFeeNote(...args) }));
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

describe('L02 inspection fee line (customer only)', () => {
  const FEE = 'Hủy lịch không mất phí kiểm tra. Phí 50.000 ₫ chỉ áp dụng khi bạn từ chối báo giá sau khi kỹ thuật viên đã kiểm tra.';
  const mount = async () => {
    let renderer!: ReturnType<typeof create>;
    await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><OrderExceptionScreen /></SafeAreaProvider>); });
    return renderer;
  };
  beforeEach(() => { mockFeeNote.mockReset(); mockState.phase = 'idle'; mockState.result = 'unverified'; mockState.confirmation = null; });
  afterAll(() => { mockRole = undefined; });

  it('a customer sees the line when the preview carries the fee', async () => {
    mockRole = 'customer'; mockFeeNote.mockResolvedValueOnce(FEE);
    const renderer = await mount();
    expect(mockFeeNote).toHaveBeenCalledWith('order', 'o-1');
    expect(renderer.root.findByProps({ testID: 'cancel-inspection-fee-note' }).props.children).toBe(FEE);
    await act(async () => renderer.unmount());
  });

  it('no fee field (or a failed/slow preview) leaves the screen as before', async () => {
    mockRole = 'customer'; mockFeeNote.mockResolvedValueOnce(null);
    const renderer = await mount();
    expect(renderer.root.findAll(n => n.props.testID === 'cancel-inspection-fee-note')).toHaveLength(0);
    await act(async () => renderer.unmount());
  });

  it('the technician screen never reads the preview', async () => {
    mockRole = 'technician';
    const renderer = await mount();
    expect(mockFeeNote).not.toHaveBeenCalled();
    await act(async () => renderer.unmount());
  });
});
