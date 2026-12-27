import { normalizeAssistedDraft, type AssistedDraft } from './assisted-booking-drafts.api';
import apiClient, { type FreshReadConfig } from './client';
import type { UploadProgressOptions } from './media.api';
import { privatePhotoSource } from './messaging.api';

/**
 * Chat with FixHome on one of the reader's own support cases (backend B7, SM 18/12/2026). The customer and the
 * technician each have their own thread with the manager side; the manager always shows as "FixHome". Separate
 * from the booking chat (`messaging.api.ts`).
 */

export type SupportChatChannel = 'customer' | 'technician';
export type SupportChatSenderRole = 'manager' | 'customer' | 'technician';
/** For a customer or technician only `case_closed` can come back; the others are the manager side's. */
export type SupportChatReadOnlyReason = 'case_closed' | 'technician_replaced' | 'unclaimed' | 'not_your_case' | 'admin_read_only';

export interface SupportChatChannelView {
  caseId: string;
  channel: SupportChatChannel;
  canSend: boolean;
  readOnlyReason: SupportChatReadOnlyReason | null;
  unreadCount: number;
  lastMessage: { id: string; senderRole: SupportChatSenderRole; preview: string; createdAt: string } | null;
  lastReadAt: string | null;
  /** When the manager holding the case last read this thread. */
  counterpartLastReadAt: string | null;
  /** FINAL F06: the message each read mark stops at (server order); null from an older server or a time-only mark. */
  lastReadMessageId: string | null;
  counterpartLastReadMessageId: string | null;
}

export interface SupportChatMessage {
  id: string;
  caseId: string;
  channel: SupportChatChannel;
  senderRole: SupportChatSenderRole;
  /** Null for FixHome's messages: the server hides the manager. */
  senderId: string | null;
  senderName: string | null;
  mine: boolean;
  content: string;
  /** Only on the reader's own messages. */
  clientMessageId: string | null;
  createdAt: string;
  /** The booking draft this message carries, as it is now; null for an ordinary message or from an older server. */
  assistedDraft: AssistedDraft | null;
  /** A private photo, read through `imageSource`; `content` is then only a stand-in for older apps. Null for text. */
  attachment: { kind: 'image'; mimeType: string } | null;
}

export interface SupportChatPage {
  /** Newest first. */
  data: SupportChatMessage[];
  /** Pass back as `before` for the next, older page; null when there is none. */
  nextBefore: string | null;
}

export interface SupportChatReadEvent {
  caseId: string;
  channel: SupportChatChannel;
  side: 'manager' | 'party';
  lastReadAt: string;
  /** FINAL F06 (V6 backend): the message the mark stops at; null for a time-only mark. */
  lastReadMessageId: string | null;
}

/** `support-chat:draft`: a draft already in the thread was revised, withdrawn, accepted or declined. */
export interface SupportChatDraftEvent { caseId: string; draft: AssistedDraft }

export const SUPPORT_CHAT_MAX_LENGTH = 2000;
export const SUPPORT_CHAT_MANAGER_LABEL = 'FixHome';

const CHANNELS = new Set(['customer', 'technician']);
const ROLES = new Set(['manager', 'customer', 'technician']);
const REASONS = new Set(['case_closed', 'technician_replaced', 'unclaimed', 'not_your_case', 'admin_read_only']);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const unwrap = (v: unknown): unknown => (isRecord(v) && 'data' in v ? v.data : v);
const str = (v: unknown, field: string): string => {
  if (typeof v !== 'string' || !v) throw new Error(`Phản hồi tin nhắn hỗ trợ không hợp lệ: thiếu ${field}.`);
  return v;
};
const optStr = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** Only a draft of this very case; a draft the app cannot read leaves the message as plain text. */
function draftOfCase(value: unknown, caseId: string): AssistedDraft | null {
  const draft = value ? normalizeAssistedDraft(value) : null;
  return draft && draft.caseId === caseId ? draft : null;
}

