import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ChevronDown, ChevronUp, FileText, Info, Package, ShieldCheck, Wrench } from 'lucide-react-native';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import type { OrderQuotation, OrderQuotationItem } from '../domain/order-session.types';
import { QUOTE_STATUS } from './OrderCostHistory';
import { partSourceLabel } from './PartDeclarationEditor';
import PillText from '../../../components/PillText';
import { quotationGrandTotal } from './cost-totals';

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

/** Tap-to-expand line: compact row on top, clean horizontal key-value details below when opened. A row with nothing more to show is plain: no arrow, no detail box. */
function Expandable({ id, open, onToggle, divider, title, right, summary, expandable = true, children }: {
  id: string; open: boolean; onToggle: (id: string) => void; divider: boolean;
  title: string; right?: React.ReactNode; summary?: React.ReactNode; expandable?: boolean; children: React.ReactNode;
}) {
  const Chevron = open ? ChevronUp : ChevronDown;
  const head = (
    <View style={styles.pressMain}>
      <View style={styles.itemHead}>
        <Text style={styles.itemDescription} numberOfLines={expandable && !open ? 2 : undefined}>{title}</Text>
        <View style={styles.itemRight}>{right}</View>
      </View>
      {summary}
      {expandable ? (
        <View style={styles.expandRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={styles.expandText}>{open ? 'Thu gọn chi tiết' : 'Xem chi tiết'}</Text>
          <Chevron size={14} strokeWidth={iconStroke} color={colors.primaryStrong} />
        </View>
      ) : null}
    </View>
  );
  return (
    <View style={[styles.item, divider && styles.itemDivider]}>
      {expandable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          accessibilityHint={open ? 'Thu gọn chi tiết' : 'Xem chi tiết'}
          onPress={() => onToggle(id)}
          hitSlop={{ top: 8, bottom: 8 }}
          style={({ pressed }) => [styles.pressRow, pressed && styles.pressRowActive]}
        >
          {head}
        </Pressable>
      ) : <View style={styles.pressRow}>{head}</View>}
      {expandable && open ? <View style={styles.detailBox}>{children}</View> : null}
    </View>
  );
}

const detail = (label: string, value: string, options: { bold?: boolean; success?: boolean; first?: boolean } = {}) => (
  <View key={label} style={[styles.detailRow, !options.first && styles.detailRowDivider]}>
    <Text style={styles.detailLabel}>{label}</Text>
    <Text
      style={[
        styles.detailValue,
        options.bold && styles.detailValueBold,
        options.success && { color: colors.tone.success.text },
      ]}
    >
      {value}
    </Text>
  </View>
);

/**
 * Shared server-quotation summary (labor + declared parts). Renders actual Backend items and totals.
 */
