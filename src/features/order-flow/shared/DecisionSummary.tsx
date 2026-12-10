import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { FileText, ShieldCheck, Wrench } from 'lucide-react-native';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import type { OrderQuotation, OrderQuotationItem } from '../domain/order-session.types';
import { QUOTE_STATUS } from './OrderCostHistory';
import PillText from '../../../components/PillText';

/** Display-only money: Backend owns math; unknown values never render as 0. */
export function quoteMoneyText(value: unknown): string {
  if (typeof value === 'number') return formatVnd(value);
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return formatVnd(Number(value.trim()));
  return 'Chưa có dữ liệu';
}

export interface DecisionSummaryProps {
  quotation: OrderQuotation;
}

const isLabor = (item: OrderQuotationItem) => String(item.type).toLowerCase() === 'labor';

/**
 * Shared server-quotation summary (labor only). Renders actual Backend items and totals.
 */
export function DecisionSummary({ quotation }: DecisionSummaryProps) {
  const status = QUOTE_STATUS[String(quotation.status).toUpperCase()];
  const tone = status ? colors.tone[status.tone] : colors.tone.neutral;
  const rows = quotation.items.map((item, index) => ({
    item,
    key: typeof item.id === 'string' && item.id ? item.id : `${quotation.id}-${index}`,
  }));

  const renderRow = ({ item, key }: { item: OrderQuotationItem; key: string }, last: boolean) => {
    const total = item.lineTotal ?? item.unitPrice * item.quantity;
    return (
      <View key={key} style={[styles.item, !last && styles.itemDivider]}>
        <View style={styles.itemHead}>
          <Text style={styles.itemDescription}>{item.description}</Text>
          <Text style={styles.itemTotal}>{quoteMoneyText(total)}</Text>
        </View>
        <Text style={styles.meta}>{item.quantity} × {quoteMoneyText(item.unitPrice)}</Text>
        {item.warrantyDays ? (
          <View style={styles.warrantyRow}>
            <ShieldCheck size={15} strokeWidth={iconStroke} color={colors.tone.success.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            <Text style={styles.warrantyText}>{`Bảo hành ${item.warrantyDays} ngày`}</Text>
          </View>
        ) : null}
      </View>
    );
  };

  const section = (title: string, Icon: typeof Wrench, list: typeof rows) => (list.length ? (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <View style={styles.sectionTitleRow}>
          <Icon size={15} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
        </View>
        <Text style={styles.sectionCount}>{list.length} hạng mục</Text>
      </View>
      {list.map((row, i) => renderRow(row, i === list.length - 1))}
    </View>
  ) : null);

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <View style={styles.headMain}>
          <Text accessibilityRole="header" style={styles.title}>Báo giá lần {quotation.version ?? '—'}</Text>
          {quotation.sentAt ? <Text style={styles.meta}>Gửi lúc {vnDateTimeString(quotation.sentAt)}</Text> : null}
        </View>
        {status ? (
          <View style={[styles.chip, { backgroundColor: tone.bg }]}>
            <PillText style={[styles.chipText, { color: tone.text }]}>{status.label}</PillText>
          </View>
        ) : null}
      </View>

      {section('Tiền công', Wrench, rows.filter(r => isLabor(r.item)))}

      {quotation.note?.trim() ? (
        <View style={styles.noteBox}>
          <View style={styles.sectionTitleRow}>
            <FileText size={14} strokeWidth={iconStroke} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            <Text style={styles.sectionTitle}>Ghi chú</Text>
          </View>
          <Text style={styles.noteText}>{quotation.note.trim()}</Text>
        </View>
      ) : null}

      <View style={styles.totals}>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>Tiền công</Text>
          <Text style={styles.totalValue}>{quoteMoneyText(quotation.laborTotal)}</Text>
        </View>
      </View>
    </View>
  );
}

const money = { fontVariant: ['tabular-nums' as const] };

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  headMain: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  chip: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, minHeight: 26, justifyContent: 'center' },
  chipText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  meta: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, ...money },
  section: { gap: 4, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 2 },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionTitle: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  sectionCount: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '500' },
  item: { paddingVertical: 8, gap: 2 },
  itemDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  itemHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 },
  itemDescription: { flex: 1, minWidth: 0, color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  itemTotal: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '700', ...money },
  warrantyRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  warrantyText: { flex: 1, color: colors.tone.success.text, fontSize: 13, lineHeight: 19 },
  noteBox: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 10, gap: 4 },
  noteText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  totals: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 10, gap: 6 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  totalLabel: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  totalValue: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', ...money },
});
