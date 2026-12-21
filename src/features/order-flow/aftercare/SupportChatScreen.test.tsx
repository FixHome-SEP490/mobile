import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppState, Text } from 'react-native';
import SupportChatScreen, { failedSendNote, mergeSupportMessages } from './SupportChatScreen';
import { supportChatApi, type SupportChatMessage } from '../../../api/support-chat.api';
import type { ChatSocketHandlers } from '../../../services/chat-socket.service';

const mockHandlers: ChatSocketHandlers[] = [];
jest.mock('../../../services/chat-socket.service', () => ({
  chatSocketService: {
    connect: jest.fn(async () => undefined),
    subscribe: jest.fn((h: ChatSocketHandlers) => { mockHandlers.push(h); return () => undefined; }),
  },
}));
jest.mock('../../../api/support-chat.api', () => ({
  ...jest.requireActual('../../../api/support-chat.api'),
  supportChatApi: { getChannel: jest.fn(), listMessages: jest.fn(), send: jest.fn(), markRead: jest.fn(async () => undefined) },
  newSupportChatClientId: jest.fn(() => 'client-1'),
}));
let mockFocused = true;
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn() }),
  useRoute: () => ({ params: { caseId: 'case-1' } }),
  useIsFocused: () => mockFocused,
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: (p: { children: React.ReactNode }) => p.children }));
jest.mock('../../../components/BackButton', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));

const chat = supportChatApi as unknown as Record<'getChannel' | 'listMessages' | 'send' | 'markRead', jest.Mock>;
const msg = (over: Partial<SupportChatMessage>): SupportChatMessage => ({
  id: 'm1', caseId: 'case-1', channel: 'customer', senderRole: 'manager', senderId: null, senderName: 'FixHome', mine: false,
  content: 'Chào bạn', clientMessageId: null, createdAt: '2026-12-18T02:00:00.000Z', ...over,
});
const channel = (over: Record<string, unknown> = {}) => ({
  caseId: 'case-1', channel: 'customer', canSend: true, readOnlyReason: null, counterpart: null, unreadCount: 1,
  lastMessage: null, lastReadAt: null, counterpartLastReadAt: null, ...over,
});

async function render() {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportChatScreen />); });
  await act(async () => { await Promise.resolve(); });
  return r;
}
const texts = (r: ReactTestRenderer) => r.root.findAllByType(Text).map(t => [].concat(t.props.children).join('')).join(' | ');

beforeEach(() => {
  // Thiết bị thật khởi động với trạng thái 'active'; jest để null, nên đặt như các test hook khác.
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  jest.clearAllMocks();
  mockHandlers.length = 0;
  mockFocused = true;
  chat.getChannel.mockResolvedValue(channel());
  chat.listMessages.mockResolvedValue({ data: [msg({})], nextBefore: null });
});

it('shows FixHome messages and marks the thread read while focused', async () => {
  const r = await render();
  expect(texts(r)).toContain('FixHome');
  expect(texts(r)).toContain('Chào bạn');
  expect(chat.markRead).toHaveBeenCalledWith('case-1');
});

it('does not mark read when the screen is not focused', async () => {
  mockFocused = false;
  await render();
  expect(chat.markRead).not.toHaveBeenCalled();
});

it('retries a failed send with the same clientMessageId and shows Retry-After', async () => {
  chat.send.mockRejectedValueOnce({ response: { status: 429, headers: { 'retry-after': '9' } } });
  chat.send.mockResolvedValueOnce({ message: msg({ id: 'm2', senderRole: 'customer', mine: true, content: 'Cảm ơn', clientMessageId: 'client-1', createdAt: '2026-12-18T03:00:00.000Z' }), duplicate: false });
  const r = await render();
  await act(async () => { r.root.findByProps({ testID: 'support-chat-input' }).props.onChangeText('Cảm ơn'); });
  await act(async () => { r.root.findByProps({ testID: 'support-chat-send' }).props.onPress(); });
  expect(texts(r)).toContain('Thử lại sau 9 giây');
  await act(async () => { r.root.findByProps({ testID: 'support-chat-retry-client-1' }).props.onPress(); });
  expect(chat.send).toHaveBeenNthCalledWith(1, 'case-1', { content: 'Cảm ơn', clientMessageId: 'client-1' });
  expect(chat.send).toHaveBeenNthCalledWith(2, 'case-1', { content: 'Cảm ơn', clientMessageId: 'client-1' });
  expect(r.root.findAllByProps({ testID: 'support-chat-retry-client-1' })).toHaveLength(0);
});

it('is read-only when the case is closed', async () => {
  chat.getChannel.mockResolvedValue(channel({ canSend: false, readOnlyReason: 'case_closed' }));
  const r = await render();
  expect(r.root.findAllByProps({ testID: 'support-chat-input' })).toHaveLength(0);
  expect(r.root.findByProps({ testID: 'support-chat-closed' })).toBeTruthy();
  expect(texts(r)).toContain('Yêu cầu đã đóng. Bạn vẫn xem được tin nhắn cũ.');
});

