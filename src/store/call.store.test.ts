// Voice calls on the phone (PO 18/10/2026): the same life as the web's, plus the speaker switch.
import { useCallStore, callStatusLabel, END_SCREEN_REDIAL_MS, CONNECT_TIMEOUT_MS, handleCallIntent } from './call.store';
import { clearPendingCallIntent } from '../services/call-intent';
import { CallMediaError } from '../services/webrtc-call.service';

const mockSocket = {
  handlers: [] as Record<string, (...args: any[]) => unknown>[],
  iceServers: [{ urls: 'stun:stun.example.test' }],
  subscribe: jest.fn((h: Record<string, (...args: any[]) => unknown>) => {
    mockSocket.handlers.push(h);
    return () => { mockSocket.handlers = mockSocket.handlers.filter((x) => x !== h); };
  }),
  callInvite: jest.fn(),
  callRinging: jest.fn(),
  callAccept: jest.fn(),
  callReject: jest.fn(),
  callCancel: jest.fn(),
  callEnd: jest.fn(),
  sendOffer: jest.fn(),
  sendAnswer: jest.fn(),
  sendIceCandidate: jest.fn(),
};
const emit = (event: string, payload: unknown) => Promise.all(mockSocket.handlers.map((h) => h[event]?.(payload)));

const mockMedia = {
  acquireMicrophone: jest.fn(),
  open: jest.fn(),
  createOffer: jest.fn(async () => ({ type: 'offer', sdp: 'o' })),
  acceptOffer: jest.fn(async () => ({ type: 'answer', sdp: 'a' })),
  acceptAnswer: jest.fn(),
  addIceCandidate: jest.fn(),
  setMuted: jest.fn(),
  stop: jest.fn(),
};
const mockAudio = { startRingback: jest.fn(), startRingtone: jest.fn(), startCall: jest.fn(), setLoudspeaker: jest.fn(), stop: jest.fn() };

// Getters: jest runs these mocks before the imports, before the doubles above exist.
jest.mock('../services/chat-socket.service', () => ({ get chatSocketService() { return mockSocket; } }));
jest.mock('../services/call-native', () => ({ get callAudio() { return mockAudio; } }));
jest.mock('../services/webrtc-call.service', () => {
  class CallMediaError extends Error {
    kind: string;
    permanent: boolean;
    constructor(kind: string, message: string, permanent = false) {
      super(message);
      this.kind = kind;
      this.permanent = permanent;
    }
  }
  return { CallMediaError, get webRtcCallService() { return mockMedia; } };
});
// On globalThis: the store adds its AppState listener while it is imported, before this file's consts exist.
type AppStateDouble = { currentState: string; listeners: ((next: string) => void)[]; exitApp: jest.Mock };
const appStateDouble = (): AppStateDouble => {
  const g = globalThis as unknown as { __fhAppState?: AppStateDouble };
  g.__fhAppState ??= { currentState: 'active', listeners: [], exitApp: jest.fn() };
  return g.__fhAppState;
};
jest.mock('react-native', () => ({
  AppState: {
    get currentState() { return appStateDouble().currentState; },
    addEventListener: (_: string, listener: (next: string) => void) => { appStateDouble().listeners.push(listener); return { remove: () => undefined }; },
  },
  BackHandler: { exitApp: () => appStateDouble().exitApp() },
}));
const mockAppState = appStateDouble();
const mockExitApp = mockAppState.exitApp;
const mockShowPermissionProblem = jest.fn();
jest.mock('../utils/permission-settings', () => ({ showPermissionProblem: (...args: unknown[]) => mockShowPermissionProblem(...args) }));
const mockClearPushGroup = jest.fn();
jest.mock('../services/push-state', () => ({ clearPushGroup: (group: string) => mockClearPushGroup(group) }));
jest.mock('../api/messaging.api', () => ({
  messagingApi: { getConversation: jest.fn(async () => ({ counterpart: { fullName: 'Thợ Hai', role: 'technician' } })) },
}));


