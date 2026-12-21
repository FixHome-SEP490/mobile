import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import BackButton from '../../../components/BackButton';
import { useKeyboardInset } from '../../../hooks/useKeyboardInset';
import { chatSocketService } from '../../../services/chat-socket.service';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { vnTimeString } from '../../../utils/vn-time';
import {
  isSupportChatRateLimited,
  isSupportChatReadOnlyError,
  newSupportChatClientId,
  normalizeSupportChatMessage,
  normalizeSupportChatReadEvent,
  supportChatApi,
  supportChatRetryAfter,
  SUPPORT_CHAT_MAX_LENGTH,
  type SupportChatChannelView,
  type SupportChatMessage,
} from '../../../api/support-chat.api';
import { useSupportCaseLive } from './useSupportCaseLive';

/** A message typed here that the server has not confirmed yet. Retried with the same clientMessageId. */
interface Pending {
  clientMessageId: string;
  content: string;
  status: 'sending' | 'failed';
  note: string | null;
}

type Row = { kind: 'message'; message: SupportChatMessage } | { kind: 'pending'; pending: Pending };

const byNewest = (a: SupportChatMessage, b: SupportChatMessage) => Date.parse(b.createdAt) - Date.parse(a.createdAt) || (b.id > a.id ? 1 : -1);

/** Adds or replaces by id, newest first. */
export function mergeSupportMessages(current: readonly SupportChatMessage[], incoming: readonly SupportChatMessage[]): SupportChatMessage[] {
  const map = new Map(current.map(m => [m.id, m]));
  incoming.forEach(m => map.set(m.id, m));
  return [...map.values()].sort(byNewest);
}

/** The note shown under a message that did not go out. */
export function failedSendNote(error: unknown): string {
  if (isSupportChatRateLimited(error)) {
    const seconds = supportChatRetryAfter(error);
    return seconds ? `Gửi quá nhanh. Thử lại sau ${seconds} giây.` : 'Gửi quá nhanh. Thử lại sau ít giây.';
  }
  return 'Chưa gửi được. Bấm để gửi lại.';
}