it('does not say the case is closed when the technician was replaced (V3 B03)', async () => {
  chat.getChannel.mockResolvedValue(channel({ canSend: false, readOnlyReason: 'technician_replaced' }));
  const r = await render();
  expect(r.root.findAllByProps({ testID: 'support-chat-input' })).toHaveLength(0);
  const shown = texts(r);
  expect(shown).not.toContain('Yêu cầu đã đóng');
  expect(shown).toContain('chuyển sang kỹ thuật viên khác');
});

it('merges a pushed message once and ignores other cases', async () => {
  const r = await render();
  const handler = mockHandlers.find(h => h.onSupportChatMessage)!;
  await act(async () => {
    handler.onSupportChatMessage!({ caseId: 'case-1', channel: 'customer', message: msg({ id: 'm3', content: 'Tin mới', createdAt: '2026-12-18T04:00:00.000Z' }) });
    handler.onSupportChatMessage!({ caseId: 'case-1', channel: 'customer', message: msg({ id: 'm3', content: 'Tin mới', createdAt: '2026-12-18T04:00:00.000Z' }) });
    handler.onSupportChatMessage!({ caseId: 'other', channel: 'customer', message: msg({ id: 'm4', content: 'Không phải ca này' }) });
  });
  expect(texts(r).split('Tin mới').length - 1).toBe(1);
  expect(texts(r)).not.toContain('Không phải ca này');
});

it('shows "FixHome đã xem" once FixHome has read the last own message', async () => {
  chat.listMessages.mockResolvedValue({ data: [msg({ id: 'm5', senderRole: 'customer', mine: true, senderName: null })], nextBefore: null });
  const r = await render();
  const handler = mockHandlers.find(h => h.onSupportChatRead)!;
  await act(async () => { handler.onSupportChatRead!({ caseId: 'case-1', channel: 'customer', side: 'manager', lastReadAt: '2026-12-18T05:00:00.000Z' }); });
  expect(r.root.findByProps({ testID: 'support-chat-seen' })).toBeTruthy();
});

it('keeps messages newest first without duplicates and words the failure notes', () => {
  const merged = mergeSupportMessages([msg({ id: 'a', createdAt: '2026-12-18T01:00:00.000Z' })], [msg({ id: 'b', createdAt: '2026-12-18T02:00:00.000Z' }), msg({ id: 'a', createdAt: '2026-12-18T01:00:00.000Z' })]);
  expect(merged.map(m => m.id)).toEqual(['b', 'a']);
  expect(failedSendNote({ response: { status: 429, headers: {} } })).toBe('Gửi quá nhanh. Thử lại sau ít giây.');
  expect(failedSendNote(new Error('network'))).toBe('Chưa gửi được. Bấm để gửi lại.');
});

describe('V4 C1c: the right to send follows the case while the chat is open', () => {
  const wait = (ms: number) => act(async () => { await new Promise(done => setTimeout(done, ms)); });

  it('reads the channel again, fresh, when this case changes, and locks Send until the answer', async () => {
    const r = await render();
    expect(chat.getChannel).toHaveBeenCalledWith('case-1', { fresh: true });
    await act(async () => { r.root.findByProps({ testID: 'support-chat-input' }).props.onChangeText('Còn đó không?'); });
    let answer!: (v: unknown) => void;
    chat.getChannel.mockReturnValueOnce(new Promise(done => { answer = done; }));
    await act(async () => { mockHandlers.forEach(h => h.onSupportCaseUpdated?.({ caseId: 'other-case' } as never)); });
    await wait(450);
    expect(chat.getChannel).toHaveBeenCalledTimes(1); // another case never triggers a read here
    await act(async () => { mockHandlers.forEach(h => h.onSupportCaseUpdated?.({ caseId: 'case-1' } as never)); });
    await wait(450);
    expect(chat.getChannel).toHaveBeenCalledTimes(2);
    expect(r.root.findByProps({ testID: 'support-chat-send' }).props.disabled).toBe(true);
    await act(async () => { r.root.findByProps({ testID: 'support-chat-send' }).props.onPress(); });
    expect(chat.send).not.toHaveBeenCalled();
    await act(async () => { answer(channel({ canSend: false, readOnlyReason: 'technician_replaced' })); });
    expect(r.root.findAllByProps({ testID: 'support-chat-input' })).toHaveLength(0);
    expect(r.root.findAllByProps({ testID: 'support-chat-closed' }).length).toBeGreaterThan(0);
    expect(chat.markRead.mock.calls.length).toBeLessThanOrEqual(1); // refreshing never marks read on its own
  });

  it('clears the thread when access is lost and keeps it read-only on a network error', async () => {
    const r = await render();
    chat.getChannel.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { mockHandlers.forEach(h => h.onSupportCaseUpdated?.({ caseId: 'case-1' } as never)); });
    await wait(450);
    expect(texts(r)).toContain('Chào bạn');
    expect(r.root.findAllByProps({ testID: 'support-chat-input' })).toHaveLength(0);
    chat.getChannel.mockRejectedValueOnce({ response: { status: 404 } });
    await act(async () => { mockHandlers.forEach(h => h.onSupportCaseUpdated?.({ caseId: 'case-1' } as never)); });
    await wait(450);
    expect(texts(r)).not.toContain('Chào bạn');
  });
});
