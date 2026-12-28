// src/services/chat-socket.service.ts
import { AppState, type AppStateStatus } from 'react-native';
import { io, Socket } from 'socket.io-client';
import { APP_CONFIG } from '../constants';
import { storageService } from './storage.service';
import { clearApiCache, refreshSession } from '../api/client';
import type { ChatMessage } from '../api/messaging.api';
import { useAuthStore } from '../store/auth.store';

export interface TypingEvent {
  conversationId: string;
  userId: string;
  isTyping: boolean;
}

/** Why a call ended, as the server says it (same contract as the web). */
export type CallEndReason =
  | 'rejected'
  | 'cancelled'
  | 'ended'
  | 'timeout'
  | 'disconnected'
  | 'busy'
  | 'answered_elsewhere';

export interface IncomingCallEvent { callId: string; conversationId: string; fromUserId: string }
export interface CallStepEvent { callId: string; conversationId?: string }
export interface CallMissedEvent { conversationId: string; fromUserId: string; reason: 'busy' }
export interface CallEndedEvent { callId: string; conversationId: string; reason: CallEndReason }
export interface CallSignalEvent<T> { callId: string; data: T }
export interface CallInviteResult {
  ok: boolean;
  callId?: string;
  reason?: 'invalid' | 'forbidden' | 'busy' | 'self_busy' | 'offline';
}
/** A STUN/TURN server handed over on connect:ready. */
export interface IceServer { urls: string | string[]; username?: string; credential?: string }
export interface SessionDescription { type: string; sdp: string }
export interface IceCandidateInit { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }

/** Server pushes that mean "something you may be looking at changed" (PO 18/10/2026), the same as the web's live updates. */
export const LIVE_EVENT_NAMES = [
  'order:updated', 'order:location', 'warranty:location', 'booking:updated', 'invitation:updated', 'notification:new', 'wallet:updated', 'realtime:resync',
] as const;
export type LiveEventName = (typeof LIVE_EVENT_NAMES)[number];
export interface LiveEvent {
  name: LiveEventName;
  /** e.g. `{serviceOrderId, bookingId, status, kinds?}` for order:updated; may be empty. */
  payload: Record<string, unknown>;
}

export interface ChatSocketHandlers {
  onLiveUpdate?: (event: LiveEvent) => void;
  onMessageNew?: (message: ChatMessage) => void;
  onMessageUpdated?: (message: ChatMessage) => void;
  onMessageDeleted?: (message: ChatMessage) => void;
  onConversationUpdated?: (payload: { conversationId: string }) => void;
  onTyping?: (event: TypingEvent) => void;
  onStatusChange?: (connected: boolean) => void;
  /** Support case chat (backend B7): arrives on the personal room, no join needed. Raw payload; screens normalize. */
  onSupportChatMessage?: (payload: { caseId?: unknown; channel?: unknown; message?: unknown }) => void;
  onSupportChatRead?: (payload: unknown) => void;
  /** A booking draft shown in a support thread changed (revised, withdrawn, accepted, declined). Raw payload; screens normalize. */
  onSupportChatDraft?: (payload: unknown) => void;
  /**
   * A support case changed after commit (backend F07: `{caseId, version, at}` only, on the personal room). A signal to read
   * that case again with a fresh GET; the payload is never merged into what the screen shows.
   */
  onSupportCaseUpdated?: (payload: { caseId: string; version: number | null }) => void;
  /**
   * Fired after the socket comes back. Nothing was pushed while it was down, so
   * a screen showing a thread must refetch instead of trusting what it holds.
   */
  onReconnected?: () => void;
  // Voice calls (PO 18/10/2026), the same events the web listens to.
  onCallIncoming?: (event: IncomingCallEvent) => void;
  onCallRinging?: (event: CallStepEvent) => void;
  onCallAccepted?: (event: CallStepEvent) => void;
  onCallMissed?: (event: CallMissedEvent) => void;
  onCallEnded?: (event: CallEndedEvent) => void;
  onCallOffer?: (event: CallSignalEvent<SessionDescription>) => void;
  onCallAnswer?: (event: CallSignalEvent<SessionDescription>) => void;
  onCallIce?: (event: CallSignalEvent<IceCandidateInit>) => void;
}

/** Server kicks in a row (expired token) answered by a refresh before giving up until the app comes back. */
export const MAX_AUTH_RECOVERIES = 2;

