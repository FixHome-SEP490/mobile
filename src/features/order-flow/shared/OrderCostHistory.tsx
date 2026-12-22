import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { FileText, Info, Package, ShieldCheck, Wrench } from 'lucide-react-native';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';
import { ReadOnlyNotice } from './TaskScreenShell';
import { partSourceLabel } from './PartDeclarationEditor';
import type { PartDeclarationView } from '../../../api/orders.api';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import { iconStroke, lightTheme as colors, spacing, type ToneName } from '../../../constants/theme';
import PillText from '../../../components/PillText';
import { extraGrandTotal, quotationGrandTotal } from './cost-totals';

export const QUOTE_STATUS: Record<string, { label: string; tone: ToneName }> = {
  DRAFT: { label: 'Bản nháp', tone: 'neutral' },
  SENT: { label: 'Chờ duyệt báo giá', tone: 'warning' },
  APPROVED: { label: 'Đã duyệt báo giá', tone: 'success' },
  REJECTED: { label: 'Đã từ chối báo giá', tone: 'danger' },
  SUPERSEDED: { label: 'Đã được thay thế', tone: 'neutral' },
};
const EXTRA_STATUS: Record<string, { label: string; tone: ToneName }> = {
  PENDING_APPROVAL: { label: 'Chờ duyệt chi phí phát sinh', tone: 'warning' },
  APPROVED: { label: 'Đã duyệt chi phí phát sinh', tone: 'success' },
  REJECTED: { label: 'Đã từ chối chi phí phát sinh', tone: 'danger' },
  EXPIRED: { label: 'Đã hết hạn', tone: 'neutral' },
  CANCELLED: { label: 'Đã hủy', tone: 'neutral' },
};

/** Money may arrive as a digit string (bigint columns); anything else is unknown, never 0. */
const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : undefined;
const money = (value: unknown) => formatVnd(num(value));

interface Line { id?: string; type?: string; description: string; quantity: number; unitPrice?: unknown; lineTotal?: unknown; warrantyTermDays?: number | null }

function Chip({ status, map }: { status: string; map: Record<string, { label: string; tone: ToneName }> }) {
  const view = map[status.toUpperCase()] ?? { label: 'Trạng thái chưa xác định', tone: 'neutral' as ToneName };
  const tone = colors.tone[view.tone];
  return <View style={[styles.chip, { backgroundColor: tone.bg }]}><PillText style={[styles.chipText, { color: tone.text }]}>{view.label}</PillText></View>;
}

