import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useNavigation } from '@react-navigation/native';
import { Copy, Package, Receipt, Wrench, type LucideIcon } from 'lucide-react-native';
import { paymentStatusLabel } from './payment-status-label';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { invoiceDisplayState, invoiceVsQuotation } from './order-detail-view-models';
import { ReadOnlyNotice, TaskScreenShell } from './TaskScreenShell';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';
import { backFromFlow } from '../navigation/resume-order';
import StatusBadge from '../../../components/StatusBadge';
import type { StatusView } from '../../../screens/technician/technician-status';
import type { OrderInvoice } from '../domain/order-session.types';

function money(value: number | string) {
  if (typeof value === 'number') return formatVnd(value);
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number(trimmed);
    if (Number.isSafeInteger(parsed)) return formatVnd(parsed);
  }
  return /^\d+(?:\.\d+)?$/.test(trimmed) ? `${trimmed} ₫` : 'Chưa có dữ liệu';
}

function paymentBadgeView(status: unknown): StatusView {
  const key = String(status ?? '').toUpperCase();
  const label = paymentStatusLabel(status);
  if (key === 'PAID') return { label, tone: 'success', icon: 'CheckCircle2' };
  if (key === 'UNPAID') return { label, tone: 'warning', icon: 'Clock' };
  if (key === 'REFUNDED') return { label, tone: 'info', icon: 'HelpCircle' };
  return { label, tone: 'neutral', icon: 'HelpCircle' };
}

function SummaryRow({ label, value, tone, divider }: { label: string; value: string; tone?: 'success'; divider?: boolean }) {
  return (
    <View style={[styles.kvRow, divider && styles.rowDivider]}>
      <Text style={styles.kvLabel}>{label}</Text>
      <Text selectable style={[styles.kvValue, tone === 'success' && { color: colors.tone.success.text }]}>{value}</Text>
    </View>
  );
}

type DisplayItem = {
  id: string;
  description: string;
  detail: string;
  warn?: boolean;
  value: string;
};

