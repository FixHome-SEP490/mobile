import React, { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MessageCircle, Phone } from 'lucide-react-native';
import { bookingsApi, type InvitationItem } from '../../api/bookings.api';
import { lightTheme as colors, spacing } from '../../constants/theme';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import { useAuthStore } from '../../store/auth.store';
import { openExternal, telUrl } from '../../utils/external-links';
import CustomerRiskBadge from './CustomerRiskBadge';
import GuaranteeIndicator from './GuaranteeIndicator';

/** What the technician confirmed: when any of it changes, the sheet is shown again before accepting. */
export function preAcceptPrint(inv: InvitationItem): string {
  return [inv.id, inv.expiresAt, inv.customerHighRisk === true, inv.guaranteeStatus, inv.guaranteeAmountVnd].join('|');
}
/** Only when the server says something about the guarantee: no money held for sure, or a high-risk customer. */
export function needsPreAccept(inv: InvitationItem): boolean {
  return inv.guaranteeStatus !== undefined && (inv.customerHighRisk === true || inv.guaranteeStatus !== 'HELD');
}

export function contactErrorText(error: unknown): string {
  const response = (error as { response?: { status?: number; data?: { error?: { code?: unknown } } } } | null)?.response;
  const code = response?.data?.error?.code;
  if (code === 'INVITATION_ALREADY_TAKEN') return 'Lời mời này đã có người nhận nên không liên hệ được nữa.';
  if (code === 'INVITATION_EXPIRED') return 'Lời mời đã hết hạn nên không liên hệ được nữa.';
  if (response?.status === 409) return 'Lời mời không còn hiệu lực nên không liên hệ được nữa.';
  if (response?.status === 403) return 'Bạn chưa được liên hệ khách ở lời mời này.';
  if (response?.status === 429) return 'Bạn thao tác hơi nhanh. Vui lòng đợi vài phút rồi thử lại.';
  return 'Chưa kết nối được. Vui lòng thử lại.';
}

/**
 * The one sheet shown before an invitation is accepted. "Gọi khách" and "Nhắn qua FixHome" never accept anything.
 * The phone is asked for only on that tap and lives only in this component: closing the sheet, another invitation,
 * signing out or changing role drops it.
 */
export default function PreAcceptSheet({ invitation, busy, stale = false, onAccept, onDecline, onClose, onOpenChat }: {
  invitation: InvitationItem | null; busy: boolean;
  /** The inbox could not be read just now: what is shown is the last read, so it is not answered until the next one. */
  stale?: boolean;
  onAccept: () => void; onDecline: () => void; onClose: () => void; onOpenChat: (conversationId: string) => void;
}) {
  const reduceMotion = useReduceMotion();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={!!invitation} transparent animationType={reduceMotion ? 'none' : 'slide'} onRequestClose={onClose}>
      {invitation ? (
        <View style={styles.root}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Đóng" />
          <View testID="pre-accept-sheet" style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            <SheetBody key={invitation.id} invitation={invitation} busy={busy} stale={stale} onAccept={onAccept} onDecline={onDecline} onClose={onClose} onOpenChat={onOpenChat} />
          </View>
        </View>
      ) : null}
    </Modal>
  );
}