function LineRow({ line, first }: { line: Line; first: boolean }) {
  const isLabor = String(line.type ?? '').toLowerCase() === 'labor';
  const total = num(line.lineTotal) ?? (num(line.unitPrice) !== undefined ? num(line.unitPrice)! * line.quantity : undefined);
  return (
    <View style={[styles.line, first && styles.lineFirst]}>
      <View style={styles.lineMain}>
        <Text style={styles.lineName}>{line.description}</Text>
        <Text style={styles.meta}>{line.quantity} × {money(line.unitPrice)}</Text>
        {!isLabor && line.warrantyTermDays ? (
          <View style={styles.warrantyRow}>
            <ShieldCheck size={15} strokeWidth={iconStroke} color={colors.tone.success.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            <Text style={styles.warrantyText}>Bảo hành {line.warrantyTermDays} ngày</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.lineTotal}>{formatVnd(total)}</Text>
    </View>
  );
}

/** Labour and parts are told apart by a heading and a subtotal, not by a prefix on every line. */
function Groups({ lines, labor }: { lines: Line[]; labor: string }) {
  const isLabor = (line: Line) => String(line.type ?? '').toLowerCase() === 'labor';
  const groups = [
    { title: 'Tiền công', Icon: Wrench, rows: lines.filter(isLabor), subtotal: labor },
  ].filter(group => group.rows.length);
  return <>{groups.map(group => (
    <View key={group.title} style={styles.group}>
      <View style={styles.groupHead}>
        <View style={styles.groupTitleRow}>
          <group.Icon size={15} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          <Text accessibilityRole="header" style={styles.groupTitle}>{group.title}</Text>
        </View>
        <Text style={styles.groupCount}>{group.rows.length} hạng mục</Text>
      </View>
      {group.rows.map((line, i) => <LineRow key={line.id ?? `${group.title}-${i}`} line={line} first={i === 0} />)}
      <Total label={`Tạm tính ${group.title.toLowerCase()}`} value={group.subtotal} />
    </View>
  ))}</>;
}

function PartsGroup({ parts }: { parts?: PartDeclarationView[] }) {
  if (!parts?.length) return null;
  return (
    <View style={styles.group}>
      <View style={styles.groupHead}>
        <View style={styles.groupTitleRow}>
          <Package size={15} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          <Text accessibilityRole="header" style={styles.groupTitle}>Linh kiện và vật tư</Text>
        </View>
        <Text style={styles.groupCount}>{parts.length} hạng mục</Text>
      </View>
      {parts.map((part, i) => {
        const supplied = String(part.source) === 'customer_supplied';
        return (
          <View key={part.id ?? `part-${i}`} style={[styles.line, i === 0 && styles.lineFirst]}>
            <View style={styles.lineMain}>
              <Text style={styles.lineName}>{part.name}</Text>
              <Text style={styles.meta}>
                {`${part.brandModel ? `${part.brandModel} · ` : ''}SL ${part.quantity} · ${partSourceLabel(part.source)}`}
              </Text>
              {part.note ? <Text style={styles.meta}>{part.note}</Text> : null}
            </View>
            {supplied ? <PillText style={styles.suppliedTag}>Khách có sẵn</PillText> : <Text style={styles.lineTotal}>{formatVnd(part.referencePriceVnd)}</Text>}
          </View>
        );
      })}
      <View style={styles.partsFootnoteBox}>
        <Info size={14} strokeWidth={iconStroke} color={colors.tone.info.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <Text style={styles.partsFootnote}>Tiền linh kiện đã nằm trong tổng thanh toán, bạn trả một lần cho FixHome. Linh kiện không khai báo thì FixHome chỉ chịu trách nhiệm tiền công.</Text>
      </View>
    </View>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  if (strong) {
    return (
      <View style={styles.totalBox}>
        <Text style={styles.totalStrongLabel}>{label}</Text>
        <Text style={styles.totalStrongValue}>{value}</Text>
      </View>
    );
  }
  return <View style={styles.totalRow}><Text style={styles.meta}>{label}</Text><Text style={styles.totalValue}>{value}</Text></View>;
}

/**
 * With `onlyId`, just that one quotation or extra-cost proposal (same card, original round number).
 * Every quotation round and every extra-cost proposal of the order, oldest first, each with its status,
 * lines and totals, so the customer or technician can see how the price got to where it is. Read only.
 */
export default function OrderCostHistory({ onlyId }: { onlyId?: string } = {}) {
  const { key, snapshot, loadResource } = useOrderSession();
  useLoadUnloadedResources(snapshot, ['quotations', 'extras'], loadResource);
  if (!key || !snapshot || snapshot.access !== 'current') return null;

  const quotes = snapshot.resources.quotations;
  const extras = snapshot.resources.extras;
  const own = (row: { serviceOrderId: string; technicianId?: string }) => row.serviceOrderId === key.serviceOrderId
    && (key.role !== 'technician' || !row.technicianId || row.technicianId === key.userId);
  const quoteRows = quotes.status === 'ready'
    ? quotes.data.filter(own).filter(q => String(q.status).toUpperCase() !== 'DRAFT' || key.role === 'technician')
      .sort((a, b) => (a.version ?? 0) - (b.version ?? 0) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')))
    : [];
  const extraRows = extras.status === 'ready'
    ? extras.data.filter(own).sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')))
    : [];
  const failed = quotes.status === 'error' || extras.status === 'error';
  const shownQuotes = quoteRows.filter(q => !onlyId || q.id === onlyId);
  const shownExtras = extraRows.map((cost, index) => ({ cost, index })).filter(({ cost }) => !onlyId || cost.id === onlyId);

  if (!failed && !shownQuotes.length && !shownExtras.length) return null;
  return (
    <View testID="order-cost-history" style={styles.wrap}>
      {failed ? <ReadOnlyNotice tone="error">Không tải được lịch sử báo giá hoặc chi phí phát sinh.</ReadOnlyNotice> : null}

      {shownQuotes.length ? (
        <View style={styles.section}>
          {onlyId ? null : <Text accessibilityRole="header" style={styles.title}>Báo giá</Text>}
          {shownQuotes.map((quote, index) => (
            <View key={quote.id} testID={`cost-quote-${quote.id}`} style={styles.card}>
              <View style={styles.head}>
                <View style={styles.headMain}>
                  <Text style={styles.cardTitle}>Báo giá lần {quote.version ?? index + 1}</Text>
                  {quote.sentAt ? <Text style={styles.meta}>Gửi lúc {vnDateTimeString(quote.sentAt)}</Text> : null}
                </View>
                <Chip status={quote.status} map={QUOTE_STATUS} />
              </View>
              <Groups lines={quote.items} labor={money(quote.laborTotal)} />
              <PartsGroup parts={quote.partDeclarations} />
              {quotationGrandTotal(quote) !== null ? (
                <View style={styles.summarySection}>
                  <Total strong label="Tổng báo giá" value={formatVnd(quotationGrandTotal(quote)!)} />
                </View>
              ) : null}
              {quote.note?.trim() ? (
                <View style={styles.noteBox}>
                  <View style={styles.groupTitleRow}>
                    <FileText size={14} strokeWidth={iconStroke} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                    <Text style={styles.noteTitle}>Ghi chú</Text>
                  </View>
                  <Text style={styles.noteText}>{quote.note.trim()}</Text>
                </View>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {shownExtras.length ? (
        <View style={styles.section}>
          {onlyId ? null : <Text accessibilityRole="header" style={styles.title}>Chi phí phát sinh</Text>}
          {shownExtras.map(({ cost, index }) => {
            const labor = num(cost.totalLaborDelta);
            return (
              <View key={cost.id} testID={`cost-extra-${cost.id}`} style={styles.card}>
                <View style={styles.head}>
                  <View style={styles.headMain}>
                    <Text style={styles.cardTitle}>Phát sinh lần {index + 1}</Text>
                    {cost.createdAt ? <Text style={styles.meta}>Đề xuất lúc {vnDateTimeString(cost.createdAt)}</Text> : null}
                  </View>
                  <Chip status={cost.status} map={EXTRA_STATUS} />
                </View>
                {cost.reason ? <Text style={styles.reason}>{cost.reason}</Text> : null}
                <Groups lines={cost.items} labor={formatVnd(labor)} />
                <PartsGroup parts={cost.partDeclarations} />
                {extraGrandTotal(cost) !== null ? (
                  <View style={styles.summarySection}>
                    <Total strong label="Tổng phát sinh" value={formatVnd(extraGrandTotal(cost)!)} />
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  section: { gap: 8 },
  title: { color: colors.text, fontSize: 16, lineHeight: 24, fontWeight: '700' },
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  headMain: { flex: 1, minWidth: 0, gap: 2 },
  cardTitle: { color: colors.text, fontSize: 17, lineHeight: 24, fontWeight: '700' },
  chip: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, minHeight: 26, justifyContent: 'center' },
  chipText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  meta: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, fontVariant: ['tabular-nums'] },
  reason: { color: colors.text, fontSize: 14, lineHeight: 21 },
  group: { gap: 8, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  groupHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  groupTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  groupTitle: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  groupCount: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '500' },
  line: { flexDirection: 'row', gap: 12, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  lineFirst: { paddingTop: 0, borderTopWidth: 0 },
  lineMain: { flex: 1, minWidth: 0, gap: 2 },
  lineName: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  lineTotal: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  warrantyRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  warrantyText: { flex: 1, color: colors.tone.success.text, fontSize: 13, lineHeight: 19 },
  summarySection: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 10, gap: 8 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12 },
  totalValue: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  totalBox: { backgroundColor: colors.primarySoft, borderRadius: 12, paddingHorizontal: spacing.md, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  totalStrongLabel: { flex: 1, color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  totalStrongValue: { color: colors.primaryStrong, fontSize: 17, lineHeight: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  noteBox: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 10, gap: 4 },
  noteTitle: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  noteText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  suppliedTag: { color: colors.textSecondary, fontSize: 12, lineHeight: 18, fontWeight: '600' },
  partsFootnoteBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: colors.tone.info.bg,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  partsFootnote: { flex: 1, color: colors.tone.info.text, fontSize: 12, lineHeight: 17 },
});
