import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { assistedBookingDraftsApi, type AssistedDraft } from '../../api/assisted-booking-drafts.api';
import { chatSocketService } from '../../services/chat-socket.service';
import { newCommandId } from '../../utils/command-id';
import { lightTheme as colors, spacing } from '../../constants/theme';
import {
  ASSISTED_DRAFT_BOOK, ASSISTED_DRAFT_NOT_BOOKED, ASSISTED_DRAFT_TITLE, assistedBlockText, assistedDraftOpen, assistedExpiryText, assistedLineText, assistedScheduleText, assistedStatusText,
} from './assisted-draft-copy';

const DRAFT_NOTICES = new Set(['ASSISTED_BOOKING_DRAFT_PROPOSED', 'ASSISTED_BOOKING_DRAFT_REVISED', 'ASSISTED_BOOKING_DRAFT_WITHDRAWN']);
const DECLINE_NOTE_MAX = 500;

/** Shared by the card and the confirmation screen: the draft content, read only. */
export function AssistedDraftSummary({ draft, quote }: { draft: AssistedDraft; quote?: AssistedDraft['quote'] }) {
  const lines = (quote ?? draft.currentQuote ?? draft.quote)?.lines ?? [];
  return <View style={styles.summary}>
    {lines.map((line, index) => <View key={`${index}|${line.serviceId}`} style={styles.lineRow}>
      <Text style={styles.lineName}>{line.serviceName}{line.scope ? ` · ${line.scope}` : ''}</Text>
      <Text style={styles.lineValue}>{assistedLineText(line)}</Text>
    </View>)}
    {draft.kind === 'visit_group' ? <Text style={styles.meta}>Đặt nhiều thiết bị{draft.itemCount ? ` (${draft.itemCount} thiết bị)` : ''}</Text> : null}
    <Text style={styles.meta}>Lịch: {assistedScheduleText(draft.schedule)}</Text>
    {draft.address ? <Text style={styles.meta}>Địa chỉ: {[draft.address.label, draft.address.text].filter(Boolean).join(' – ')}</Text> : null}
    {draft.contextNote ? <Text style={styles.meta}>Ghi chú của FixHome: {draft.contextNote}</Text> : null}
  </View>;
}

/** The booking or visit an accepted draft became. */
function OpenBookingLink({ draft }: { draft: AssistedDraft }) {
  const navigation = useNavigation<any>();
  if (draft.status !== 'ACCEPTED' || !(draft.bookingId || draft.visitGroupId)) return null;
  return <Pressable testID="assisted-draft-open-booking" accessibilityRole="button" style={styles.link}
    onPress={() => (draft.visitGroupId
      ? navigation.navigate('CustomerVisit', { visitGroupId: draft.visitGroupId })
      : navigation.navigate('CustomerBookingDetail', { bookingId: draft.bookingId }))}>
    <Text style={styles.linkText}>Xem yêu cầu đặt lịch ›</Text>
  </Pressable>;
}

/** "Đặt dịch vụ": one device opens the booking form filled from the draft; a visit with several devices keeps its own review. */
function openDraft(navigation: { navigate: (name: string, params: object) => void }, draft: AssistedDraft): void {
  if (draft.kind === 'visit_group') navigation.navigate('AssistedBookingConfirm', { draftId: draft.id });
  else navigation.navigate('CustomerBookingCreate', { assistedDraft: draft.id });
}

/** The draft inside the support chat, under the newest message that carries it: what it books, its state and the way on. */
export function AssistedDraftChatCard({ draft }: { draft: AssistedDraft }) {
  const navigation = useNavigation<any>();
  const open = assistedDraftOpen(draft);
  const expiry = open ? assistedExpiryText(draft) : null;
  return <View testID={`support-chat-draft-${draft.id}`} style={styles.card}>
    <Text style={styles.title} accessibilityRole="header">{ASSISTED_DRAFT_TITLE}</Text>
    <Text style={styles.status}>{assistedStatusText[draft.status === 'PENDING' && !open ? 'EXPIRED' : draft.status]}{expiry ? ` · ${expiry}` : ''}</Text>
    <AssistedDraftSummary draft={draft} />
    {open ? <>
      <Text style={styles.meta}>{ASSISTED_DRAFT_NOT_BOOKED}</Text>
      <Pressable testID="support-chat-draft-book" accessibilityRole="button" onPress={() => openDraft(navigation, draft)} style={styles.primaryWide}>
        <Text style={styles.primaryText}>{ASSISTED_DRAFT_BOOK}</Text>
      </Pressable>
    </> : null}
    <OpenBookingLink draft={draft} />
  </View>;
}

