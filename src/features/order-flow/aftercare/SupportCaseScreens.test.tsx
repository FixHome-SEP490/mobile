import React from 'react';
import { act, create } from 'react-test-renderer';
import { Text, TextInput } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SupportCaseCreateScreen, SupportCaseListScreen } from './SupportCaseScreens';

const mockNavigate = jest.fn(); const mockController = { loadList: jest.fn(), loadDetail: jest.fn(), prepare: jest.fn(), submitConfirmation: jest.fn(), cancelConfirmation: jest.fn(), allowedTypes: jest.fn(() => ['other']), verify: jest.fn() };
const mockState: any = { phase: 'idle', confirmation: null, message: null, knownActorOpenCount: 1, openCountSemantics: 'known-actor-created-lower-bound', list: { status: 'ready', data: [{ id: 'actual-case-id', caseType: 'quality', status: 'open' }] }, detail: { status: 'unloaded' } };
jest.mock('./useOrderSupport', () => ({ useOrderSupport: () => ({ controller: mockController, state: mockState, allowedTypes: ['other'] }) }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ goBack: jest.fn(), navigate: mockNavigate }) }));
jest.mock('./SupportChatButton', () => ({ __esModule: true, default: () => null }));

it('locks support case choices and draft fields while the prepared case awaits confirmation', async () => {
  mockState.phase = 'confirming'; mockState.confirmation = { operation: 'create' };
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><SupportCaseCreateScreen /></SafeAreaProvider>); });
  expect(renderer.root.findAllByType(TextInput).every(input => input.props.editable === false)).toBe(true);
  expect(renderer.root.findAllByProps({ accessibilityRole: 'radio' }).every(input => input.props.accessibilityState.disabled === true)).toBe(true);
  expect(renderer.root.findAllByProps({ accessibilityRole: 'checkbox' }).every(input => input.props.accessibilityState.disabled === true)).toBe(true);
  expect(renderer.root.findAllByType(Text).some(text => text.props.children === 'other')).toBe(false);
  expect(renderer.root.findAllByType(Text).some(text => String(text.props.children).includes('Nội dung khác'))).toBe(true);
  expect(renderer.root.findAllByType(Text).some(text => text.props.children === 'Sửa nội dung')).toBe(true);
  await act(async () => renderer.unmount());
});

it('opens the exact returned case ID', async () => {
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(<SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><SupportCaseListScreen /></SafeAreaProvider>); });
  const target = renderer.root.findAllByType(Text).find(text => String(text.props.children).includes('Chất lượng sửa chữa'));
  expect(target).toBeDefined();
  const button = renderer.root.findByProps({ testID: 'support-case-actual-case-id' });
  act(() => button.props.onPress());
  expect(mockNavigate).toHaveBeenCalledWith('SupportCaseDetail', { caseId: 'actual-case-id' });
  await act(async () => renderer.unmount());
});

it('asks for the list again once verify() lets go, so the list never stays "loading" forever', async () => {
  const saved = { list: mockState.list, phase: mockState.phase };
  mockState.list = { status: 'unloaded' }; mockState.phase = 'verifying';
  const tree = () => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><SupportCaseListScreen /></SafeAreaProvider>;
  let renderer!: ReturnType<typeof create>;
  await act(async () => { renderer = create(tree()); });
  mockController.loadList.mockClear();
  mockState.phase = 'idle';
  await act(async () => { renderer.update(tree()); });
  expect(mockController.loadList).toHaveBeenCalled();
  await act(async () => renderer.unmount());
  mockState.list = saved.list; mockState.phase = saved.phase;
});

describe('night 2: the create form never stays dead after a failed attempt', () => {
  const wrap = () => <SafeAreaProvider initialMetrics={{ frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } }}><SupportCaseCreateScreen /></SafeAreaProvider>;
  const primary = (r: ReturnType<typeof create>, label: string) => r.root.findAll(n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function')[0];
  async function fill(r: ReturnType<typeof create>) {
    act(() => r.root.findAllByProps({ accessibilityRole: 'radio' })[0].props.onPress());
    act(() => r.root.findAllByType(TextInput)[0].props.onChangeText('Thợ làm hỏng ống nước'));
  }
  beforeEach(() => { jest.clearAllMocks(); mockState.confirmation = null; mockState.message = null; });

  it.each(['failed-known', 'denied'])('after phase %s the "Kiểm tra yêu cầu" button checks again', async phase => {
    mockState.phase = phase; mockState.message = 'Chưa tải được dữ liệu để kiểm tra. Kiểm tra kết nối rồi thử lại.';
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(wrap()); });
    await fill(r);
    expect(primary(r, 'Kiểm tra yêu cầu').props.disabled).toBeFalsy();
    act(() => primary(r, 'Kiểm tra yêu cầu').props.onPress());
    expect(mockController.prepare).toHaveBeenCalledTimes(1);
    await act(async () => r.unmount());
  });

  it('while a send is unclear it offers "Kiểm tra lại" and never prepares a second send', async () => {
    mockState.phase = 'unknown';
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(wrap()); });
    act(() => primary(r, 'Kiểm tra lại').props.onPress());
    expect(mockController.verify).toHaveBeenCalledTimes(1);
    expect(mockController.prepare).not.toHaveBeenCalled();
    await act(async () => r.unmount());
  });

  it('still blocked while a check runs (unhappy: double tap)', async () => {
    mockState.phase = 'verifying';
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(wrap()); });
    expect(primary(r, 'Đang kiểm tra…').props.disabled).toBe(true);
    mockState.phase = 'idle';
    await act(async () => r.unmount());
  });
});
