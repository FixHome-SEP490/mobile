import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppState, Text } from 'react-native';
import SupportChatScreen, { applyDraftToMessages, failedSendNote, mergeSupportMessages, supportChatSeen } from './SupportChatScreen';
import { supportChatApi, type SupportChatMessage } from '../../../api/support-chat.api';
import { normalizeAssistedDraft } from '../../../api/assisted-booking-drafts.api';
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
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn(), navigate: mockNavigate }),
  useRoute: () => ({ params: { caseId: 'case-1' } }),
  useIsFocused: () => mockFocused,
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: (p: { children: React.ReactNode }) => p.children }));
jest.mock('../../../components/BackButton', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));

const chat = supportChatApi as unknown as Record<'getChannel' | 'listMessages' | 'send' | 'markRead', jest.Mock>;
const msg = (over: Partial<SupportChatMessage>): SupportChatMessage => ({
  id: 'm1', caseId: 'case-1', channel: 'customer', senderRole: 'manager', senderId: null, senderName: 'FixHome', mine: false,
  content: 'Chào bạn', clientMessageId: null, createdAt: '2026-12-18T02:00:00.000Z', assistedDraft: null, attachment: null, ...over,
});
const channel = (over: Record<string, unknown> = {}) => ({
  caseId: 'case-1', channel: 'customer', canSend: true, readOnlyReason: null, counterpart: null, unreadCount: 1,
  lastMessage: null, lastReadAt: null, counterpartLastReadAt: null, ...over,
});

const mounted: ReactTestRenderer[] = [];
const appListeners: ((state: string) => void)[] = [];
afterEach(() => { act(() => { mounted.splice(0).forEach(m => m.unmount()); }); });
async function render() {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportChatScreen />); });
  mounted.push(r);
  await act(async () => { await Promise.resolve(); });
  return r;
}
/** What the list reports as on screen (keys of rendered rows), as FlatList's viewability callback would. */
const view = async (r: ReactTestRenderer, keys: string[]) => {
  const list = r.root.findByProps({ testID: 'support-chat-list' });
  await act(async () => { list.props.onViewableItemsChanged({ viewableItems: keys.map(key => ({ key, isViewable: true })) }); });
};
const texts = (r: ReactTestRenderer) => r.root.findAllByType(Text).map(t => [].concat(t.props.children).join('')).join(' | ');

beforeEach(() => {
  // Thiết bị thật khởi động với trạng thái 'active'; jest để null, nên đặt như các test hook khác.
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  appListeners.length = 0;
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (state: string) => void) => {
    appListeners.push(fn); return { remove: () => undefined };
  }) as never);
  jest.clearAllMocks();
  mockHandlers.length = 0;
  mockFocused = true;
  // Drop queued one-off answers a failed test may have left behind.
  Object.values(chat).forEach(fn => fn.mockReset());
  chat.markRead.mockResolvedValue(undefined);
  chat.getChannel.mockResolvedValue(channel());
  chat.listMessages.mockResolvedValue({ data: [msg({})], nextBefore: null });
});

it('shows FixHome messages and marks the thread read once the newest one is on screen', async () => {
  const r = await render();
  expect(texts(r)).toContain('FixHome');
  expect(texts(r)).toContain('Chào bạn');
  // Rendered but not reported visible yet: no ACK.
  expect(chat.markRead).not.toHaveBeenCalled();
  await view(r, ['m1']);
  expect(chat.markRead).toHaveBeenCalledWith('case-1', 'm1');
  await view(r, ['m1']);
  expect(chat.markRead).toHaveBeenCalledTimes(1);
});