export function normalizeSupportChatMessage(value: unknown): SupportChatMessage {
  const raw = unwrap(value);
  if (!isRecord(raw)) throw new Error('Phản hồi tin nhắn hỗ trợ không hợp lệ.');
  if (!CHANNELS.has(String(raw.channel)) || !ROLES.has(String(raw.senderRole))) throw new Error('Phản hồi tin nhắn hỗ trợ không hợp lệ.');
  const senderRole = raw.senderRole as SupportChatSenderRole;
  return {
    id: str(raw.id, 'id'),
    caseId: str(raw.caseId, 'caseId'),
    channel: raw.channel as SupportChatChannel,
    senderRole,
    senderId: optStr(raw.senderId),
    // FixHome's messages always read as FixHome, whatever an older or misconfigured server sends.
    senderName: senderRole === 'manager' ? SUPPORT_CHAT_MANAGER_LABEL : optStr(raw.senderName),
    mine: raw.mine === true,
    content: typeof raw.content === 'string' ? raw.content : '',
    clientMessageId: optStr(raw.clientMessageId),
    createdAt: str(raw.createdAt, 'createdAt'),
    assistedDraft: raw.channel === 'customer' ? draftOfCase(raw.assistedDraft, str(raw.caseId, 'caseId')) : null,
    attachment: isRecord(raw.attachment) && raw.attachment.kind === 'image'
      ? { kind: 'image', mimeType: typeof raw.attachment.mimeType === 'string' ? raw.attachment.mimeType : '' } : null,
  };
}

export function normalizeSupportChatChannel(value: unknown): SupportChatChannelView {
  const raw = unwrap(value);
  if (!isRecord(raw) || !CHANNELS.has(String(raw.channel))) throw new Error('Phản hồi kênh hỗ trợ không hợp lệ.');
  const last = isRecord(raw.lastMessage) ? raw.lastMessage : null;
  const reason = REASONS.has(String(raw.readOnlyReason)) ? (raw.readOnlyReason as SupportChatReadOnlyReason) : null;
  return {
    caseId: str(raw.caseId, 'caseId'),
    channel: raw.channel as SupportChatChannel,
    // Never more permissive than the server: anything but an explicit true is read-only.
    canSend: raw.canSend === true,
    readOnlyReason: reason,
    unreadCount: typeof raw.unreadCount === 'number' && Number.isInteger(raw.unreadCount) && raw.unreadCount > 0 ? raw.unreadCount : 0,
    lastMessage: last && typeof last.id === 'string' && ROLES.has(String(last.senderRole))
      ? { id: last.id, senderRole: last.senderRole as SupportChatSenderRole, preview: typeof last.preview === 'string' ? last.preview : '', createdAt: String(last.createdAt ?? '') }
      : null,
    lastReadAt: optStr(raw.lastReadAt),
    counterpartLastReadAt: optStr(raw.counterpartLastReadAt),
    lastReadMessageId: optStr(raw.lastReadMessageId),
    counterpartLastReadMessageId: optStr(raw.counterpartLastReadMessageId),
  };
}

export function normalizeSupportChatReadEvent(value: unknown): SupportChatReadEvent | null {
  if (!isRecord(value) || typeof value.caseId !== 'string' || !CHANNELS.has(String(value.channel))) return null;
  if ((value.side !== 'manager' && value.side !== 'party') || typeof value.lastReadAt !== 'string') return null;
  return { caseId: value.caseId, channel: value.channel as SupportChatChannel, side: value.side, lastReadAt: value.lastReadAt,
    lastReadMessageId: typeof value.lastReadMessageId === 'string' && value.lastReadMessageId ? value.lastReadMessageId : null };
}

export function normalizeSupportChatDraftEvent(value: unknown): SupportChatDraftEvent | null {
  if (!isRecord(value) || typeof value.caseId !== 'string' || value.channel !== 'customer') return null;
  const draft = draftOfCase(value.draft, value.caseId);
  return draft ? { caseId: value.caseId, draft } : null;
}

/** Same shape as the booking chat's ids; the server only asks for 1-64 letters, digits, dash or underscore. */
export function newSupportChatClientId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

type HttpError = { response?: { status?: number; headers?: Record<string, unknown>; data?: { error?: { code?: string } } } } | null;

/** The case closed (or the server otherwise refuses this thread for writing). */
export function isSupportChatReadOnlyError(error: unknown): boolean {
  const r = (error as HttpError)?.response;
  return r?.status === 403 && r.data?.error?.code === 'SUPPORT_CHAT_READ_ONLY';
}

