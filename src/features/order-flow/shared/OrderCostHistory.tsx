import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ShieldCheck, Wrench } from 'lucide-react-native';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';
import { ReadOnlyNotice } from './TaskScreenShell';
import type { CostRequest } from '../../../api/orders.api';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import { iconStroke, lightTheme as colors, spacing, type ToneName } from '../../../constants/theme';
import PillText from '../../../components/PillText';
import { DecisionSummary, PartsSection } from './DecisionSummary';
import { extraGrandTotal } from './cost-totals';
import ExtraCostCase from './ExtraCostCase';
import { isCostUnderReview } from '../domain/extra-cost-dispute';

const EXTRA_STATUS: Record<string, { label: string; tone: ToneName }> = {
  PENDING_APPROVAL: { label: 'Chờ duyệt chi phí phát sinh', tone: 'warning' },
  APPROVED: { label: 'Đã duyệt chi phí phát sinh', tone: 'success' },
  REJECTED: { label: 'Đã từ chối chi phí phát sinh', tone: 'danger' },
  EXPIRED: { label: 'Đã hết hạn', tone: 'neutral' },
  CANCELLED: { label: 'Đã hủy', tone: 'neutral' },
  UNDER_REVIEW: { label: 'FixHome đang xem xét', tone: 'warning' },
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
        {line.quantity > 1 ? <Text style={styles.meta}>{line.quantity} × {money(line.unitPrice)}</Text> : null}
        {!isLabor && line.warrantyTermDays ? (
          <View style={styles.warrantyRow}>
            <ShieldCheck size={14} strokeWidth={iconStroke} color={colors.tone.success.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            <Text style={styles.warrantyText}>Bảo hành {line.warrantyTermDays} ngày</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.lineTotal}>{formatVnd(total)}</Text>
    </View>
  );
}

function ExtraCard({ cost, index, role, onReported }: { cost: CostRequest; index: number; role: 'customer' | 'technician'; onReported: () => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const toggle = (id: string) => setOpenId(cur => (cur === id ? null : id));
  const laborRows = (cost.items ?? []).filter(line => String(line.type ?? '').toLowerCase() === 'labor');
  const labor = num(cost.totalLaborDelta);
  const grandTotal = extraGrandTotal(cost);
  return (
    <View testID={`cost-extra-${cost.id}`} style={styles.card}>
      <View style={styles.head}>
        <View style={styles.headMain}>
          <Text accessibilityRole="header" style={styles.cardTitle}>Phát sinh lần {index + 1}</Text>
          {cost.createdAt ? <Text style={styles.meta}>Đề xuất lúc {vnDateTimeString(cost.createdAt)}</Text> : null}
        </View>
        <Chip status={isCostUnderReview(cost) ? 'UNDER_REVIEW' : cost.status} map={EXTRA_STATUS} />
      </View>
      {cost.reason ? <Text style={styles.reason}>{cost.reason}</Text> : null}
      {laborRows.length ? (
        <View style={styles.group}>
          <View style={styles.groupHead}>
            <View style={styles.groupTitleRow}>
              <Wrench size={15} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
              <Text accessibilityRole="header" style={styles.groupTitle}>Tiền công</Text>
            </View>
            <Text style={styles.groupCount}>{laborRows.length} hạng mục</Text>
          </View>
          {laborRows.map((line, i) => <LineRow key={line.id ?? `labor-${i}`} line={line} first={i === 0} />)}
          <View style={styles.totalRow}>
            <Text style={styles.subtotalLabel}>Tạm tính tiền công</Text>
            <Text style={styles.totalValue}>{formatVnd(labor)}</Text>
          </View>
        </View>
      ) : null}
      {cost.partDeclarations?.length ? (
        <PartsSection
          parts={cost.partDeclarations}
          partsTotal={cost.totalPartsDelta}
          idPrefix={cost.id}
          openId={openId}
          onToggle={toggle}
        />
      ) : null}
      {grandTotal !== null ? (
        <View style={styles.summarySection}>
          <View style={styles.totalBox}>
            <Text style={styles.totalStrongLabel}>Tổng phát sinh</Text>
            <Text style={styles.totalStrongValue}>{formatVnd(grandTotal)}</Text>
          </View>
        </View>
      ) : null}
      <ExtraCostCase cost={cost} role={role} onReported={onReported} />
    </View>
  );
}

/**
 * With `onlyId`, just that one quotation or extra-cost proposal (same card, original round number).
 * Every quotation round and every extra-cost proposal of the order, oldest first, each with its status,
 * lines and totals, so the customer or technician can see how the price got to where it is. Read only, except that the technician may ask
 * for a review of a refused additional cost.
 */
export default function OrderCostHistory({ onlyId }: { onlyId?: string } = {}) {
  const { key, snapshot, loadResource, refresh } = useOrderSession();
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
          {shownQuotes.map(quote => (
            <View key={quote.id} testID={`cost-quote-${quote.id}`}>
              <DecisionSummary quotation={quote} />
            </View>
          ))}
        </View>
      ) : null}

      {shownExtras.length ? (
        <View style={styles.section}>
          {onlyId ? null : <Text accessibilityRole="header" style={styles.title}>Chi phí phát sinh</Text>}
          {shownExtras.map(({ cost, index }) => <ExtraCard key={cost.id} cost={cost} index={index} role={key.role} onReported={() => void refresh('manual')} />)}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.md },
  section: { gap: 8 },
  title: { color: colors.text, fontSize: 16, lineHeight: 24, fontWeight: '700' },
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: 12 },
  head: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  headMain: { flex: 1, minWidth: 0, gap: 2 },
  cardTitle: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  chip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, minHeight: 26, justifyContent: 'center' },
  chipText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  meta: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, fontVariant: ['tabular-nums'] },
  reason: { color: colors.text, fontSize: 14, lineHeight: 21 },
  group: { gap: 6, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  groupHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 2 },
  groupTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  groupTitle: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  groupCount: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '500' },
  line: { flexDirection: 'row', gap: 12, paddingVertical: 6, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  lineFirst: { borderTopWidth: 0 },
  lineMain: { flex: 1, minWidth: 0, gap: 2 },
  lineName: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  lineTotal: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  warrantyRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  warrantyText: { flex: 1, color: colors.tone.success.text, fontSize: 13, lineHeight: 19 },
  summarySection: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 12 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  subtotalLabel: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, fontWeight: '500' },
  totalValue: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  totalBox: { backgroundColor: colors.primarySoft, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  totalStrongLabel: { flex: 1, color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  totalStrongValue: { color: colors.primaryStrong, fontSize: 17, lineHeight: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