const store = () => useCallStore.getState();

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockSocket.handlers = [];
  mockAppState.currentState = 'active';
  clearPendingCallIntent();
  store().reset();
  store().initCallSignalling()();
  store().initCallSignalling();
});
afterEach(() => {
  store().reset();
  jest.useRealTimers();
});

describe('placing a call', () => {
  it('opens the microphone first, rings, connects on the earpiece and switches the speaker', async () => {
    mockSocket.callInvite.mockResolvedValue({ ok: true, callId: 'call-1' });
    await store().startCall('conv-1', { name: 'Thợ Hai', role: 'Kỹ thuật viên' });
    expect(mockMedia.acquireMicrophone.mock.invocationCallOrder[0]).toBeLessThan(mockSocket.callInvite.mock.invocationCallOrder[0]);
    expect(store()).toMatchObject({ status: 'outgoing', callId: 'call-1', role: 'caller', isLoudspeaker: false });
    expect(callStatusLabel(store())).toBe('Đang gọi…');

    await emit('onCallRinging', { callId: 'call-1' });
    expect(store().status).toBe('ringing');
    expect(mockAudio.startRingback).toHaveBeenCalled();

    await emit('onCallAccepted', { callId: 'call-1' });
    expect(store().status).toBe('connecting');
    expect(mockMedia.open).toHaveBeenCalledWith(mockSocket.iceServers, expect.any(Object));
    expect(mockAudio.startCall).toHaveBeenCalledWith(false);
    expect(mockSocket.sendOffer).toHaveBeenCalledWith('call-1', { type: 'offer', sdp: 'o' });

    const handlers = mockMedia.open.mock.calls[0][1];
    handlers.onIceCandidate({ candidate: 'c1', sdpMid: '0', sdpMLineIndex: 0 });
    expect(mockSocket.sendIceCandidate).toHaveBeenCalledWith('call-1', { candidate: 'c1', sdpMid: '0', sdpMLineIndex: 0 });
    handlers.onConnectionStateChange('connected');
    expect(store().status).toBe('connected');
    jest.advanceTimersByTime(65_000);
    expect(callStatusLabel(store())).toBe('1:05');

    store().toggleLoudspeaker();
    expect(store().isLoudspeaker).toBe(true);
    expect(mockAudio.setLoudspeaker).toHaveBeenLastCalledWith(true);
    store().toggleLoudspeaker();
    expect(mockAudio.setLoudspeaker).toHaveBeenLastCalledWith(false);
    store().toggleMute();
    expect(mockMedia.setMuted).toHaveBeenLastCalledWith(true);

    await store().hangUp();
    expect(mockSocket.callEnd).toHaveBeenCalledWith('call-1');
    expect(store().status).toBe('ended');
    expect(store().endInfo?.detail).toBe('Thời lượng 1:05');
    expect(mockMedia.stop).toHaveBeenCalled();
    expect(mockAudio.stop).toHaveBeenCalled();
  });

  it('says why when the microphone cannot open (Expo Go included) and never rings', async () => {
    mockMedia.acquireMicrophone.mockRejectedValueOnce(new CallMediaError('unsupported', 'Gọi thoại cần bản cài đặt FixHome đầy đủ (không chạy trong Expo Go).'));
    await store().startCall('conv-1');
    expect(mockSocket.callInvite).not.toHaveBeenCalled();
    expect(store().status).toBe('idle');
    expect(store().notice).toContain('Expo Go');
  });

  it.each([
    [{ ok: false, reason: 'offline' }, 'Không liên lạc được'],
    [{ ok: false, reason: 'busy' }, 'Máy bận'],
  ])('shows the end screen with "Gọi lại" when the server answers %o', async (answer, title) => {
    mockSocket.callInvite.mockResolvedValue(answer);
    await store().startCall('conv-1', { name: 'Khách Một', role: 'Khách hàng' });
    expect(store()).toMatchObject({ status: 'ended', endInfo: { title, canRedial: true } });
    jest.advanceTimersByTime(END_SCREEN_REDIAL_MS);
    expect(store().status).toBe('idle');
  });

  it('cancels a call still ringing and gives up when the audio never connects', async () => {
    mockSocket.callInvite.mockResolvedValue({ ok: true, callId: 'call-2' });
    await store().startCall('conv-1');
    await store().hangUp();
    expect(mockSocket.callCancel).toHaveBeenCalledWith('call-2');
    expect(store().status).toBe('idle');

    mockSocket.callInvite.mockResolvedValue({ ok: true, callId: 'call-3' });
    await store().startCall('conv-1');
    await emit('onCallAccepted', { callId: 'call-3' });
    jest.advanceTimersByTime(CONNECT_TIMEOUT_MS);
    expect(store()).toMatchObject({ status: 'ended', endInfo: { title: 'Không kết nối được' } });
    expect(mockSocket.callEnd).toHaveBeenCalledWith('call-3');
  });
});

