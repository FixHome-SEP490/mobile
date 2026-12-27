// 27/12: a push for another chat opens that chat clean, a double tap sends once, a reconnect reloads the list.
import React from 'react';
import { Alert, Text, TextInput, TouchableOpacity } from 'react-native';
import { act, create } from 'react-test-renderer';
import ChatThreadScreen from './ChatThreadScreen';
import { messagingApi } from '../../api/messaging.api';

let mockParams: { conversationId: string; counterpartName: string } = { conversationId: 'conv-1', counterpartName: 'Thợ A' };
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn(), impactAsync: jest.fn(), ImpactFeedbackStyle: { Medium: 'medium' } }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('./ChatAttachmentView', () => ({ __esModule: true, default: () => null }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: jest.fn(), goBack: jest.fn() }),
  useRoute: () => ({ params: mockParams }),
}));
jest.mock('react-native-safe-area-context', () => {
  const R = jest.requireActual<typeof import('react')>('react');
  const Passthrough = ({ children }: { children?: React.ReactNode }) => R.createElement(R.Fragment, null, children);
  return { SafeAreaProvider: Passthrough, SafeAreaView: Passthrough, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('../../api/messaging.api', () => ({
  ...jest.requireActual('../../api/messaging.api'),
  messagingApi: { getConversation: jest.fn(), listMessages: jest.fn(), sendMessage: jest.fn(), markRead: jest.fn(), editMessage: jest.fn() },
}));
jest.mock('../../services/chat-socket.service', () => ({
  chatSocketService: { connect: jest.fn(async () => undefined), subscribe: jest.fn(() => () => undefined), joinConversation: jest.fn(), forgetConversation: jest.fn(), sendTyping: jest.fn() },
}));

const api = messagingApi as unknown as Record<'getConversation' | 'listMessages' | 'markRead' | 'sendMessage', jest.Mock>;
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const texts = (r: ReturnType<typeof create>) => r.root.findAllByType(Text).map((n) => [n.props.children].flat().filter((c) => typeof c === 'string').join('')).join('\n');
const conversation = (id: string, name: string) => ({
  id, bookingId: 'b1', serviceOrderId: 'o1', status: 'active', serviceName: 'Sửa máy lạnh', orderCode: 'FH-1',
  counterpart: { id: `peer-${id}`, fullName: name, avatarUrl: null, role: 'technician' },
  lastMessageAt: null, lastMessagePreview: null, unreadCount: 0, canSend: true,
});
const message = (conversationId: string, id: string, content: string) => ({ id, conversationId, senderId: 'peer', content, createdAt: new Date().toISOString(), editedAt: null, isDeleted: false });

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { conversationId: 'conv-1', counterpartName: 'Thợ A' };
  api.markRead.mockResolvedValue(undefined);
  api.getConversation.mockImplementation(async (id: string) => conversation(id, id === 'conv-1' ? 'Thợ A' : 'Thợ B'));
  api.listMessages.mockImplementation(async (id: string) => ({ data: [message(id, `m-${id}`, id === 'conv-1' ? 'Tin của A' : 'Tin của B')], nextBefore: null }));
});

it('a double tap on send sends the text once', async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<ChatThreadScreen />); });
  await flush();
  let release!: (value: unknown) => void;
  api.sendMessage.mockImplementation((_c: string, content: string, clientMessageId: string) => new Promise((resolve) => { release = () => resolve({ ...message('conv-1', 'saved', content), clientMessageId }); }));
  await act(async () => { r.root.findByType(TextInput).props.onChangeText('Anh tới chưa?'); });
  const send = () => r.root.findAllByType(TouchableOpacity).find((t) => t.props.accessibilityLabel === 'Gửi tin nhắn')!.props.onPress();
  await act(async () => { send(); send(); });
  expect(api.sendMessage).toHaveBeenCalledTimes(1);
  await act(async () => { release(undefined); });
  await flush();
  // The lock opens again once the first send settled.
  await act(async () => { r.root.findByType(TextInput).props.onChangeText('Tin thứ hai'); });
  api.sendMessage.mockResolvedValueOnce(message('conv-1', 'saved-2', 'Tin thứ hai'));
  await act(async () => { send(); });
  expect(api.sendMessage).toHaveBeenCalledTimes(2);
});

it('a failed send unlocks the button and keeps the text', async () => {
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<ChatThreadScreen />); });
  await flush();
  api.sendMessage.mockRejectedValueOnce(Object.assign(new Error('Network Error'), { isAxiosError: true, request: {} }));
  await act(async () => { r.root.findByType(TextInput).props.onChangeText('Alo'); });
  const send = () => r.root.findAllByType(TouchableOpacity).find((t) => t.props.accessibilityLabel === 'Gửi tin nhắn')!.props.onPress();
  await act(async () => { send(); });
  await flush();
  expect(r.root.findByType(TextInput).props.value).toBe('Alo');
  api.sendMessage.mockResolvedValueOnce(message('conv-1', 'ok', 'Alo'));
  await act(async () => { send(); });
  expect(api.sendMessage).toHaveBeenCalledTimes(2);
});

