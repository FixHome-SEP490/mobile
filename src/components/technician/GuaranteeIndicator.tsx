import React from 'react';
import { StyleSheet, Text } from 'react-native';
import type { TechnicianGuarantee } from '../../api/booking-guarantee.api';
import { lightTheme as colors } from '../../constants/theme';
import { formatVnd } from '../../utils/format';

/**
 * Technician only, separate from the risk badge: no guarantee does not make a customer a risk, so no warning colour.
 * Null when the server says nothing about it (older version).
 */
export function guaranteeIndicatorText(value: TechnicianGuarantee, highRisk: boolean): string | null {
  switch (value.guaranteeStatus) {
    case undefined: return null;
    case 'NONE': return highRisk ? 'Đơn chưa có khoản đảm bảo' : 'Khách thanh toán sau • Chưa có khoản đảm bảo';
    case 'HELD': return value.guaranteeAmountVnd
      ? highRisk ? `Đã giữ ${formatVnd(value.guaranteeAmountVnd)} đảm bảo` : `Đã có đảm bảo ${formatVnd(value.guaranteeAmountVnd)}`
      : 'Chưa xác nhận khoản đảm bảo';
    default: return 'Chưa xác nhận khoản đảm bảo';
  }
}

export default function GuaranteeIndicator({ value, highRisk, testID = 'guarantee-indicator' }: { value: TechnicianGuarantee; highRisk: boolean; testID?: string }) {
  const label = guaranteeIndicatorText(value, highRisk);
  return label ? <Text testID={testID} style={styles.text}>{label}</Text> : null;
}

const styles = StyleSheet.create({ text: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, fontWeight: '600' } });
