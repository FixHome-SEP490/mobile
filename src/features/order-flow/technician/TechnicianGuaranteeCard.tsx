import React from 'react';
import { Text } from 'react-native';
import { technicianOutcomeText, type TechnicianGuaranteeOutcome } from '../../../api/booking-guarantee.api';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import { GuaranteeCaseLink } from '../shared/GuaranteeCard';
import { DetailRow, Section } from '../shared/TaskScreenShell';

/** Technician only: what the customer's guarantee brought them on an ended order. Never the amount held or FixHome's part. */
export default function TechnicianGuaranteeCard({ outcome }: { outcome: TechnicianGuaranteeOutcome | null | undefined }) {
  if (!outcome) return null;
  return (
    <Section title="Khoản đảm bảo của khách">
      <Text testID="technician-guarantee-outcome" style={{ color: colors.text, fontSize: 14, lineHeight: 20, paddingVertical: spacing.xs }}>{technicianOutcomeText(outcome)}</Text>
      {outcome.creditedVnd > 0 ? <DetailRow label="Đã cộng vào ví" value={formatVnd(outcome.creditedVnd)} /> : null}
      {outcome.settledAt ? <DetailRow label="Kết luận lúc" value={vnDateTimeString(outcome.settledAt)} /> : null}
      {outcome.reasonText ? <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 20, paddingVertical: spacing.sm }}>Lý do: {outcome.reasonText}</Text> : null}
      {outcome.supportCaseId ? <GuaranteeCaseLink caseId={outcome.supportCaseId} /> : null}
    </Section>
  );
}