it('the same screen moved to another conversation drops the previous thread', async () => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<ChatThreadScreen />); });
  await flush();
  await act(async () => { r.root.findByType(TextInput).props.onChangeText('Nháp cho A'); });
  expect(texts(r)).toContain('Tin của A');

  let releaseB!: () => void;
  api.listMessages.mockImplementationOnce((id: string) => new Promise((resolve) => { releaseB = () => resolve({ data: [message(id, 'm-b', 'Tin của B')], nextBefore: null }); }));
  mockParams = { conversationId: 'conv-2', counterpartName: 'Thợ B' };
  await act(async () => { r.update(<ChatThreadScreen />); });
  await flush();
  // While B loads, nothing of A is shown.
  expect(texts(r)).not.toContain('Tin của A');
  await act(async () => { releaseB(); });
  await flush();
  expect(texts(r)).toContain('Tin của B');
  expect(texts(r)).not.toContain('Tin của A');
  // A's draft does not travel to B.
  expect(r.root.findByType(TextInput).props.value).toBe('');
});

describe('night 2: send failures', () => {
  const sendBtn = (r: ReturnType<typeof create>) => r.root.findAllByType(TouchableOpacity).find((t) => t.props.accessibilityLabel === 'Gửi tin nhắn')!;
  it('a refused text shows the server reason, not a connection hint', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(<ChatThreadScreen />); });
    await flush();
    api.sendMessage.mockRejectedValueOnce({ response: { status: 400, data: { message: 'Tin nhắn tối đa 2000 ký tự.' } } });
    await act(async () => { r.root.findByType(TextInput).props.onChangeText('Alo'); });
    await act(async () => { sendBtn(r).props.onPress(); });
    await flush();
    expect(alert).toHaveBeenCalledWith('Không gửi được tin nhắn', 'Tin nhắn tối đa 2000 ký tự.');
    expect(r.root.findByType(TextInput).props.value).toBe('Alo');
  });

  it('text typed while the failed send was in flight is kept next to the unsent text', async () => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(<ChatThreadScreen />); });
    await flush();
    let fail!: () => void;
    api.sendMessage.mockImplementationOnce(() => new Promise((_res, rej) => { fail = () => rej(Object.assign(new Error('timeout'), { isAxiosError: true, request: {} })); }));
    await act(async () => { r.root.findByType(TextInput).props.onChangeText('Tin một'); });
    await act(async () => { sendBtn(r).props.onPress(); });
    await act(async () => { r.root.findByType(TextInput).props.onChangeText('Tin hai'); });
    await act(async () => { fail(); });
    await flush();
    expect(r.root.findByType(TextInput).props.value).toBe('Tin một\nTin hai');
  });
});

describe('night 3: older history', () => {
  const list = (r: ReturnType<typeof create>) => r.root.findAll((n) => typeof n.props.onEndReached === 'function')[0];
  it('loads the older page once even when the end is reached twice, without repeating a message', async () => {
    api.listMessages.mockResolvedValueOnce({ data: [message('conv-1', 'm2', 'Tin mới')], nextBefore: 'cursor-1' });
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(<ChatThreadScreen />); });
    await flush();
    api.listMessages.mockResolvedValueOnce({ data: [message('conv-1', 'm1', 'Tin cũ'), message('conv-1', 'm2', 'Tin mới')], nextBefore: null });
    await act(async () => { list(r).props.onEndReached(); list(r).props.onEndReached(); });
    await flush();
    expect(api.listMessages).toHaveBeenCalledTimes(2);
    expect(api.listMessages).toHaveBeenLastCalledWith('conv-1', { limit: 30, before: 'cursor-1' });
    const shown = texts(r);
    expect(shown).toContain('Tin cũ');
    expect(shown.split('Tin mới').length - 1).toBe(1);
  });

  it('an older page that fails says so and loads on retry', async () => {
    api.listMessages.mockResolvedValueOnce({ data: [message('conv-1', 'm2', 'Tin mới')], nextBefore: 'cursor-1' });
    let r!: ReturnType<typeof create>;
    await act(async () => { r = create(<ChatThreadScreen />); });
    await flush();
    api.listMessages.mockRejectedValueOnce(Object.assign(new Error('timeout'), { code: 'ECONNABORTED' }));
    await act(async () => { list(r).props.onEndReached(); });
    await flush();
    expect(texts(r)).toContain('Chưa tải được tin nhắn cũ hơn. Chạm để thử lại.');
    api.listMessages.mockResolvedValueOnce({ data: [message('conv-1', 'm1', 'Tin cũ')], nextBefore: null });
    await act(async () => { r.root.findAll((n) => n.props.testID === 'chat-older-retry' && typeof n.props.onPress === 'function')[0].props.onPress(); });
    await flush();
    expect(texts(r)).toContain('Tin cũ');
    expect(texts(r)).not.toContain('Chưa tải được tin nhắn cũ hơn');
  });
});
