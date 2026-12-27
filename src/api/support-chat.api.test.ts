import apiClient from './client';
import {
  isSupportChatRateLimited,
  isSupportChatReadOnlyError,
  normalizeSupportChatChannel,
  normalizeSupportChatDraftEvent,
  normalizeSupportChatMessage,
  normalizeSupportChatReadEvent,
  supportChatApi,
  supportChatRetryAfter,
} from './support-chat.api';

// NOT RUN in this change (static checks only).

jest.mock('./client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

const api = apiClient as unknown as { get: jest.Mock; post: jest.Mock };
const CASE_ID = '22222222-2222-4222-8222-222222222222';
const message = {
  id: 'm1', caseId: CASE_ID, channel: 'customer', senderRole: 'manager', senderId: null, senderName: 'Nguyen Van A',
  mine: false, content: 'Chào bạn', clientMessageId: null, createdAt: '2026-12-18T02:00:00.000Z',
};

beforeEach(() => jest.resetAllMocks());

it('never shows a staff name: every manager message reads "FixHome"', () => {
  expect(normalizeSupportChatMessage(message).senderName).toBe('FixHome');
  expect(normalizeSupportChatMessage({ data: message }).id).toBe('m1');
});

it('allows sending only when the server says so', () => {
  const view = { caseId: CASE_ID, channel: 'customer', canSend: 'yes', readOnlyReason: 'case_closed', unreadCount: 2, lastMessage: null, lastReadAt: null, counterpartLastReadAt: null };
  const out = normalizeSupportChatChannel(view);
  expect(out.canSend).toBe(false);
  expect(out.readOnlyReason).toBe('case_closed');
  expect(out.unreadCount).toBe(2);
});

it('reads the read event and drops a malformed one', () => {
  expect(normalizeSupportChatReadEvent({ caseId: CASE_ID, channel: 'customer', side: 'manager', lastReadAt: '2026-12-18T02:00:00.000Z' })?.side).toBe('manager');
  expect(normalizeSupportChatReadEvent({ caseId: CASE_ID })).toBeNull();
});

it('lists newest first and passes the cursor back as before', async () => {
  api.get.mockResolvedValue({ data: { data: [message], meta: { nextBefore: 'm0' } } });
  const page = await supportChatApi.listMessages(CASE_ID, { before: 'm9' });
  expect(api.get).toHaveBeenCalledWith(`/support/cases/mine/${CASE_ID}/chat/messages`, { params: { limit: 30, before: 'm9' } });
  expect(page.nextBefore).toBe('m0');
});

it('sends with the given clientMessageId so a retry is not a second message', async () => {
  api.post.mockResolvedValue({ data: { data: { ...message, senderRole: 'customer', mine: true, clientMessageId: 'c-1' }, meta: { duplicate: true } } });
  const out = await supportChatApi.send(CASE_ID, { content: '  Xin chào  ', clientMessageId: 'c-1' });
  expect(api.post).toHaveBeenCalledWith(`/support/cases/mine/${CASE_ID}/chat/messages`, { content: 'Xin chào', clientMessageId: 'c-1' });
  expect(out.duplicate).toBe(true);
});

it('recognises read-only and rate-limit errors and reads Retry-After', () => {
  expect(isSupportChatReadOnlyError({ response: { status: 403, data: { error: { code: 'SUPPORT_CHAT_READ_ONLY' } } } })).toBe(true);
  expect(isSupportChatReadOnlyError({ response: { status: 403, data: { error: { code: 'FORBIDDEN' } } } })).toBe(false);
  const limited = { response: { status: 429, headers: { 'retry-after': '12' } } };
  expect(isSupportChatRateLimited(limited)).toBe(true);
  expect(supportChatRetryAfter(limited)).toBe(12);
  expect(supportChatRetryAfter({ response: { status: 429, headers: {} } })).toBeNull();
});

it('V5: markRead sends throughMessageId when given, no body otherwise (old behaviour)', async () => {
  api.post.mockResolvedValue({ data: { data: null } });
  await supportChatApi.markRead(CASE_ID, 'm-9');
  expect(api.post).toHaveBeenLastCalledWith(`/support/cases/mine/${CASE_ID}/chat/read`, { throughMessageId: 'm-9' });
  await supportChatApi.markRead(CASE_ID);
  expect(api.post).toHaveBeenLastCalledWith(`/support/cases/mine/${CASE_ID}/chat/read`, undefined);
});

describe('assistedDraft (27/12/2026)', () => {
  const draft = { id: 'd-1', caseId: CASE_ID, status: 'PENDING', version: 1, kind: 'booking', schedule: { mode: 'scheduled', date: '2026-12-30', slot: 'morning' },
    quote: { lines: [], computedAt: null, fingerprint: 'fp' }, contextNote: null, expiresAt: '2026-12-29T01:00:00.000Z', bookingId: null, visitGroupId: null };

  it('is null when the field is absent (older server), unreadable, of another case or on the technician thread', () => {
    expect(normalizeSupportChatMessage(message).assistedDraft).toBeNull();
    expect(normalizeSupportChatMessage({ ...message, assistedDraft: { id: 'd-1' } }).assistedDraft).toBeNull();
    expect(normalizeSupportChatMessage({ ...message, assistedDraft: { ...draft, caseId: 'other' } }).assistedDraft).toBeNull();
    expect(normalizeSupportChatMessage({ ...message, channel: 'technician', assistedDraft: draft }).assistedDraft).toBeNull();
    expect(normalizeSupportChatMessage({ ...message, assistedDraft: draft }).assistedDraft).toMatchObject({ id: 'd-1', status: 'PENDING', schedule: { date: '2026-12-30', slot: 'morning' } });
  });

  it('reads the draft event and drops a malformed one', () => {
    expect(normalizeSupportChatDraftEvent({ caseId: CASE_ID, channel: 'customer', draft })?.draft.id).toBe('d-1');
    expect(normalizeSupportChatDraftEvent({ caseId: CASE_ID, channel: 'customer' })).toBeNull();
    expect(normalizeSupportChatDraftEvent(null)).toBeNull();
  });
});
