import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { chatSocketService } from '../../../services/chat-socket.service';
import { supportChatApi } from '../../../api/support-chat.api';
import PillText from '../../../components/PillText';
import { lightTheme as colors, spacing } from '../../../constants/theme';

/**
 * "Nhắn hỗ trợ" on a support case: opens the reader's thread with FixHome, with the unread count when there is one.
 * Hidden while the thread cannot be read (no channel for this reader, or the read failed). Not the booking "Nhắn tin".
 */
export default function SupportChatButton({ caseId, variant = 'secondary' }: { caseId: string; variant?: 'primary' | 'secondary' }) {
  const navigation = useNavigation<any>();
  const focused = useIsFocused();
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'hidden'; unread: number }>({ status: 'loading', unread: 0 });

  const asked = useRef(0);
  // V4b M2: every badge read skips the short GET cache for this one call (the thread was likely just read, or messages
  // came while the socket was down); an answer for an older ask or another case is dropped.
  const refresh = useCallback(() => {
    const mine = ++asked.current;
    return supportChatApi.getChannel(caseId, { fresh: true }).then(
      view => { if (mine === asked.current && view.caseId === caseId) setState({ status: 'ready', unread: view.unreadCount }); },
      () => { if (mine === asked.current) setState({ status: 'hidden', unread: 0 }); },
    );
  }, [caseId]);

  // Re-read when the screen comes back, when FixHome writes or reads on this case, and after a reconnect.
  useEffect(() => { if (focused) void refresh(); }, [focused, refresh]);
  useEffect(() => chatSocketService.subscribe({
    onSupportChatMessage: payload => { if (payload.caseId === caseId) void refresh(); },
    onReconnected: () => { void refresh(); },
  }), [caseId, refresh]);

  if (state.status !== 'ready') return null;
  const primary = variant === 'primary';
  const label = state.unread > 0 ? `Nhắn FixHome, ${state.unread} tin chưa đọc` : 'Nhắn FixHome';
  return <Pressable testID="support-chat-open" accessibilityRole="button" accessibilityLabel={label}
    onPress={() => navigation.navigate('SupportCaseChat', { caseId })} style={[styles.button, primary ? styles.primary : styles.secondary]}>
    <Text style={primary ? styles.primaryText : styles.secondaryText}>Nhắn FixHome</Text>
    {state.unread > 0 ? <View testID="support-chat-unread" style={styles.badge}>
      <PillText style={styles.badgeText}>{state.unread > 99 ? '99+' : state.unread}</PillText>
    </View> : null}
  </Pressable>;
}

const styles = StyleSheet.create({
  button: { minHeight: 44, borderRadius: 12, paddingHorizontal: spacing.md, flexDirection: 'row', gap: spacing.xs, justifyContent: 'center', alignItems: 'center' },
  primary: { backgroundColor: colors.primaryStrong },
  secondary: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  primaryText: { color: colors.surface, fontSize: 15, fontWeight: '600' },
  secondaryText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
  badge: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.tone.danger.fg },
  badgeText: { color: colors.surface, fontSize: 12, fontWeight: '700' },
});
