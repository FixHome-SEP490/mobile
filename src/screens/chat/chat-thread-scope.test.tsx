// A late answer belongs to the conversation it was asked for, never to the one on screen now (TH-01).
import React from 'react';
import { Alert, Text, TextInput, TouchableOpacity } from 'react-native';
import { act, create } from 'react-test-renderer';
import ChatThreadScreen from './ChatThreadScreen';
import { messagingApi } from '../../api/messaging.api';
import { pickChatAttachment, sendChatAttachment } from './chat-attachment';
import { chatSocketService, type ChatSocketHandlers } from '../../services/chat-socket.service';

let mockParams = { conversationId: 'A', counterpartName: 'Thợ A' };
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
  chatSocketService: { connect: jest.fn(), subscribe: jest.fn(), joinConversation: jest.fn(), forgetConversation: jest.fn(), sendTyping: jest.fn() },
}));
jest.mock('./chat-attachment', () => ({
  ...jest.requireActual('./chat-attachment'), pickChatAttachment: jest.fn(), sendChatAttachment: jest.fn(),
}));

const api = messagingApi as unknown as Record<'getConversation' | 'listMessages' | 'markRead' | 'sendMessage', jest.Mock>;
const socket = chatSocketService as unknown as Record<'connect' | 'subscribe' | 'joinConversation', jest.Mock>;
const pick = pickChatAttachment as unknown as jest.Mock;
const upload = sendChatAttachment as unknown as jest.Mock;
type Row = { id: string; conversationId: string; content: string; editedAt: string | null; isDeleted: boolean; clientMessageId: string | null; senderId: string; createdAt: string };

const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
function deferred<T = unknown>() {
  let resolve!: (value: T) => void; let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const message = (conversationId: string, id: string, content: string, over: Partial<Row> = {}): Row => ({
  id, conversationId, senderId: 'peer', content, createdAt: '2027-01-01T01:00:00.000Z', editedAt: null, isDeleted: false, clientMessageId: null, ...over,
});
const conversation = (id: string, over: Record<string, unknown> = {}) => ({
  id, bookingId: 'b', serviceOrderId: 'o', status: 'active', serviceName: `Dịch vụ ${id}`, orderCode: `FH-${id}`,
  counterpart: { id: `peer-${id}`, fullName: `Thợ ${id}`, avatarUrl: null, role: 'technician' },
  lastMessageAt: null, lastMessagePreview: null, unreadCount: 0, canSend: true, ...over,
});

let tree: ReturnType<typeof create>;
let handlers: ChatSocketHandlers;
let alert: jest.SpyInstance;
const texts = () => tree.root.findAllByType(Text).map((n) => [n.props.children].flat().filter((c) => typeof c === 'string').join('')).join('\n');
const input = () => tree.root.findByType(TextInput);
const type = (text: string) => act(async () => { input().props.onChangeText(text); });
const button = (label: string) => tree.root.findAllByType(TouchableOpacity).find((t) => t.props.accessibilityLabel === label)!;
const send = () => act(async () => { button('Gửi tin nhắn').props.onPress(); });
const open = async () => { await act(async () => { tree = create(<ChatThreadScreen />); }); await flush(); };
const go = async (id: string) => {
  mockParams = { conversationId: id, counterpartName: `Thợ ${id}` };
  await act(async () => { tree.update(<ChatThreadScreen />); });
  await flush();
};

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { conversationId: 'A', counterpartName: 'Thợ A' };
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  api.markRead.mockResolvedValue(undefined);
  api.getConversation.mockReset().mockImplementation(async (id: string) => conversation(id));
  api.listMessages.mockReset().mockImplementation(async (id: string) => ({ data: [message(id, `m-${id}`, `Tin của ${id}`)], nextBefore: null }));
  api.sendMessage.mockReset();
  socket.connect.mockReset().mockResolvedValue(undefined);
  socket.subscribe.mockReset().mockImplementation((next: ChatSocketHandlers) => { handlers = next; return () => undefined; });
  pick.mockReset(); upload.mockReset();
});
afterEach(() => { act(() => tree.unmount()); });

