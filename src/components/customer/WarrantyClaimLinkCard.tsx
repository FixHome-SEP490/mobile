import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AlertCircle, CalendarClock, CheckCircle2, ChevronRight, Clock, User, Wrench } from 'lucide-react-native';
import type { WarrantyClaimView } from '../../api/orders.api';
import { iconStroke, useAppTheme } from '../../constants/theme';
import {
  claimNeedsCustomerResponse,
  warrantyClaimDisplayMeta,
  warrantyCustomerPromptCopy,
  warrantyToneColors,
} from '../../screens/customer/customer-warranty';
import { chosenSessionLabel } from '../../screens/customer/warranty-timeline';
import { vnDateTimeString } from '../../utils/vn-time';
import PillText from '../PillText';

const STROKE = iconStroke ?? 1.75;

/**
 * Tappable warranty claim row (mirrors Web `WarrantyClaimLink.vue`).
 * Routes straight into `CustomerWarrantyClaimDetail` so warranty inspection,
 * live tracking, and customer responses live on one dedicated screen.
 * Claims of one order look alike, so the card names each by what the customer reported and when.
 */
export default function WarrantyClaimLinkCard({
  claim,
  onPress,
}: {
  claim: WarrantyClaimView;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const meta = warrantyClaimDisplayMeta(claim);
  const tone = warrantyToneColors(colors, meta.tone);
  const waiting = claimNeedsCustomerResponse(claim);
  const chosenSession = chosenSessionLabel(claim);
  // The appointment only matters until the technician has been; after that it is stale.
  const upcoming = ['submitted', 'accepted'].includes(String(claim.status).toLowerCase());
  const schedule = !upcoming ? '' : chosenSession
    ? `Hẹn ${chosenSession}`
    : claim.inspectionScheduledAt
      ? `Hẹn ${vnDateTimeString(claim.inspectionScheduledAt)}`
      : '';
  const issue = claim.description?.trim() ?? '';
  const issueTitle = issue ? issue.charAt(0).toUpperCase() + issue.slice(1) : 'Yêu cầu bảo hành';
  const promptQuestion = waiting ? warrantyCustomerPromptCopy(claim).question : '';
  const StatusIcon = meta.tone === 'warning'
    ? AlertCircle
    : meta.tone === 'success'
      ? CheckCircle2
      : meta.tone === 'repair'
        ? Wrench
        : Clock;

  return (
    <Pressable
      testID={`warranty-claim-link-${claim.id}`}
      accessibilityRole="button"
      accessibilityLabel={`Xem chi tiết yêu cầu bảo hành, ${meta.label}${promptQuestion ? `. ${promptQuestion}` : ''}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: colors.surface,
          borderColor: waiting ? colors.tone.warning.fg + '55' : colors.border,
          borderLeftColor: waiting ? colors.tone.warning.fg : colors.border,
          borderLeftWidth: waiting ? 3.5 : 1,
          opacity: pressed ? 0.86 : 1,
        },
      ]}
    >
      <View style={styles.topRow}>
        <View style={[styles.pill, { backgroundColor: tone.bg }]}>
          <StatusIcon size={13} strokeWidth={STROKE} color={tone.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          <PillText style={[styles.pillText, { color: tone.text }]}>{meta.label}</PillText>
        </View>
        <Text style={[styles.date, { color: colors.textSecondary }]}>{vnDateTimeString(claim.submittedAt)}</Text>
      </View>

      <View style={styles.issue}>
        <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>Sự cố đã báo</Text>
        <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>{issueTitle}</Text>
      </View>

      {waiting && promptQuestion ? (
        <View style={[styles.promptBox, { backgroundColor: colors.tone.warning.bg }]}>
          <AlertCircle size={15} strokeWidth={STROKE} color={colors.tone.warning.fg} style={styles.promptIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          <Text style={[styles.promptText, { color: colors.tone.warning.text }]}>{promptQuestion}</Text>
        </View>
      ) : null}

      <View style={styles.metaList}>
        <View style={styles.metaRow}>
          <User size={14} strokeWidth={STROKE} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          <Text style={[styles.metaText, { color: colors.textSecondary }]}>
            {claim.technician ? (
              <>Kỹ thuật viên: <Text style={{ color: colors.text, fontWeight: '600' }}>{claim.technician.fullName}</Text></>
            ) : 'Chưa có kỹ thuật viên'}
          </Text>
        </View>
        {schedule ? (
          <View style={styles.metaRow}>
            <CalendarClock size={14} strokeWidth={STROKE} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            <Text style={[styles.metaText, { color: colors.textSecondary }]}>{schedule}</Text>
          </View>
        ) : null}
      </View>

      {waiting ? (
        <View style={[styles.actionBar, { backgroundColor: colors.primarySoft, borderColor: colors.primaryTint }]}>
          <Text style={[styles.actionCue, { color: colors.primaryStrong }]}>Xem và phản hồi</Text>
          <ChevronRight size={16} strokeWidth={STROKE} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        </View>
      ) : (
        <View style={[styles.bottomRow, { borderTopColor: colors.divider }]}>
          <View style={styles.cue}>
            <Text style={[styles.actionCue, { color: colors.primaryStrong }]}>Xem chi tiết</Text>
            <ChevronRight size={16} strokeWidth={STROKE} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          </View>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexShrink: 1,
  },
  pillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  date: {
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  issue: {
    gap: 2,
  },
  eyebrow: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  title: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
  },
  promptBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  promptIcon: {
    marginTop: 2,
  },
  promptText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
  },
  metaList: {
    gap: 6,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  metaText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
  actionBar: {
    minHeight: 42,
    borderRadius: 10,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 12,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
  },
  cue: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  actionCue: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
  },
});