function InvoiceItemGroup({ title, Icon, items, totalLabel, totalValue }: {
  title: string;
  Icon: LucideIcon;
  items: DisplayItem[];
  totalLabel?: string;
  totalValue?: number | string;
}) {
  return (
    <View style={styles.group}>
      <View style={styles.groupHead}>
        <View style={styles.groupTitleRow}>
          <Icon size={16} strokeWidth={iconStroke} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          <Text accessibilityRole="header" style={styles.groupTitle}>{title}</Text>
        </View>
        <Text style={styles.groupCount}>{items.length} mục</Text>
      </View>
      <View style={styles.groupCard}>
        {items.map((item, i) => (
          <View key={item.id} style={[styles.lineRow, i < items.length - 1 && styles.rowDivider]}>
            <View style={styles.lineMain}>
              <Text style={styles.lineName}>{item.description}</Text>
              <Text style={[styles.lineQty, item.warn && { color: colors.tone.warning.text }]}>{item.detail}</Text>
            </View>
            <Text selectable style={[styles.lineAmount, item.warn && item.value === 'Không tính tiền' && { color: colors.textSecondary, fontWeight: '500' }]}>
              {item.value}
            </Text>
          </View>
        ))}
        {totalLabel && totalValue !== undefined ? (
          <View style={styles.subtotalRow}>
            <Text style={styles.subtotalLabel}>{totalLabel}</Text>
            <Text selectable style={styles.subtotalValue}>{money(totalValue)}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

export default function InvoiceDetailScreen() {
  const { key, snapshot, refresh, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  const [copyMessage, setCopyMessage] = useState('');
  const canRefresh = snapshot?.access === 'current' && !!key;
  const refreshing = snapshot?.order.status === 'loading' || snapshot?.resources.invoice.status === 'loading';
  const current = snapshot?.access === 'current' && snapshot.order.status === 'ready' && !!key;
  useLoadUnloadedResources(snapshot, ['invoice', 'quotations', 'extras'], loadResource);
  const history = snapshot?.access === 'historical' && key?.role === 'technician';
  // Not asked for yet is loading, not a failed read: the warning used to flash before the first request went out.
  const state = current && snapshot ? (snapshot.resources.invoice.status === 'unloaded' ? { kind: 'loading' as const } : invoiceDisplayState(snapshot.resources.invoice)) : null;
  const quotations = snapshot?.resources.quotations.status === 'ready' ? snapshot.resources.quotations.data : null;
  const vs = state?.kind === 'invoice' ? invoiceVsQuotation(state.invoice, quotations) : null;
  // Quantity the customer approved on each additional-cost line, to set against what was really used.
  const extras = snapshot?.resources.extras.status === 'ready' ? snapshot.resources.extras.data : [];
  const approvedExtraQty = new Map(extras.filter(e => String(e.status).toUpperCase() === 'APPROVED').flatMap(e => e.items).map(i => [i.id, i.quantity]));

  const copyInvoiceCode = async (code: string) => {
    try {
      await Clipboard.setStringAsync(code);
      setCopyMessage('Đã sao chép mã hóa đơn.');
    } catch {
      setCopyMessage('Không thể sao chép mã hóa đơn.');
    }
  };

  return (
    <TaskScreenShell
      title="Hóa đơn"
      onBack={() => backFromFlow(navigation)}
      secondary={{
        label: 'Làm mới dữ liệu',
        testID: 'readonly-detail-refresh',
        disabled: !canRefresh || refreshing,
        onPress: () => { if (canRefresh && !refreshing) void refresh('manual'); },
      }}
    >
      {history && <ReadOnlyNotice>Hóa đơn không được tải cho đơn lịch sử.</ReadOnlyNotice>}
      {!current && !history && (snapshot?.access === 'revoked'
        ? <ReadOnlyNotice tone="warning">Bạn không còn quyền xem hóa đơn của đơn này.</ReadOnlyNotice>
        : snapshot?.order.status === 'error'
          ? <ReadOnlyNotice tone="error">Chưa tải được thông tin đơn. Bấm “Làm mới dữ liệu” để thử lại.</ReadOnlyNotice>
          : <ReadOnlyNotice>Đang tải thông tin đơn…</ReadOnlyNotice>)}
      {state?.kind === 'loading' && <ReadOnlyNotice>Đang tải hóa đơn…</ReadOnlyNotice>}
      {state?.kind === 'unavailable' && (
        <ReadOnlyNotice tone="warning">Chưa tải được hóa đơn. Bấm “Làm mới dữ liệu” để thử lại.</ReadOnlyNotice>
      )}
      {state?.kind === 'absent' && <ReadOnlyNotice>Đơn này chưa có hóa đơn.</ReadOnlyNotice>}
      {state?.kind === 'invoice' && (() => {
        const { invoice } = state;
        const invoiceCode = `#${invoice.id.slice(0, 8).toUpperCase()}`;
        const isInspection = String(invoice.kind ?? '').toUpperCase() === 'INSPECTION';
        const isPaid = String(state.paymentStatus).toUpperCase() === 'PAID';
        const hasVoucher = invoice.voucherDiscount !== undefined && invoice.amountDue !== undefined;
        const applied = invoice.guaranteeAppliedVnd;
        // Only while unpaid does the server's amount left to pay differ from what the bill shows.
        const unpaid = String(state.paymentStatus).toUpperCase() === 'UNPAID';
        const guaranteeDue = applied && unpaid ? invoice.amountDueVnd : undefined;
        const hasMeta = !!invoice.issuedAt || !!invoice.paidAt;
        const isLabor = (type?: string) => String(type ?? '').toLowerCase() === 'labor';
        const toDisplayItem = (item: NonNullable<OrderInvoice['items']>[number]): DisplayItem => {
          const quoted = vs?.quotedQty.get(item.id);
          if (quoted !== undefined && quoted !== item.quantity) {
            return {
              id: item.id,
              description: item.description,
              detail: `Báo giá ${quoted} · Thực dùng ${item.quantity}`,
              warn: true,
              value: money(item.lineTotal),
            };
          }
          const extraQty = item.sourceType === 'EXTRA' && item.sourceItemId ? approvedExtraQty.get(item.sourceItemId) : undefined;
          if (extraQty !== undefined && extraQty !== item.quantity) {
            return {
              id: item.id,
              description: item.description,
              detail: `Đã duyệt ${extraQty} · Thực dùng ${item.quantity}`,
              warn: true,
              value: money(item.lineTotal),
            };
          }
          return {
            id: item.id,
            description: item.description,
            detail: `Số lượng ${item.quantity}`,
            value: money(item.lineTotal),
          };
        };
        const labor = (invoice.items?.filter(item => isLabor(item.type)) ?? []).map(toDisplayItem);
        const parts = (invoice.items?.filter(item => !isLabor(item.type)) ?? []).map(toDisplayItem);

        return (
          <>
            <View style={styles.heroCard}>
              <View style={styles.heroHead}>
                <View style={styles.heroIdentity}>
                  <View style={styles.iconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                    <Receipt size={18} strokeWidth={iconStroke} color={colors.primaryStrong} />
                  </View>
                  <View style={styles.heroTitleWrap}>
                    <Text accessibilityRole="header" style={styles.heroTitle}>
                      {isInspection ? 'Hóa đơn phí kiểm tra' : 'Hóa đơn sửa chữa'}
                    </Text>
                    <View style={styles.codeRow}>
                      <Text selectable style={styles.codeText}>{invoiceCode}</Text>
                      <Pressable
                        testID="invoice-code-copy"
                        accessibilityRole="button"
                        accessibilityLabel="Sao chép mã hóa đơn"
                        hitSlop={8}
                        onPress={() => void copyInvoiceCode(invoiceCode)}
                        style={({ pressed }) => [styles.copyBtn, pressed && styles.pressed]}
                      >
                        <Copy size={12} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                        <Text style={styles.copyText}>Sao chép</Text>
                      </Pressable>
                    </View>
                  </View>
                </View>
                <StatusBadge view={paymentBadgeView(state.paymentStatus)} />
              </View>
              {copyMessage ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={[styles.copyNotice, !copyMessage.startsWith('Đã') && { color: colors.tone.danger.text }]}
                >
                  {copyMessage}
                </Text>
              ) : null}

              <View style={styles.totalHeroBox}>
                <Text style={styles.totalHeroLabel}>
                  {guaranteeDue !== undefined ? 'Còn phải trả' : hasVoucher ? (isPaid ? 'Thực trả' : 'Cần trả') : 'Tổng thanh toán'}
                </Text>
                <Text selectable style={styles.totalHeroValue}>
                  {guaranteeDue !== undefined ? formatVnd(guaranteeDue) : hasVoucher ? formatVnd(invoice.amountDue!) : money(state.total)}
                </Text>
              </View>

              {(hasVoucher || hasMeta || applied) ? (
                <View style={styles.metaWrap}>
                  {hasVoucher || applied ? <SummaryRow label="Tổng hóa đơn" value={money(state.total)} divider /> : null}
                  {hasVoucher ? (
                    <>
                      <SummaryRow label="Giảm voucher" value={`-${formatVnd(invoice.voucherDiscount!)}`} tone="success" divider={hasMeta || !!applied} />
                    </>
                  ) : null}
                  {/* Paid: the guarantee is part of the amount above, so taking it off again would not add up. */}
                  {applied ? (unpaid
                    ? <SummaryRow label="Đã trừ khoản đảm bảo" value={`-${formatVnd(applied)}`} tone="success" divider={hasMeta} />
                    : <SummaryRow label="Trong đó từ khoản đảm bảo" value={formatVnd(applied)} divider={hasMeta} />) : null}
                  {invoice.issuedAt ? (
                    <SummaryRow label="Ngày xuất" value={vnDateTimeString(invoice.issuedAt)} divider={!!invoice.paidAt} />
                  ) : null}
                  {invoice.paidAt ? (
                    <SummaryRow label="Thanh toán lúc" value={vnDateTimeString(invoice.paidAt)} />
                  ) : null}
                </View>
              ) : null}
            </View>

            {invoice.items === undefined ? (
              <ReadOnlyNotice>Hóa đơn cũ chưa có danh sách dòng hàng.</ReadOnlyNotice>
            ) : invoice.items.length === 0 ? (
              <ReadOnlyNotice>Hóa đơn không có dòng hàng chi tiết.</ReadOnlyNotice>
            ) : (
              <>
                {labor.length > 0 ? (
                  <InvoiceItemGroup
                    title="Tiền công"
                    Icon={Wrench}
                    items={labor}
                    totalLabel="Tổng tiền công"
                    totalValue={invoice.laborTotal}
                  />
                ) : null}
                {parts.length > 0 ? (
                  <InvoiceItemGroup
                    title="Linh kiện"
                    Icon={Package}
                    items={parts}
                    totalLabel="Tổng linh kiện"
                    totalValue={invoice.partsTotal}
                  />
                ) : null}
              </>
            )}
          </>
        );
      })()}
      {vs && vs.unused.length > 0 ? (
        <InvoiceItemGroup
          title="Linh kiện báo giá nhưng không dùng đến"
          Icon={Package}
          items={vs.unused.map((item, i) => ({
            id: item.id ?? `unused-${i}`,
            description: item.description,
            detail: `Báo giá cần dùng ${item.quantity} · Thực dùng 0`,
            warn: true,
            value: 'Không tính tiền',
          }))}
        />
      ) : null}
      {vs?.differs ? (
        <ReadOnlyNotice>Linh kiện được tính theo số lượng thực tế đã dùng, nên hóa đơn có thể thấp hơn báo giá. Phần không dùng đến không bị tính tiền.</ReadOnlyNotice>
      ) : null}
    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 12,
  },
  heroHead: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  heroIdentity: {
    flex: 1,
    minWidth: 180,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconTile: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  heroTitle: {
    color: colors.text,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
  },
  codeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  codeText: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  copyBtn: {
    minHeight: 26,
    paddingHorizontal: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 8,
    backgroundColor: colors.primarySoft,
  },
  copyText: {
    color: colors.primaryStrong,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  copyNotice: {
    color: colors.tone.success.text,
    fontSize: 12,
    lineHeight: 18,
    marginTop: -4,
  },
  pressed: { opacity: 0.72 },
  totalHeroBox: {
    backgroundColor: colors.primarySoft,
    borderRadius: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: 14,
    gap: 4,
  },
  totalHeroLabel: {
    color: colors.primaryDark,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
  },
  totalHeroValue: {
    color: colors.primaryStrong,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  metaWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 10,
  },
  kvLabel: {
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
  },
  kvValue: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    textAlign: 'right',
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  rowDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  group: {
    gap: spacing.sm,
  },
  groupHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: spacing.xs,
  },
  groupTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  groupTitle: {
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  groupCount: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  groupCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  lineRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
  },
  lineMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  lineName: {
    color: colors.text,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '600',
  },
  lineQty: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  lineAmount: {
    color: colors.text,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '600',
    textAlign: 'right',
    flexShrink: 0,
    fontVariant: ['tabular-nums'],
  },
  subtotalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    backgroundColor: colors.divider,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  subtotalLabel: {
    color: colors.textSecondary,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
  },
  subtotalValue: {
    color: colors.text,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '700',
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
});
