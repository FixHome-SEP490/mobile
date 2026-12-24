import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { lightTheme as colors, spacing } from '../../constants/theme';

/** The server flag, read only when it is exactly `true`; a missing or other value shows nothing. */
export function isCustomerHighRisk(value: unknown): boolean {
  const record = value as { customerHighRisk?: unknown } | null | undefined;
  return record?.customerHighRisk === true;
}

/**
 * Technician only (PO 24/12/2026): one label, no count and no reason. `invitation` before accepting, `order` on an
 * accepted order. It never blocks the accept button.
 */
export default function CustomerRiskBadge({ context, testID = 'customer-risk-badge' }: { context: 'invitation' | 'order'; testID?: string }) {
  return (
    <View testID={testID} accessible accessibilityRole="text" style={styles.box}
      accessibilityLabel={`Khách có rủi ro cao. ${context === 'invitation' ? 'Bạn cân nhắc trước khi nhận việc.' : 'Lưu ý khi làm việc với khách này.'}`}>
      <Text style={styles.title}>⚠ Khách có rủi ro cao</Text>
      <Text style={styles.sub}>{context === 'invitation' ? 'Bạn cân nhắc trước khi nhận việc.' : 'Lưu ý khi làm việc với khách này.'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignSelf: 'stretch', gap: 2, paddingVertical: spacing.sm, paddingHorizontal: spacing.md, borderRadius: 10, backgroundColor: colors.tone.warning.bg },
  title: { color: colors.tone.warning.text, fontSize: 14, fontWeight: '700' },
  sub: { color: colors.tone.warning.text, fontSize: 13, lineHeight: 18 },
});
