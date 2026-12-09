import React, { useEffect, useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { AlertTriangle, ArrowUpRight, MapPin, User } from 'lucide-react-native';
import type { TechnicianWarrantyClaim } from '../../../api/technician-warranty.api';
import { useWarrantyClaims } from '../../../hooks/useWarrantyClaims';
import { useBadgeStore } from '../../../store/badge.store';
import { iconSize, iconStroke, useAppTheme } from '../../../constants/theme';
import { vnDateString } from '../../../utils/vn-time';
import CustomerSkeleton from '../../../components/customer/CustomerSkeleton';
import PillText from '../../../components/PillText';

/** A warranty claim waiting for the technician: what, for whom, where, and tappable card + CTA to open & confirm. */
export function WarrantyInvitationCard({ claim, onOpen }: { claim: TechnicianWarrantyClaim; onOpen: () => void }) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  return <TouchableOpacity
    accessibilityRole="button"
    accessibilityLabel={`Xem chi tiết bảo hành #${claim.order.code}`}
    activeOpacity={0.85}
    delayPressIn={0}
    onPress={onOpen}
    style={styles.card}
    testID={`warranty-invitation-${claim.id}`}
  >
    <View style={styles.top}>
      <Text style={styles.code}>#{claim.order.code}</Text>
      <View style={styles.pill}><PillText style={styles.pillText}>Chờ bạn nhận</PillText></View>
      <Text style={styles.date}>{vnDateString(claim.submittedAt)}</Text>
    </View>
    <Text style={styles.title}>{claim.order.serviceName || 'Bảo hành dịch vụ'}</Text>
    <View style={styles.line}><User size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.lineIcon} /><Text style={styles.text}>{claim.order.customerName}</Text></View>
    <View style={styles.line}><MapPin size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.lineIcon} /><Text style={styles.muted}>{claim.order.addressSummary}</Text></View>
    <Text style={styles.said} numberOfLines={2}>{claim.description}</Text>
    <View style={styles.actions}>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Nhận yêu cầu bảo hành #${claim.order.code}`} activeOpacity={0.85} delayPressIn={0} onPress={onOpen} style={[styles.button, styles.primary]}>
        <Text style={styles.primaryText}>Xem chi tiết · Nhận yêu cầu</Text>
        <ArrowUpRight size={iconSize.md} color={colors.surface} strokeWidth={2} />
      </TouchableOpacity>
    </View>
  </TouchableOpacity>;
}

/** The "Lời mời bảo hành" part of the Invitations tab. */
export function WarrantyInvitations() {
  const { colors } = useAppTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const navigation = useNavigation<any>();
  const { items, total, loading, error, load } = useWarrantyClaims('submitted');
  const warrantyWaiting = useBadgeStore((state) => state.pendingWarranty) ?? 0;
  // Back from the claim (just accepted): read again, the cached page still lists it.
  useEffect(() => navigation.addListener?.('focus', () => { void load(); }), [navigation, load]);
  const setWarranty = useBadgeStore((state) => state.setPendingWarranty);
  useEffect(() => { if (!loading && !error) setWarranty(total); }, [loading, error, total, setWarranty]);

  if (loading) {
    if (warrantyWaiting <= 0) return null;
    return <View style={styles.section} accessibilityLabel="Đang tải lời mời bảo hành">
      <Text accessibilityRole="header" style={styles.heading}>Lời mời bảo hành ({warrantyWaiting})</Text>
      <CustomerSkeleton variant="booking" />
    </View>;
  }
  if (!error && !items.length) return null;

  return <View style={styles.section} accessibilityLabel="Lời mời bảo hành">
    {error ? (
      <View style={[styles.errorBanner, { backgroundColor: colors.tone.danger.bg }]} accessibilityLiveRegion="polite">
        <AlertTriangle size={18} color={colors.tone.danger.fg} strokeWidth={iconStroke} />
        <Text style={[styles.errorText, { color: colors.tone.danger.text }]}>Không thể tải lời mời bảo hành.</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Thử tải lại lời mời bảo hành" onPress={() => { void load(); }} style={styles.retryBtn}>
          <Text style={[styles.retryText, { color: colors.tone.danger.text }]}>Thử lại</Text>
        </TouchableOpacity>
      </View>
    ) : null}
    {items.length > 0 ? (
      <>
        <Text accessibilityRole="header" style={styles.heading}>Lời mời bảo hành ({total})</Text>
        {items.map(claim => <WarrantyInvitationCard key={claim.id} claim={claim} onOpen={() => navigation.navigate('TechnicianWarrantyTask', { claimId: claim.id })} />)}
      </>
    ) : null}
  </View>;
}

const getStyles = (colors: ReturnType<typeof useAppTheme>['colors']) => StyleSheet.create({
  section: { gap: 12 },
  heading: { fontSize: 16, lineHeight: 22, fontWeight: '800', color: colors.text },
  errorBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 14 },
  errorText: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  retryBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  retryText: { fontSize: 14, lineHeight: 20, fontWeight: '700' },
  card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.tone.warning.fg, padding: 16, gap: 8 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  code: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.textSecondary },
  pill: { backgroundColor: colors.tone.warning.bg, borderRadius: 8, paddingHorizontal: 8, minHeight: 24, justifyContent: 'center' },
  pillText: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: colors.tone.warning.text },
  date: { fontSize: 12, color: colors.textSecondary },
  title: { fontSize: 17, lineHeight: 24, fontWeight: '700', color: colors.text },
  line: { flexDirection: 'row', gap: 6, alignItems: 'flex-start' },
  lineIcon: { marginTop: 2 },
  text: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.text },
  muted: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  said: { fontSize: 14, lineHeight: 20, color: colors.text, borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 12 },
  actions: { flexDirection: 'row', gap: 8, marginTop: 4 },
  button: { flex: 1, minHeight: 44, borderRadius: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, gap: 8 },
  primary: { backgroundColor: colors.primaryStrong },
  primaryText: { fontWeight: '700', color: colors.surface, fontSize: 14 },
});
