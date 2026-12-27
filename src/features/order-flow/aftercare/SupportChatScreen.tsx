import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import BackButton from '../../../components/BackButton';
import { useKeyboardInset } from '../../../hooks/useKeyboardInset';
import { chatSocketService } from '../../../services/chat-socket.service';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { vnTimeString } from '../../../utils/vn-time';
import {
  isSupportChatRateLimited,
  isSupportChatReadOnlyError,
  newSupportChatClientId,
  normalizeSupportChatDraftEvent,
  normalizeSupportChatMessage,
  normalizeSupportChatReadEvent,
  supportChatApi,
  supportChatRetryAfter,
  SUPPORT_CHAT_MAX_LENGTH,
  type SupportChatChannelView,
  type SupportChatMessage,
} from '../../../api/support-chat.api';
import type { AssistedDraft } from '../../../api/assisted-booking-drafts.api';
import { AssistedDraftChatCard } from '../../support/AssistedDraftCard';
import { useSupportCaseLive } from './useSupportCaseLive';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { isServerRefusal } from '../../../screens/customer/customer-request-outcome';
import ChatAttachmentView from '../../../screens/chat/ChatAttachmentView';
import { AttachmentProblem, attachmentProblem, IMAGE_TOO_LARGE, pickChatAttachment, prepareChatPhoto, type PickedAttachment } from '../../../screens/chat/chat-attachment';
import { uploadWithRetry } from '../../../services/upload-retry';
import { showPermissionProblem } from '../../../utils/permission-settings';

/** A message typed here that the server has not confirmed yet. Retried with the same clientMessageId. */
interface Pending {
  clientMessageId: string;
  content: string;
  /** `waiting`: a photo picked while the right to send is being read again; it goes once the answer allows it. */
  status: 'waiting' | 'sending' | 'failed';
  note: string | null;
  photo?: PickedAttachment;
  progress?: number;
  /** The server or the phone refused this very photo: sending it again would fail the same way. */
  final?: boolean;
}

const PHOTO = { kind: 'image' } as const;

type Row = { kind: 'message'; message: SupportChatMessage } | { kind: 'pending'; pending: Pending };

const byNewest = (a: SupportChatMessage, b: SupportChatMessage) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (b.id > a.id ? 1 : -1);

/**
 * FINAL F06: whether the other side has read up to `mine`. A mark that names a message is placed by that message in the
 * timeline (the server's order), never by comparing clock times rounded to the millisecond; when that message is not loaded,
 * only a mark strictly later than `mine` counts. A time-only mark (older server or app) keeps the old time rule.
 */
export function supportChatSeen(messages: readonly SupportChatMessage[], mine: SupportChatMessage | undefined,
  mark: { at: string | null; messageId: string | null }): boolean {
  if (!mine || !mark.at) return false;
  if (!mark.messageId) return Date.parse(mark.at) >= Date.parse(mine.createdAt);
  if (mark.messageId === mine.id) return true;
  const readIndex = messages.findIndex(m => m.id === mark.messageId);
  if (readIndex >= 0) return messages.findIndex(m => m.id === mine.id) >= readIndex;
  return Date.parse(mark.at) > Date.parse(mine.createdAt);
}

/** Adds or replaces by id, newest first. A read that started before a draft event keeps the newer state of that draft. */
export function mergeSupportMessages(current: readonly SupportChatMessage[], incoming: readonly SupportChatMessage[]): SupportChatMessage[] {
  const map = new Map(current.map(m => [m.id, m]));
  incoming.forEach(m => {
    const shown = map.get(m.id)?.assistedDraft;
    map.set(m.id, shown && m.assistedDraft?.id === shown.id && shown.version > m.assistedDraft.version ? { ...m, assistedDraft: shown } : m);
  });
  return [...map.values()].sort(byNewest);
}

/** `support-chat:draft`: every message of that draft carries its new state; an older version never replaces a newer one. */
export function applyDraftToMessages(current: SupportChatMessage[], draft: AssistedDraft): SupportChatMessage[] {
  if (!current.some(m => m.assistedDraft?.id === draft.id && m.assistedDraft.version <= draft.version)) return current;
  return current.map(m => (m.assistedDraft?.id === draft.id && m.assistedDraft.version <= draft.version ? { ...m, assistedDraft: draft } : m));
}