/** A call request the server never answers would leave a screen stuck ringing. */
export const CALL_ACK_TIMEOUT_MS = 8000;

/**
 * The gateway lives at the server root, not under the REST prefix, so the socket
 * URL is the API base with `/api/v1` stripped off.
 */
function socketOrigin(): string {
  return APP_CONFIG.API_BASE_URL.replace(/\/api\/v\d+\/?$/, '');
}

/**
 * One socket for the whole app. Screens subscribe and unsubscribe; the
 * connection itself survives navigation so a message that arrives while the user
 * is on the thread list still updates the list.
 */
class ChatSocketService {
  private socket: Socket | null = null;
  private handlers = new Set<ChatSocketHandlers>();
  private connecting: Promise<void> | null = null;
  /** Threads opened after connect; re-joined whenever the socket comes back. */
  private joined = new Set<string>();
  private hasConnectedOnce = false;
  /** Bumped by disconnect() so a connect() still reading the token never opens a socket for the old session. */
  private epoch = 0;
  private watchingSession = false;
  /** Handed over on connect:ready; empty is valid on one Wi-Fi network. */
  private ice: IceServer[] = [];
  /** The server cut the socket itself (expired token): socket.io will not reconnect on its own. */
  private kickedByServer = false;
  private authRecoveries = 0;
  private recovering: Promise<void> | null = null;
  private watchingAppState = false;

  get connected(): boolean {
    return this.socket?.connected ?? false;
  }

  get iceServers(): IceServer[] {
    return this.ice;
  }

  subscribe(handlers: ChatSocketHandlers): () => void {
    this.handlers.add(handlers);
    return () => {
      this.handlers.delete(handlers);
    };
  }

  private emitToHandlers<K extends keyof ChatSocketHandlers>(
    key: K,
    ...args: Parameters<NonNullable<ChatSocketHandlers[K]>>
  ): void {
    this.handlers.forEach((handler) => {
      const fn = handler[key] as ((...a: unknown[]) => void) | undefined;
      fn?.(...(args as unknown[]));
    });
  }