export function DecisionSummary({ quotation }: DecisionSummaryProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const toggle = (id: string) => setOpenId(cur => (cur === id ? null : id));
  const status = QUOTE_STATUS[String(quotation.status).toUpperCase()];
  const tone = status ? colors.tone[status.tone] : colors.tone.neutral;
  const rows = quotation.items.map((item, index) => ({
    item,
    key: typeof item.id === 'string' && item.id ? item.id : `${quotation.id}-${index}`,
  }));

  const renderRow = ({ item, key }: { item: OrderQuotationItem; key: string }, last: boolean) => {
    const total = item.lineTotal ?? item.unitPrice * item.quantity;
    return (
      <Expandable
        key={key}
        id={key}
        open={openId === key}
        onToggle={toggle}
        divider={!last}
        title={item.description}
        // Labor is quoted as one amount: only a line with a quantity above 1 has more to show.
        expandable={item.quantity > 1}
        right={<Text style={styles.itemTotal}>{quoteMoneyText(total)}</Text>}
        summary={(
          <>
            {item.quantity > 1 ? <Text style={styles.meta}>{item.quantity} × {quoteMoneyText(item.unitPrice)}</Text> : null}
            {item.warrantyDays ? (
              <View style={styles.warrantyRow}>
                <ShieldCheck size={14} strokeWidth={iconStroke} color={colors.tone.success.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                <Text style={styles.warrantyText}>{`Bảo hành ${item.warrantyDays} ngày`}</Text>
              </View>
            ) : null}
          </>
        )}
      >
        {detail('Số lượng', String(item.quantity), { first: true })}
        {detail('Đơn giá', quoteMoneyText(item.unitPrice))}
        {detail('Thành tiền', quoteMoneyText(total), { bold: true })}
        {item.warrantyDays ? detail('Bảo hành tay nghề', `${item.warrantyDays} ngày`, { success: true }) : null}
      </Expandable>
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

      {quotation.partDeclarations?.length ? (
        <View testID="decision-part-declarations" style={styles.section}>
          <View style={styles.sectionHead}>
            <View style={styles.sectionTitleRow}>
              <Package size={15} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
              <Text accessibilityRole="header" style={styles.sectionTitle}>Linh kiện và vật tư</Text>
            </View>
            <Text style={styles.sectionCount}>{quotation.partDeclarations.length} hạng mục</Text>
          </View>
          {quotation.partDeclarations.map((part, idx) => {
            const id = part.id || `${quotation.id}-part-${idx}`;
            const supplied = String(part.source) === 'customer_supplied';
            return (
              <Expandable
                key={id}
                id={id}
                open={openId === id}
                onToggle={toggle}
                divider={idx < quotation.partDeclarations!.length - 1}
                title={part.name}
                right={supplied
                  ? <View style={styles.suppliedPill}><PillText style={styles.suppliedTag}>Khách có sẵn</PillText></View>
                  : <Text style={styles.itemTotal}>{quoteMoneyText(part.referencePriceVnd)}</Text>}
              >
                {detail('Tên linh kiện', part.name, { first: true })}
                {part.brandModel ? detail('Hãng / model', part.brandModel) : null}
                {detail('Số lượng', String(part.quantity))}
                {detail('Nguồn', partSourceLabel(part.source))}
                {supplied ? null : detail('Giá linh kiện', quoteMoneyText(part.referencePriceVnd), { bold: true })}
                {part.note ? detail('Ghi chú', part.note) : null}
              </Expandable>
            );
          })}
          <View style={styles.partsFootnoteBox}>
            <Info size={14} strokeWidth={iconStroke} color={colors.tone.info.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            <Text style={styles.partsFootnote}>
              Tiền linh kiện đã nằm trong tổng thanh toán, bạn trả một lần cho FixHome. Linh kiện không khai báo thì FixHome chỉ chịu trách nhiệm tiền công.
            </Text>
          </View>
        </View>
      ) : (
        <View testID="decision-no-parts" style={styles.partsFootnoteBox}>
          <Info size={14} strokeWidth={iconStroke} color={colors.tone.info.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          <Text style={styles.partsFootnote}>
            Báo giá này không có linh kiện. Nếu thợ cần thay linh kiện, họ phải khai và bạn duyệt trước; linh kiện không khai báo thì FixHome chỉ chịu trách nhiệm tiền công.
          </Text>
        </View>
      )}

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
        {Number(quotation.partsTotal) > 0 ? (
          <View style={styles.subtotalList}>
            <View style={styles.totalRow}>
              <Text style={styles.subtotalLabel}>Tiền công</Text>
              <Text style={styles.subtotalValue}>{quoteMoneyText(quotation.laborTotal)}</Text>
            </View>
            <View style={styles.totalRow}>
              <Text style={styles.subtotalLabel}>Linh kiện</Text>
              <Text style={styles.subtotalValue}>{quoteMoneyText(quotation.partsTotal)}</Text>
            </View>
          </View>
        ) : null}
        <View style={styles.totalBox}>
          <Text style={styles.totalStrongLabel}>{Number(quotation.partsTotal) > 0 ? 'Tổng thanh toán' : 'Tổng tiền công'}</Text>
          <Text style={styles.totalStrongValue}>{quoteMoneyText(quotationGrandTotal(quotation))}</Text>
        </View>
      </View>
    </View>
  );
}

const money = { fontVariant: ['tabular-nums' as const] };

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  headMain: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  chip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, minHeight: 26, justifyContent: 'center' },
  chipText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  meta: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, ...money },
  section: { gap: 6, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 2 },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionTitle: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  sectionCount: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '500' },
  item: { paddingVertical: 6, gap: 4 },
  itemDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  itemHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  itemDescription: { flex: 1, minWidth: 0, color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  itemRight: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  itemTotal: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '700', ...money },
  suppliedPill: { backgroundColor: colors.divider, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2 },
  suppliedTag: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '600' },
  expandRow: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 2, alignSelf: 'flex-start' },
  expandText: { color: colors.primaryStrong, fontSize: 12, lineHeight: 16, fontWeight: '600' },
  // Tight on screen; the extra touch area comes from hitSlop so the target stays 44 high.
  pressRow: { borderRadius: 8 },
  pressRowActive: { opacity: 0.75 },
  pressMain: { flex: 1, minWidth: 0, gap: 2 },
  detailBox: {
    marginTop: 4,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: colors.background,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 7,
  },
  detailRowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  detailLabel: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  detailValue: { flex: 1, textAlign: 'right', color: colors.text, fontSize: 13, lineHeight: 18, ...money },
  detailValueBold: { fontWeight: '700' },
  warrantyRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  warrantyText: { flex: 1, color: colors.tone.success.text, fontSize: 13, lineHeight: 19 },
  noteBox: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 10, gap: 4 },
  partsFootnoteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 4,
    backgroundColor: colors.tone.info.bg,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  partsFootnote: { flex: 1, color: colors.tone.info.text, fontSize: 12, lineHeight: 17 },
  noteText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  totals: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 12, gap: 10 },
  subtotalList: { gap: 6 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  subtotalLabel: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, fontWeight: '500' },
  subtotalValue: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', ...money },
  totalBox: {
    backgroundColor: colors.primarySoft,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  totalStrongLabel: { flex: 1, color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  totalStrongValue: { color: colors.primaryStrong, fontSize: 17, lineHeight: 24, fontWeight: '700', ...money },
});
