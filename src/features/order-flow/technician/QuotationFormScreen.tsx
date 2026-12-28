import React, { useMemo, useState } from 'react';
import { NOT_OPENABLE, UNKNOWN_RESULT } from '../shared/notice-copy';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { FileText, Info, Package, ShieldCheck, Wrench } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import { isHistoricalOrder } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useTechnicianQuotation } from './useTechnicianQuotation';
import { QUOTE_MAX_ITEMS, validateQuotationPayload } from './technician-quotation-controller';
import { getRestoredQuotationRecovery } from '../domain/quotation-recovery';
import {
  costItemRowSubtotal,
  costItemRowToPayloadItem,
  createCostItemRow,
  validateCostItemRows,
  type CostItemFieldErrors,
  type CostItemRow,
} from '../shared/CostItemEditor';
import { ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import VisitTechnicianPanel from './VisitTechnicianPanel';
import { quotationToResend } from '../domain/order-view-models';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';
import PartDeclarationEditor, {
  partPolicyHint,
  partViewToRow,
  partRowsToInputs,
  partRowsTotal,
  partSourceLabel,
  validatePartDeclarationRows,
  type PartDeclarationFieldErrors,
  type PartDeclarationRow,
} from '../shared/PartDeclarationEditor';
import { AddRow, LaborCard, LinkRow, Section } from './QuotationItemCards';
import { formatVnd } from '../../../utils/format';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { backFromFlow } from '../navigation/resume-order';
import type { OrderQuotation } from '../domain/order-session.types';

const newLabor = (): CostItemRow => ({ ...createCostItemRow(), quantity: '1' });
/** The lines of a quotation still waiting for the customer, as editable rows (T6: "Sửa báo giá" sends a new version that replaces it). */
export function quotationToRows(quote: OrderQuotation): CostItemRow[] {
  const rows = quote.items.map(item => {
    const days = item.warrantyDaysSnapshot ?? item.warrantyDays;
    return { ...createCostItemRow(), description: item.description ?? '', quantity: String(item.quantity ?? 1), unitPrice: String(item.unitPrice ?? ''),
      laborWarrantyDays: typeof days === 'number' && days > 0 ? String(days) : '' };
  });
  return rows.length ? rows : [newLabor()];
}
const sum = (rows: CostItemRow[]) => rows.reduce((total, row) => total + (costItemRowSubtotal(row) ?? 0), 0);

/**
 * T07 — technician inspection-quotation form. The frozen controller validator owns every DTO rule;
 * this screen only shapes labor row drafts into raw validator input. The quotation is labor only; the server total is authoritative.
 */
export default function QuotationFormScreen({ editFrom = null, onExitEdit }: { editFrom?: OrderQuotation | null; onExitEdit?: () => void } = {}) {
  const { key, snapshot, refresh, loadResource, journal } = useOrderSession();
  const navigation = useNavigation<any>();
  const { controller, state } = useTechnicianQuotation();
  const ownerKey = key ? `${key.userId}/${key.sessionGeneration}/${key.serviceOrderId}` : null;
  const [rows, setRows] = useState<CostItemRow[]>(() => (editFrom ? quotationToRows(editFrom) : [newLabor()]));
  const [partRows, setPartRows] = useState<PartDeclarationRow[]>(() => (editFrom?.partDeclarations ?? []).map(partViewToRow));
  const [note, setNote] = useState(() => editFrom?.note?.trim() ?? '');
  const title = editFrom ? 'Sửa báo giá' : 'Tạo báo giá';
  const [reviewing, setReviewing] = useState(false);
  const [estimate, setEstimate] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, CostItemFieldErrors>>({});
  const [partErrors, setPartErrors] = useState<Record<string, PartDeclarationFieldErrors>>({});

  useLoadUnloadedResources(snapshot, ['quotations'], loadResource);

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const current = !!key && !!order && snapshot?.access === 'current' && order.id === key.serviceOrderId && order.technician?.id === key.userId;
  const fixedPrice = String(order?.pricingMode ?? '').toUpperCase() === 'FIXED_PRICE';
  const inspection = String(order?.pricingMode ?? '').toUpperCase() === 'INSPECTION_REQUIRED';
  const quotationsStatus = snapshot?.resources.quotations.status;
  const quotations = quotationsStatus === 'ready' && current
    ? snapshot.resources.quotations.data.filter(q => q.serviceOrderId === key!.serviceOrderId)
    : [];
  const hasApproved = quotations.some(q => String(q.status).toUpperCase() === 'APPROVED');
  // The manager closed the last quote and asked for another one.
  const resend = quotationToResend(quotations.filter(q => q.technicianId === key?.userId));
  const gateOk = current && !!order && order.status === 'EN_ROUTE' && order.arrivalVerified === true && inspection && !fixedPrice;

  const [draftOwner, setDraftOwner] = useState<string | null>(() => ownerKey);

  // Ownership/assignment change clears the memory-bound draft and sheet via a render-phase
  // guard (no reset effect): the draft belongs to one owner.
  if (draftOwner !== ownerKey) {
    setDraftOwner(ownerKey);
    setRows([newLabor()]);
    setPartRows([]);
    setNote('');
    setReviewing(false);
    setEstimate(null);
    setFormError(null);
    setFieldErrors({});
    setPartErrors({});
  }

  const recovery = useMemo(
    () => (key && snapshot ? getRestoredQuotationRecovery(journal, key, snapshot) : { hasRecovery: false as const, isUnresolved: false as const }),
    [journal, key, snapshot],
  );
  const showRecovery = recovery.hasRecovery && recovery.operation === 'quote-create';

  const busy = state.phase === 'submitting' || state.phase === 'verifying';
  const isUnknown = state.phase === 'unknown';
  // Busy/unknown/restored-pending denies every draft update and send;
  // GET-only verify and refresh stay usable.
  const frozen = busy || isUnknown || showRecovery;
  const canEdit = gateOk && !hasApproved && quotationsStatus === 'ready' && !frozen && state.phase !== 'resolved' && !reviewing;
  const refreshing = snapshot?.order.status === 'loading' || quotationsStatus === 'loading';

  const laborRows = rows;
  const partsTotal = partRowsTotal(partRows);
  const liveTotal = sum(rows) + partsTotal;
  const reviewGroups = [
    { key: 'labor', title: 'Tiền công', Icon: Wrench, rows: laborRows, subtotal: sum(laborRows) },
  ].filter(group => group.rows.length > 0);

  const updateRow = (rowKey: string, next: CostItemRow) => {
    if (frozen || reviewing) return;
    setRows(prev => prev.map(r => (r.key === rowKey ? next : r)));
    setFieldErrors(prev => { if (!prev[rowKey]) return prev; const { [rowKey]: _drop, ...rest } = prev; return rest; });
    setReviewing(false);
  };

  const removeRow = (rowKey: string) => {
    if (frozen || reviewing) return;
    setRows(prev => prev.filter(r => r.key !== rowKey));
    setReviewing(false);
  };

  const addLabor = () => {
    if (!canEdit) return;
    if (rows.length >= QUOTE_MAX_ITEMS) { setFormError(`Số lượng hạng mục tối đa ${QUOTE_MAX_ITEMS}.`); return; }
    setRows(prev => [...prev, newLabor()]);
    setFormError(null);
  };

  const buildPayload = () => {
    const parts = partRowsToInputs(partRows);
    return {
      items: laborRows.map(costItemRowToPayloadItem),
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(parts.length > 0 ? { partDeclarations: parts } : {}),
    };
  };

  const openReview = () => {
    if (!canEdit) return;
    const errors = validateCostItemRows(rows);
    const pErrors = validatePartDeclarationRows(partRows);
    if (Object.keys(errors).length || Object.keys(pErrors).length) {
      setFieldErrors(errors);
      setPartErrors(pErrors);
      setFormError('Kiểm tra lại các ô được đánh dấu.');
      return;
    }
    const payload = buildPayload();
    if (!controller.confirm(payload)) {
      setFormError(controller.getState().message ?? 'Dữ liệu báo giá chưa hợp lệ.');
      setReviewing(false);
      return;
    }
    try {
      const validated = validateQuotationPayload(payload);
      setEstimate(validated.items.reduce((total, item) => total + item.quantity * item.unitPrice, 0) + partsTotal);
    } catch {
      setEstimate(null);
    }
    setFieldErrors({});
    setPartErrors({});
    setFormError(null);
    setReviewing(true);
  };

  const sendQuotation = () => {
    if (busy) return;
    setReviewing(false);
    void controller.submit();
  };

  const cancelReview = () => {
    controller.cancelConfirm();
    setReviewing(false);
  };

  const onPrimary = () => {
    if (busy) return;
    if (state.phase === 'unknown' || (state.phase === 'idle' && showRecovery)) {
      void controller.verify();
      return;
    }
    if (state.phase === 'resolved') {
      onExitEdit?.();
      navigation.navigate('OrderTask');
      return;
    }
    openReview();
  };

  const onBack = () => {
    // Back/hardware close cancels the review with zero POST.
    if (reviewing) {
      cancelReview();
      return;
    }
    if (onExitEdit) { onExitEdit(); return; }
    backFromFlow(navigation);
  };

  if (!current || !order) {
    return (
      <TaskScreenShell title={title} onBack={() => backFromFlow(navigation)}>
        <ReadOnlyNotice>
          {snapshot?.access === 'historical'
            ? 'Báo giá không được tạo cho đơn lịch sử.'
            : NOT_OPENABLE}
        </ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  if (fixedPrice) {
    return (
      <TaskScreenShell
        title={title}
        stage={2}
        onBack={() => backFromFlow(navigation)}
        primary={{ label: 'Tiếp tục', testID: 'quote-bypass-continue', onPress: () => navigation.navigate('OrderTask') }}
      >
        <ReadOnlyNotice>Đơn giá cố định không cần tạo báo giá khảo sát.</ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  const verifyMode = state.phase === 'unknown' || (state.phase === 'idle' && showRecovery);
  const showForm = canEdit || reviewing;

  return (
    <TaskScreenShell
      title={title}
      stage={2}
      onBack={onBack}
      scrollToTopKey={reviewing}
      summary={showForm ? (
        <View testID="quote-total" style={styles.total}>
          <Text style={styles.totalLabel}>Tạm tính ({rows.length} hạng mục{partRows.length ? `, ${partRows.length} linh kiện` : ''})</Text>
          <Text style={styles.totalValue}>{formatVnd(reviewing && estimate !== null ? estimate : liveTotal)}</Text>
        </View>
      ) : undefined}
      secondary={
        reviewing
          ? { label: 'Hủy', testID: 'quote-review-cancel', disabled: busy, onPress: cancelReview }
          : {
              label: 'Làm mới dữ liệu',
              testID: 'task-refresh',
              disabled: busy || refreshing,
              onPress: () => {
                if (!busy && !refreshing) void refresh('manual');
              },
            }
      }
      primary={
        reviewing
          ? { label: busy ? 'Đang xử lý…' : 'Gửi báo giá', testID: 'quote-send', disabled: busy, onPress: sendQuotation }
          : {
              label: busy ? 'Đang xử lý…' : verifyMode ? 'Kiểm tra lại' : state.phase === 'resolved' ? 'Tiếp tục' : 'Xem báo giá',
              testID: verifyMode ? 'quote-verify' : state.phase === 'resolved' ? 'quote-continue' : 'quote-review',
              disabled: busy || (!canEdit && state.phase !== 'unknown' && state.phase !== 'resolved' && !showRecovery),
              onPress: onPrimary,
            }
      }
    >
      {reviewing && (
        <>
          <Section title="Xem lại báo giá" hint="Kiểm tra kỹ hạng mục và đơn giá trước khi gửi khách hàng.">
            <View testID="quote-review-sheet" style={styles.review}>
              {reviewGroups.map((group, groupIndex) => (
                <View key={group.key} style={[styles.reviewBlock, groupIndex > 0 && styles.reviewDivider]}>
                  <View style={styles.reviewGroupHead}>
                    <View style={styles.reviewGroupTitleRow}>
                      <group.Icon
                        size={15}
                        strokeWidth={iconStroke}
                        color={colors.primaryStrong}
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                      />
                      <Text accessibilityRole="header" style={styles.reviewGroupTitle}>{group.title}</Text>
                    </View>
                    <Text style={styles.reviewGroupCount}>{group.rows.length} hạng mục</Text>
                  </View>
                  {group.rows.map((row, itemIndex) => {
                    const warrantyLabel = Number(row.laborWarrantyDays) > 0 ? `Bảo hành công ${row.laborWarrantyDays} ngày` : null;
                    return (
                      <View key={row.key} style={[styles.reviewLine, itemIndex > 0 && styles.reviewLineDivider]}>
                        <View style={styles.reviewLineHead}>
                          <Text style={styles.reviewName}>{row.description}</Text>
                          <Text style={styles.reviewAmount}>{formatVnd(costItemRowSubtotal(row) ?? 0)}</Text>
                        </View>
                        <Text style={styles.reviewMeta}>{row.quantity} × {formatVnd(Number(row.unitPrice))}</Text>
                        {warrantyLabel ? (
                          <View style={styles.reviewWarrantyRow}>
                            <ShieldCheck
                              size={15}
                              strokeWidth={iconStroke}
                              color={colors.tone.success.fg}
                              accessibilityElementsHidden
                              importantForAccessibility="no-hide-descendants"
                            />
                            <Text style={styles.reviewWarranty}>{warrantyLabel}</Text>
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
                </View>
              ))}

              {partRows.length > 0 ? (
                <View testID="quote-review-parts" style={[styles.reviewBlock, styles.reviewDivider]}>
                  <View style={styles.reviewGroupHead}>
                    <View style={styles.reviewGroupTitleRow}>
                      <Package
                        size={15}
                        strokeWidth={iconStroke}
                        color={colors.primaryStrong}
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                      />
                      <Text accessibilityRole="header" style={styles.reviewGroupTitle}>Linh kiện (tính vào tổng thanh toán)</Text>
                    </View>
                    <Text style={styles.reviewGroupCount}>{partRows.length} mục</Text>
                  </View>
                  {partRows.map((p, pIdx) => (
                    <View key={p.key} style={[styles.reviewLine, pIdx > 0 && styles.reviewLineDivider]}>
                      <View style={styles.reviewLineHead}>
                        <Text style={styles.reviewName}>{p.name.trim()}</Text>
                        <Text style={styles.reviewAmount}>{formatVnd(Number(p.referencePriceVnd.trim() || 0))}</Text>
                      </View>
                      <Text style={styles.reviewMeta}>
                        {`${p.brandModel.trim() ? `${p.brandModel.trim()} · ` : ''}SL ${p.quantity.trim()} · ${partSourceLabel(p.source)}${p.source === 'customer_supplied' ? '' : ` · Bảo hành ${p.warrantyDays.trim() || '0'} ngày`}`}
                      </Text>
                      {p.note.trim() ? <Text style={styles.reviewMeta}>{p.note.trim()}</Text> : null}
                    </View>
                  ))}
                </View>
              ) : null}

              {note.trim() ? (
                <View style={[styles.reviewBlock, styles.reviewDivider]}>
                  <View style={styles.reviewGroupTitleRow}>
                    <FileText
                      size={15}
                      strokeWidth={iconStroke}
                      color={colors.textSecondary}
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                    />
                    <Text accessibilityRole="header" style={styles.reviewGroupTitle}>Ghi chú cho khách hàng</Text>
                  </View>
                  <Text style={styles.reviewNote}>{note.trim()}</Text>
                </View>
              ) : null}

              <View style={[styles.reviewSummary, styles.reviewDivider]}>
                {reviewGroups.length > 1 && reviewGroups.map(group => (
                  <View key={group.key} style={styles.reviewSummaryRow}>
                    <Text style={styles.reviewSummaryLabel}>{group.title} ({group.rows.length})</Text>
                    <Text style={styles.reviewSummaryValue}>{formatVnd(group.subtotal)}</Text>
                  </View>
                ))}
                <View style={styles.estimateBox}>
                  <Text style={styles.estimateLabel}>Ước tính ({rows.length} hạng mục{partRows.length ? `, ${partRows.length} linh kiện` : ''})</Text>
                  <Text style={styles.estimateValue}>{estimate !== null ? formatVnd(estimate) : 'Chưa tính được'}</Text>
                </View>
              </View>
            </View>
          </Section>

          <ReadOnlyNotice>
            Số ước tính chỉ để tham khảo; tổng chính thức theo máy chủ trên chi tiết đã gửi mới có hiệu lực.
          </ReadOnlyNotice>
        </>
      )}

      {showRecovery && state.phase !== 'resolved' && (
        <ReadOnlyNotice>
          Có thao tác tạo báo giá chưa rõ kết quả từ phiên trước. Hãy kiểm tra lại từ máy chủ, không tạo mới.
        </ReadOnlyNotice>
      )}

      {quotationsStatus === 'unloaded' && <ReadOnlyNotice>Đang tải báo giá từ máy chủ.</ReadOnlyNotice>}
      {quotationsStatus === 'error' && (
        <View style={{ gap: 8 }}>
          <ReadOnlyNotice>Không tải được báo giá. Không thể kết luận đơn chưa có báo giá.</ReadOnlyNotice>
          <TouchableOpacity
            testID="quote-quotations-retry"
            accessibilityRole="button"
            onPress={() => {
              void loadResource('quotations');
            }}
            style={styles.outlineBtn}
          >
            <Text style={styles.outlineText}>Tải lại báo giá</Text>
          </TouchableOpacity>
        </View>
      )}

      {!gateOk && quotationsStatus === 'ready' && (
        <ReadOnlyNotice>Đơn chưa đủ điều kiện tạo báo giá (cần đang di chuyển, đã xác nhận đến nơi, báo giá theo khảo sát).</ReadOnlyNotice>
      )}
      {hasApproved && (
        <ReadOnlyNotice>Báo giá đã được duyệt. Màn hình này chỉ đọc; theo dõi tiến độ sửa chữa.</ReadOnlyNotice>
      )}

      {state.phase === 'resolved' && (
        <ReadOnlyNotice>Đã gửi báo giá, đang chờ khách duyệt.</ReadOnlyNotice>
      )}

      {canEdit && resend ? (
        <ReadOnlyNotice>{['Bộ phận hỗ trợ FixHome yêu cầu bạn gửi báo giá mới cho đơn này.', resend.dispute?.conclusionText].filter(Boolean).join('\n')}</ReadOnlyNotice>
      ) : null}
      {canEdit && editFrom ? (
        <ReadOnlyNotice>Bản sửa sẽ thay cho báo giá lần {editFrom.version ?? '—'} đang chờ khách duyệt. Khách sẽ duyệt lại bản mới.</ReadOnlyNotice>
      ) : null}

      {canEdit && (
        <>
          <Section title="Tiền công" hint="Công kiểm tra, sửa chữa, lắp đặt.">
            {laborRows.map((row, index) => (
              <LaborCard key={row.key} row={row} index={index} errors={fieldErrors[row.key]} disabled={frozen}
                onChange={next => updateRow(row.key, next)} onRemove={() => removeRow(row.key)} />
            ))}
            {state.phase === 'denied' && (state.deniedCode === 'LABOR_BELOW_SERVICE_MINIMUM' || /tiền công tối thiểu/i.test(state.message ?? '')) ? (
              <View testID="quote-labor-minimum-error" accessibilityRole="alert" style={styles.sectionError}>
                <Text style={styles.formError}>{state.message}</Text>
              </View>
            ) : null}
            <AddRow testID="quote-add-item" label="Thêm tiền công" disabled={frozen} onPress={addLabor} />
          </Section>

          <Section
            title="Linh kiện và vật tư"
            hint={partPolicyHint(order?.technicianNetPreview?.partsWarrantyOpsFeeBps)}
          >
            <PartDeclarationEditor
              rows={partRows}
              errors={partErrors}
              disabled={frozen}
              testIDPrefix="quote-part"
              onChange={next => {
                if (frozen || reviewing) return;
                setPartRows(next);
                setReviewing(false);
              }}
              onClearRowError={rowKey =>
                setPartErrors(prev => {
                  if (!prev[rowKey]) return prev;
                  const { [rowKey]: _drop, ...rest } = prev;
                  return rest;
                })
              }
            />
          </Section>

          <Section title="Ghi chú" hint="Thông tin thêm cho khách hàng (tùy chọn).">
            <TextInput
              testID="quote-note"
              accessibilityLabel="Ghi chú báo giá"
              value={note}
              onChangeText={value => {
                if (frozen || reviewing) return;
                setNote(value);
                setReviewing(false);
              }}
              placeholder="Ví dụ: Đã kiểm tra đường ống, cần thay tụ khởi động…"
              placeholderTextColor={colors.muted}
              maxLength={5000}
              multiline
              style={styles.noteInput}
            />
          </Section>
        </>
      )}

      {(formError || (state.phase === 'denied' && state.message)) && (
        <View testID="quote-form-error" accessibilityRole="alert" style={styles.errorBanner}>
          <Text style={styles.formError}>
            {formError ?? state.message}
          </Text>
        </View>
      )}
      {state.phase === 'unknown' && <ReadOnlyNotice>{state.message ?? UNKNOWN_RESULT}</ReadOnlyNotice>}

      <Section title="Xem thêm">
        <LinkRow testID="task-detail-link" label="Chi tiết đơn" Icon={Info} onPress={() => navigation.navigate('OrderInformation')} />
      </Section>

      <VisitTechnicianPanel section="devices" />
    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  total: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  totalLabel: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  totalValue: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700', fontVariant: ['tabular-nums'] },
  emptyRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, padding: spacing.md },
  emptyBox: { padding: spacing.md, gap: 8 },
  outlineBtn: { minHeight: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12 },
  outlineText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
  noteInput: { minHeight: 96, padding: spacing.md, textAlignVertical: 'top', color: colors.text, fontSize: 15, lineHeight: 22, backgroundColor: colors.surface },
  review: {},
  reviewBlock: { padding: spacing.md, gap: 6 },
  reviewDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  reviewGroupHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 2 },
  reviewGroupTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  reviewGroupTitle: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 },
  reviewGroupCount: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '500' },
  reviewLine: { paddingVertical: 8, gap: 2 },
  reviewLineDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  reviewLineHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  reviewName: { flex: 1, minWidth: 0, color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  reviewAmount: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  reviewMeta: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, fontVariant: ['tabular-nums'] },
  reviewWarrantyRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  reviewWarranty: { flex: 1, color: colors.tone.success.text, fontSize: 13, lineHeight: 19 },
  reviewNote: { color: colors.text, fontSize: 14, lineHeight: 21 },
  reviewSummary: { padding: spacing.md, gap: 10 },
  reviewSummaryRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 },
  reviewSummaryLabel: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  reviewSummaryValue: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  estimateBox: { backgroundColor: colors.primarySoft, borderRadius: 12, paddingHorizontal: spacing.md, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  estimateLabel: { flex: 1, color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  estimateValue: { color: colors.primaryStrong, fontSize: 18, lineHeight: 26, fontWeight: '700', fontVariant: ['tabular-nums'] },
  errorBanner: { backgroundColor: colors.tone.danger.bg, borderLeftWidth: 4, borderLeftColor: colors.tone.danger.fg, borderRadius: 12, padding: spacing.md },
  sectionError: { backgroundColor: colors.tone.danger.bg, paddingHorizontal: spacing.md, paddingVertical: 10 },
  formError: { color: colors.tone.danger.text, fontSize: 14, lineHeight: 21, fontWeight: '500' },
});
