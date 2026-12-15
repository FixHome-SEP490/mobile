import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CheckCircle2, MapPin } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import { isHistoricalOrder } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useTechnicianArrivalProof } from './useTechnicianArrivalProof';
import { DetailRow, ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import TechnicianOrderHub from '../shared/TechnicianOrderHub';
import { vnDateTimeString } from '../../../utils/vn-time';
import { iconSize, iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { backFromFlow } from '../navigation/resume-order';
import { NOT_OPENABLE } from '../shared/notice-copy';

/**
 * T03 — EN_ROUTE before arrival verification.
 * Only this screen opts into foreground location tracking.
 * "Tôi đã tới nơi" only navigates to the separate manual check-in route; zero check-in mutation here.
 */
export default function TravelScreen() {
  const { key, snapshot, refresh } = useOrderSession();
  const { near } = useTechnicianArrivalProof({ trackLocation: true }) ?? {};
  const navigation = useNavigation<any>();

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const assignmentValid = !!order && !!key && order.technician?.id === key.userId && order.id === key.serviceOrderId;
  const revoked = !snapshot || snapshot.access !== 'current' || !key || !order || !assignmentValid;
  const refreshing = snapshot?.order.status === 'loading';
  const canRefresh = snapshot?.access === 'current' && !!key && !refreshing;
  const canProceed = !revoked && order?.status === 'EN_ROUTE';

  return (
    <TaskScreenShell
      title="Đang di chuyển"
      stage={1}
      onBack={() => backFromFlow(navigation)}
      secondary={{
        label: 'Làm mới dữ liệu',
        testID: 'task-refresh',
        disabled: !canRefresh,
        onPress: () => {
          if (canRefresh) void refresh('manual');
        },
      }}
      primary={{
        label: 'Tôi đã tới nơi',
        testID: 'goto-checkin',
        disabled: !canProceed,
        onPress: () => {
          if (canProceed) navigation.navigate('ArrivalCheckIn');
        },
      }}
    >
      <View style={{ backgroundColor: colors.surface, borderRadius: 14, paddingHorizontal: spacing.md }}>
        <DetailRow label="Mã đơn" value={order?.code} />
        <DetailRow label="Dịch vụ" value={order?.serviceName} />
        <DetailRow
          label="Lịch hẹn"
          value={order?.scheduledAt ? vnDateTimeString(order.scheduledAt) : 'Chưa có thông tin'}
        />
        <DetailRow label="Địa chỉ" value={order?.addressSummary} />
      </View>
      {revoked ? <ReadOnlyNotice>{NOT_OPENABLE}</ReadOnlyNotice> : null}
      {near && canProceed ? (
        <View testID="travel-near-banner" accessibilityRole="summary" style={styles.nearBanner}>
          <View style={styles.nearRow}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <CheckCircle2 size={iconSize.md} strokeWidth={iconStroke} color={colors.tone.success.fg} />
            </View>
            <View style={styles.nearCopy}>
              <Text style={styles.nearTitle}>Bạn đã đến gần địa chỉ khách hàng</Text>
              <Text style={styles.nearBody}>Mở màn hình check-in để xác nhận vị trí và bắt đầu kiểm tra.</Text>
            </View>
          </View>
          <Pressable
            testID="travel-near-checkin"
            accessibilityRole="button"
            accessibilityLabel="Check-in ngay"
            onPress={() => navigation.navigate('ArrivalCheckIn')}
            style={({ pressed }) => [styles.nearBtn, pressed && styles.nearBtnPressed]}
          >
            <MapPin size={iconSize.sm} strokeWidth={iconStroke} color={colors.surface} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            <Text style={styles.nearBtnText}>Check-in ngay</Text>
          </Pressable>
        </View>
      ) : null}
      <TechnicianOrderHub />
    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  nearBanner: {
    backgroundColor: colors.tone.success.bg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.tone.success.fg,
    padding: spacing.md,
    gap: 12,
  },
  nearRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  nearCopy: { flex: 1, minWidth: 0, gap: 2 },
  nearTitle: { color: colors.tone.success.text, fontSize: 15, lineHeight: 20, fontWeight: '700' },
  nearBody: { color: colors.tone.success.text, fontSize: 13, lineHeight: 19 },
  nearBtn: {
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: colors.tone.success.fg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
  },
  nearBtnPressed: { opacity: 0.82 },
  nearBtnText: { color: colors.surface, fontSize: 14, lineHeight: 20, fontWeight: '700' },
});
