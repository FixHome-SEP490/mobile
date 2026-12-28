import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { cancellationLines, readCancellation } from '../../../utils/order-cancellation';
import { vnDateTimeString } from '../../../utils/vn-time';
import { DetailRow, Section } from './TaskScreenShell';

/** Why a cancelled order ended. Nothing when the server does not say (older version). */
export default function OrderCancellationCard({ value, reader }: { value: unknown; reader: 'customer' | 'technician' }) {
  const navigation = useNavigation<any>();
  const c = readCancellation(value);
  const lines = cancellationLines(c, reader);
  if (!c || !lines.length) return null;
  const caseId = c.quoteDispute?.caseId;
  return (
    <Section title="Vì sao đơn bị hủy">
      {lines.map((line) => <Text key={line} testID="order-cancellation-line" style={styles.text}>{line}</Text>)}
      {c.at ? <DetailRow label="Hủy lúc" value={vnDateTimeString(c.at)} /> : null}
      {c.quoteDispute?.decidedAt ? <DetailRow label="Kết luận lúc" value={vnDateTimeString(c.quoteDispute.decidedAt)} /> : null}
      {caseId ? (
        <Pressable testID="order-cancellation-case" accessibilityRole="button" onPress={() => navigation.navigate('SupportCaseStandalone', { caseId })} style={styles.link}>
          <Text style={styles.linkText}>Xem hồ sơ phản ánh báo giá ›</Text>
        </Pressable>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  text: { color: colors.text, fontSize: 14, lineHeight: 20, paddingVertical: spacing.xs },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: { color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '600' },
});