describe('receiving a call', () => {
  it('rings, tells the caller, names the caller from the conversation, and answers', async () => {
    await emit('onCallIncoming', { callId: 'call-9', conversationId: 'conv-9', fromUserId: 'u2' });
    expect(store()).toMatchObject({ status: 'incoming', role: 'callee' });
    expect(mockSocket.callRinging).toHaveBeenCalledWith('call-9');
    expect(mockAudio.startRingtone).toHaveBeenCalled();
    await Promise.resolve();
    expect(store().peer).toEqual({ name: 'Thợ Hai', role: 'Kỹ thuật viên' });

    mockSocket.callAccept.mockResolvedValue({ ok: true });
    await store().acceptCall();
    expect(mockMedia.open).toHaveBeenCalled();
    expect(mockSocket.callAccept).toHaveBeenCalledWith('call-9');
    expect(store().status).toBe('connecting');

    await emit('onCallOffer', { callId: 'call-9', data: { type: 'offer', sdp: 'o' } });
    expect(mockSocket.sendAnswer).toHaveBeenCalledWith('call-9', { type: 'answer', sdp: 'a' });
    await emit('onCallEnded', { callId: 'call-9', conversationId: 'conv-9', reason: 'ended' });
    expect(store()).toMatchObject({ status: 'ended', endInfo: { title: 'Cuộc gọi đã kết thúc', canRedial: false } });
  });

  it('takes the call\'s phone push off the shade once it stops ringing, not before', async () => {
    await emit('onCallIncoming', { callId: 'call-5', conversationId: 'conv-5', fromUserId: 'u2' });
    expect(mockClearPushGroup).not.toHaveBeenCalled();
    await emit('onCallEnded', { callId: 'call-5', conversationId: 'conv-5', reason: 'cancelled' });
    expect(mockClearPushGroup).toHaveBeenCalledWith('call-call-5');
    expect(mockClearPushGroup).toHaveBeenCalledTimes(1);

    mockClearPushGroup.mockClear();
    store().reset();
    await emit('onCallIncoming', { callId: 'call-6', conversationId: 'conv-6', fromUserId: 'u2' });
    mockSocket.callAccept.mockResolvedValue({ ok: true });
    await store().acceptCall();
    expect(mockClearPushGroup).toHaveBeenCalledWith('call-call-6');
  });

  it('ignores events of another call and a second call while busy', async () => {
    await emit('onCallIncoming', { callId: 'call-1', conversationId: 'conv-1', fromUserId: 'u2' });
    await emit('onCallIncoming', { callId: 'call-2', conversationId: 'conv-2', fromUserId: 'u3' });
    expect(store().callId).toBe('call-1');
    await emit('onCallEnded', { callId: 'other', conversationId: 'conv-1', reason: 'ended' });
    expect(store().status).toBe('incoming');
    await emit('onCallEnded', { callId: 'call-1', conversationId: 'conv-1', reason: 'cancelled' });
    expect(store()).toMatchObject({ status: 'ended', endInfo: { title: 'Cuộc gọi nhỡ' } });
  });

  it('declines, and stops ringing when answered on another device', async () => {
    await emit('onCallIncoming', { callId: 'call-1', conversationId: 'conv-1', fromUserId: 'u2' });
    await store().declineCall();
    expect(mockSocket.callReject).toHaveBeenCalledWith('call-1');
    expect(store().status).toBe('idle');
    await emit('onCallIncoming', { callId: 'call-2', conversationId: 'conv-1', fromUserId: 'u2' });
    await emit('onCallEnded', { callId: 'call-2', conversationId: 'conv-1', reason: 'answered_elsewhere' });
    expect(store().status).toBe('idle');
    expect(mockAudio.stop).toHaveBeenCalled();
  });

  it('ends a live call when the socket drops', async () => {
    await emit('onCallIncoming', { callId: 'call-1', conversationId: 'conv-1', fromUserId: 'u2' });
    await emit('onStatusChange', false);
    expect(store()).toMatchObject({ status: 'ended', endInfo: { title: 'Mất kết nối máy chủ' } });
  });
});