  /**
   * Resolves only once the socket is really connected. Several screens call this
   * while navigating; they must all wait on the same attempt, otherwise a later
   * caller sees `connected === false`, assumes there is no socket, and tears down
   * the one that is still completing its handshake -- taking any room join
   * already emitted on it with it.
   */
  async connect(): Promise<void> {
    // Logout, a forced sign-out and an account switch all bump sessionGeneration: drop the socket (and its
    // rooms) of the previous session so it never keeps receiving that user's messages and calls.
    if (!this.watchingSession) {
      this.watchingSession = true;
      useAuthStore.subscribe((state, previous) => {
        if (state.sessionGeneration !== previous.sessionGeneration) this.disconnect();
      });
    }
    if (!this.watchingAppState) {
      this.watchingAppState = true;
      AppState.addEventListener?.('change', (next: AppStateStatus) => {
        if (next === 'active') void this.resume();
      });
    }
    if (this.socket?.connected) return;
    if (this.connecting) return this.connecting;

    const epoch = this.epoch;
    this.connecting = new Promise<void>((resolve) => {
      void (async () => {
        const token = await storageService.getToken();
        if (!token || epoch !== this.epoch) {
          resolve();
          return;
        }

        this.socket?.removeAllListeners();
        this.socket?.disconnect();

        // The token goes in the handshake, never in the URL, so it stays out of logs.
        const socket = io(`${socketOrigin()}/chat`, {
          transports: ['websocket'],
          // Read on every (re)connect: a refreshed token must not be shadowed by the one captured here.
          auth: (cb: (data: { token: string }) => void) => {
            void storageService.getToken().then((fresh) => cb({ token: fresh || token }));
          },
          reconnection: true,
          reconnectionDelay: 1000,
          reconnectionDelayMax: 5000,
          timeout: 10000,
        });
        this.socket = socket;

        socket.on('connect', () => {
          this.emitToHandlers('onStatusChange', true);
          // A reconnect is a brand new server-side socket. It auto-joins the
          // threads that exist in the database, but a thread opened during this
          // session still has to be asked for again.
          this.joined.forEach((id) =>
            socket.emit('conversation:join', { conversationId: id }),
          );
          if (this.hasConnectedOnce) {
            clearApiCache(); // anything read from the 30 s cache may predate the outage
            this.emitToHandlers('onReconnected');
          }
          this.hasConnectedOnce = true;
          resolve();
        });
        socket.on('disconnect', (reason?: string) => {
          this.emitToHandlers('onStatusChange', false);
          // The gateway answers an expired token with `connect:error` and a server-side disconnect,
          // after which socket.io stops retrying. Refresh the token and reconnect.
          if (reason === 'io server disconnect') {
            this.kickedByServer = true;
            if (this.authRecoveries < MAX_AUTH_RECOVERIES) {
              this.authRecoveries += 1;
              void this.recoverAuth(socket);
            }
          }
        });
        socket.on('connect_error', () => {
          this.emitToHandlers('onStatusChange', false);
          // Never leave callers hanging; socket.io keeps retrying underneath.
          resolve();
        });

        socket.on('message:new', (m: ChatMessage) => {
          clearApiCache(); // the conversation list preview and unread count come from the cached GET
          this.emitToHandlers('onMessageNew', m);
        });
        socket.on('message:updated', (m: ChatMessage) =>
          this.emitToHandlers('onMessageUpdated', m),
        );
        socket.on('message:deleted', (m: ChatMessage) =>
          this.emitToHandlers('onMessageDeleted', m),
        );
        socket.on('conversation:updated', (p: { conversationId: string }) => {
          clearApiCache();
          this.emitToHandlers('onConversationUpdated', p);
        });
        socket.on('typing', (e: TypingEvent) => this.emitToHandlers('onTyping', e));
        // Support case chat (backend B7): the server sends these to this user's own room, so nothing is joined here.
        socket.on('support-chat:message', (p: { caseId?: unknown; channel?: unknown; message?: unknown }) => {
          clearApiCache(); // the thread and its unread count come from cached GETs
          this.emitToHandlers('onSupportChatMessage', p && typeof p === 'object' ? p : {});
        });
        socket.on('support-chat:read', (p: unknown) => this.emitToHandlers('onSupportChatRead', p));
        socket.on('support-chat:draft', (p: unknown) => {
          clearApiCache(); // the thread and the draft come from cached GETs
          this.emitToHandlers('onSupportChatDraft', p);
        });
        // Not a reason to clear the whole GET cache: the screen showing this case asks for it fresh.
        socket.on('support-case:updated', (p: unknown) => {
          const raw = p && typeof p === 'object' ? (p as Record<string, unknown>) : {};
          if (typeof raw.caseId !== 'string' || !raw.caseId) return;
          const version = typeof raw.version === 'number' && Number.isSafeInteger(raw.version) ? raw.version : null;
          this.emitToHandlers('onSupportCaseUpdated', { caseId: raw.caseId, version });
        });
        for (const name of LIVE_EVENT_NAMES) {
          socket.on(name, (payload: unknown) => {
            clearApiCache(); // server data changed: cached reads are stale
            this.emitToHandlers('onLiveUpdate', {
              name,
              payload: payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {},
            });
          });
        }
        socket.on('connect:ready', (payload: { iceServers?: IceServer[] }) => {
          this.ice = Array.isArray(payload?.iceServers) ? payload.iceServers : [];
          // Only an authenticated connection gets here.
          this.kickedByServer = false;
          this.authRecoveries = 0;
        });
        // Call signalling. The server addresses each of these from the call it
        // stored, so anything arriving here is for this account.
        socket.on('call:incoming', (e: IncomingCallEvent) => this.emitToHandlers('onCallIncoming', e));
        socket.on('call:ringing', (e: CallStepEvent) => this.emitToHandlers('onCallRinging', e));
        socket.on('call:accepted', (e: CallStepEvent) => this.emitToHandlers('onCallAccepted', e));
        socket.on('call:missed', (e: CallMissedEvent) => this.emitToHandlers('onCallMissed', e));
        socket.on('call:ended', (e: CallEndedEvent) => this.emitToHandlers('onCallEnded', e));
        socket.on('call:offer', (e: CallSignalEvent<SessionDescription>) => this.emitToHandlers('onCallOffer', e));
        socket.on('call:answer', (e: CallSignalEvent<SessionDescription>) => this.emitToHandlers('onCallAnswer', e));
        socket.on('call:ice', (e: CallSignalEvent<IceCandidateInit>) => this.emitToHandlers('onCallIce', e));
      })();
    });

    const attempt = this.connecting;
    try {
      await attempt;
    } finally {
      if (this.connecting === attempt) this.connecting = null;
    }
  }