/**
 * "Nhắn hỗ trợ": the reader's own thread with FixHome on one support case (backend B7). Text only. A closed case is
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
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const generation = useRef(0);
  // V4 C1c: while the right to send is being read again (case changed, technician replaced, back in the foreground),
  // sending waits for the fresh answer. The draft stays.
  const [checking, setChecking] = useState(false);
  const channelToken = useRef(0);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    try {
      const [view, page] = await Promise.all([supportChatApi.getChannel(caseId, { fresh: true }), supportChatApi.listMessages(caseId)]);
      if (mine !== generation.current) return;
      setChannel(view);
      setMessages(page.data);
      setNextBefore(page.nextBefore);
      setPhase('ready');
    } catch (error) {
      if (mine !== generation.current) return;
      setPhase((error as { response?: { status?: number } })?.response?.status === 404 ? 'missing' : 'error');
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
      if (mine !== channelToken.current || forGeneration !== generation.current) return;
      setChannel(view);
    } catch (error) {
      if (mine !== channelToken.current || forGeneration !== generation.current) return;
      const status = (error as { response?: { status?: number } })?.response?.status;
      // Lost access: clear the thread from view. A network error keeps it, read-only until the next answer.
      if (status === 403 || status === 404) { setPhase('missing'); setMessages([]); setPending([]); }
      else setChannel(current => (current ? { ...current, canSend: false } : current));
    } finally {
      if (mine === channelToken.current) setChecking(false);
    }
  }, [caseId]);

  // The case's own update event, foreground and reconnect: the right to send may have changed while this screen is open.
  useSupportCaseLive(caseId, () => { void refreshChannel(); }, phase === 'ready');
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (focused && !wasFocused.current && phase === 'ready') void refreshChannel();
    wasFocused.current = focused;
  }, [focused, phase, refreshChannel]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setAppActive(state === 'active'));
    return () => sub.remove();
  }, []);

  // Read only while the reader is actually looking: this screen focused and the app in the foreground.
  const lastIncoming = messages.find(m => !m.mine)?.id ?? null;
  useEffect(() => {
    if (!focused || !appActive || phase !== 'ready' || !lastIncoming) return;
    void supportChatApi.markRead(caseId).catch(() => { /* the next open reads again */ });
  }, [caseId, focused, appActive, phase, lastIncoming]);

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
        setChannel(current => (current ? { ...current, counterpartLastReadAt: event.lastReadAt } : current));
      },
      // Nothing was pushed while the socket was down.
      onReconnected: () => { void load(); },
    });
  }, [caseId, load]);

  const deliver = useCallback(async (item: Pending) => {
    setPending(current => current.map(p => (p.clientMessageId === item.clientMessageId ? { ...p, status: 'sending', note: null } : p)));
    try {
      const { message } = await supportChatApi.send(caseId, { content: item.content, clientMessageId: item.clientMessageId });
      setMessages(current => mergeSupportMessages(current, [message]));
      setPending(current => current.filter(p => p.clientMessageId !== item.clientMessageId));
    } catch (error) {
      if (isSupportChatReadOnlyError(error)) {
        // The case closed meanwhile: keep the text visible, stop offering to send, and read the thread state again.
        setPending(current => current.map(p => (p.clientMessageId === item.clientMessageId ? { ...p, status: 'failed', note: 'Yêu cầu đã đóng, tin chưa được gửi.' } : p)));
        setChannel(current => (current ? { ...current, canSend: false, readOnlyReason: 'case_closed' } : current));
        void load();
        return;
      }
      setPending(current => current.map(p => (p.clientMessageId === item.clientMessageId ? { ...p, status: 'failed', note: failedSendNote(error) } : p)));
    }
  }, [caseId, load]);

  const send = () => {
    const content = draft.trim();
    if (!content || !channel?.canSend || checking) return;
    const item: Pending = { clientMessageId: newSupportChatClientId(), content, status: 'sending', note: null };
    setPending(current => [item, ...current]);
    setDraft('');
    void deliver(item);
  };

  const loadOlder = async () => {
    if (!nextBefore || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await supportChatApi.listMessages(caseId, { before: nextBefore });
      setMessages(current => mergeSupportMessages(current, page.data));
      setNextBefore(page.nextBefore);
    } catch { /* keep what is shown; the user can scroll again */ }
    finally { setLoadingOlder(false); }
  };

  const rows = useMemo<Row[]>(() => [
    ...pending.map(p => ({ kind: 'pending' as const, pending: p })),
    ...messages.map(m => ({ kind: 'message' as const, message: m })),
  ], [pending, messages]);

  const lastMine = messages.find(m => m.mine);
  const seen = !!lastMine && !!channel?.counterpartLastReadAt && Date.parse(channel.counterpartLastReadAt) >= Date.parse(lastMine.createdAt);

  const renderRow = ({ item }: { item: Row }) => {
    if (item.kind === 'pending') {
      const p = item.pending;
      return <View style={[styles.bubble, styles.mine]}>
        <Text style={styles.mineText}>{p.content}</Text>
        {p.status === 'sending'
          ? <Text style={styles.mineMeta}>Đang gửi…</Text>
          : <Pressable testID={`support-chat-retry-${p.clientMessageId}`} accessibilityRole="button" disabled={!channel?.canSend} onPress={() => void deliver(p)}>
            <Text style={styles.failed}>{p.note ?? 'Chưa gửi được. Bấm để gửi lại.'}</Text>
          </Pressable>}
      </View>;
    }
    const m = item.message;
    return <View style={[styles.bubble, m.mine ? styles.mine : styles.theirs]}>
      {!m.mine ? <Text style={styles.sender}>{m.senderName ?? 'FixHome'}</Text> : null}
      <Text selectable style={m.mine ? styles.mineText : styles.theirText}>{m.content}</Text>
      <Text style={m.mine ? styles.mineMeta : styles.meta}>{vnTimeString(m.createdAt, { hour: '2-digit', minute: '2-digit' })}</Text>
    </View>;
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
        keyExtractor={row => (row.kind === 'pending' ? `p-${row.pending.clientMessageId}` : row.message.id)}
        renderItem={renderRow}
        onEndReached={() => void loadOlder()}
        onEndReachedThreshold={0.3}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<Text style={[styles.muted, styles.empty]}>Chưa có tin nhắn. Bạn có thể nhắn để FixHome hỗ trợ.</Text>}
        ListFooterComponent={loadingOlder ? <ActivityIndicator color={colors.primaryStrong} /> : undefined}
      />
      {seen ? <Text testID="support-chat-seen" style={styles.seen}>FixHome đã xem</Text> : null}
      {channel?.canSend
        ? <View style={[styles.composer, keyboardInset ? { paddingBottom: keyboardInset } : null]}>
          <TextInput
            testID="support-chat-input"
            accessibilityLabel="Nội dung tin nhắn hỗ trợ"
            value={draft}
            onChangeText={setDraft}
            placeholder="Nhập tin nhắn"
            placeholderTextColor={colors.textSecondary}
            maxLength={SUPPORT_CHAT_MAX_LENGTH}
            multiline
            style={styles.input}
          />
          <Pressable testID="support-chat-send" accessibilityRole="button" disabled={!draft.trim() || checking}
            accessibilityState={{ disabled: !draft.trim() || checking, busy: checking }}
            onPress={send} style={[styles.send, (!draft.trim() || checking) && styles.disabled]}>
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
  mine: { alignSelf: 'flex-end', backgroundColor: colors.primaryStrong },
  theirs: { alignSelf: 'flex-start', backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  sender: { color: colors.primaryStrong, fontSize: 12, fontWeight: '700' },
  mineText: { color: colors.surface, fontSize: 15, lineHeight: 21 },
  theirText: { color: colors.text, fontSize: 15, lineHeight: 21 },
  mineMeta: { color: colors.surface, opacity: 0.8, fontSize: 11, alignSelf: 'flex-end' },
  meta: { color: colors.textSecondary, fontSize: 11, alignSelf: 'flex-end' },
  failed: { color: colors.surface, fontSize: 12, fontWeight: '700', textDecorationLine: 'underline' },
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