describe('ringing on the phone while the app is closed or in the background (PO 29/11/2026)', () => {
  const incoming = (callId = 'call-7') => emit('onCallIncoming', { callId, conversationId: 'conv-7', fromUserId: 'u2' });

  it('does not ring in the app while in the background (the call notification rings), and rings once back in front', async () => {
    mockAppState.currentState = 'background';
    await incoming();
    expect(store().status).toBe('incoming');
    expect(mockAudio.startRingtone).not.toHaveBeenCalled();
    mockAppState.currentState = 'active';
    for (const listener of mockAppState.listeners) listener('active');
    for (const listener of mockAppState.listeners) listener('active');
    expect(mockAudio.startRingtone).toHaveBeenCalledTimes(1);
  });

  it('"Nghe" pressed before the app was ready answers that call as soon as it rings in the app', async () => {
    handleCallIntent({ action: 'answer', callId: 'call-7', conversationId: 'conv-7' });
    mockSocket.callAccept.mockResolvedValue({ ok: true });
    await incoming();
    await Promise.resolve();
    expect(mockSocket.callAccept).toHaveBeenCalledWith('call-7');
    expect(mockAudio.startRingtone).not.toHaveBeenCalled();
  });

  it('"Từ chối" declines that call and steps the app back when the notification opened the app', async () => {
    handleCallIntent({ action: 'decline', callId: 'call-7', conversationId: 'conv-7', leaveAfter: true });
    await incoming();
    await Promise.resolve();
    await Promise.resolve();
    expect(mockSocket.callReject).toHaveBeenCalledWith('call-7');
    expect(store().status).toBe('idle');
    expect(mockExitApp).toHaveBeenCalled();
  });

  it('"Từ chối" on the notification while the app is open declines but keeps the app open (bug 400)', async () => {
    await incoming('call-9');
    handleCallIntent({ action: 'decline', callId: 'call-9', conversationId: 'conv-7', leaveAfter: false });
    await Promise.resolve();
    await Promise.resolve();
    expect(mockSocket.callReject).toHaveBeenCalledWith('call-9');
    expect(store().status).toBe('idle');
    expect(mockExitApp).not.toHaveBeenCalled();
  });

  it('applies a button at once when that call already rings in the app, and never to another call', async () => {
    await incoming('call-8');
    handleCallIntent({ action: 'answer', callId: 'other', conversationId: 'conv-7' });
    expect(mockSocket.callAccept).not.toHaveBeenCalled();
    mockSocket.callAccept.mockResolvedValue({ ok: true });
    handleCallIntent({ action: 'answer', callId: 'call-8', conversationId: 'conv-7' });
    await Promise.resolve();
    expect(mockSocket.callAccept).toHaveBeenCalledWith('call-8');
  });

  it('a plain tap only opens the app: the call keeps ringing there', async () => {
    handleCallIntent({ action: 'show', callId: 'call-7', conversationId: 'conv-7' });
    await incoming();
    expect(store().status).toBe('incoming');
    expect(mockAudio.startRingtone).toHaveBeenCalledTimes(1);
  });
});