/** A draft can have several messages (sent, then revised): only the newest one shows the card. Messages are newest first. */
export function draftCardMessageIds(messages: readonly SupportChatMessage[]): ReadonlySet<string> {
  const byDraft = new Map<string, string>();
  messages.forEach(m => { if (m.assistedDraft && !byDraft.has(m.assistedDraft.id)) byDraft.set(m.assistedDraft.id, m.id); });
  return new Set(byDraft.values());
}

/**
 * A fresh newest page joined to what is on screen (reconnect, reopen): merged by id when it reaches what is shown, so older
 * pages and the scroll position stay; replaced when it does not (more was missed than one page), so no gap is hidden.
 */
export function joinNewestPage(current: readonly SupportChatMessage[], currentBefore: string | null,
  page: { data: SupportChatMessage[]; nextBefore: string | null }): { messages: SupportChatMessage[]; nextBefore: string | null } {
  if (!current.length) return { messages: [...page.data].sort(byNewest), nextBefore: page.nextBefore };
  const newestShown = Math.max(...current.map(m => Date.parse(m.createdAt)));
  const oldestFetched = page.data.length ? Math.min(...page.data.map(m => Date.parse(m.createdAt))) : -Infinity;
  if (page.nextBefore && oldestFetched > newestShown) return { messages: [...page.data].sort(byNewest), nextBefore: page.nextBefore };
  return { messages: mergeSupportMessages(current, page.data), nextBefore: currentBefore };
}

/**
 * V4b M2: one rule for Gửi, Gửi lại and the handler behind them. Writing waits while the right to send is being read
 * again, and stops when the thread is not ready or the server said read-only.
 */
export function supportChatCanWrite(phase: string, channel: Pick<SupportChatChannelView, 'canSend'> | null, checking: boolean): boolean {
  return phase === 'ready' && !!channel?.canSend && !checking;
}

/** The note shown under a message that did not go out. */
export function failedSendNote(error: unknown): string {
  if (isSupportChatRateLimited(error)) {
    const seconds = supportChatRetryAfter(error);
    return seconds ? `Gửi quá nhanh. Thử lại sau ${seconds} giây.` : 'Gửi quá nhanh. Thử lại sau ít giây.';
  }
  // A clear refusal (text not allowed...) gives the server's reason: sending the same text again would fail the same way.
  if (isServerRefusal(error)) return extractApiErrorMessage(error, 'Tin nhắn chưa hợp lệ. Hãy sửa nội dung rồi gửi lại.');
  return 'Chưa gửi được. Bấm để gửi lại.';
}

/** The note under a photo that did not go out; `final` when only another photo can help. */
export function failedPhotoNote(error: unknown): { note: string; final: boolean } {
  if (error instanceof AttachmentProblem) return { note: error.message, final: true };
  if (isSupportChatRateLimited(error)) return { note: failedSendNote(error), final: false };
  const status = (error as { response?: { status?: number } })?.response?.status;
  if (status === 401) return { note: 'Phiên đăng nhập đã hết. Hãy đăng nhập lại rồi thử lại.', final: false };
  if (status === 413) return { note: IMAGE_TOO_LARGE, final: true };
  if (status === 400 || status === 415 || status === 422) return { note: 'Ảnh này không đọc được, vui lòng chọn ảnh khác.', final: true };
  if (isServerRefusal(error)) return { note: extractApiErrorMessage(error, 'Không gửi được ảnh này.'), final: true };
  return { note: 'Chưa gửi được ảnh. Hãy thử lại khi mạng ổn hơn.', final: false };
}

/**
 * "Nhắn hỗ trợ": the reader's own thread with FixHome on one support case (backend B7). Text and photos. A closed case is
 * read-only. Separate from the booking chat with the technician or customer.
 */
