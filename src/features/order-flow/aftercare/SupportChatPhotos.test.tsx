import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Alert, AppState, Image, Text } from 'react-native';
import SupportChatScreen, { failedPhotoNote } from './SupportChatScreen';
import apiClient from '../../../api/client';
import { normalizeSupportChatMessage, supportChatApi, type SupportChatMessage } from '../../../api/support-chat.api';
import { AttachmentProblem, IMAGE_TOO_LARGE, pickChatAttachment, prepareChatPhoto } from '../../../screens/chat/chat-attachment';

jest.mock('expo-video', () => ({ useVideoPlayer: jest.fn(), VideoView: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../../../services/storage.service', () => ({ storageService: { getToken: jest.fn(async () => 'token-1') } }));
jest.mock('../../../utils/token-expiry', () => ({ tokenExpiresSoon: () => false }));
jest.mock('../../../api/client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() }, refreshSession: jest.fn() }));
jest.mock('../../../services/chat-socket.service', () => ({
  chatSocketService: { connect: jest.fn(async () => undefined), subscribe: jest.fn(() => () => undefined) },
}));
jest.mock('../../../screens/chat/chat-attachment', () => ({
  ...jest.requireActual('../../../screens/chat/chat-attachment'), pickChatAttachment: jest.fn(), prepareChatPhoto: jest.fn(),
}));
// The real retry rules, without the pauses.
jest.mock('../../../services/upload-retry', () => {
  const actual = jest.requireActual('../../../services/upload-retry');
  return { ...actual, uploadWithRetry: (send: unknown, opts: object) => actual.uploadWithRetry(send, { ...opts, attempts: 2, pausesMs: [0] }) };
});
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: jest.fn(), navigate: jest.fn() }), useRoute: () => ({ params: { caseId: 'case-1' } }), useIsFocused: () => true,
}));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: (p: { children: React.ReactNode }) => p.children }));
jest.mock('../../../components/BackButton', () => ({ __esModule: true, default: () => null }));
jest.mock('../../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));

const post = (apiClient as unknown as { post: jest.Mock }).post;
const pick = pickChatAttachment as jest.Mock;
const prepare = prepareChatPhoto as jest.Mock;
let getChannel: jest.SpyInstance; let listMessages: jest.SpyInstance; let sendImage: jest.SpyInstance; let alert: jest.SpyInstance;
const mounted: ReactTestRenderer[] = [];

const msg = (over: Partial<SupportChatMessage>): SupportChatMessage => ({
  id: 'm1', caseId: 'case-1', channel: 'customer', senderRole: 'customer', senderId: 'me', senderName: null, mine: true,
  content: 'Đã gửi ảnh', clientMessageId: null, createdAt: '2026-12-27T02:00:00.000Z', assistedDraft: null,
  attachment: { kind: 'image', mimeType: 'image/jpeg' }, ...over,
});
const channel = (over: Record<string, unknown> = {}) => ({
  caseId: 'case-1', channel: 'customer', canSend: true, readOnlyReason: null, unreadCount: 0, lastMessage: null, lastReadAt: null,
  counterpartLastReadAt: null, lastReadMessageId: null, counterpartLastReadMessageId: null, ...over,
});
const picked = { kind: 'image', uri: 'file:///a.jpg', name: 'a.jpg', type: 'image/jpeg', sizeBytes: 1000, durationMs: null };
const flush = () => act(async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 0)); });
const texts = (r: ReactTestRenderer) => r.root.findAllByType(Text).map(t => [].concat(t.props.children).join('')).join(' | ');
const has = (r: ReactTestRenderer, testID: string) => r.root.findAllByProps({ testID }).length > 0;
const byPrefix = (r: ReactTestRenderer, prefix: string) => r.root.findAll(n => typeof n.props.testID === 'string' && n.props.testID.startsWith(prefix) && !!n.props.onPress)[0];

async function render() {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportChatScreen />); });
  mounted.push(r); await flush();
  return r;
}
/** Taps "Gửi ảnh" and picks from the library. */
async function choose(r: ReactTestRenderer) {
  await act(async () => { r.root.findByProps({ testID: 'support-chat-photo' }).props.onPress(); });
  const buttons = alert.mock.calls.at(-1)![2] as { text: string; onPress?: () => void }[];
  await act(async () => { buttons.find(b => b.text === 'Thư viện')!.onPress!(); });
  await flush();
}

beforeEach(() => {
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({ remove: () => undefined })) as never);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  getChannel = jest.spyOn(supportChatApi, 'getChannel').mockResolvedValue(channel() as never);
  listMessages = jest.spyOn(supportChatApi, 'listMessages').mockResolvedValue({ data: [], nextBefore: null });
  jest.spyOn(supportChatApi, 'markRead').mockResolvedValue(undefined);
  sendImage = jest.spyOn(supportChatApi, 'sendImage');
  pick.mockReset().mockResolvedValue({ picked });
  prepare.mockReset().mockResolvedValue({ uri: 'file:///small.jpg', name: 'a.jpg', type: 'image/jpeg' });
  post.mockReset();
});
afterEach(() => { act(() => { mounted.splice(0).forEach(m => m.unmount()); }); jest.restoreAllMocks(); });

