import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ordersApi, type QuoteDeclined } from '../../../api/orders.api';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { vnDateTimeString } from '../../../utils/vn-time';
import QuoteReportSheet, { QuoteCaseCard, type QuoteReportReceipt } from '../shared/QuoteReportSheet';

/**
 * Technician only: the customer refused the quote and the order is already over. "Kết thúc đơn" only records that the
 * technician saw it; "Gửi bộ phận hỗ trợ xem xét" asks a manager to look at it. Neither cancels again nor moves money.
 */
export default function QuoteDeclinedCard({ orderCode, declined, onChanged }: { orderCode: string; declined: QuoteDeclined; onChanged?: () => void }) {
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [sent, setSent] = useState<QuoteReportReceipt | null>(null);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const receipt = sent ?? (declined.supportCaseId ? { supportCaseId: declined.supportCaseId, caseCode: null } : null);
  const acknowledged = done || !!declined.acknowledgedAt;

  const finish = async () => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError('');
    try {
      await ordersApi.acknowledgeQuoteDecline(declined.quotationId);
      setDone(true);
      onChanged?.();
    } catch (e) {
      setError(extractApiErrorMessage(e, 'Chưa ghi nhận được. Vui lòng thử lại.'));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  return (
    <View testID="quote-declined-card" style={styles.card}>
      <Text accessibilityRole="header" style={styles.title}>Khách đã từ chối báo giá</Text>
      <Text style={styles.text}>{[`Đơn #${orderCode}`, declined.declinedAt ? vnDateTimeString(declined.declinedAt) : ''].filter(Boolean).join(' · ')}</Text>
      {declined.reason ? <Text style={styles.text}>{`Lý do của khách: ${declined.reason}`}</Text> : null}
      {receipt ? <QuoteCaseCard receipt={receipt} text={sent ? 'Bộ phận hỗ trợ FixHome đang xem xét' : 'Báo giá này đã gửi bộ phận hỗ trợ FixHome'} /> : null}
      {acknowledged ? <Text testID="quote-declined-done" accessibilityLiveRegion="polite" style={styles.text}>Bạn đã kết thúc đơn này. Đơn vẫn xem lại được trong lịch sử.</Text> : (
        <Pressable testID="quote-declined-finish" accessibilityRole="button" accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={() => void finish()}
          style={[styles.button, styles.primary, busy && styles.dim]}>
          <Text style={styles.primaryText}>{busy ? 'Đang ghi nhận…' : 'Kết thúc đơn'}</Text>
        </Pressable>
      )}
      {declined.canReport && !sent ? (
        <Pressable testID="quote-declined-report" accessibilityRole="button" disabled={busy} onPress={() => setReporting(true)} style={[styles.button, styles.plain, busy && styles.dim]}>
          <Text style={styles.plainText}>Gửi bộ phận hỗ trợ xem xét</Text>
        </Pressable>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      <QuoteReportSheet quotationId={declined.quotationId} title="Gửi bộ phận hỗ trợ xem xét" visible={reporting} onClose={() => setReporting(false)}
        hint="Nêu vì sao bạn cho rằng báo giá hợp lý. Bộ phận hỗ trợ FixHome xem và kết luận; đơn vẫn giữ trong lịch sử."
        onReported={(value) => { setSent(value); onChanged?.(); }} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.sm, padding: spacing.md, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  title: { color: colors.text, fontSize: 16, lineHeight: 23, fontWeight: '700' },
  text: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  error: { color: colors.tone.danger.text, fontSize: 14, lineHeight: 20 },
  button: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: 14 },
  plain: { backgroundColor: colors.primarySoft },
  plainText: { color: colors.primaryStrong, fontSize: 15, lineHeight: 20, fontWeight: '600', textAlign: 'center' },
  primary: { backgroundColor: colors.primaryStrong },
  primaryText: { color: colors.surface, fontSize: 15, lineHeight: 20, fontWeight: '700', textAlign: 'center' },
  dim: { opacity: 0.5 },
});
