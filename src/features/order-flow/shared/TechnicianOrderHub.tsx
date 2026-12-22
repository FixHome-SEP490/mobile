import React from 'react';
import { canReportTechnicianIssue } from '../technician/technician-report';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import {
  AlertTriangle, Camera, ChevronRight, Clock, FileText, History, Info, NotebookPen, Package, ReceiptText, Wrench,
  type LucideIcon,
} from 'lucide-react-native';
import { isHistoricalOrder } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import VisitTechnicianPanel from '../technician/VisitTechnicianPanel';
import { useReleasableOrders } from '../technician/useReleasableOrders';
import { nextJobsFor } from '../../../screens/technician/technician-overrun-release';
import PillText from '../../../components/PillText';

type HubScreen = 'OrderInformation' | 'PersonalOrderNotes' | 'OrderProgressHistory'
  | 'AfterEvidence' | 'PartRecords' | 'CompletionRequest' | 'CashDeclaration' | 'ExtraProposal' | 'HandoverPartsUpdate' | 'DelayReport' | 'CannotContinue';

type HubItem = { screen: HubScreen; label: string; Icon: LucideIcon; hint?: string; sub?: string; warn?: boolean };

const MANAGE: HubItem[] = [
  { screen: 'OrderInformation', label: 'Thông tin đơn', Icon: Info },
  { screen: 'PersonalOrderNotes', label: 'Ghi chú riêng trên thiết bị', Icon: NotebookPen },
  { screen: 'OrderProgressHistory', label: 'Xem tiến độ', Icon: History },
];

/** Shown only while Backend lists an upcoming order the technician can report late (current job overruns). */
const NEXT_ORDERS: { screen: HubScreen; label: string; Icon: LucideIcon } = { screen: 'DelayReport', label: 'Báo trễ đơn kế tiếp', Icon: Clock };

/** After check-in, before the handover: stop the work on this device or ask the manager for help. A visit shows it in its devices panel. */
const REPORT: { screen: HubScreen; label: string; Icon: LucideIcon } = { screen: 'CannotContinue', label: 'Báo cáo vấn đề sửa chữa', Icon: AlertTriangle };

/** Only valid while the order is UNDER_REPAIR (backend rejects them earlier). */
const REPAIR: HubItem[] = [
  { screen: 'ExtraProposal', label: 'Đề xuất chi phí phát sinh', Icon: ReceiptText },
  { screen: 'AfterEvidence', label: 'Chụp ảnh sau sửa chữa', Icon: Camera },
  { screen: 'CompletionRequest', label: 'Bàn giao và yêu cầu thanh toán', Icon: FileText },
];