  /** Refresh the access token through the shared path, then reopen the same socket (its `auth` reads the new token). */
  private recoverAuth(socket: Socket): Promise<void> {
    if (this.recovering) return this.recovering;
    const epoch = this.epoch;
    const run = (async () => {
      try {
        await refreshSession();
      } catch {
        // Offline or refused: wait for the next foreground (or the next API call that refreshes).
        return;
      }
      if (epoch !== this.epoch || this.socket !== socket || socket.connected) return;
      socket.connect();
    })();
    this.recovering = run;
    void run.finally(() => { if (this.recovering === run) this.recovering = null; });
    return run;
  }

  /**
   * Back in the foreground: a socket the server cut (expired token) is refreshed and reopened, a dropped one is
   * reopened, and a missing one is created while someone is signed in.
   */
  async resume(): Promise<void> {
    if (!useAuthStore.getState().isAuthenticated) return;
    const socket = this.socket;
    if (!socket) {
      await this.connect();
      return;
    }
    if (socket.connected) return;
    if (this.kickedByServer) {
      this.authRecoveries = 0;
      await this.recoverAuth(socket);
      return;
    }
    socket.connect();
  }

  /**
   * Threads created after connect (a new invitation) still need a room join.
   * The id is remembered so a reconnect does not silently drop the thread the
   * user is actually looking at.
   */
  joinConversation(conversationId: string): void {
    this.joined.add(conversationId);
    this.socket?.emit('conversation:join', { conversationId });
  }

  /**
   * Only stop tracking the room. The socket stays in it: the server already
   * limits rooms to threads this user belongs to, so holding the membership
   * costs nothing, while dropping and re-adding it opens a window where a
   * message has nowhere to land.
   */
  forgetConversation(conversationId: string): void {
    this.joined.delete(conversationId);
  }

  sendTyping(conversationId: string, isTyping: boolean): void {
    this.socket?.emit('typing', { conversationId, isTyping });
  }

  // --------------------------------------------------------- voice signalling

  /** Ring the other participant of a conversation; the server works out who. */
  callInvite(conversationId: string): Promise<CallInviteResult> {
    return this.emitWithAck<CallInviteResult>('call:invite', { conversationId });
  }

  /** Tell the caller this phone shows their call, so they hear it ring. */
  callRinging(callId: string): void {
    this.socket?.emit('call:ringing', { callId });
  }

  callAccept(callId: string): Promise<{ ok: boolean }> {
    return this.emitWithAck('call:accept', { callId });
  }

  callReject(callId: string): Promise<{ ok: boolean }> {
    return this.emitWithAck('call:reject', { callId });
  }

  callCancel(callId: string): Promise<{ ok: boolean }> {
    return this.emitWithAck('call:cancel', { callId });
  }

  callEnd(callId: string): Promise<{ ok: boolean }> {
    return this.emitWithAck('call:end', { callId });
  }

  sendOffer(callId: string, data: SessionDescription): void {
    this.socket?.emit('call:offer', { callId, data });
  }

  sendAnswer(callId: string, data: SessionDescription): void {
    this.socket?.emit('call:answer', { callId, data });
  }

  sendIceCandidate(callId: string, data: IceCandidateInit): void {
    this.socket?.emit('call:ice', { callId, data });
  }

  /** Every acknowledgement is bounded: no answer counts as a refusal. */
  private emitWithAck<T extends { ok: boolean }>(event: string, payload: Record<string, unknown>): Promise<T> {
    return new Promise((resolve) => {
      const socket = this.socket;
      if (!socket?.connected) {
        resolve({ ok: false, reason: 'invalid' } as unknown as T);
        return;
      }
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve({ ok: false, reason: 'invalid' } as unknown as T);
      }, CALL_ACK_TIMEOUT_MS);
      socket.emit(event, payload, (answer: T) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(answer && typeof answer === 'object' ? answer : ({ ok: false } as T));
      });
    });
  }

  disconnect(): void {
    this.epoch += 1;
    this.connecting = null;
    this.socket?.removeAllListeners();
    this.socket?.disconnect();
    this.socket = null;
    this.joined.clear();
    this.hasConnectedOnce = false;
    this.ice = [];
    this.kickedByServer = false;
    this.authRecoveries = 0;
    this.recovering = null;
  }
}

export const chatSocketService = new ChatSocketService();