describe('moving to another conversation', () => {
  it('a text of A that fails later neither enters B nor its box, and B can still send', async () => {
    await open();
    const late = deferred(); api.sendMessage.mockReturnValueOnce(late.promise);
    await type('Tin gửi A'); await send();
    await go('B');
    await type('Nháp của B');
    expect(button('Gửi tin nhắn').props.disabled).toBeFalsy();
    await act(async () => { late.reject(new Error('offline')); }); await flush();
    expect(input().props.value).toBe('Nháp của B');
    expect(texts()).not.toContain('Tin gửi A');
    // The failure is still told, naming the conversation it belongs to.
    expect(alert).toHaveBeenCalledWith('Không gửi được tin nhắn', expect.stringContaining('Thợ A'));
    api.sendMessage.mockResolvedValueOnce(message('B', 'b-saved', 'Nháp của B'));
    await send(); await flush();
    expect(api.sendMessage.mock.calls.filter(([id]) => id === 'B')).toHaveLength(1);
  });

  it('a text of A that is saved later does not show in B, and does not unlock a send of B', async () => {
    await open();
    const a = deferred(); const b = deferred();
    api.sendMessage.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
    await type('Tin gửi A'); await send();
    await go('B');
    await type('Tin gửi B'); await send();
    await act(async () => { a.resolve(message('A', 'a-saved', 'Tin gửi A')); }); await flush();
    expect(texts()).not.toContain('Tin gửi A');
    await type('Tin gửi B'); await send();
    expect(api.sendMessage.mock.calls.filter(([id]) => id === 'B')).toHaveLength(1);
    await act(async () => { b.resolve(message('B', 'b-saved', 'Tin gửi B')); });
  });

  it('A, B, then A again: the answers of the first visit are dropped', async () => {
    const older = deferred(); const reconnect = deferred(); const meta = deferred();
    api.listMessages.mockResolvedValueOnce({ data: [message('A', 'm-A', 'Tin của A')], nextBefore: 'cursor' });
    await open();
    const first = handlers;
    api.listMessages.mockReturnValueOnce(older.promise).mockReturnValueOnce(reconnect.promise);
    api.getConversation.mockReturnValueOnce(meta.promise);
    await act(async () => { tree.root.findAll((n) => typeof n.props.onEndReached === 'function')[0].props.onEndReached(); });
    await act(async () => { first.onReconnected?.(); });
    await go('B'); await go('A');
    await act(async () => {
      older.resolve({ data: [message('A', 'old', 'Trang cũ lần đầu')], nextBefore: 'cursor-cũ' });
      reconnect.resolve({ data: [message('A', 're', 'Kết nối lại lần đầu')], nextBefore: null });
      meta.resolve(conversation('A', { canSend: false, closedReason: 'order_completed' }));
    });
    await flush();
    expect(texts()).not.toContain('lần đầu');
    expect(button('Gửi tin nhắn')).toBeTruthy();
  });

  it('a photo picked for A after moving to B is not sent, and the menu of A does nothing in B', async () => {
    await open();
    const picked = deferred(); pick.mockReturnValueOnce(picked.promise);
    await act(async () => { tree.root.findAllByProps({ testID: 'chat-attach' })[0].props.onPress(); });
    const library = alert.mock.calls[0][2].find((b: { text: string }) => b.text === 'Thư viện');
    await act(async () => { library.onPress(); });
    await go('B');
    await act(async () => { picked.resolve({ picked: { kind: 'image', uri: 'file:///a.jpg', name: 'a.jpg', type: 'image/jpeg', sizeBytes: 1, durationMs: null, width: null } }); });
    await flush();
    expect(upload).not.toHaveBeenCalled();
    await act(async () => { library.onPress(); });
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it('an upload of A is stopped on leaving and its progress never reaches B', async () => {
    await open();
    pick.mockResolvedValueOnce({ picked: { kind: 'image', uri: 'file:///a.jpg', name: 'a.jpg', type: 'image/jpeg', sizeBytes: 1, durationMs: null, width: null } });
    const sent = deferred(); upload.mockReturnValueOnce(sent.promise);
    await type('Chú thích A');
    await act(async () => { tree.root.findAllByProps({ testID: 'chat-attach' })[0].props.onPress(); });
    await act(async () => { alert.mock.calls[0][2][0].onPress(); }); await flush();
    const options = upload.mock.calls[0][2];
    await go('B');
    expect(options.signal.aborted).toBe(true);
    await act(async () => { options.onProgress(0.5); sent.resolve(message('A', 'a-photo', 'Chú thích A')); }); await flush();
    expect(texts()).not.toContain('Chú thích A');
  });

  it('does not join a conversation already left when the socket connects late', async () => {
    const connected = deferred(); socket.connect.mockReturnValueOnce(connected.promise);
    await open(); await go('B');
    await act(async () => { connected.resolve(undefined); }); await flush();
    expect(socket.joinConversation.mock.calls.map(([id]) => id)).toEqual(['B']);
  });
});

describe('a slow read against newer live events', () => {
  it('the first page keeps what arrived, was edited or deleted while it was loading', async () => {
    const page = deferred(); api.listMessages.mockReturnValueOnce(page.promise);
    await open();
    await act(async () => {
      handlers.onMessageNew?.(message('A', 'live', 'Tin vừa tới') as never);
      handlers.onMessageUpdated?.(message('A', 'm1', 'Đã sửa', { editedAt: '2027-01-01T02:00:00.000Z' }) as never);
      handlers.onMessageDeleted?.(message('A', 'm2', '', { isDeleted: true }) as never);
    });
    await act(async () => { page.resolve({ data: [message('A', 'm1', 'Bản gốc'), message('A', 'm2', 'Tin sắp xoá')], nextBefore: null }); });
    await flush();
    expect(texts()).toContain('Tin vừa tới');
    expect(texts()).toContain('Đã sửa');
    expect(texts()).not.toContain('Bản gốc');
    expect(texts()).not.toContain('Tin sắp xoá');
  });

  it('a reconnect read does not bring back an older version', async () => {
    api.listMessages.mockResolvedValueOnce({ data: [message('A', 'm1', 'Bản gốc')], nextBefore: null });
    await open();
    const page = deferred(); api.listMessages.mockReturnValueOnce(page.promise);
    await act(async () => { handlers.onReconnected?.(); });
    await act(async () => { handlers.onMessageUpdated?.(message('A', 'm1', 'Đã sửa', { editedAt: '2027-01-01T02:00:00.000Z' }) as never); });
    await act(async () => { page.resolve({ data: [message('A', 'm1', 'Bản gốc'), message('A', 'missed', 'Tin lỡ')], nextBefore: null }); });
    await flush();
    expect(texts()).toContain('Đã sửa');
    expect(texts()).not.toContain('Bản gốc');
    expect(texts()).toContain('Tin lỡ');
  });

  it('closes and reopens the box when the server says the conversation changed; an older answer never reopens it', async () => {
    await open();
    const slow = deferred();
    api.getConversation.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(conversation('A', { canSend: false, closedReason: 'order_completed' }));
    await act(async () => { handlers.onConversationUpdated?.({ conversationId: 'A' }); handlers.onConversationUpdated?.({ conversationId: 'A' }); });
    await flush();
    expect(button('Gửi tin nhắn')).toBeUndefined();
    await act(async () => { slow.resolve(conversation('A')); }); await flush();
    expect(button('Gửi tin nhắn')).toBeUndefined();
    // A warranty claim opened: only the server's fresh answer opens it again.
    await act(async () => { handlers.onConversationUpdated?.({ conversationId: 'A' }); }); await flush();
    expect(button('Gửi tin nhắn')).toBeTruthy();
    const calls = api.getConversation.mock.calls.length;
    await act(async () => { handlers.onConversationUpdated?.({ conversationId: 'B' }); });
    expect(api.getConversation).toHaveBeenCalledTimes(calls);
  });
});
