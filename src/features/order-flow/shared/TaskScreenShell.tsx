import React, { useContext, useEffect, useRef } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View, type StyleProp, type ViewStyle } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useKeyboardInset } from '../../../hooks/useKeyboardInset';
import BackButton, { HomeButton } from '../../../components/BackButton';
import { backOrJobs } from './double-back';
import { leaveFlowToHome } from '../navigation/resume-order';
import VisitCustomerPanel from '../customer/VisitCustomerPanel';
import TechnicianCustomerRiskNotice from '../technician/TechnicianCustomerRiskNotice';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { OrderContextSlot, SheetCloseContext } from './order-context-slot';

export interface TaskAction {
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  loading?: boolean;
  accessibilityHint?: string;
  testID?: string;
  /** An action that cannot be undone (stopping the work): the button is red, not the usual blue. */
  destructive?: boolean;
}

export function FixedActionFooter({ primary, secondary, summary, bottomInset, keyboardInset }: {
  primary?: TaskAction; secondary?: TaskAction; summary?: React.ReactNode; bottomInset: number; keyboardInset: number;
}) {
  return <View testID="order-flow-fixed-footer" style={[styles.footer, { paddingBottom: Math.max(12, keyboardInset > 0 ? 12 : bottomInset) }]}>
    {summary}
    <View style={styles.actionRow}>
      {secondary && <TouchableOpacity testID={secondary.testID} activeOpacity={0.78} accessibilityRole="button" accessibilityHint={secondary.accessibilityHint}
        accessibilityState={{ disabled: !!secondary.disabled }}
        disabled={secondary.disabled} onPress={secondary.onPress} style={[styles.secondaryButton, primary && styles.secondarySlot, secondary.disabled && styles.disabled]}>
        <Text style={styles.secondaryText}>{secondary.label}</Text>
      </TouchableOpacity>}
      {primary && <TouchableOpacity testID={primary.testID} activeOpacity={0.82} accessibilityRole="button" accessibilityHint={primary.accessibilityHint}
        // Android only rewrites the spoken description when it is not empty: without a label a stale "busy" stays after loading ends.
        accessibilityLabel={primary.label}
        accessibilityState={{ disabled: !!primary.disabled, busy: !!primary.loading }}
        disabled={primary.disabled} onPress={primary.onPress} style={[styles.primaryButton, !primary.disabled && !primary.destructive && styles.primaryShadow, primary.destructive && styles.destructiveButton, secondary && styles.primarySlot, primary.disabled && styles.disabled]}>
        {primary.loading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator size="small" color={colors.surface} />
            <Text style={styles.primaryText}>{primary.label}</Text>
          </View>
        ) : (
          <Text style={styles.primaryText}>{primary.label}</Text>
        )}
      </TouchableOpacity>}
    </View>
  </View>;
}

export function StageHeader({ stage }: { stage: 1 | 2 | 3 | 4 | null }) {
  const labels = ['Chuẩn bị', 'Tại nhà', 'Sửa chữa', 'Kết thúc'];
  return <View accessibilityLabel={`Tiến độ ${stage ? `giai đoạn ${stage} trên 4` : 'chưa xác định'}`} style={styles.stageWrap}>
    <View style={styles.stageTrack}>{labels.map((label, index) => <View key={label}
      style={[styles.stageSegment, stage !== null && index < stage && styles.stageSegmentActive]} />)}</View>
    <View style={styles.stageLabels}>{labels.map((label, index) => <Text key={label} numberOfLines={1}
      style={[styles.stageLabel, stage === index + 1 && styles.stageLabelCurrent]}>{label}</Text>)}</View>
  </View>;
}

/** The bar of steps under a header (`reached` of `total` filled), the same look as a booking's stage bar without labels. */
export function StepProgressBar({ total, reached }: { total: number; reached: number }) {
  return <View testID="task-progress-bar" accessibilityLabel={`Bước ${reached} trên ${total}`} style={styles.stageWrap}>
    <View style={styles.stageTrack}>{Array.from({ length: total }, (_, i) => <View key={i} style={[styles.stageSegment, i < reached && styles.stageSegmentActive]} />)}</View>
  </View>;
}

export function TaskScreenShell({ title, progress, stage, children, primary, secondary, summary, onBack, contentStyle, hideVisitPanel, scrollToTopKey }: {
  title: string;
  /** A bar of `total` segments under the header, `reached` of them filled (the steps of a task, like the stage bar of a booking). */
  progress?: { total: number; reached: number };
  stage?: 1 | 2 | 3 | 4 | null;
  children: React.ReactNode;
  primary?: TaskAction;
  secondary?: TaskAction;
  /** Always-visible line above the footer actions (e.g. running total). */
  summary?: React.ReactNode;
  onBack?: () => void;
  contentStyle?: StyleProp<ViewStyle>;
  /** For screens that are not about the devices of the visit (a warranty claim). */
  hideVisitPanel?: boolean;
  /** Scrolls to the top whenever this changes (a form opened above the part of the list that was tapped). */
  scrollToTopKey?: unknown;
}) {
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => { if (scrollToTopKey) scrollRef.current?.scrollTo({ y: 0, animated: true }); }, [scrollToTopKey]);
  const insets = useSafeAreaInsets();
  const keyboardInset = useKeyboardInset();
  const slot = useContext(OrderContextSlot);
  const closeSheet = useContext(SheetCloseContext);
  // Data is live (OrderFlowNavigator); a manual refresh button would only suggest it is not.
  if (secondary?.testID === 'task-refresh' || secondary?.testID === 'readonly-detail-refresh') secondary = undefined;
  return <SafeAreaView edges={['top', 'left', 'right']} style={styles.page}>
    <View style={styles.header}>
      <BackButton onPress={closeSheet ?? (() => backOrJobs(onBack ?? (() => { })))} />
      <Text accessibilityRole="header" style={styles.headerTitle}>{title}</Text>
      {closeSheet ? <View style={{ width: 44 }} /> : <HomeButton onPress={leaveFlowToHome} />}
    </View>
    {stage !== undefined && !closeSheet && (slot ? <slot.Stepper /> : <StageHeader stage={stage} />)}
    {progress && !closeSheet ? <StepProgressBar total={progress.total} reached={progress.reached} /> : null}
    <ScrollView ref={scrollRef} style={styles.scroll} contentContainerStyle={[styles.scrollContent, contentStyle]} keyboardShouldPersistTaps="handled">
      {stage !== undefined && !closeSheet && slot && <slot.Summary />}
      {/* Technician only: the server's "high-risk customer" flag of this order (PO 24/12/2026). */}
      {hideVisitPanel || closeSheet ? null : <TechnicianCustomerRiskNotice />}
      {children}
      {hideVisitPanel ? null : <VisitCustomerPanel />}
    </ScrollView>
    {(primary || secondary) && <FixedActionFooter primary={primary} secondary={secondary} summary={summary} bottomInset={insets.bottom} keyboardInset={keyboardInset} />}
    {keyboardInset > 0 && <View testID="order-flow-keyboard-spacer" style={{ height: keyboardInset }} />}
  </SafeAreaView>;
}

