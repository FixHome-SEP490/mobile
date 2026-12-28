import React from 'react';
import { Pressable, Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { readGuarantee, type GuaranteeView } from '../../../api/booking-guarantee.api';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import { DetailRow, Section } from './TaskScreenShell';

/** One plain sentence for each state; an unknown state never says the money is held. */
export function guaranteeStatusText(g: GuaranteeView): string {
  switch (g.status) {
    case 'HELD': return `Đang giữ ${formatVnd(g.amountVnd)} trong ví`;
    case 'REVIEW_PENDING': return 'FixHome đang xem xét, tiền chưa tự động bị thu';
    case 'APPLIED': return `Đã trừ ${formatVnd(g.appliedVnd)} vào hóa đơn`;
    case 'RELEASED': return `Đã trả ${formatVnd(g.releasedVnd)} về ví`;
    case 'RETAINED': return `Đã giữ lại ${formatVnd(g.retainedVnd)} theo kết luận của FixHome, ví không bị trừ thêm`;
    default: return 'Chưa xác nhận khoản đảm bảo';
  }
}

export function GuaranteeCaseLink({ caseId }: { caseId: string }) {
  const navigation = useNavigation<any>();
  return (
    <Pressable testID="guarantee-case" accessibilityRole="button" onPress={() => navigation.navigate('SupportCaseStandalone', { caseId })} style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' }}>
      <Text style={{ color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '600' }}>Xem yêu cầu hỗ trợ ›</Text>
    </Pressable>
  );
}

/** Customer only: the optional guarantee of a booking, an order or a visit. Nothing when there is none. */
export default function GuaranteeCard({ value }: { value: unknown }) {
  const g = readGuarantee(value);
  if (!g) return null;
  return (
    <Section title="Khoản đảm bảo">
      <DetailRow label="Trạng thái" value={guaranteeStatusText(g)} />
      <DetailRow label="Số tiền đảm bảo" value={formatVnd(g.amountVnd)} />
      {g.status !== 'APPLIED' && g.appliedVnd > 0 ? <DetailRow label="Đã trừ vào hóa đơn" value={formatVnd(g.appliedVnd)} /> : null}
      {g.status !== 'RELEASED' && g.releasedVnd > 0 ? <DetailRow label="Đã trả về ví" value={formatVnd(g.releasedVnd)} /> : null}
      {g.settledAt ? <DetailRow label="Kết quả lúc" value={vnDateTimeString(g.settledAt)} /> : null}
      {g.reasonText && g.status !== 'APPLIED' ? <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 20, paddingVertical: spacing.sm }}>{g.status === 'REVIEW_PENDING' ? g.reasonText : `Lý do: ${g.reasonText}`}</Text> : null}
      {g.supportCaseId ? <GuaranteeCaseLink caseId={g.supportCaseId} /> : null}
    </Section>
  );
}

/**
 * The guarantee taken off an invoice and what is left to pay. Nothing without a guarantee or from an older server.
 * `dueVnd` is the server's amount due when something else also lowers it (a held voucher, a cash request): the invoice's own
 * amount does not know about it. Once paid the money is part of what was paid, so it is no longer shown as a deduction.
 */
export function GuaranteeInvoiceRows({ invoice, dueVnd }: { invoice: { guaranteeAppliedVnd?: number; amountDueVnd?: number; paymentStatus?: string } | null | undefined; dueVnd?: number }) {
  if (!invoice?.guaranteeAppliedVnd || invoice.amountDueVnd === undefined) return null;
  if (String(invoice.paymentStatus).toUpperCase() !== 'UNPAID') return <DetailRow label="Trong đó từ khoản đảm bảo" value={formatVnd(invoice.guaranteeAppliedVnd)} />;
  return <>
    <DetailRow label="Đã trừ khoản đảm bảo" value={`-${formatVnd(invoice.guaranteeAppliedVnd)}`} />
    <DetailRow label="Còn phải trả" value={formatVnd(dueVnd ?? invoice.amountDueVnd)} />
  </>;
}