describe('bug 400: double tap and a microphone refused for good', () => {
  it('a second tap while the first call is still starting does not start another call', async () => {
    let releaseMic!: () => void;
    mockMedia.acquireMicrophone.mockImplementationOnce(() => new Promise<void>((resolve) => { releaseMic = resolve; }));
    mockSocket.callInvite.mockResolvedValue({ ok: true, callId: 'call-1' });
    const first = store().startCall('conv-1', { name: 'Thợ Hai', role: 'Kỹ thuật viên' });
    const second = store().startCall('conv-1', { name: 'Thợ Hai', role: 'Kỹ thuật viên' });
    releaseMic();
    await Promise.all([first, second]);
    expect(mockMedia.acquireMicrophone).toHaveBeenCalledTimes(1);
    expect(mockSocket.callInvite).toHaveBeenCalledTimes(1);
    expect(store()).toMatchObject({ status: 'outgoing', callId: 'call-1' });
  });

  it('offers "Mở Cài đặt" when the microphone is refused for good', async () => {
    mockMedia.acquireMicrophone.mockRejectedValueOnce(new CallMediaError('permission-denied', 'Bạn chưa cho FixHome dùng micro.', true));
    await store().startCall('conv-1');
    expect(mockShowPermissionProblem).toHaveBeenCalledWith('Gọi thoại', expect.any(String), true);
    expect(store().notice).toBeNull();
    expect(mockSocket.callInvite).not.toHaveBeenCalled();
  });

  it('keeps the short notice when the microphone can still be asked for', async () => {
    mockMedia.acquireMicrophone.mockRejectedValueOnce(new CallMediaError('permission-denied', 'Bạn chưa cho FixHome dùng micro.'));
    await store().startCall('conv-1');
    expect(mockShowPermissionProblem).not.toHaveBeenCalled();
    expect(store().notice).toBe('Bạn chưa cho FixHome dùng micro.');
  });
});

describe('hanging up before the server answers the invite (27/12)', () => {
  it('cancels the call the server opens afterwards, so the other phone stops ringing', async () => {
    let answer!: (value: { ok: boolean; callId?: string }) => void;
    mockSocket.callInvite.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const starting = store().startCall('conv-1', { name: 'Thợ Hai', role: 'Kỹ thuật viên' });
    await jest.advanceTimersByTimeAsync(0);
    expect(store().status).toBe('outgoing');
    await store().hangUp();
    expect(store().status).toBe('idle');
    expect(mockSocket.callCancel).not.toHaveBeenCalled();
    answer({ ok: true, callId: 'late-call' });
    await starting;
    expect(mockSocket.callCancel).toHaveBeenCalledWith('late-call');
    expect(store()).toMatchObject({ status: 'idle', callId: null });
  });

  it('a refused or offline invite after hang-up shows no end screen', async () => {
    let answer!: (value: { ok: boolean; reason?: string }) => void;
    mockSocket.callInvite.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const starting = store().startCall('conv-1');
    await jest.advanceTimersByTimeAsync(0);
    await store().hangUp();
    answer({ ok: false, reason: 'offline' });
    await starting;
    expect(store().status).toBe('idle');
    expect(store().endInfo).toBeNull();
    expect(mockSocket.callCancel).not.toHaveBeenCalled();
  });

  it('a call that is not hung up keeps its id (happy path unchanged)', async () => {
    mockSocket.callInvite.mockResolvedValueOnce({ ok: true, callId: 'call-ok' });
    await store().startCall('conv-1');
    expect(store()).toMatchObject({ status: 'outgoing', callId: 'call-ok' });
    expect(mockSocket.callCancel).not.toHaveBeenCalled();
  });
});
