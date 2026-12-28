import React, { useEffect, useMemo, useRef, useState } from 'react';
import { NOT_OPENABLE, REVISION_TEXT } from '../shared/notice-copy';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { AlertTriangle, CheckCircle2 } from 'lucide-react-native';
import { useNavigation } from '@react-navigation/native';
import { isHistoricalOrder } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useCustomerQuotationDecision } from '../customer/useCustomerQuotationDecision';
import { getRestoredQuotationRecovery } from '../domain/quotation-recovery';
import {
  APPROVE_NOT_PAYMENT_NOTE,
  REJECT_WHOLE_ORDER_WARNING,
  type DecisionAction,
} from '../customer/customer-quotation-controller';
import type { OrderQuotation } from '../domain/order-session.types';
import { ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import { readGuarantee } from '../../../api/booking-guarantee.api';
import { quotationUnderReview } from '../domain/order-view-models';
import QuoteReportSheet, { QuoteCaseCard, type QuoteReportReceipt } from '../shared/QuoteReportSheet';
import { DecisionSummary } from '../shared/DecisionSummary';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { bookingsApi } from '../../../api/bookings.api';
import { readInspectionFeeTerms } from '../../../api/inspection-fee.api';
import { InspectionFeeCheckbox } from '../../../components/InspectionFeeConsent';
import { formatVnd } from '../../../utils/format';

/** Refusal copy when the booking agreed to the inspection fee (amount from the server only). */
export function rejectInspectionFeeText(amountVnd: number, visit: boolean): string {
  return visit
    ? `Thiết bị này sẽ không được sửa. Phí kiểm tra tối đa ${formatVnd(amountVnd)} cho cả lượt, chỉ áp dụng khi không thiết bị nào được sửa và không có thiết bị bị gián đoạn, và được thanh toán qua hóa đơn FixHome.`
    : `Đơn sẽ được hủy, thiết bị không được sửa. Phí kiểm tra ${formatVnd(amountVnd)} sẽ được thanh toán qua hóa đơn FixHome.`;
}

function latestSentQuote(quotations: OrderQuotation[] | undefined, serviceOrderId: string, technicianId: string): OrderQuotation | null {
  if (!quotations) return null;
  const sent = quotations.filter(
    q => q.serviceOrderId === serviceOrderId && q.technicianId === technicianId && String(q.status).toUpperCase() === 'SENT',
  );
  if (!sent.length) return null;
  return [...sent].sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0];
}

/** Lines of the quote the customer may point at: labour, then parts. */
function reportItems(quote: OrderQuotation): { id: string; name: string }[] {
  return [
    ...quote.items.flatMap(item => (item.id ? [{ id: item.id, name: item.description }] : [])),
    ...(quote.partDeclarations ?? []).flatMap(part => (part.id && part.name ? [{ id: part.id, name: part.name }] : [])),
  ];
}

interface FrozenSheet {
  action: DecisionAction;
  owner: string | null;
  target: string | null;
  quoteId: string;
  quoteVersion?: number;
  technicianId?: string;
}

/**
 * C05 — customer inspection-quotation decision. Server scope only (labor
 * only): the confirm sheet freezes the exact ID/version/action. Back, detail links and refresh never POST.
 */
