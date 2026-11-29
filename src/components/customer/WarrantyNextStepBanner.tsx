import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AlertCircle, CheckCircle2, Info, Wrench } from 'lucide-react-native';
import { iconSize, iconStroke, useAppTheme } from '../../constants/theme';
import { warrantyToneColors, type WarrantyNextStep } from '../../screens/customer/customer-warranty';

const ICON_SM = iconSize?.sm ?? 16;
const STROKE = iconStroke ?? 1.75;

/**
 * Customer-facing next step banner (mirrors Web `WarrantyNextStep.vue`).
 * Communicates clearly what the claim is waiting on without exposing internal states.
 */
export default function WarrantyNextStepBanner({
  step,
  compact = false,
}: {
  step: WarrantyNextStep;
  compact?: boolean;
}) {
  const { colors } = useAppTheme();
  const tone = warrantyToneColors(colors, step.tone);
  const Icon = step.done
    ? CheckCircle2
    : step.tone === 'warning'
      ? AlertCircle
      : step.tone === 'repair'
        ? Wrench
        : Info;

  return (
    <View
      accessibilityRole="summary"
      testID="warranty-next-step"
      style={[
        styles.banner,
        compact && styles.bannerCompact,
        {
          backgroundColor: tone.bg,
          borderColor: step.urgent ? colors.warning : tone.fg + '33',
          borderWidth: step.urgent ? 1.5 : 1,
        },
      ]}
    >
      <View style={styles.row}>
        <Icon size={ICON_SM} strokeWidth={STROKE} color={tone.fg} style={styles.icon} />
        <View style={styles.copy}>
          {!compact ? (
            <Text style={[styles.eyebrow, { color: tone.text }]}>
              {step.done ? 'KẾT QUẢ' : 'BƯỚC TIẾP THEO'}
            </Text>
          ) : null}
          <Text style={[styles.title, compact && styles.titleCompact, { color: tone.text }]}>
            {step.title}
          </Text>
          {step.text ? (
            <Text style={[styles.text, { color: colors.text }]}>{step.text}</Text>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  bannerCompact: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  icon: {
    marginTop: 2,
  },
  copy: {
    flex: 1,
    gap: 2,
  },
  eyebrow: {
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  title: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: '700',
  },
  titleCompact: {
    fontSize: 14,
    lineHeight: 20,
  },
  text: {
    fontSize: 13,
    lineHeight: 19,
  },
});