it('sends one picked photo and shows it once, without its stand-in text', async () => {
  sendImage.mockImplementation(async (_c, _f, id) => ({ message: msg({ id: 'm9', clientMessageId: id as string }), duplicate: false }));
  const r = await render();
  await choose(r);
  expect(pick).toHaveBeenCalledWith('library', { photosOnly: true });
  expect(sendImage).toHaveBeenCalledTimes(1);
  expect(sendImage.mock.calls[0].slice(0, 2)).toEqual(['case-1', { uri: 'file:///small.jpg', name: 'a.jpg', type: 'image/jpeg' }]);
  expect(has(r, 'chat-attachment-m9')).toBe(true);
  expect(byPrefix(r, 'support-chat-retry-')).toBeUndefined();
  expect(texts(r)).not.toContain('Đã gửi ảnh');
  // Shown from the phone, not downloaded again.
  expect(r.root.findAllByType(Image)[0].props.source).toEqual({ uri: 'file:///a.jpg' });
});

it('every attempt and "Thử lại" carry the same clientMessageId', async () => {
  sendImage.mockRejectedValue(new Error('Network Error'));
  const r = await render();
  await choose(r);
  expect(sendImage).toHaveBeenCalledTimes(2);
  expect(texts(r)).toContain('Chưa gửi được ảnh. Hãy thử lại khi mạng ổn hơn.');
  sendImage.mockImplementation(async (_c, _f, id) => ({ message: msg({ id: 'm9', clientMessageId: id as string }), duplicate: true }));
  const retry = byPrefix(r, 'support-chat-retry-');
  // Two quick taps: one request.
  await act(async () => { retry.props.onPress(); retry.props.onPress(); });
  await flush();
  expect(sendImage).toHaveBeenCalledTimes(3);
  expect(new Set(sendImage.mock.calls.map(c => c[2])).size).toBe(1);
  expect(r.root.findAllByProps({ testID: 'chat-attachment-m9' }).length).toBeGreaterThan(0);
  expect(byPrefix(r, 'support-chat-retry-')).toBeUndefined();
});

it('a refused photo offers "Bỏ" only', async () => {
  sendImage.mockRejectedValue({ response: { status: 413 } });
  const r = await render();
  await choose(r);
  expect(sendImage).toHaveBeenCalledTimes(1);
  expect(texts(r)).toContain(IMAGE_TOO_LARGE);
  expect(byPrefix(r, 'support-chat-retry-')).toBeUndefined();
  await act(async () => { byPrefix(r, 'support-chat-drop-').props.onPress(); });
  expect(byPrefix(r, 'support-chat-drop-')).toBeUndefined();
});

it('a closed case shows its old photos and offers no way to send', async () => {
  getChannel.mockResolvedValue(channel({ canSend: false, readOnlyReason: 'case_closed' }));
  listMessages.mockResolvedValue({ data: [msg({ id: 'old', mine: false, senderRole: 'manager', senderName: 'FixHome' })], nextBefore: null });
  const r = await render();
  expect(has(r, 'support-chat-photo')).toBe(false);
  expect(has(r, 'chat-attachment-old')).toBe(true);
  const source = r.root.findAllByType(Image)[0].props.source;
  expect(source.uri).toContain('/support/cases/mine/case-1/chat/messages/old/attachment');
  expect(source.headers).toEqual({ Authorization: 'Bearer token-1' });
});

it('the case closing during the upload keeps the photo unsent and locks the thread', async () => {
  sendImage.mockImplementation(async () => {
    getChannel.mockResolvedValue(channel({ canSend: false, readOnlyReason: 'case_closed' }));
    throw { response: { status: 403, data: { error: { code: 'SUPPORT_CHAT_READ_ONLY' } } } };
  });
  const r = await render();
  await choose(r);
  expect(sendImage).toHaveBeenCalledTimes(1);
  expect(texts(r)).toContain('Yêu cầu đã đóng, ảnh chưa được gửi.');
  expect(has(r, 'support-chat-photo')).toBe(false);
});

it('a refused permission or a cancelled pick sends nothing', async () => {
  const r = await render();
  pick.mockResolvedValueOnce({ picked: null, problem: 'Hãy cho phép FixHome truy cập thư viện để gửi ảnh.', needsSettings: false });
  await choose(r);
  expect(alert).toHaveBeenLastCalledWith('Chưa gửi được', 'Hãy cho phép FixHome truy cập thư viện để gửi ảnh.');
  pick.mockResolvedValueOnce({ picked: null });
  await choose(r);
  expect(sendImage).not.toHaveBeenCalled();
});

it('uploads to the reader\'s own thread and reads the stored message', async () => {
  sendImage.mockRestore();
  const stored = { ...msg({ id: 'm9', clientMessageId: 'c-1' }) };
  post.mockResolvedValue({ data: { data: stored, meta: { duplicate: true } } });
  const out = await supportChatApi.sendImage('case-1', { uri: 'file:///a.jpg', name: 'a.jpg', type: 'image/jpeg' }, 'c-1');
  expect(post.mock.calls[0][0]).toBe('/support/cases/mine/case-1/chat/attachments');
  expect(out).toMatchObject({ duplicate: true, message: { id: 'm9', attachment: { kind: 'image' } } });
});

it('reads a photo only from a proper attachment, and words the failures', () => {
  expect(normalizeSupportChatMessage(msg({})).attachment).toEqual({ kind: 'image', mimeType: 'image/jpeg' });
  expect(normalizeSupportChatMessage({ ...msg({}), attachment: undefined }).attachment).toBeNull();
  expect(normalizeSupportChatMessage({ ...msg({}), attachment: { kind: 'video' } }).attachment).toBeNull();
  expect(failedPhotoNote(new AttachmentProblem('x'))).toEqual({ note: 'x', final: true });
  expect(failedPhotoNote({ response: { status: 429, headers: { 'retry-after': '7' } } })).toEqual({ note: 'Gửi quá nhanh. Thử lại sau 7 giây.', final: false });
  expect(failedPhotoNote({ response: { status: 503 } }).final).toBe(false);
  expect(failedPhotoNote({ response: { status: 400 } }).final).toBe(true);
});