export default function QuoteDecisionScreen() {
  const { key, snapshot, refresh, loadResource, journal } = useOrderSession();
  const navigation = useNavigation<any>();
  const { controller, state, active } = useCustomerQuotationDecision();
  const [sheet, setSheet] = useState<FrozenSheet | null>(null);
  const [feeTicked, setFeeTicked] = useState(false);
  const [bookingFee, setBookingFee] = useState<{ bookingId: string; amountVnd: number } | null>(null);

  useLoadUnloadedResources(snapshot, ['quotations'], loadResource);

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const current = !!key && !!order && snapshot?.access === 'current' && order.id === key.serviceOrderId;
  const fixedPrice = String(order?.pricingMode ?? '').toUpperCase() === 'FIXED_PRICE';
  const inspection = String(order?.pricingMode ?? '').toUpperCase() === 'INSPECTION_REQUIRED';
  const quotationsReady = snapshot?.resources.quotations.status === 'ready';
  const quote = current && inspection && !fixedPrice && quotationsReady
    ? latestSentQuote(
        (snapshot?.resources.quotations.status === 'ready' ? snapshot.resources.quotations.data : undefined),
        key!.serviceOrderId,
        order!.technician?.id ?? '',
      )
    : null;

  // The fee terms the booking froze; the server's 422 INSPECTION_FEE_ACK_REQUIRED also supplies them if this read fails.
  const bookingId = current && inspection ? order!.bookingId : null;
  useEffect(() => {
    if (!bookingId) return;
    let live = true;
    bookingsApi.getBooking(bookingId)
      .then(booking => {
        const terms = readInspectionFeeTerms(booking.inspectionFeeTerms);
        if (live) setBookingFee(terms ? { bookingId, amountVnd: terms.amountVnd } : null);
      })
      .catch(() => { /* the refusal still asks for the tick through the server's 422 */ });
    return () => { live = false; };
  }, [bookingId]);
  // With a guarantee the server never bills the inspection fee; only its own 422 still asks for the tick.
  const feeAmount = (bookingFee && !readGuarantee(order?.guarantee) && bookingFee.bookingId === bookingId ? bookingFee.amountVnd : null)
    ?? state.inspectionFeeAck?.amountVnd ?? null;
  const isVisit = !!order?.visitGroupId;
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('');
  // Sent just now: decisions stay shut even before the quote is read again.
  const [reported, setReported] = useState<({ quoteId: string } & QuoteReportReceipt) | null>(null);
  const justReported = quote && reported?.quoteId === quote.id && quote.dispute?.status !== 'REASONABLE' ? reported : null;
  const underReview = quotationUnderReview(quote) || !!justReported;
  const guarantee = readGuarantee(order?.guarantee);
  // A quote the manager asked to send again: said until the new version arrives.
  const revisionAsked = current && !quote && quotationsReady && snapshot?.resources.quotations.status === 'ready'
    && snapshot.resources.quotations.data.some(q => q.dispute?.status === 'REVISION_REQUESTED');

  const ownerKey = key ? `${key.userId}/${key.sessionGeneration}/${key.serviceOrderId}` : null;
  const targetKey = quote ? `${quote.id}/${quote.version}/${quote.technicianId}` : null;

  // Owner/target/assignment change invalidates the frozen sheet: the sheet
  // carries its frozen owner/target and renders only while both still match
  // (same key-guard pattern as the TR recovery confirm, no reset effect).
  const sheetValid = sheet !== null && sheet.owner === ownerKey && sheet.target === targetKey;

  const recovery = useMemo(
    () => (key && snapshot ? getRestoredQuotationRecovery(journal, key, snapshot) : { hasRecovery: false as const, isUnresolved: false as const }),
    [journal, key, snapshot],
  );
  const showRecovery = recovery.hasRecovery && recovery.operation === 'quote-decision';

  const busy = state.phase === 'submitting' || state.phase === 'verifying';
  const verifyAvailable = state.phase === 'unknown' || (state.phase === 'idle' && showRecovery);
  // Unknown/restored pending freezes all selection, edits and destructive
  // confirms; GET-only verify stays usable.
  const frozen = busy || state.phase === 'unknown' || showRecovery;
  const canDecide = current && !!quote && !frozen && !underReview && state.phase !== 'resolved';
  const refreshing = snapshot?.order.status === 'loading' || snapshot?.resources.quotations.status === 'loading';

  // A decision whose read-back was cut short (the screen lost focus or the app
  // paused while the server was already applying it) is checked once from the
  // server as soon as the screen is in front again. GET only, never a resend;
  // the manual "Kiểm tra lại" stays for a check that is still unresolved.
  const recoveryIntentId = recovery.hasRecovery && recovery.operation === 'quote-decision' ? recovery.intentId : null;
  const autoVerifiedIntent = useRef<string | null>(null);
  useEffect(() => {
    // In front means focused AND the app in the foreground (a cold start can mount focused before the app is active).
    if (!active) {
      autoVerifiedIntent.current = null;
      return;
    }
    if (!recoveryIntentId || busy || state.phase === 'resolved') return;
    if (autoVerifiedIntent.current === recoveryIntentId) return;
    autoVerifiedIntent.current = recoveryIntentId;
    void controller.verify();
  }, [active, recoveryIntentId, busy, state.phase, controller]);

  const openSheet = (action: DecisionAction, keepReason = false) => {
    if (!canDecide) return;
    setFeeTicked(false);
    if (!keepReason) setReason('');
    if (!controller.confirm(action)) return;
    const draft = controller.getState().confirmDraft;
    if (!draft) return;
    setSheet({
      action: draft.action,
      owner: ownerKey,
      target: targetKey,
      quoteId: draft.target.quoteId,
      quoteVersion: draft.target.quoteVersion,
      technicianId: draft.target.technicianId,
    });
  };

  const submitSheet = () => {
    if (busy) return;
    const frozenDraft = sheet;
    if (!frozenDraft) return;
    const needsTick = frozenDraft.action === 'REJECT' && feeAmount !== null;
    // Not ticked yet: the confirmation stays open with its box, nothing is sent.
    if (needsTick && !feeTicked) return;
    setSheet(null);
    const note = frozenDraft.action === 'REJECT' ? reason.trim() : '';
    void (note ? controller.submit(needsTick && feeTicked, note) : controller.submit(needsTick && feeTicked));
  };

  const cancelSheet = () => {
    controller.cancelConfirm();
    setSheet(null);
  };

  // The server asked for the fee tick: open the same refusal confirmation again, now with the box and the reason already typed.
  const ackSignal = state.inspectionFeeAck;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reopens the confirmation when the server answers 422
    if (ackSignal && !sheet) openSheet('REJECT', true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ackSignal]);

  const onPrimary = () => {
    if (busy) return;
    if (verifyAvailable) {
      void controller.verify();
      return;
    }
    if (state.phase === 'resolved') {
      navigation.navigate('OrderTask');
      return;
    }
    openSheet('APPROVE');
  };

  const onBack = () => {
    // Back/hardware close cancels the confirmation with zero POST.
    if (sheetValid && sheet) {
      cancelSheet();
      return;
    }
    navigation.goBack();
  };

  // The confirmation sits above the footer buttons that confirm it, so the customer reads and answers in one place.
  const confirmSummary = sheetValid && sheet ? (
    <View testID="quote-confirm-sheet" style={styles.confirmBox}>
      <View style={styles.confirmHead}>
        {sheet.action === 'APPROVE'
          ? <CheckCircle2 size={18} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          : <AlertTriangle size={18} strokeWidth={iconStroke} color={colors.tone.danger.fg} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />}
        <Text style={styles.confirmTitle}>
          {sheet.action === 'APPROVE' ? 'Xác nhận duyệt báo giá' : 'Xác nhận từ chối báo giá'}
        </Text>
      </View>
      {sheet.action === 'APPROVE' ? (
        <Text style={styles.confirmMeta}>
          Duyệt báo giá chưa phải thanh toán.
        </Text>
      ) : (
        <View style={{ gap: 6 }}>
          <View style={styles.rejectWarn}>
            <Text accessibilityRole="alert" style={styles.rejectWarnText}>
              {feeAmount !== null ? rejectInspectionFeeText(feeAmount, isVisit) : REJECT_WHOLE_ORDER_WARNING}
            </Text>
          </View>
          {guarantee ? (
            <Text testID="quote-reject-guarantee" style={styles.confirmMeta}>
              {quote?.dispute?.status === 'REASONABLE'
                // One guarantee covers the whole visit: refusing one device decides nothing while another may still be repaired.
                ? isVisit
                  ? `FixHome đã kết luận báo giá hợp lý. Khoản đảm bảo ${formatVnd(guarantee.amountVnd)} chỉ có thể được giữ lại khi không thiết bị nào trong lượt được sửa; nếu có thiết bị được sửa, tiền được trừ vào hóa đơn của lượt, phần dư trả về ví.`
                  : `FixHome đã kết luận báo giá hợp lý. Nếu bạn từ chối, khoản đảm bảo ${formatVnd(guarantee.amountVnd)} sẽ được giữ lại.`
                : 'Yêu cầu sẽ được kết thúc hoặc chuyển FixHome xem xét; khoản đảm bảo chưa tự động bị thu.'}
            </Text>
          ) : null}
          {quote?.dispute !== undefined ? (
            <TextInput testID="quote-reject-reason" accessibilityLabel="Lý do từ chối (không bắt buộc)" value={reason} onChangeText={setReason} editable={!busy}
              maxLength={300} placeholder="Lý do từ chối (không bắt buộc)" placeholderTextColor={colors.muted} style={styles.reasonInput} />
          ) : null}
          {feeAmount !== null && (
            <InspectionFeeCheckbox testID="quote-fee-ack" checked={feeTicked} disabled={busy}
              label="Tôi đồng ý thanh toán phí kiểm tra" onToggle={() => setFeeTicked(v => !v)} />
          )}
        </View>
      )}
    </View>
  ) : undefined;

  if (!current || !order) {
    return (
      <TaskScreenShell title="Báo giá" onBack={() => navigation.goBack()}>
        <ReadOnlyNotice>
          {snapshot?.access === 'historical'
            ? 'Báo giá không được tải cho đơn lịch sử.'
            : NOT_OPENABLE}
        </ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  if (fixedPrice) {
    return (
      <TaskScreenShell
        title="Báo giá"
        stage={2}
        onBack={() => navigation.goBack()}
        primary={{ label: 'Tiếp tục', testID: 'quote-bypass-continue', onPress: () => navigation.navigate('OrderTask') }}
      >
        <ReadOnlyNotice>Đơn giá cố định không cần báo giá khảo sát. Bạn có thể tiếp tục theo dõi đơn.</ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  return (
    <TaskScreenShell
      title="Báo giá"
      stage={2}
      onBack={onBack}
      summary={confirmSummary}
      secondary={
        sheetValid && sheet
          ? {
              label: 'Hủy',
              testID: 'quote-confirm-cancel',
              disabled: busy,
              onPress: cancelSheet,
            }
          : state.phase === 'resolved' || state.phase === 'unknown' || showRecovery
            ? {
                label: 'Làm mới dữ liệu',
                testID: 'task-refresh',
                disabled: busy || refreshing,
                onPress: () => {
                  if (!busy && !refreshing) void refresh('manual');
                },
              }
            : {
                label: 'Từ chối',
                testID: 'quote-reject',
                disabled: !canDecide,
                accessibilityHint: 'Mở xác nhận từ chối. Từ chối sẽ hủy toàn bộ đơn.',
                onPress: () => openSheet('REJECT'),
              }
      }
      primary={
        sheetValid && sheet
          ? {
              label: sheet.action === 'APPROVE' ? 'Xác nhận duyệt' : 'Xác nhận từ chối',
              testID: 'quote-confirm-submit',
              disabled: busy || (sheet.action === 'REJECT' && feeAmount !== null && !feeTicked),
              loading: busy,
              destructive: sheet.action === 'REJECT',
              accessibilityHint: sheet.action === 'APPROVE' ? 'Duyệt báo giá chưa phải thanh toán' : 'Từ chối sẽ hủy toàn bộ đơn',
              onPress: submitSheet,
            }
          : {
              label: busy
                ? 'Đang xử lý…'
                : verifyAvailable
                  ? 'Kiểm tra lại'
                  : state.phase === 'resolved'
                    ? 'Tiếp tục'
                    : 'Duyệt báo giá',
              testID: verifyAvailable ? 'quote-verify' : state.phase === 'resolved' ? 'quote-continue' : 'quote-approve',
              disabled: busy || (!canDecide && !verifyAvailable && state.phase !== 'resolved'),
              loading: busy,
              accessibilityHint: 'Duyệt báo giá chưa phải thanh toán',
              onPress: onPrimary,
            }
      }
    >
      {showRecovery && state.phase !== 'resolved' && (
        <ReadOnlyNotice>
          Chưa rõ quyết định báo giá lần trước đã gửi chưa. Nhấn “Kiểm tra lại”.
          <TouchableOpacity
            testID="quote-recovery-verify"
            accessibilityRole="button"
            disabled={busy}
            onPress={() => {
              if (!busy) void controller.verify();
            }}
            style={{ marginTop: 8, minHeight: 48, justifyContent: 'center' }}
          >
            <Text style={{ color: colors.primaryStrong, fontSize: 15, fontWeight: '700' }}>Kiểm tra lại từ máy chủ</Text>
          </TouchableOpacity>
        </ReadOnlyNotice>
      )}

      {!quotationsReady && <ReadOnlyNotice>Đang tải báo giá từ máy chủ.</ReadOnlyNotice>}
      {quotationsReady && !quote && state.phase !== 'resolved' && (
        <ReadOnlyNotice>{revisionAsked ? REVISION_TEXT : 'Chưa có báo giá nào đang chờ duyệt cho đơn này.'}</ReadOnlyNotice>
      )}

      {quote && state.phase !== 'resolved' && (
        <>
          {justReported || quote.dispute ? (
            <QuoteCaseCard receipt={justReported ?? quote.dispute!}
              text={!underReview ? 'FixHome đã kết luận: báo giá hợp lý. Bạn có thể duyệt hoặc từ chối.'
                : quote.dispute?.status === 'UNREASONABLE' ? 'FixHome đã kết luận: báo giá không hợp lý.'
                  : quote.dispute?.status === 'REVISION_REQUESTED' ? REVISION_TEXT : 'FixHome đang xem xét'} />
          ) : null}
          {quote.dispute?.conclusionText ? <ReadOnlyNotice>{`Kết luận của SM: ${quote.dispute.conclusionText}`}</ReadOnlyNotice> : null}
          {quote.supersedesId ? <ReadOnlyNotice>{`Đây là báo giá mới (lần ${quote.version ?? '—'}), thay cho bản trước. Vui lòng xem và quyết định lại.`}</ReadOnlyNotice> : null}
          <DecisionSummary quotation={quote} />
          {canDecide && quote.dispute === null ? (
            <TouchableOpacity testID="quote-report" accessibilityRole="button" onPress={() => setReporting(true)} style={styles.reportButton}>
              <Text style={styles.reportText}>Báo giá không hợp lý</Text>
            </TouchableOpacity>
          ) : null}
          <QuoteReportSheet key={quote.id} quotationId={quote.id} title="Báo giá không hợp lý" visible={reporting && !underReview} onClose={() => setReporting(false)}
            hint="FixHome sẽ xem lại báo giá này. Trong lúc chờ, đơn vẫn giữ nguyên và chưa bị thu tiền."
            items={reportItems(quote)}
            onReported={(receipt) => { setReported({ quoteId: quote.id, ...receipt }); if (sheet) cancelSheet(); void refresh('manual'); }} />
          <ReadOnlyNotice>{APPROVE_NOT_PAYMENT_NOTE}</ReadOnlyNotice>
        </>
      )}

      {state.phase === 'resolved' && state.resolvedQuotation && (
        <View style={{ gap: 8 }}>
          <ReadOnlyNotice>Đã ghi nhận quyết định theo dữ liệu máy chủ dưới đây.</ReadOnlyNotice>
          <DecisionSummary quotation={state.resolvedQuotation} />
        </View>
      )}

      {state.phase === 'denied' && state.message && <ReadOnlyNotice>{state.message}</ReadOnlyNotice>}
      {state.phase === 'unknown' && <ReadOnlyNotice>{state.message ?? 'Chưa rõ kết quả. Nhấn "Kiểm tra lại".'}</ReadOnlyNotice>}

    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  reportButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  reportText: { color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '600' },
  reasonInput: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, color: colors.text, fontSize: 15 },
  confirmBox: { gap: 6 },
  confirmHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  confirmTitle: { flex: 1, color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  confirmMeta: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  rejectWarn: { backgroundColor: colors.tone.danger.bg, borderLeftWidth: 3, borderLeftColor: colors.tone.danger.fg, borderRadius: 10, padding: spacing.sm },
  rejectWarnText: { color: colors.tone.danger.text, fontSize: 13, lineHeight: 19, fontWeight: '500' },
});
