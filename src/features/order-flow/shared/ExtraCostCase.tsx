import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import type { CostRequest } from '../../../api/orders.api';
import { lightTheme as colors } from '../../../constants/theme';
import { canTechnicianReportCost, costReviewText } from '../domain/extra-cost-dispute';
import QuoteReportSheet, { QuoteCaseCard, type QuoteReportReceipt } from './QuoteReportSheet';

/** Lines of the additional cost the reader may point at: labour, then parts. */
export function costReportItems(cost: CostRequest): { id: string; name: string }[] {
  return [
    ...(cost.items ?? []).flatMap(item => (item.id ? [{ id: item.id, name: item.description }] : [])),
    ...(cost.partDeclarations ?? []).flatMap(part => (part.id && part.name ? [{ id: part.id, name: part.name }] : [])),
  ];
}

/**
 * SM-03: the review of one additional cost: the case with the manager's conclusion, or the technician's way to ask for a
 * review within 7 days of the customer's refusal. It decides nothing about the cost, the order or any money.
 */
export default function ExtraCostCase({ cost, role, onReported }: { cost: CostRequest; role: 'customer' | 'technician'; onReported?: () => void }) {
  const [reporting, setReporting] = useState(false);
  const [sent, setSent] = useState<QuoteReportReceipt | null>(null);
  // Until the next read brings the case, the answer to the report is what is known.
  const shown: CostRequest = !cost.dispute && sent ? { ...cost, dispute: { ...sent, status: 'OPEN', conclusionText: null, decidedAt: null } } : cost;
  const text = costReviewText(shown, role);
  if (shown.dispute && text) {
    return <QuoteCaseCard receipt={shown.dispute} text={text.title}
      details={[text.detail, shown.dispute.conclusionText ? `Kết luận: ${shown.dispute.conclusionText}` : '']} />;
  }
  if (role !== 'technician' || !canTechnicianReportCost(cost)) return null;
  return (
    <>
      <TouchableOpacity testID={`cost-report-${cost.id}`} accessibilityRole="button" onPress={() => setReporting(true)} style={styles.button}>
        <Text style={styles.text}>Gửi bộ phận hỗ trợ xem xét</Text>
      </TouchableOpacity>
      <QuoteReportSheet target="additional_cost" quotationId={cost.id} title="Gửi bộ phận hỗ trợ xem xét" visible={reporting} onClose={() => setReporting(false)}
        hint="Nêu vì sao bạn cho rằng khoản phát sinh này hợp lý. Đơn vẫn tiếp tục với phần đã duyệt."
        items={costReportItems(cost)} onReported={(receipt) => { setSent(receipt); onReported?.(); }} />
    </>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 12 },
  text: { color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '600', textAlign: 'center' },
});