export default function SupportChatScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const caseId = String(route.params?.caseId ?? '');
  const focused = useIsFocused();
  const keyboardInset = useKeyboardInset();
  const [channel, setChannel] = useState<SupportChatChannelView | null>(null);
  const [messages, setMessages] = useState<SupportChatMessage[]>([]);
  const [pending, setPending] = useState<Pending[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'missing'>('loading');
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState('');
  // The text as typed, read synchronously by Gửi: a second tap before the re-render finds it empty and sends nothing.
  const draftRef = useRef('');
  const changeDraft = useCallback((text: string) => { draftRef.current = text; setDraft(text); }, []);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const generation = useRef(0);
  // V4 C1c: while the right to send is being read again (case changed, technician replaced, back in the foreground),
  // sending waits for the fresh answer. The draft stays.
  const [checking, setChecking] = useState(false);
  // A read failed for a network reason: what is shown may be old, writing stays locked until a read succeeds.
  const [stale, setStale] = useState(false);
  const channelToken = useRef(0);
  // The latest values for async reads that finish later (merge on reconnect).
  const messagesRef = useRef(messages);
  const nextBeforeRef = useRef(nextBefore);
  const phaseRef = useRef(phase);
  useEffect(() => { messagesRef.current = messages; nextBeforeRef.current = nextBefore; phaseRef.current = phase; },
    [messages, nextBefore, phase]);
  // V6 CHAT-02: a full re-read (reconnect, foreground retry) is running: shown at once, writing waits for its answer.
  const [reloading, setReloading] = useState(false);
  const canWrite = supportChatCanWrite(phase, channel, checking || reloading);
  const canWriteRef = useRef(canWrite);
  useEffect(() => { canWriteRef.current = canWrite; }, [canWrite]);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    if (phaseRef.current === 'ready') setReloading(true);
    try {
      const [view, page] = await Promise.all([supportChatApi.getChannel(caseId, { fresh: true }),
        supportChatApi.listMessages(caseId, {}, { fresh: true })]);
      if (mine !== generation.current || view.caseId !== caseId) return;
      setChannel(view);
      setStale(false);
      // Keep older pages and the reading position; a message confirmed while away drops its pending copy.
      const joined = joinNewestPage(messagesRef.current, nextBeforeRef.current, page);
      setMessages(joined.messages);
      setNextBefore(joined.nextBefore);
      const confirmed = new Set(page.data.map(m => m.clientMessageId).filter(Boolean));
      if (confirmed.size) setPending(current => current.filter(p => !confirmed.has(p.clientMessageId)));
      setPhase('ready');
    } catch (error) {
      if (mine !== generation.current) return;
      const status = (error as { response?: { status?: number } })?.response?.status;
      if (status === 403 || status === 404) { setPhase('missing'); setMessages([]); setPending([]); setChannel(null); }
      // A network error after a first good read keeps the thread, read-only until the next answer.
      else if (messagesRef.current.length || phaseRef.current === 'ready') {
        setStale(true);
        setChannel(current => (current ? { ...current, canSend: false } : current));
      } else setPhase('error');
    } finally {
      if (mine === generation.current) setReloading(false);
    }
  }, [caseId]);

  useEffect(() => { void load(); }, [load]);

  /** Reads only this thread's state (canSend, readOnlyReason) again, fresh; never the messages, never marks read. */
  const refreshChannel = useCallback(async () => {
    const mine = ++channelToken.current;
    const forGeneration = generation.current;
    setChecking(true);
    try {
      const view = await supportChatApi.getChannel(caseId, { fresh: true });
      if (mine !== channelToken.current || forGeneration !== generation.current || view.caseId !== caseId) return;
      setChannel(view);
      setStale(false);
    } catch (error) {
      if (mine !== channelToken.current || forGeneration !== generation.current) return;
      const status = (error as { response?: { status?: number } })?.response?.status;
      // Lost access: clear the thread from view. A network error keeps it, read-only until the next answer.
      if (status === 403 || status === 404) { setPhase('missing'); setMessages([]); setPending([]); }
      else { setStale(true); setChannel(current => (current ? { ...current, canSend: false } : current)); }
    } finally {
      if (mine === channelToken.current) setChecking(false);
    }
  }, [caseId]);

  /** Coming back from the draft's confirmation: its card may have changed while the socket was down. Quiet; the channel read above reports errors. */
  const rereadNewest = useCallback(async () => {
    const mine = generation.current;
    try {
      const page = await supportChatApi.listMessages(caseId, {}, { fresh: true });
      if (mine !== generation.current) return;
      const joined = joinNewestPage(messagesRef.current, nextBeforeRef.current, page);
      setMessages(joined.messages);
      setNextBefore(joined.nextBefore);
    } catch { /* keep what is shown */ }
  }, [caseId]);

  // The case's own update event, foreground and reconnect: the right to send may have changed while this screen is open.
  useSupportCaseLive(caseId, () => { void refreshChannel(); }, phase === 'ready');
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (focused && !wasFocused.current && phase === 'ready') { void refreshChannel(); void rereadNewest(); }
    wasFocused.current = focused;
  }, [focused, phase, refreshChannel, rereadNewest]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setAppActive(state === 'active'));
    return () => sub.remove();
  }, []);

  // V4b M2 / V5: read only while the reader is actually looking: this screen focused, the app in the foreground, and only up
  // to the newest message rendered inside the visible part of the list. The read mark goes to that message
  // (throughMessageId), never to "now": what arrived after it, or sits above the scroll position, stays unread.
  const [visibleIds, setVisibleIds] = useState<ReadonlySet<string>>(() => new Set());
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: { key: string; isViewable: boolean }[] }) => {
    setVisibleIds(new Set(viewableItems.filter(v => v.isViewable).map(v => String(v.key))));
  }).current;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 60, minimumViewTime: 250 }).current;
  // Newest first: the first visible one is the newest seen. Only worth sending when an incoming message is at or below it.
  const seenIndex = messages.findIndex(m => visibleIds.has(m.id));
  const throughId = seenIndex >= 0 && messages.slice(seenIndex).some(m => !m.mine) ? messages[seenIndex].id : null;
  const acked = useRef<string | null>(null);
  useEffect(() => {
    if (!focused || !appActive || phase !== 'ready' || !throughId || acked.current === throughId) return;
    // The server mark only moves forward; an older message than the last one sent adds nothing.
    const previous = acked.current ? messages.findIndex(m => m.id === acked.current) : -1;
    if (previous >= 0 && previous <= messages.findIndex(m => m.id === throughId)) return;
    acked.current = throughId;
    void supportChatApi.markRead(caseId, throughId).catch(() => {
      // Not recorded: the next time it is on screen asks again.
      if (acked.current === throughId) acked.current = null;
    });
  }, [caseId, focused, appActive, phase, throughId, messages]);

  useEffect(() => {
    void chatSocketService.connect();
    return chatSocketService.subscribe({
      onSupportChatMessage: payload => {
        if (payload.caseId !== caseId) return;
        let message: SupportChatMessage;
        try { message = normalizeSupportChatMessage(payload.message); } catch { return; }
        setMessages(current => mergeSupportMessages(current, [message]));
        if (message.clientMessageId) setPending(current => current.filter(p => p.clientMessageId !== message.clientMessageId));
      },
      onSupportChatRead: payload => {
        const event = normalizeSupportChatReadEvent(payload);
        if (!event || event.caseId !== caseId || event.side !== 'manager') return;
        setChannel(current => (current ? { ...current, counterpartLastReadAt: event.lastReadAt, counterpartLastReadMessageId: event.lastReadMessageId } : current));
      },
      onSupportChatDraft: payload => {
        const event = normalizeSupportChatDraftEvent(payload);
        if (event && event.caseId === caseId) setMessages(current => applyDraftToMessages(current, event.draft));
      },
      // Nothing was pushed while the socket was down.
      onReconnected: () => { void load(); },
    });
  }, [caseId, load]);

  // One request per message at a time: a second tap or a retry while it is in flight sends nothing.
  const inFlight = useRef(new Set<string>());
  // Uploads under way, stopped when the screen closes or the person drops the photo.
  const uploads = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const running = uploads.current;
    return () => { running.forEach(c => c.abort()); running.clear(); };
  }, []);
  const deliverPhoto = useCallback(async (item: Pending, photo: PickedAttachment) => {
    const controller = new AbortController();
    uploads.current.set(item.clientMessageId, controller);
    try {
      const file = await prepareChatPhoto(photo);
      return await uploadWithRetry(({ onProgress, signal }) => supportChatApi.sendImage(caseId, file, item.clientMessageId, { onProgress, signal }), {
        signal: controller.signal,
        onProgress: progress => setPending(current => current.map(p => (p.clientMessageId === item.clientMessageId ? { ...p, progress } : p))),
      });
    } finally {
      uploads.current.delete(item.clientMessageId);
    }
  }, [caseId]);

  const deliver = useCallback(async (item: Pending) => {
    if (inFlight.current.has(item.clientMessageId)) return;
    inFlight.current.add(item.clientMessageId);
    setPending(current => current.map(p => (p.clientMessageId === item.clientMessageId ? { ...p, status: 'sending', note: null, progress: 0 } : p)));
    try {
      const { message } = await (item.photo ? deliverPhoto(item, item.photo)
        : supportChatApi.send(caseId, { content: item.content, clientMessageId: item.clientMessageId }));
      setMessages(current => mergeSupportMessages(current, [message]));
      setPending(current => current.filter(p => p.clientMessageId !== item.clientMessageId));
    } catch (error) {
      if (isSupportChatReadOnlyError(error)) {
        // The case closed meanwhile: keep the text visible, stop offering to send, and read the thread state again.
        setPending(current => current.map(p => (p.clientMessageId === item.clientMessageId ? { ...p, status: 'failed', note: `Yêu cầu đã đóng, ${item.photo ? 'ảnh' : 'tin'} chưa được gửi.` } : p)));
        setChannel(current => (current ? { ...current, canSend: false, readOnlyReason: 'case_closed' } : current));
        void load();
        return;
      }
      setPending(current => current.map(p => (p.clientMessageId === item.clientMessageId
        ? { ...p, status: 'failed', ...(item.photo ? failedPhotoNote(error) : { note: failedSendNote(error) }) } : p)));
    } finally {
      inFlight.current.delete(item.clientMessageId);
    }
  }, [caseId, load, deliverPhoto]);

  // Coming back from the camera or the library re-reads the right to send, so a fresh photo waits for that answer.
  useEffect(() => {
    if (canWrite) pending.filter(p => p.status === 'waiting').forEach(p => { void deliver(p); });
  }, [canWrite, pending, deliver]);

  /** Gửi lại: the same guard as Gửi, checked again in the handler, with the same clientMessageId and text. */
  const retry = (item: Pending) => {
    if (!canWriteRef.current || item.status !== 'failed' || item.final) return;
    void deliver(item);
  };

  const drop = (item: Pending) => {
    uploads.current.get(item.clientMessageId)?.abort();
    setPending(current => current.filter(p => p.clientMessageId !== item.clientMessageId));
  };

  // The photos sent from this screen, shown from the phone instead of being downloaded again.
  const [sentPhotos, setSentPhotos] = useState<Readonly<Record<string, string>>>({});
  const pickPhoto = async (source: 'library' | 'camera-photo') => {
    try {
      const { picked, problem, needsSettings } = await pickChatAttachment(source, { photosOnly: true });
      if (problem) { showPermissionProblem('Chưa gửi được', problem, needsSettings === true); return; }
      if (!picked) return;
      const refused = picked.kind !== 'image' || attachmentProblem(picked, { willShrink: true });
      if (refused) { Alert.alert('Chưa gửi được', 'Chỉ gửi được ảnh JPG, PNG hoặc WebP.'); return; }
      const clientMessageId = newSupportChatClientId();
      setSentPhotos(current => ({ ...current, [clientMessageId]: picked.uri }));
      setPending(current => [{ clientMessageId, content: '', status: 'waiting', note: null, photo: picked }, ...current]);
    } catch {
      Alert.alert('Chưa gửi được', 'Không mở được thư viện hoặc camera. Vui lòng thử lại.');
    }
  };
  const openPhotoMenu = () => {
    if (!canWriteRef.current) return;
    Alert.alert('Gửi ảnh', 'Chỉ bạn và FixHome xem được ảnh này. Ảnh tối đa 10 MB.', [
      { text: 'Thư viện', onPress: () => void pickPhoto('library') },
      { text: 'Chụp ảnh', onPress: () => void pickPhoto('camera-photo') },
      { text: 'Hủy', style: 'cancel' },
    ], { cancelable: true });
  };
  const photoSource = useCallback((messageId: string, attempt: number) => supportChatApi.imageSource(caseId, messageId, attempt), [caseId]);

  const send = () => {
    const content = draftRef.current.trim();
    if (!content || !canWriteRef.current) return;
    const item: Pending = { clientMessageId: newSupportChatClientId(), content, status: 'sending', note: null };
    setPending(current => [item, ...current]);
    changeDraft('');
    void deliver(item);
  };

  const loadOlder = async () => {
    if (!nextBefore || loadingOlder) return;
    setLoadingOlder(true);
    const mine = generation.current;
    try {
      const page = await supportChatApi.listMessages(caseId, { before: nextBefore });
      if (mine !== generation.current) return;
      setMessages(current => mergeSupportMessages(current, page.data));
      setNextBefore(page.nextBefore);
    } catch { /* keep what is shown; the user can scroll again */ }
    finally { setLoadingOlder(false); }
  };

  const rows = useMemo<Row[]>(() => [
    ...pending.map(p => ({ kind: 'pending' as const, pending: p })),
    ...messages.map(m => ({ kind: 'message' as const, message: m })),
  ], [pending, messages]);

  const cardIds = useMemo(() => draftCardMessageIds(messages), [messages]);
  const lastMine = messages.find(m => m.mine);
  const seen = supportChatSeen(messages, lastMine, { at: channel?.counterpartLastReadAt ?? null, messageId: channel?.counterpartLastReadMessageId ?? null });

  const renderRow = ({ item }: { item: Row }) => {
    if (item.kind === 'pending') {
      const p = item.pending;
      if (p.photo) {
        const locked = p.status === 'waiting' && !channel?.canSend && !stale;
        return <View testID={`support-chat-photo-${p.clientMessageId}`} style={[styles.bubble, styles.mine]}>
          <ChatAttachmentView messageId={`local-${p.clientMessageId}`} attachment={PHOTO} localUri={p.photo.uri} textColor={colors.surface} />
          {p.status === 'failed' || locked ? <>
            <Text accessibilityLiveRegion="polite" style={styles.photoNote}>{locked ? 'Cuộc trò chuyện đã khóa, ảnh chưa được gửi.' : p.note}</Text>
            <View style={styles.photoActions}>
              {!p.final && !locked ? <Pressable testID={`support-chat-retry-${p.clientMessageId}`} accessibilityRole="button" disabled={!canWrite}
                accessibilityState={{ disabled: !canWrite, busy: checking || reloading }} style={styles.photoAction} onPress={() => retry(p)}>
                <Text style={styles.failed}>Thử lại</Text></Pressable> : null}
              <Pressable testID={`support-chat-drop-${p.clientMessageId}`} accessibilityRole="button" accessibilityLabel="Bỏ ảnh này" style={styles.photoAction} onPress={() => drop(p)}>
                <Text style={styles.failed}>Bỏ</Text></Pressable>
            </View>
          </> : <Text style={styles.mineMeta}>{p.status === 'waiting' ? 'Đang chờ gửi…' : p.progress ? `Đang gửi ${Math.round(p.progress * 100)}%` : 'Đang gửi…'}</Text>}
        </View>;
      }
      return <View style={[styles.bubble, styles.mine]}>
        <Text style={styles.mineText}>{p.content}</Text>
        {p.status === 'sending'
          ? <Text style={styles.mineMeta}>Đang gửi…</Text>
          : <Pressable testID={`support-chat-retry-${p.clientMessageId}`} accessibilityRole="button" disabled={!canWrite}
            accessibilityState={{ disabled: !canWrite, busy: checking || reloading }} hitSlop={8} style={styles.retry} onPress={() => retry(p)}>
            <Text style={styles.failed}>{p.note ?? 'Chưa gửi được. Bấm để gửi lại.'}</Text>
          </Pressable>}
      </View>;
    }
    const m = item.message;
    const bubble = <View style={[styles.bubble, m.mine ? styles.mine : styles.theirs]}>
      {!m.mine ? <Text style={styles.sender}>{m.senderName ?? 'FixHome'}</Text> : null}
      {m.attachment
        ? <ChatAttachmentView messageId={m.id} attachment={m.attachment} textColor={m.mine ? colors.surface : colors.text} photoSource={photoSource}
          localUri={m.mine && m.clientMessageId ? sentPhotos[m.clientMessageId] : undefined} />
        : <Text selectable style={m.mine ? styles.mineText : styles.theirText}>{m.content}</Text>}
      <Text style={m.mine ? styles.mineMeta : styles.meta}>{vnTimeString(m.createdAt, { hour: '2-digit', minute: '2-digit' })}</Text>
    </View>;
    return m.assistedDraft && cardIds.has(m.id) ? <View style={styles.withCard}>{bubble}<AssistedDraftChatCard draft={m.assistedDraft} /></View> : bubble;
  };

  return <SafeAreaView style={styles.screen} edges={['top', 'left', 'right', 'bottom']}>
    <View style={styles.header}>
      <BackButton onPress={() => navigation.goBack()} />
      <View style={{ flex: 1 }}>
        <Text accessibilityRole="header" style={styles.title}>Nhắn FixHome</Text>
        <Text testID="support-chat-case-code" style={styles.subtitle}>
          {caseId ? `Yêu cầu #${caseId.slice(0, 8).toUpperCase()}` : 'Trao đổi với FixHome về yêu cầu này'}
        </Text>
      </View>
    </View>
    {phase === 'loading' ? <View style={styles.center}><ActivityIndicator color={colors.primaryStrong} /></View> : null}
    {phase === 'missing' ? <View style={styles.center}><Text style={styles.muted}>Yêu cầu này không có kênh nhắn hỗ trợ.</Text></View> : null}
    {phase === 'error' ? <View style={styles.center}>
      <Text style={styles.muted}>Chưa tải được tin nhắn.</Text>
      <Pressable testID="support-chat-reload" accessibilityRole="button" onPress={() => { setPhase('loading'); void load(); }} style={styles.link}><Text style={styles.linkText}>Thử lại</Text></Pressable>
    </View> : null}
    {phase === 'ready' ? <>
      <FlatList
        testID="support-chat-list"
        inverted
        data={rows}
        extraData={`${canWrite}|${[...cardIds].join()}`}
        keyExtractor={row => (row.kind === 'pending' ? `p-${row.pending.clientMessageId}` : row.message.id)}
        renderItem={renderRow}
        onEndReached={() => void loadOlder()}
        onEndReachedThreshold={0.3}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<Text style={[styles.muted, styles.empty]}>Chưa có tin nhắn. Bạn có thể nhắn để FixHome hỗ trợ.</Text>}
        ListFooterComponent={loadingOlder ? <ActivityIndicator color={colors.primaryStrong} /> : undefined}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        keyboardShouldPersistTaps="handled"
      />
      {reloading && !stale ? <View testID="support-chat-checking" style={styles.staleRow} accessibilityLiveRegion="polite">
        <Text style={[styles.muted, { flex: 1 }]}>Đang kiểm tra tin mới… Tạm khóa gửi, nội dung bạn đang soạn vẫn được giữ.</Text>
      </View> : null}
      {stale ? <View testID="support-chat-stale" style={styles.staleRow}>
        <Text style={[styles.muted, { flex: 1 }]}>Dữ liệu có thể đã cũ. Tạm khóa gửi tin.</Text>
        <Pressable testID="support-chat-stale-retry" accessibilityRole="button" onPress={() => void load()} style={styles.link}>
          <Text style={styles.linkText}>Thử lại</Text>
        </Pressable>
      </View> : null}
      {seen ? <Text testID="support-chat-seen" style={styles.seen}>FixHome đã xem</Text> : null}
      {channel?.canSend
        ? <View style={[styles.composer, keyboardInset ? { paddingBottom: keyboardInset } : null]}>
          <Pressable testID="support-chat-photo" accessibilityRole="button" accessibilityLabel="Gửi ảnh" disabled={!canWrite}
            accessibilityState={{ disabled: !canWrite, busy: checking || reloading }} onPress={openPhotoMenu} style={[styles.photoButton, !canWrite && styles.disabled]}>
            <Ionicons name="image-outline" size={26} color={colors.primaryStrong} />
          </Pressable>
          <TextInput
            testID="support-chat-input"
            accessibilityLabel="Nội dung tin nhắn hỗ trợ"
            value={draft}
            onChangeText={changeDraft}
            placeholder="Nhập tin nhắn"
            placeholderTextColor={colors.textSecondary}
            maxLength={SUPPORT_CHAT_MAX_LENGTH}
            multiline
            style={styles.input}
          />
          <Pressable testID="support-chat-send" accessibilityRole="button" disabled={!draft.trim() || !canWrite}
            accessibilityState={{ disabled: !draft.trim() || !canWrite, busy: checking || reloading }}
            onPress={send} style={[styles.send, (!draft.trim() || !canWrite) && styles.disabled]}>
            <Text style={styles.sendText}>Gửi</Text>
          </Pressable>
        </View>
        : <Text testID="support-chat-closed" style={styles.closed}>{readOnlyText(channel?.readOnlyReason ?? null)}</Text>}
    </> : null}
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, backgroundColor: colors.surface },
  title: { color: colors.text, fontSize: 18, lineHeight: 24, fontWeight: '700' },
  subtitle: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.md, gap: spacing.sm },
  list: { padding: spacing.md, gap: spacing.sm },
  empty: { textAlign: 'center', transform: [{ scaleY: -1 }] },
  bubble: { maxWidth: '82%', borderRadius: 14, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: 2 },
  withCard: { gap: spacing.sm },
  mine: { alignSelf: 'flex-end', backgroundColor: colors.primaryStrong },
  theirs: { alignSelf: 'flex-start', backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  sender: { color: colors.primaryStrong, fontSize: 12, fontWeight: '700' },
  mineText: { color: colors.surface, fontSize: 15, lineHeight: 21 },
  theirText: { color: colors.text, fontSize: 15, lineHeight: 21 },
  mineMeta: { color: colors.surface, opacity: 0.8, fontSize: 11, alignSelf: 'flex-end' },
  meta: { color: colors.textSecondary, fontSize: 11, alignSelf: 'flex-end' },
  failed: { color: colors.surface, fontSize: 12, fontWeight: '700', textDecorationLine: 'underline' },
  retry: { minHeight: 44, justifyContent: 'center' },
  photoButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  photoNote: { color: colors.surface, fontSize: 13, lineHeight: 18, maxWidth: 220 },
  photoActions: { flexDirection: 'row', gap: spacing.md },
  photoAction: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  staleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, backgroundColor: colors.surface },
  seen: { color: colors.textSecondary, fontSize: 12, textAlign: 'right', paddingHorizontal: spacing.md },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, padding: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.surface },
  input: { flex: 1, minHeight: 44, maxHeight: 120, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, color: colors.text, backgroundColor: colors.surface },
  send: { minHeight: 44, borderRadius: 12, paddingHorizontal: spacing.md, justifyContent: 'center', backgroundColor: colors.primaryStrong },
  sendText: { color: colors.surface, fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.5 },
  closed: { color: colors.textSecondary, fontSize: 14, textAlign: 'center', padding: spacing.md, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  muted: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  link: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md },
  linkText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '700' },
});

/** Why the composer is closed, from the server's reason; an unknown or missing reason is plain read-only, never "closed". */
export function readOnlyText(reason: string | null): string {
  if (reason === 'case_closed') return 'Yêu cầu đã đóng. Bạn vẫn xem được tin nhắn cũ.';
  if (reason === 'technician_replaced') return 'Đơn đã chuyển sang kỹ thuật viên khác nên bạn không nhắn thêm ở đây. Bạn vẫn xem được tin nhắn cũ.';
  return 'Hiện bạn chỉ xem được cuộc trò chuyện này. Bạn vẫn xem được tin nhắn cũ.';
}
