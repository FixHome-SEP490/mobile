import React, { useCallback, useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { StackActions, useNavigation } from '@react-navigation/native';
import { useOrderSupport } from './useOrderSupport';
import { caseStatusLabel, caseTypeLabel, pickCardCase, supportCaseWaitingText } from './support-case-copy';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import SupportChatButton from './SupportChatButton';
import { useSupportCasesLive } from './useSupportCaseLive';
import { useAuthStore } from '../../../store/auth.store';

export interface OrderSupportCardRebook {
  label: string;
  press: () => void;
  disabled: boolean;
}

/**
 * "Hỗ trợ đơn này" on the order screen, for the customer and the technician (SM 18/12/2026). Shows the order's newest
 * open case (or the newest case), who it waits for, and the ways in: see the case, message FixHome about it
 * ("Nhắn hỗ trợ", separate from the booking chat), send a new request. When the case
 * asks the customer to book again, the existing rebook action is offered; nothing here cancels or changes the order.
 */
export default function OrderSupportCard({ rebook }: { rebook?: OrderSupportCardRebook | null }) {
  const navigation = useNavigation<any>();
  const { controller, state, allowedTypes } = useOrderSupport();
  // Same retry rule as the list screen: a read dropped while the controller is busy runs again when it settles.
  useEffect(() => { if (state.list.status === 'unloaded') void controller.loadList(); }, [controller, state.list.status, state.phase, allowedTypes.length]);

  // V3 B04: any case event may be a case just opened on this order, so the card re-reads its own order's list (fresh).
  const reloadList = useCallback(() => { void controller.loadList(); }, [controller]);
  const anyCase = useCallback(() => true, []);
  useSupportCasesLive(anyCase, reloadList, state.list.status !== 'unloaded', 'order-support-card');

  const customer = useAuthStore(s => s.user?.role) !== 'technician';
  const item = state.list.status === 'ready' ? pickCardCase(state.list.data) : null;
  // Server-named steps first: a consented rebook names its own booking; the legacy rebook prop stays for older cases.
  const proposalWaiting = customer && !!item && item.nextStep === 'CONFIRM_PROPOSAL' && !!item.rebookProposal;
  const consentBooking = customer && item?.nextStep === 'CONFIRM_REBOOK' ? item.rebookBookingId ?? null : null;
  const newOrderId = customer && item?.nextStep === 'VIEW_NEW_ORDER' ? item.rebookServiceOrderId ?? null : null;
  const askRebook = !!item && item.nextStep === 'CONFIRM_REBOOK' && !consentBooking && !!rebook;
  const serverStep = proposalWaiting || !!consentBooking || !!newOrderId;

  return <View testID="order-support-card" style={styles.card}>
    <Text accessibilityRole="header" style={styles.eyebrow}>HỖ TRỢ ĐƠN NÀY</Text>
    {state.list.status === 'loading' || state.list.status === 'unloaded' ? <Text style={styles.muted}>Đang tải yêu cầu hỗ trợ…</Text> : null}
    {state.list.status === 'error' ? <Text style={styles.muted}>Chưa tải được yêu cầu hỗ trợ.</Text> : null}
    {state.list.status === 'ready' && !item ? <Text style={styles.muted}>Đơn này chưa có yêu cầu hỗ trợ.</Text> : null}
    {item ? <View style={{ gap: 2 }}>
      <Text testID="order-support-card-title" style={styles.title}>
        {caseTypeLabel[item.caseType] || 'Yêu cầu hỗ trợ'} · {caseStatusLabel[item.status] || 'Chưa xác định'}
      </Text>
      <Text testID="order-support-card-waiting" style={styles.muted}>{supportCaseWaitingText(item)}</Text>
    </View> : null}
    <View style={styles.actions}>
      {proposalWaiting ? <Pressable testID="order-support-card-proposal" accessibilityRole="button"
        onPress={() => navigation.navigate('SupportCaseDetail', { caseId: item!.id })} style={[styles.button, styles.primary]}>
        <Text style={styles.primaryText}>Xem phương án</Text>
      </Pressable> : null}
      {consentBooking ? <Pressable testID="order-support-card-consent-rebook" accessibilityRole="button"
        onPress={() => navigation.navigate('CustomerInterruptionRebook', { bookingId: consentBooking })} style={[styles.button, styles.primary]}>
        <Text style={styles.primaryText}>Chọn lịch mới</Text>
      </Pressable> : null}
      {newOrderId ? <Pressable testID="order-support-card-new-order" accessibilityRole="button"
        onPress={() => navigation.dispatch(StackActions.push('CustomerOrderDetail', { serviceOrderId: newOrderId }))} style={[styles.button, styles.primary]}>
        <Text style={styles.primaryText}>Xem đơn mới</Text>
      </Pressable> : null}
      {askRebook ? <Pressable testID="order-support-card-rebook" accessibilityRole="button" disabled={rebook!.disabled}
        onPress={rebook!.press} style={[styles.button, styles.primary, rebook!.disabled && styles.disabled]}>
        <Text style={styles.primaryText}>{rebook!.label}</Text>
      </Pressable> : null}
      {item ? <Pressable testID="order-support-card-open" accessibilityRole="button"
        onPress={() => navigation.navigate('SupportCaseDetail', { caseId: item.id })} style={[styles.button, askRebook || serverStep ? styles.secondary : styles.primary]}>
        <Text style={askRebook || serverStep ? styles.secondaryText : styles.primaryText}>Xem yêu cầu</Text>
      </Pressable> : null}
      {item ? <SupportChatButton caseId={item.id} /> : null}
      {/* V4b M3: one case stands out; the order's other cases are a tap away, paged on the list screen. */}
      {item && (state.listTotal ?? 0) > 1 ? <Pressable testID="order-support-card-all" accessibilityRole="button"
        accessibilityLabel={`Xem tất cả ${state.listTotal} yêu cầu hỗ trợ của đơn này`}
        onPress={() => navigation.navigate('SupportCases')} style={[styles.button, styles.secondary]}>
        <Text style={styles.secondaryText}>Xem tất cả yêu cầu ({state.listTotal})</Text>
      </Pressable> : null}
      <Pressable testID="order-support-card-create" accessibilityRole="button"
        onPress={() => navigation.navigate('SupportCreate')} style={[styles.button, item ? styles.secondary : styles.primary]}>
        <Text style={item ? styles.secondaryText : styles.primaryText}>Gửi yêu cầu mới</Text>
      </Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: spacing.md, gap: spacing.sm, marginTop: spacing.sm },
  eyebrow: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: 0.6 },
  title: { color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  muted: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  button: { minHeight: 44, borderRadius: 12, paddingHorizontal: spacing.md, justifyContent: 'center', alignItems: 'center' },
  primary: { backgroundColor: colors.primaryStrong },
  secondary: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  disabled: { opacity: 0.6 },
  primaryText: { color: colors.surface, fontSize: 15, fontWeight: '600' },
  secondaryText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
});