type Load = { status: 'loading' } | { status: 'none' } | { status: 'ready'; draft: AssistedDraft } | { status: 'error'; draft: AssistedDraft | null };

/**
 * D2 card "Đơn nháp từ FixHome" inside any support case of the customer (27/12/2026). Reads the newest draft of the case,
 * and for a waiting one the detail (quote recomputed now, address, availability). Reads again when the case screen
 * reads again (`refreshKey`) and when a draft notice or a `support-chat:draft` for this case arrives. The customer declines here (optional note);
 * accepting goes through the booking form. Nothing is booked from this card.
 */
export default function AssistedDraftCard({ caseId, refreshKey }: { caseId: string; refreshKey: number }) {
  const navigation = useNavigation<any>();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [declining, setDeclining] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const asked = useRef(0);
  const declineKey = useRef<{ key: string; print: string } | null>(null);

  const reload = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const latest = await assistedBookingDraftsApi.latestForCase(caseId);
      const draft = latest && latest.status === 'PENDING' ? await assistedBookingDraftsApi.detail(latest.id) : latest;
      if (mine !== asked.current) return;
      setLoad(draft ? { status: 'ready', draft } : { status: 'none' });
    } catch {
      if (mine !== asked.current) return;
      setLoad((current) => ({ status: 'error', draft: current.status === 'ready' || current.status === 'error' ? current.draft : null }));
    }
  }, [caseId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the draft when the case was read again
  useEffect(() => { void reload(); return () => { asked.current += 1; }; }, [reload, refreshKey]);

  // A draft proposed, revised or withdrawn for this case (the backend sends a notice, not a case event).
  useEffect(() => chatSocketService.subscribe({
    onLiveUpdate: (event) => {
      if (event.name !== 'notification:new') return;
      const p = event.payload as Record<string, unknown>;
      const n = (p.notification && typeof p.notification === 'object' ? p.notification : p) as Record<string, unknown>;
      if (DRAFT_NOTICES.has(String(n.type)) && n.referenceId === caseId) void reload();
    },
    onSupportChatDraft: (payload) => { if ((payload as { caseId?: unknown } | null)?.caseId === caseId) void reload(); },
  }), [caseId, reload]);

  if (load.status === 'loading' || load.status === 'none') return null;
  const draft = load.status === 'ready' ? load.draft : load.draft;
  if (!draft) return <Text style={styles.error} accessibilityRole="alert">Chưa tải được đơn nháp từ FixHome. Hãy làm mới để thử lại.</Text>;
  const stale = load.status === 'error';
  const block = draft.status === 'PENDING' ? assistedBlockText(draft) : null;
  const expiry = draft.status === 'PENDING' ? assistedExpiryText(draft) : null;

  const sendDecline = async () => {
    if (busy || stale) return;
    const print = note.trim();
    if (!declineKey.current || declineKey.current.print !== print) declineKey.current = { key: newCommandId(), print };
    setBusy(true); setFailure(null);
    try {
      await assistedBookingDraftsApi.decline(draft.id, { operationKey: declineKey.current.key, expectedVersion: draft.version, note: print || undefined });
      declineKey.current = null; setDeclining(false); setNote('');
      await reload();
    } catch (error) {
      const status = Number((error as { response?: { status?: number } })?.response?.status) || 0;
      if (status === 0 || status >= 500) { setFailure('Chưa chắc đã gửi được. Bấm gửi lại, hệ thống sẽ không ghi trùng.'); return; }
      declineKey.current = null;
      setFailure(status === 429 ? 'Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.' : 'Đơn nháp vừa thay đổi. Vui lòng xem lại.');
      void reload();
    } finally { setBusy(false); }
  };

  return <View testID="assisted-draft-card" style={styles.card}>
    <Text style={styles.title} accessibilityRole="header">{ASSISTED_DRAFT_TITLE}</Text>
    <Text style={styles.status}>{assistedStatusText[draft.status]}{expiry ? ` · ${expiry}` : ''}</Text>
    {stale ? <Text style={styles.error}>Chưa cập nhật được. Đang hiện nội dung lần đọc trước.</Text> : null}
    <AssistedDraftSummary draft={draft} />
    {draft.status === 'DECLINED' && draft.declineNote ? <Text style={styles.meta}>Ghi chú của bạn: {draft.declineNote}</Text> : null}
    {block ? <Text testID="assisted-draft-block" style={styles.warn}>{block}</Text> : null}
    {failure ? <Text style={styles.error} accessibilityRole="alert">{failure}</Text> : null}

    {draft.status === 'PENDING' ? <Text style={styles.meta}>{ASSISTED_DRAFT_NOT_BOOKED}</Text> : null}
    <OpenBookingLink draft={draft} />

    {declining ? <View style={styles.declineBox}>
      <TextInput testID="assisted-draft-decline-note" value={note} onChangeText={setNote} editable={!busy} multiline maxLength={DECLINE_NOTE_MAX}
        placeholder="Ghi chú cho FixHome (không bắt buộc), ví dụ muốn đổi buổi hoặc địa chỉ" placeholderTextColor={colors.textSecondary}
        style={styles.input} accessibilityLabel="Ghi chú khi từ chối đơn nháp" />
      <View style={styles.row}>
        <Pressable testID="assisted-draft-decline-cancel" accessibilityRole="button" disabled={busy} onPress={() => { setDeclining(false); setFailure(null); }} style={styles.secondary}>
          <Text style={styles.secondaryText}>Quay lại</Text>
        </Pressable>
        <Pressable testID="assisted-draft-decline-send" accessibilityRole="button" accessibilityState={{ disabled: busy || stale, busy }} disabled={busy || stale}
          onPress={() => void sendDecline()} style={[styles.secondary, styles.danger]}>
          {busy ? <ActivityIndicator color={colors.tone.danger.text} /> : <Text style={styles.dangerText}>Từ chối đơn nháp</Text>}
        </Pressable>
      </View>
    </View> : draft.status === 'PENDING' ? <View style={styles.row}>
      {draft.canDecline ? <Pressable testID="assisted-draft-decline" accessibilityRole="button" disabled={stale} onPress={() => setDeclining(true)} style={styles.secondary}>
        <Text style={styles.secondaryText}>Từ chối</Text>
      </Pressable> : null}
      {draft.canAccept ? <Pressable testID="assisted-draft-review" accessibilityRole="button" disabled={stale}
        onPress={() => openDraft(navigation, draft)} style={styles.primary}>
        <Text style={styles.primaryText}>{ASSISTED_DRAFT_BOOK}</Text>
      </Pressable> : null}
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: spacing.md, gap: spacing.sm },
  title: { color: colors.text, fontSize: 16, fontWeight: '700' },
  status: { color: colors.textSecondary, fontSize: 14 },
  summary: { gap: 6 },
  lineRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  lineName: { flex: 1, color: colors.text, fontSize: 15, fontWeight: '600' },
  lineValue: { color: colors.text, fontSize: 15 },
  meta: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  warn: { color: colors.tone.warning.text, fontSize: 14, lineHeight: 20 },
  error: { color: colors.tone.danger.text, fontSize: 14, lineHeight: 20 },
  row: { flexDirection: 'row', gap: spacing.sm },
  primary: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  primaryWide: { minHeight: 44, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md },
  primaryText: { color: colors.surface, fontSize: 15, fontWeight: '700' },
  secondary: { flex: 1, minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  danger: { borderColor: colors.tone.danger.text },
  dangerText: { color: colors.tone.danger.text, fontSize: 15, fontWeight: '700' },
  declineBox: { gap: spacing.sm },
  input: { minHeight: 80, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: spacing.sm, color: colors.text, fontSize: 15, textAlignVertical: 'top' },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
});
