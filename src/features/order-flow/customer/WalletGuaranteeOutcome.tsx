import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../../types';
import type { WalletGuarantee } from '../../../api/booking-guarantee.api';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { vnDateTimeString } from '../../../utils/vn-time';
import { guaranteeStatusText } from '../shared/GuaranteeCard';

/** Under a wallet entry of a booking guarantee: how that guarantee stands now, read from the guarantee and never from the balance. */
export default function WalletGuaranteeOutcome({ guarantee: g }: { guarantee: WalletGuarantee }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { orderId, visitGroupId, bookingId, supportCaseId } = g;
  const open = orderId ? { label: g.orderCode ? `Đơn #${g.orderCode} ›` : 'Xem đơn ›', go: () => navigation.navigate('CustomerOrderDetail', { serviceOrderId: orderId }) }
    : visitGroupId ? { label: 'Xem lịch sửa ›', go: () => navigation.navigate('CustomerVisit', { visitGroupId }) }
      : bookingId ? { label: 'Xem lịch đặt ›', go: () => navigation.navigate('CustomerBookingDetail', { bookingId }) } : null;
  return (
    <View testID="wallet-guarantee" style={styles.box}>
      <Text style={styles.title}>{guaranteeStatusText(g)}</Text>
      {g.status === 'APPLIED' && g.releasedVnd > 0 ? <Text style={styles.text}>Phần còn lại đã trả về ví.</Text> : null}
      {g.settledAt ? <Text style={styles.text}>Kết quả lúc {vnDateTimeString(g.settledAt)}</Text> : null}
      {g.reasonText && g.status !== 'REVIEW_PENDING' && g.status !== 'APPLIED' ? <Text style={styles.text}>Lý do: {g.reasonText}</Text> : null}
      <View style={styles.links}>
        {open ? <Pressable testID="wallet-guarantee-open" accessibilityRole="button" onPress={open.go} style={styles.link}><Text style={styles.linkText}>{open.label}</Text></Pressable> : null}
        {supportCaseId ? (
          <Pressable testID="wallet-guarantee-case" accessibilityRole="button" onPress={() => navigation.navigate('SupportCaseStandalone', { caseId: supportCaseId })} style={styles.link}>
            <Text style={styles.linkText}>Xem yêu cầu hỗ trợ ›</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, gap: 2 },
  title: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  text: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '600' },
});
