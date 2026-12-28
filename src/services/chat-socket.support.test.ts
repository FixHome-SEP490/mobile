// Support case chat events (backend B7) reach subscribers without joining any room. NOT RUN in this change (static checks only).
import { chatSocketService } from './chat-socket.service';
import { clearApiCache } from '../api/client';

type Listener = (...args: unknown[]) => void;
const mockFakeSocket = {
  connected: false,
  listeners: new Map<string, Listener>(),
  on: jest.fn((event: string, fn: Listener) => { mockFakeSocket.listeners.set(event, fn); }),
  emit: jest.fn(),
  removeAllListeners: jest.fn(),
  disconnect: jest.fn(),
};

jest.mock('socket.io-client', () => ({ io: jest.fn(() => mockFakeSocket) }));
jest.mock('./storage.service', () => ({ storageService: { getToken: jest.fn(async () => 'token') } }));
jest.mock('../api/client', () => ({ __esModule: true, default: {}, clearApiCache: jest.fn() }));

async function connected() {
  const pending = chatSocketService.connect();
  await Promise.resolve();
  await Promise.resolve();
  mockFakeSocket.connected = true;
  mockFakeSocket.listeners.get('connect')?.();
  await pending;
}

beforeEach(() => {
  chatSocketService.disconnect();
  mockFakeSocket.connected = false;
  mockFakeSocket.listeners.clear();
  jest.clearAllMocks();
});

it('passes support-chat:message on and drops cached reads', async () => {
  const onSupportChatMessage = jest.fn();
  const off = chatSocketService.subscribe({ onSupportChatMessage });
  await connected();
  const payload = { caseId: 'c1', channel: 'customer', message: { id: 'm1' } };
  mockFakeSocket.listeners.get('support-chat:message')?.(payload);
  expect(onSupportChatMessage).toHaveBeenCalledWith(payload);
  expect(clearApiCache).toHaveBeenCalled();
  expect(mockFakeSocket.emit).not.toHaveBeenCalledWith('support-chat:join', expect.anything());
  off();
});

it('passes support-chat:read on', async () => {
  const onSupportChatRead = jest.fn();
  const off = chatSocketService.subscribe({ onSupportChatRead });
  await connected();
  const payload = { caseId: 'c1', channel: 'customer', side: 'manager', lastReadAt: '2026-12-18T02:00:00.000Z' };
  mockFakeSocket.listeners.get('support-chat:read')?.(payload);
  expect(onSupportChatRead).toHaveBeenCalledWith(payload);
  off();
});

it('passes support-chat:draft on and drops cached reads', async () => {
  const onSupportChatDraft = jest.fn();
  const off = chatSocketService.subscribe({ onSupportChatDraft });
  await connected();
  const payload = { caseId: 'c1', channel: 'customer', draft: { id: 'd1', status: 'ACCEPTED', version: 3 } };
  (clearApiCache as jest.Mock).mockClear();
  mockFakeSocket.listeners.get('support-chat:draft')?.(payload);
  expect(onSupportChatDraft).toHaveBeenCalledWith(payload);
  expect(clearApiCache).toHaveBeenCalled();
  off();
});