it('does not mark read when the screen is not focused', async () => {
  mockFocused = false;
  const r = await render();
  await view(r, ['m1']);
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

describe('V4b M2', () => {
  it('reading history: a new message arriving off screen is not marked read until it is visible', async () => {
    const r = await render();
    await view(r, ['m1']);
    expect(chat.markRead).toHaveBeenCalledTimes(1);
    // The reader scrolled back: only an older message is on screen when the new one arrives.
    await view(r, ['m0']);
    await act(async () => { mockHandlers.forEach(h => h.onSupportChatMessage?.({ caseId: 'case-1',
      message: msg({ id: 'm9', content: 'Tin mới', createdAt: '2026-12-18T05:00:00.000Z' }) } as never)); });
    expect(chat.markRead).toHaveBeenCalledTimes(1);
    await view(r, ['m9']);
    expect(chat.markRead).toHaveBeenCalledTimes(2);
    expect(chat.markRead).toHaveBeenLastCalledWith('case-1', 'm9');
  });

  it('V5: marks only up to the newest message on screen, never an older one again', async () => {
    chat.listMessages.mockResolvedValue({ data: [
      msg({ id: 'm3', content: 'Ba', createdAt: '2026-12-18T04:00:00.000Z' }),
      msg({ id: 'm2', content: 'Hai', createdAt: '2026-12-18T03:00:00.000Z' }),
      msg({ id: 'm1' }),
    ], nextBefore: null });
    const r = await render();
    // Opened scrolled back: only the two older ones on screen.
    await view(r, ['m2', 'm1']);
    expect(chat.markRead).toHaveBeenLastCalledWith('case-1', 'm2');
    await view(r, ['m1']);
    expect(chat.markRead).toHaveBeenCalledTimes(1);
    await view(r, ['m3', 'm2']);
    expect(chat.markRead).toHaveBeenLastCalledWith('case-1', 'm3');
    expect(chat.markRead).toHaveBeenCalledTimes(2);
  });

  it('V5: my own newest message alone sends nothing', async () => {
    chat.listMessages.mockResolvedValue({ data: [msg({ id: 'mine', mine: true, senderRole: 'customer', content: 'Của tôi' })], nextBefore: null });
    const r = await render();
    await view(r, ['mine']);
    expect(chat.markRead).not.toHaveBeenCalled();
  });

  it('no ACK while the app is in the background', async () => {
    const listeners = appListeners;
    const r = await render();
    await act(async () => { listeners.forEach(fn => fn('background')); });
    await view(r, ['m1']);
    expect(chat.markRead).not.toHaveBeenCalled();
    await act(async () => { listeners.forEach(fn => fn('active')); });
    expect(chat.markRead).toHaveBeenCalledTimes(1);
  });

  it('Gửi lại uses the same guard as Gửi: locked while the right to send is read again', async () => {
    chat.send.mockRejectedValueOnce(new Error('Network Error'));
    const r = await render();
    await act(async () => { r.root.findByProps({ testID: 'support-chat-input' }).props.onChangeText('Cảm ơn'); });
    await act(async () => { r.root.findByProps({ testID: 'support-chat-send' }).props.onPress(); });
    let settle!: (value: unknown) => void;
    chat.getChannel.mockReturnValueOnce(new Promise(resolve => { settle = resolve; }));
    await act(async () => { mockHandlers.forEach(h => h.onSupportCaseUpdated?.({ caseId: 'case-1' } as never)); });
    await act(async () => { await new Promise(done => setTimeout(done, 450)); });
    const retry = r.root.findAllByProps({ testID: 'support-chat-retry-client-1' })[0];
    expect(chat.getChannel).toHaveBeenCalledTimes(2);
    expect(retry.props.disabled).toBe(true);
    // Even if the press reaches the handler, nothing is sent.
    await act(async () => { retry.props.onPress(); });
    expect(chat.send).toHaveBeenCalledTimes(1);
    await act(async () => { settle(channel()); });
    chat.send.mockResolvedValueOnce({ message: msg({ id: 'm2', mine: true, content: 'Cảm ơn', clientMessageId: 'client-1' }), duplicate: false });
    await act(async () => { r.root.findAllByProps({ testID: 'support-chat-retry-client-1' })[0].props.onPress(); });
    expect(chat.send).toHaveBeenCalledTimes(2);
  });

  it('reconnect reads history and channel fresh, keeps older pages and drops a confirmed pending copy', async () => {
    chat.listMessages.mockResolvedValueOnce({ data: [msg({ id: 'm1' })], nextBefore: 'cur-1' });
    const r = await render();
    chat.listMessages.mockResolvedValueOnce({ data: [msg({ id: 'm0', createdAt: '2026-12-18T01:00:00.000Z', content: 'Tin cũ' })], nextBefore: null });
    await act(async () => { r.root.findByProps({ testID: 'support-chat-list' }).props.onEndReached(); });
    expect(texts(r)).toContain('Tin cũ');
    chat.listMessages.mockResolvedValueOnce({ data: [msg({ id: 'm3', content: 'Bị lỡ', createdAt: '2026-12-18T04:00:00.000Z' }), msg({ id: 'm1' })], nextBefore: 'cur-2' });
    await act(async () => { mockHandlers.forEach(h => h.onReconnected?.()); });
    expect(chat.listMessages).toHaveBeenLastCalledWith('case-1', {}, { fresh: true });
    expect(chat.getChannel).toHaveBeenLastCalledWith('case-1', { fresh: true });
    expect(texts(r)).toContain('Bị lỡ');
    expect(texts(r)).toContain('Tin cũ');
  });

  it('a network error on reconnect keeps the thread read-only with a retry; 404 clears it', async () => {
    const r = await render();
    chat.getChannel.mockRejectedValueOnce(new Error('Network Error'));
    await act(async () => { mockHandlers.forEach(h => h.onReconnected?.()); });
    expect(r.root.findAllByProps({ testID: 'support-chat-stale' }).length).toBeGreaterThan(0);
    expect(texts(r)).toContain('Chào bạn');
    expect(r.root.findAllByProps({ testID: 'support-chat-input' })).toHaveLength(0);
    chat.getChannel.mockRejectedValueOnce({ response: { status: 404 } });
    await act(async () => { r.root.findAllByProps({ testID: 'support-chat-stale-retry' })[0].props.onPress(); });
    expect(texts(r)).not.toContain('Chào bạn');
  });
});

describe('V6 CHAT-02: reconnect', () => {
  const reconnect = async () => { await act(async () => { mockHandlers.forEach(h => h.onReconnected?.()); }); };

  it('shows "đang kiểm tra" at once, locks sending, keeps the draft and sends exactly one message after the check', async () => {
    const r = await render();
    await act(async () => { r.root.findByProps({ testID: 'support-chat-input' }).props.onChangeText('Bản nháp'); });
    let release!: (v: unknown) => void;
    chat.listMessages.mockImplementationOnce(() => new Promise(res => { release = res; }));
    await reconnect();
    expect(r.root.findByProps({ testID: 'support-chat-checking' })).toBeTruthy();
    expect(r.root.findByProps({ testID: 'support-chat-input' }).props.value).toBe('Bản nháp');
    await act(async () => { r.root.findByProps({ testID: 'support-chat-send' }).props.onPress(); });
    expect(chat.send).not.toHaveBeenCalled();
    await act(async () => { release({ data: [msg({})], nextBefore: null }); await Promise.resolve(); });
    expect(r.root.findAllByProps({ testID: 'support-chat-checking' })).toHaveLength(0);
    chat.send.mockResolvedValueOnce({ message: msg({ id: 'm9', mine: true, senderRole: 'customer', content: 'Bản nháp', clientMessageId: 'client-1', createdAt: '2026-12-18T06:00:00.000Z' }), duplicate: false });
    await act(async () => {
      const send = r.root.findByProps({ testID: 'support-chat-send' }).props.onPress;
      send(); send();
    });
    expect(chat.send).toHaveBeenCalledTimes(1);
  });

  it('does not retry a failed message while the check runs, then retries it once', async () => {
    chat.send.mockRejectedValueOnce({ response: { status: 503 } });
    const r = await render();
    await act(async () => { r.root.findByProps({ testID: 'support-chat-input' }).props.onChangeText('Lần một'); });
    await act(async () => { r.root.findByProps({ testID: 'support-chat-send' }).props.onPress(); });
    let release!: (v: unknown) => void;
    chat.listMessages.mockImplementationOnce(() => new Promise(res => { release = res; }));
    await reconnect();
    await act(async () => { r.root.findByProps({ testID: 'support-chat-retry-client-1' }).props.onPress(); });
    expect(chat.send).toHaveBeenCalledTimes(1);
    await act(async () => { release({ data: [msg({})], nextBefore: null }); await Promise.resolve(); });
    let settle!: (v: unknown) => void;
    chat.send.mockImplementationOnce(() => new Promise(res => { settle = res; }));
    await act(async () => {
      const retry = r.root.findByProps({ testID: 'support-chat-retry-client-1' }).props.onPress;
      retry(); retry();
    });
    expect(chat.send).toHaveBeenCalledTimes(2);
    await act(async () => { settle({ message: msg({ id: 'm8', mine: true, senderRole: 'customer', content: 'Lần một', clientMessageId: 'client-1', createdAt: '2026-12-18T06:00:00.000Z' }), duplicate: false }); });
  });
});

describe('FINAL F06: "FixHome đã xem" follows the message the read mark names', () => {
  const at = '2026-12-18T06:00:00.123Z';
  // Two own messages in the same millisecond, newest first as the server orders them.
  const twin = [msg({ id: 'b2', mine: true, senderRole: 'customer', createdAt: at }), msg({ id: 'a1', mine: true, senderRole: 'customer', createdAt: at })];

  it('is not seen when FixHome read only the older twin of the same millisecond, and is once it read the newer', () => {
    expect(supportChatSeen(twin, twin[0], { at, messageId: 'a1' })).toBe(false);
    expect(supportChatSeen(twin, twin[1], { at, messageId: 'a1' })).toBe(true);
    expect(supportChatSeen(twin, twin[0], { at, messageId: 'b2' })).toBe(true);
  });

  it('counts a mark on a message that is not loaded only when strictly later, and keeps the time rule for a time-only mark', () => {
    expect(supportChatSeen(twin, twin[0], { at, messageId: 'not-loaded' })).toBe(false);
    expect(supportChatSeen(twin, twin[0], { at: '2026-12-18T06:00:01.000Z', messageId: 'not-loaded' })).toBe(true);
    expect(supportChatSeen(twin, twin[0], { at, messageId: null })).toBe(true);
    expect(supportChatSeen(twin, undefined, { at, messageId: 'b2' })).toBe(false);
    expect(supportChatSeen(twin, twin[0], { at: null, messageId: null })).toBe(false);
  });

  it('reads the mark from REST on open and from the read event, by message id', async () => {
    chat.listMessages.mockResolvedValue({ data: twin, nextBefore: null });
    chat.getChannel.mockResolvedValue(channel({ counterpartLastReadAt: at, counterpartLastReadMessageId: 'a1' }));
    const r = await render();
    expect(r.root.findAllByProps({ testID: 'support-chat-seen' })).toHaveLength(0);
    const handler = mockHandlers.find(h => h.onSupportChatRead)!;
    await act(async () => { handler.onSupportChatRead!({ caseId: 'case-1', channel: 'customer', side: 'manager', lastReadAt: at, lastReadMessageId: 'b2' } as never); });
    expect(r.root.findAllByProps({ testID: 'support-chat-seen' }).length).toBeGreaterThan(0);
  });

  it('never marks read before the timeline is ready, so the badge does not drop early', async () => {
    let release!: (v: unknown) => void;
    chat.listMessages.mockImplementationOnce(() => new Promise(res => { release = res; }));
    const r = await render();
    expect(r.root.findAllByProps({ testID: 'support-chat-list' })).toHaveLength(0);
    expect(chat.markRead).not.toHaveBeenCalled();
    await act(async () => { release({ data: [msg({})], nextBefore: null }); await Promise.resolve(); });
    expect(chat.markRead).not.toHaveBeenCalled();
    await view(r, ['m1']);
    expect(chat.markRead).toHaveBeenCalledWith('case-1', 'm1');
  });
});


describe('night 2: support chat send', () => {
  it('two fast taps on Gửi send the text once', async () => {
    const ids = jest.requireMock('../../../api/support-chat.api').newSupportChatClientId as jest.Mock;
    ids.mockReturnValueOnce('client-a').mockReturnValueOnce('client-b');
    chat.send.mockReturnValue(new Promise(() => undefined));
    const r = await render();
    await act(async () => { r.root.findByProps({ testID: 'support-chat-input' }).props.onChangeText('Xin hỗ trợ đơn này'); });
    const press = r.root.findByProps({ testID: 'support-chat-send' }).props.onPress;
    await act(async () => { press(); press(); });
    expect(chat.send).toHaveBeenCalledTimes(1);
    expect(r.root.findByProps({ testID: 'support-chat-input' }).props.value).toBe('');
  });

  it('a refused text shows the server reason; a network failure still offers a resend', () => {
    expect(failedSendNote({ response: { status: 400, data: { message: 'Tin nhắn cần có chữ hoặc số.' } } })).toBe('Tin nhắn cần có chữ hoặc số.');
    expect(failedSendNote({ response: { status: 503 } })).toBe('Chưa gửi được. Bấm để gửi lại.');
  });
});

describe('27/12/2026: booking draft card in the thread', () => {
  const later = new Date(Date.now() + 3_600_000).toISOString();
  const draft = (over: Record<string, unknown> = {}) => normalizeAssistedDraft({ id: 'd-1', caseId: 'case-1', status: 'PENDING', version: 1, kind: 'booking',
    schedule: { mode: 'scheduled', date: '2026-12-30', slot: 'morning' },
    quote: { lines: [{ serviceId: 's-1', serviceName: 'Vệ sinh điều hòa', pricingMode: 'fixed_price', unitPriceVnd: 150000, quantity: 2, variantCode: null, scope: null }], computedAt: null, fingerprint: 'fp' },
    contextNote: 'Đặt giúp bạn buổi sáng', expiresAt: later, bookingId: null, visitGroupId: null, ...over })!;
  const cards = (r: ReactTestRenderer, id = 'd-1') => r.root.findAll(n => n.props.testID === `support-chat-draft-${id}` && typeof n.type === 'string');
  const pressable = (r: ReactTestRenderer, id: string) => r.root.findAll(n => n.props.testID === id && typeof n.props.onPress === 'function')[0];
  const sent = (over: Partial<SupportChatMessage> = {}) => msg({ id: 'm1', content: 'FixHome gửi đơn nháp', assistedDraft: draft(), ...over });

  it('shows the card on the newest message of a draft only, and "Đặt dịch vụ" opens the booking form', async () => {
    const revised = draft({ version: 2 });
    chat.listMessages.mockResolvedValue({ data: [
      sent({ id: 'm2', content: 'FixHome đã cập nhật đơn nháp', createdAt: '2026-12-18T03:00:00.000Z', assistedDraft: revised }), sent({ assistedDraft: revised }),
    ], nextBefore: null });
    const r = await render();
    expect(cards(r)).toHaveLength(1);
    const shown = texts(r);
    expect(shown).toContain('FixHome gửi đơn nháp');
    ['Đơn nháp từ FixHome', 'Vệ sinh điều hòa', '30/12/2026', 'Đặt giúp bạn buổi sáng', 'Chưa tạo đơn cho đến khi bạn xác nhận'].forEach(t => expect(shown).toContain(t));
    await act(async () => { pressable(r, 'support-chat-draft-book').props.onPress(); });
    expect(mockNavigate).toHaveBeenCalledWith('CustomerBookingCreate', { assistedDraft: 'd-1' });
  });

  it('a waiting draft past its expiry offers nothing', async () => {
    chat.listMessages.mockResolvedValue({ data: [sent({ assistedDraft: draft({ expiresAt: '2026-01-01T00:00:00.000Z' }) })], nextBefore: null });
    const r = await render();
    expect(texts(r)).toContain('Đơn nháp đã hết hạn');
    expect(pressable(r, 'support-chat-draft-book')).toBeUndefined();
  });

  it('support-chat:draft updates the card in place: accepted opens the booking; another case and an older version change nothing', async () => {
    chat.listMessages.mockResolvedValue({ data: [sent()], nextBefore: null });
    const r = await render();
    const push = async (payload: unknown) => { await act(async () => { mockHandlers.forEach(h => h.onSupportChatDraft?.(payload)); }); };
    await push({ caseId: 'case-2', channel: 'customer', draft: { ...draft({ status: 'WITHDRAWN', version: 5 }), caseId: 'case-2' } });
    expect(pressable(r, 'support-chat-draft-book')).toBeTruthy();
    await push({ caseId: 'case-1', channel: 'customer', draft: draft({ status: 'ACCEPTED', version: 2, bookingId: 'b-9' }) });
    expect(pressable(r, 'support-chat-draft-book')).toBeUndefined();
    await push({ caseId: 'case-1', channel: 'customer', draft: draft() });
    await act(async () => { pressable(r, 'assisted-draft-open-booking').props.onPress(); });
    expect(mockNavigate).toHaveBeenCalledWith('CustomerBookingDetail', { bookingId: 'b-9' });
  });

  it('coming back to the screen and a reconnect read the thread again, so a missed event still shows', async () => {
    chat.listMessages.mockResolvedValue({ data: [sent()], nextBefore: null });
    const r = await render();
    chat.listMessages.mockResolvedValue({ data: [sent({ assistedDraft: draft({ status: 'ACCEPTED', version: 2, visitGroupId: 'vg-1', kind: 'visit_group' }) })], nextBefore: null });
    mockFocused = false;
    await act(async () => { r.update(<SupportChatScreen />); });
    mockFocused = true;
    await act(async () => { r.update(<SupportChatScreen />); });
    expect(chat.listMessages).toHaveBeenLastCalledWith('case-1', {}, { fresh: true });
    await act(async () => { pressable(r, 'assisted-draft-open-booking').props.onPress(); });
    expect(mockNavigate).toHaveBeenCalledWith('CustomerVisit', { visitGroupId: 'vg-1' });
    chat.listMessages.mockResolvedValue({ data: [sent({ assistedDraft: draft({ status: 'WITHDRAWN', version: 3 }) })], nextBefore: null });
    await act(async () => { mockHandlers.forEach(h => h.onReconnected?.()); });
    expect(texts(r)).toContain('FixHome đã rút lại đơn nháp này');
  });

  it('a slow read never puts an older draft state back', () => {
    const now = applyDraftToMessages([sent()], draft({ status: 'DECLINED', version: 2 }));
    expect(now[0].assistedDraft?.status).toBe('DECLINED');
    expect(mergeSupportMessages(now, [sent()])[0].assistedDraft?.status).toBe('DECLINED');
    expect(mergeSupportMessages(now, [sent({ assistedDraft: draft({ version: 3 }) })])[0].assistedDraft?.version).toBe(3);
  });
});