function SheetBody({ invitation: inv, busy, stale, onAccept, onDecline, onClose, onOpenChat }: {
  invitation: InvitationItem; busy: boolean; stale: boolean; onAccept: () => void; onDecline: () => void; onClose: () => void; onOpenChat: (conversationId: string) => void;
}) {
  const [confirmingDecline, setConfirmingDecline] = useState(false);
  const [contact, setContact] = useState<{ customerName: string | null; phone: string | null } | null>(null);
  const [asking, setAsking] = useState<'call' | 'chat' | null>(null);
  const [error, setError] = useState('');
  const alive = useRef(true);
  const lock = useRef(false);
  const highRisk = inv.customerHighRisk === true;

  useEffect(() => {
    alive.current = true;
    const owner = useAuthStore.getState().user?.id;
    const role = useAuthStore.getState().user?.role;
    const off = useAuthStore.subscribe((s) => {
      if (s.isAuthenticated && s.user?.id === owner && s.user?.role === role) return;
      alive.current = false;
      setContact(null);
    });
    return () => { alive.current = false; off(); };
  }, []);

  const run = async (kind: 'call' | 'chat') => {
    if (lock.current || busy) return;
    lock.current = true;
    setAsking(kind); setError('');
    try {
      if (kind === 'chat') {
        const conversationId = await bookingsApi.openInvitationConversation(inv.id);
        if (alive.current) onOpenChat(conversationId);
        return;
      }
      const found = contact ?? await bookingsApi.getInvitationContact(inv.id);
      if (!alive.current) return;
      setContact(found);
      const tel = telUrl(found.phone);
      if (tel) await openExternal(tel, 'Không thể gọi', 'Thiết bị này không thể thực hiện cuộc gọi.');
    } catch (e) {
      if (alive.current) setError(contactErrorText(e));
    } finally {
      lock.current = false;
      if (alive.current) setAsking(null);
    }
  };

  const off = busy || asking !== null;
  const answerOff = off || stale;
  return (
    <ScrollView contentContainerStyle={styles.body}>
      <Text accessibilityRole="header" style={styles.title}>Trước khi nhận đơn</Text>
      {highRisk ? <CustomerRiskBadge context="invitation" testID="pre-accept-risk" /> : null}
      <GuaranteeIndicator value={inv} highRisk={highRisk} testID="pre-accept-guarantee" />
      {inv.guaranteeStatus === 'NONE' && highRisk ? (
        <Text style={styles.text}>{inv.contactAvailable
          ? 'Đơn chưa có khoản đảm bảo. Bạn có thể gọi hoặc nhắn tin xác nhận với khách trước khi nhận.'
          : 'Đơn chưa có khoản đảm bảo. Bạn cân nhắc trước khi nhận.'}</Text>
      ) : null}
      {inv.guaranteeStatus === 'HELD' ? <Text style={styles.text}>Khoản này là tiền của khách đang được giữ, chưa phải thu nhập của bạn.</Text> : null}
      {inv.contactAvailable ? (
        <>
          {contact ? (
            <Text testID="pre-accept-contact" style={styles.strong}>
              {contact.phone ? [contact.customerName, contact.phone].filter(Boolean).join(' · ') : 'Khách chưa có số điện thoại, bạn nhắn qua FixHome nhé'}
            </Text>
          ) : null}
          <Pressable testID="pre-accept-call" accessibilityRole="button" accessibilityState={{ disabled: off, busy: asking === 'call' }} disabled={off}
            onPress={() => void run('call')} style={[styles.button, styles.plain, off && styles.dim]}>
            <Phone size={18} color={colors.primaryStrong} strokeWidth={1.75} />
            <Text style={styles.plainText}>{asking === 'call' ? 'Đang lấy số…' : 'Gọi khách'}</Text>
          </Pressable>
          <Pressable testID="pre-accept-chat" accessibilityRole="button" accessibilityState={{ disabled: off, busy: asking === 'chat' }} disabled={off}
            onPress={() => void run('chat')} style={[styles.button, styles.plain, off && styles.dim]}>
            <MessageCircle size={18} color={colors.primaryStrong} strokeWidth={1.75} />
            <Text style={styles.plainText}>{asking === 'chat' ? 'Đang mở…' : 'Nhắn qua FixHome'}</Text>
          </Pressable>
          <Text style={styles.text}>Gọi hoặc nhắn tin chưa phải là nhận đơn.</Text>
        </>
      ) : null}
      {error ? <Text testID="pre-accept-error" accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      {stale ? <Text testID="pre-accept-stale" accessibilityLiveRegion="polite" style={styles.text}>Chưa tải lại được lời mời. Bạn có thể nhận hoặc từ chối khi có mạng trở lại.</Text> : null}
      {confirmingDecline ? (
        <>
          <Text accessibilityRole="alert" style={styles.strong}>Bạn chắc chắn muốn từ chối lời mời này?</Text>
          <Pressable testID="pre-accept-decline-confirm" accessibilityRole="button" accessibilityLabel="Xác nhận từ chối lời mời" accessibilityState={{ disabled: answerOff, busy }} disabled={answerOff} onPress={onDecline}
            style={[styles.button, styles.danger, answerOff && styles.dim]}>
            <Text style={styles.dangerText}>Xác nhận từ chối</Text>
          </Pressable>
          <Pressable testID="pre-accept-decline-cancel" accessibilityRole="button" onPress={() => setConfirmingDecline(false)} style={styles.button}>
            <Text style={styles.plainText}>Giữ lại lời mời</Text>
          </Pressable>
        </>
      ) : (
        <>
          <Pressable testID="pre-accept-confirm" accessibilityRole="button" accessibilityState={{ disabled: answerOff, busy }} disabled={answerOff} onPress={onAccept}
            style={[styles.button, styles.primary, answerOff && styles.dim]}>
            <Text style={styles.primaryText}>Nhận đơn</Text>
          </Pressable>
          {/* Declining cannot be undone, so it is asked once more; "Để sau" only closes the sheet. */}
          <Pressable testID="pre-accept-decline" accessibilityRole="button" accessibilityState={{ disabled: answerOff }} disabled={answerOff} onPress={() => setConfirmingDecline(true)}
            style={[styles.button, answerOff && styles.dim]}>
            <Text style={styles.plainText}>Không nhận</Text>
          </Pressable>
          <Pressable testID="pre-accept-close" accessibilityRole="button" accessibilityHint="Đóng bảng này, lời mời vẫn chờ bạn trả lời" onPress={onClose} style={styles.button}>
            <Text style={styles.plainText}>Để sau</Text>
          </Pressable>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { maxHeight: '88%', borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: colors.surface },
  body: { gap: 12, padding: spacing.md },
  title: { color: colors.text, fontSize: 18, lineHeight: 24, fontWeight: '700' },
  text: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  strong: { color: colors.text, fontSize: 16, lineHeight: 23, fontWeight: '700' },
  error: { color: colors.tone.danger.text, fontSize: 14, lineHeight: 20 },
  button: { minHeight: 48, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: 14 },
  plain: { backgroundColor: colors.primarySoft },
  plainText: { color: colors.primaryStrong, fontSize: 15, lineHeight: 20, fontWeight: '700', textAlign: 'center' },
  danger: { backgroundColor: colors.tone.danger.bg },
  dangerText: { color: colors.tone.danger.text, fontSize: 15, lineHeight: 20, fontWeight: '700', textAlign: 'center' },
  primary: { backgroundColor: colors.primaryStrong },
  primaryText: { color: colors.surface, fontSize: 15, lineHeight: 20, fontWeight: '700', textAlign: 'center' },
  dim: { opacity: 0.5 },
});