export type NoticeTone = 'info' | 'error' | 'success' | 'warning';
const NOTICE_TONE: Record<NoticeTone, 'info' | 'danger' | 'success' | 'warning'> = { info: 'info', error: 'danger', success: 'success', warning: 'warning' };

/** `tone="error"` is announced as an alert; other tones stay passive summaries. */
export function ReadOnlyNotice({ children, style, tone = 'info' }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; tone?: NoticeTone }) {
  const t = colors.tone[NOTICE_TONE[tone]];
  return <View accessibilityRole={tone === 'error' ? 'alert' : 'summary'} style={[styles.notice, { backgroundColor: t.bg }, tone !== 'info' && { borderLeftWidth: 4, borderLeftColor: t.fg }, style]}>
    <Text style={[styles.noticeText, tone !== 'info' && { color: t.text }]}>{children}</Text>
  </View>;
}

/** A titled card, the grouping used across the order screens (title above, rows inside one card). */
export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <View style={{ gap: spacing.sm }}>
    <Text accessibilityRole="header" style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 20, fontWeight: '600', marginTop: spacing.sm }}>{title}</Text>
    <View style={{ backgroundColor: colors.surface, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingHorizontal: spacing.md }}>{children}</View>
  </View>;
}

/** One invoice line: name and quantity on the left, money on the right; a quantity that differs from the quotation gets its own line. */
export function LineRow({ name, detail, warn, value, last }: { name: string; detail: string; warn?: boolean; value: string; last: boolean }) {
  return <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, paddingVertical: 12, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={{ color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' }}>{name}</Text>
      <Text style={{ color: warn ? colors.tone.warning.text : colors.textSecondary, fontSize: 13, lineHeight: 19 }}>{detail}</Text>
    </View>
    <Text style={{ color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' }}>{value}</Text>
  </View>;
}

export function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return <View style={styles.row}><Text style={styles.rowLabel}>{label}</Text><Text selectable style={styles.rowValue}>{value || 'Chưa có thông tin'}</Text></View>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  header: { minHeight: 56, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerTitle: { flex: 1, textAlign: 'center', color: colors.text, fontSize: 18, fontWeight: '700' },
  stageWrap: { paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  stageTrack: { flexDirection: 'row', gap: 4 },
  stageSegment: { flex: 1, height: 4, borderRadius: 4, backgroundColor: colors.border },
  stageSegmentActive: { backgroundColor: colors.primaryStrong },
  stageLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8, gap: 4 },
  stageLabel: { flex: 1, color: colors.textSecondary, fontSize: 12, textAlign: 'center' },
  stageLabelCurrent: { color: colors.primaryStrong, fontWeight: '700' },
  scroll: { flex: 1 },
  scrollContent: { padding: spacing.md, gap: spacing.md, paddingBottom: spacing.lg },
  footer: {
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingTop: 10,
    gap: 8,
    shadowColor: '#0F172A',
    shadowOpacity: 0.04,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: -2 },
    elevation: 4,
  },
  actionRow: { flexDirection: 'row', gap: 10 },
  secondarySlot: { flex: 2 },
  primarySlot: { flex: 3 },
  primaryButton: {
    flex: 1,
    minHeight: 48,
    backgroundColor: colors.primaryStrong,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryShadow: {
    shadowColor: colors.primaryStrong,
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 2,
  },
  loadingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  destructiveButton: { backgroundColor: colors.tone.danger.fg },
  primaryText: { color: colors.surface, fontSize: 15, lineHeight: 20, fontWeight: '700', textAlign: 'center' },
  secondaryButton: {
    flex: 1,
    minHeight: 48,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryText: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', textAlign: 'center' },
  secondaryDanger: { backgroundColor: colors.tone.danger.bg, borderColor: 'rgba(217, 45, 32, 0.25)' },
  secondaryTextDanger: { color: colors.tone.danger.text },
  disabled: { opacity: 0.5 },
  notice: { padding: spacing.md, backgroundColor: colors.tone.info.bg, borderRadius: 12 },
  noticeText: { color: colors.text, fontSize: 14, lineHeight: 21 },
  row: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, gap: 4 },
  rowLabel: { color: colors.textSecondary, fontSize: 13 },
  rowValue: { color: colors.text, fontSize: 16, lineHeight: 23 },
});