function Row({ screen, label, Icon, hint, warn, disabled, last, onPress, testID, sub, accessibilityHint }: {
  screen: string; testID?: string; warn?: boolean; sub?: string; accessibilityHint?: string; label: string; Icon: LucideIcon; hint?: string; disabled: boolean; last: boolean; onPress: () => void;
}) {
  const flagged = !!hint || !!warn;
  const tone = flagged ? colors.tone.warning : colors.tone.neutral;
  return (
    <Pressable
      testID={testID ?? `task-link-${screen}`}
      accessibilityRole="button"
      accessibilityLabel={hint ? `${label}, ${hint}` : label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.row, !last && styles.rowDivider, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <View style={[styles.tile, { backgroundColor: flagged ? tone.bg : colors.primarySoft }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon size={20} strokeWidth={1.75} color={flagged ? tone.fg : colors.primaryStrong} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.label}>{label}</Text>
        {sub ? <Text style={styles.sub}>{sub}</Text> : null}
      </View>
      {hint ? <View style={[styles.badge, { backgroundColor: tone.bg }]}><PillText style={[styles.badgeText, { color: tone.text }]}>{hint}</PillText></View> : null}
      <ChevronRight size={20} strokeWidth={1.75} color={colors.muted} />
    </Pressable>
  );
}

export interface HubLink { screen: string; label: string; Icon: LucideIcon; testID?: string; onPress?: () => void; disabled?: boolean; sub?: string; accessibilityHint?: string }

/** A titled card of navigation rows, the same look as the technician's step groups. */
export function HubSection({ title, items, onOpen }: { title: string; items: HubLink[]; onOpen: (screen: string) => void }) {
  return (
    <View style={styles.wrap}>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      <View style={styles.card}>
        {items.map((item, i) => <Row key={item.screen} {...item} disabled={!!item.disabled} last={i === items.length - 1} onPress={() => (item.onPress ?? (() => onOpen(item.screen)))()} />)}
      </View>
    </View>
  );
}

/**
 * Always-available management shortcuts for the technician, shown under the current step so
 * the one-way task flow never hides parts, scope or notes. Navigation only; backend gates every action.
 */
export default function TechnicianOrderHub() {
  const { key, snapshot } = useOrderSession();
  const navigation = useNavigation<any>();

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const revoked = !snapshot || snapshot.access !== 'current' || !key || !order || order.technician?.id !== key.userId || order.id !== key.serviceOrderId;
  const repairing = order?.status === 'UNDER_REPAIR' && !order.completionRequestedAt;
  // The report needs photos of this job, which Backend only takes while it is under repair.
  const waiting = useReleasableOrders(key?.userId, !revoked && repairing).items;
  const nextOrders = nextJobsFor(waiting, order).length;
  const open = (screen: HubScreen) => { if (!revoked) navigation.navigate(screen as never); };
  const partsResource = snapshot?.resources.parts;
  const parts = partsResource?.status === 'ready' ? partsResource.data : [];
  const partsOpen = parts.filter((p) => p.status === 'approved').length;
  // The part records sit between the extra-cost step and the after photos; only orders with approved parts have them.
  // The customer reported missing or wrong parts: its own rows lead the step list, apart from the general extra cost.
  const reopened = !!order?.handoverUpdateRequestedAt;
  const repairBase: HubItem[] = parts.length === 0 ? REPAIR : [
    REPAIR[0],
    { screen: 'PartRecords', label: 'Hồ sơ linh kiện', Icon: Package, ...(partsOpen > 0 ? { hint: 'Cần hoàn tất' } : {}) },
    ...REPAIR.slice(1),
  ];
  const repairItems: HubItem[] = reopened
    ? [{ screen: 'HandoverPartsUpdate', label: 'Thêm linh kiện còn thiếu', Icon: Package, warn: true }, ...repairBase]
    : repairBase;
  const render = (items: HubItem[]) => items.map((item, i) => (
    <Row key={item.screen} {...item} disabled={revoked} last={i === items.length - 1} onPress={() => open(item.screen)}
      hint={item.screen === 'DelayReport' ? `${nextOrders} đơn` : item.hint} />
  ));

  return (
    <View style={styles.wrap}>
      <VisitTechnicianPanel section="devices" />
      {repairing && <>
        <View style={styles.titleRow}><Wrench size={16} strokeWidth={1.75} color={colors.textSecondary} /><Text accessibilityRole="header" style={styles.title}>Bước sửa chữa</Text></View>
        <View style={styles.card}>{render(repairItems)}</View>
      </>}
      {!revoked && order && !order.visitGroupId && canReportTechnicianIssue(order) && <View style={styles.card}>{render([REPORT])}</View>}
      <Text accessibilityRole="header" style={styles.title}>Quản lý đơn</Text>
      <View style={styles.card}>{render(nextOrders > 0 ? [...MANAGE, NEXT_ORDERS] : MANAGE)}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, fontWeight: '600', marginTop: spacing.sm },
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, overflow: 'hidden' },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: spacing.md, paddingVertical: 8 },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  pressed: { backgroundColor: colors.divider },
  disabled: { opacity: 0.5 },
  tile: { width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  label: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '500' },
  sub: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  badge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, minHeight: 24, justifyContent: 'center' },
  badgeText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
});