/** Seconds to wait after a 429, from Retry-After; null when it is not a 429 or the header is missing. */
export function supportChatRetryAfter(error: unknown): number | null {
  const r = (error as HttpError)?.response;
  if (r?.status !== 429) return null;
  const header = r.headers?.['retry-after'] ?? r.headers?.['Retry-After'];
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : null;
}

export function isSupportChatRateLimited(error: unknown): boolean {
  return (error as HttpError)?.response?.status === 429;
}

const base = (caseId: string) => `/support/cases/mine/${encodeURIComponent(caseId)}/chat`;

export const supportChatApi = {
  /** `fresh` skips the short GET cache: the right to send can change while the chat is open (V4 C1c). */
  async getChannel(caseId: string, options: { fresh?: boolean } = {}): Promise<SupportChatChannelView> {
    const config: FreshReadConfig = options.fresh ? { skipCache: true } : {};
    const response = await apiClient.get(base(caseId), config);
    return normalizeSupportChatChannel(response.data);
  },

  /** `fresh` skips the short GET cache for this read only (open, reconnect): the app-wide cache stays on (V4b M2). */
  async listMessages(caseId: string, query: { before?: string; limit?: number } = {}, options: { fresh?: boolean } = {}): Promise<SupportChatPage> {
    const params: Record<string, unknown> = { limit: query.limit ?? 30 };
    if (query.before) params.before = query.before;
    const config: FreshReadConfig = options.fresh ? { skipCache: true } : {};
    const response = await apiClient.get(`${base(caseId)}/messages`, { params, ...config });
    const body = response.data;
    if (!isRecord(body) || !Array.isArray(body.data)) throw new Error('Phản hồi tin nhắn hỗ trợ không hợp lệ.');
    const meta = isRecord(body.meta) ? body.meta : {};
    return { data: body.data.map(normalizeSupportChatMessage), nextBefore: optStr(meta.nextBefore) };
  },

  /** Retrying with the same clientMessageId returns the stored message instead of a second one. */
  async send(caseId: string, input: { content: string; clientMessageId: string }): Promise<{ message: SupportChatMessage; duplicate: boolean }> {
    const response = await apiClient.post(`${base(caseId)}/messages`, { content: input.content.trim(), clientMessageId: input.clientMessageId });
    const body = response.data;
    const meta = isRecord(body) && isRecord(body.meta) ? body.meta : {};
    return { message: normalizeSupportChatMessage(body), duplicate: meta.duplicate === true };
  },

  /** One photo. The same clientMessageId sent again returns the stored message, so a retry never posts it twice. */
  async sendImage(caseId: string, file: { uri: string; name: string; type: string }, clientMessageId: string,
    opts: UploadProgressOptions = {}): Promise<{ message: SupportChatMessage; duplicate: boolean }> {
    const form = new FormData();
    form.append('clientMessageId', clientMessageId);
    form.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
    const response = await apiClient.post(`${base(caseId)}/attachments`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
      // No fixed timeout with progress: the caller watches for a stall instead (weak connections).
      timeout: opts.onProgress ? 0 : 180_000,
      ...(opts.signal ? { signal: opts.signal } : {}),
      ...(opts.onProgress
        ? { onUploadProgress: (event: { loaded: number; total?: number }) => { if (event.total) opts.onProgress?.(event.loaded / event.total); } }
        : {}),
    });
    const body = response.data;
    const meta = isRecord(body) && isRecord(body.meta) ? body.meta : {};
    return { message: normalizeSupportChatMessage(body), duplicate: meta.duplicate === true };
  },

  /** Source for an `<Image>`: only the reader's own thread on this case answers, with the bearer token. */
  imageSource(caseId: string, messageId: string, attempt = 0): Promise<{ uri: string; headers: Record<string, string> }> {
    return privatePhotoSource(`${base(caseId)}/messages/${encodeURIComponent(messageId)}/attachment`, attempt);
  },

  /** V5: the read mark moves up to `throughMessageId` (the newest message seen), not to the server's "now". */
  async markRead(caseId: string, throughMessageId?: string): Promise<void> {
    await apiClient.post(`${base(caseId)}/read`, throughMessageId ? { throughMessageId } : undefined);
  },
};
