// Bug 395: an expired token makes the server cut the socket; the app must refresh and reconnect,
// and also reconnect when it comes back to the foreground.
import { AppState } from 'react-native';
import { chatSocketService } from './chat-socket.service';
import { refreshSession } from '../api/client';
import { useAuthStore } from '../store/auth.store';

type Listener = (...args: unknown[]) => void;
const mockFakeSocket = {
  connected: false,
  listeners: new Map<string, Listener>(),
  on: jest.fn((event: string, fn: Listener) => { mockFakeSocket.listeners.set(event, fn); }),
  emit: jest.fn(),
  connect: jest.fn(),
  removeAllListeners: jest.fn(),
  disconnect: jest.fn(),
};

jest.mock('socket.io-client', () => ({ io: jest.fn(() => mockFakeSocket) }));
jest.mock('./storage.service', () => ({ storageService: { getToken: jest.fn(async () => 'token') } }));
jest.mock('../api/client', () => ({ clearApiCache: jest.fn(), refreshSession: jest.fn() }));

const appStateListeners: ((s: string) => void)[] = [];
jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (s: string) => void) => {
  appStateListeners.push(fn);
  return { remove: jest.fn() };
}) as never);

const refresh = refreshSession as jest.Mock;
const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };

async function connected() {
  const pending = chatSocketService.connect();
  await flush();
  mockFakeSocket.connected = true;
  mockFakeSocket.listeners.get('connect')?.();
  mockFakeSocket.listeners.get('connect:ready')?.({ iceServers: [] });
  await pending;
}

function serverKick() {
  mockFakeSocket.connected = false;
  mockFakeSocket.listeners.get('disconnect')?.('io server disconnect');
}

beforeEach(() => {
  chatSocketService.disconnect();
  mockFakeSocket.connected = false;
  mockFakeSocket.listeners.clear();
  jest.clearAllMocks();
  useAuthStore.setState({ isAuthenticated: true, user: { id: 'u1', role: 'customer' } as never, token: 't' });
});

it('refreshes the token and reconnects when the server cuts the socket', async () => {
  refresh.mockResolvedValue('fresh');
  await connected();

  serverKick();
  await flush();

  expect(refresh).toHaveBeenCalledTimes(1);
  expect(mockFakeSocket.connect).toHaveBeenCalledTimes(1);
});

it('does not reconnect when the refresh fails, then retries when the app returns to the foreground', async () => {
  refresh.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('fresh');
  await connected();

  serverKick();
  await flush();
  expect(mockFakeSocket.connect).not.toHaveBeenCalled();

  appStateListeners.forEach((fn) => fn('active'));
  await flush();
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(mockFakeSocket.connect).toHaveBeenCalledTimes(1);
});

it('stops after repeated kicks instead of looping', async () => {
  refresh.mockResolvedValue('fresh');
  await connected();
  for (let i = 0; i < 5; i += 1) {
    serverKick();
    await flush();
  }
  expect(refresh).toHaveBeenCalledTimes(2);
});

it('reopens a dropped socket on foreground without refreshing', async () => {
  await connected();
  mockFakeSocket.connected = false;
  mockFakeSocket.listeners.get('disconnect')?.('transport close');
  await flush();
  expect(refresh).not.toHaveBeenCalled();

  appStateListeners.forEach((fn) => fn('active'));
  await flush();
  expect(mockFakeSocket.connect).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
});

it('does nothing on foreground once signed out', async () => {
  await connected();
  useAuthStore.getState().logout();
  jest.clearAllMocks();
  appStateListeners.forEach((fn) => fn('active'));
  await flush();
  expect(mockFakeSocket.connect).not.toHaveBeenCalled();
});
