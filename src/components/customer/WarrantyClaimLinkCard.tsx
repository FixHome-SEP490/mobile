import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CalendarClock, ChevronRight } from 'lucide-react-native';
import type { WarrantyClaimView } from '../../api/orders.api';
import { iconSize, iconStroke, useAppTheme } from '../../constants/theme';
import {
  claimNeedsCustomerResponse,
  warrantyClaimDisplayMeta,
  warrantyToneColors,
} from '../../screens/customer/customer-warranty';
import { chosenSessionLabel } from '../../screens/customer/warranty-timeline';
import { vnDateTimeString } from '../../utils/vn-time';
import PillText from '../PillText';

const ICON_MD = iconSize?.md ?? 20;
const STROKE = iconStroke ?? 1.75;

/**
 * Tappable warranty claim row (mirrors Web `WarrantyClaimLink.vue`).
 * Routes straight into `CustomerWarrantyClaimDetail` so warranty inspection,
 * live tracking, and customer responses live on one dedicated screen.
 */
export default function WarrantyClaimLinkCard({
  claim,
  coverageLabel,
  onPress,
}: {
  claim: WarrantyClaimView;
  coverageLabel?: string;
  onPress: () => void;
}) {
  const { colors } = useAppTheme();
  const meta = warrantyClaimDisplayMeta(claim);
  const tone = warrantyToneColors(colors, meta.tone);
  const waiting = claimNeedsCustomerResponse(claim);
  const chosenSession = chosenSessionLabel(claim);
  const schedule = chosenSession
    ? `Hẹn ${chosenSession}`
    : claim.inspectionScheduledAt
      ? `Hẹn ${vnDateTimeString(claim.inspectionScheduledAt)}`
      : '';

  return (
    <Pressable
      testID={`warranty-claim-link-${claim.id}`}
      accessibilityRole="button"
      accessibilityLabel={`Xem chi tiết yêu cầu bảo hành ${coverageLabel || ''}, ${meta.label}`.trim()}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: waiting ? warrantyToneColors(colors, 'warning').bg : colors.surface,
          borderColor: waiting ? colors.warning : colors.border,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <View style={styles.body}>
        <View style={styles.topRow}>
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>
            {coverageLabel || 'Yêu cầu bảo hành'}
          </Text>
          <View style={[styles.pill, { backgroundColor: tone.bg }]}>
            <PillText style={[styles.pillText, { color: tone.text }]}>{meta.label}</PillText>
          </View>
        </View>

        {schedule ? (
          <View style={styles.scheduleRow}>
            <CalendarClock size={14} strokeWidth={STROKE} color={colors.textSecondary} />
            <Text style={[styles.scheduleText, { color: colors.textSecondary }]}>{schedule}</Text>
          </View>
        ) : null}

        {claim.description ? (
          <Text style={[styles.desc, { color: colors.textSecondary }]} numberOfLines={2}>
            {claim.description}
          </Text>
        ) : null}

        <View style={styles.bottomRow}>
          <Text style={[styles.date, { color: colors.muted }]}>
            Gửi lúc {vnDateTimeString(claim.submittedAt)}
          </Text>
          <Text style={[styles.actionCue, { color: colors.primaryStrong }]}>
            {waiting ? 'Xem và phản hồi' : 'Xem chi tiết'}
          </Text>
        </View>
      </View>
      <ChevronRight size={ICON_MD} strokeWidth={STROKE} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  body: {
    flex: 1,
    gap: 5,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
  },
  pill: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  pillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  scheduleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  scheduleText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '500',
  },
  desc: {
    fontSize: 13,
    lineHeight: 18,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 2,
  },
  date: {
    fontSize: 12,
    lineHeight: 16,
  },
  actionCue: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
  },
});
