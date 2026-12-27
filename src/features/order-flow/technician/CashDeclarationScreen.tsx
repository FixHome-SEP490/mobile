import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { isHistoricalOrder, ordersApi } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useTechnicianCashDeclaration } from './useTechnicianCashDeclaration';
import { hasCompletionRequest, invoiceFact, cashFact } from '../customer/payment-facts';
import { sameOrderSession } from '../domain/order-session.types';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from '../shared/TaskScreenShell';
import { GuaranteeInvoiceRows } from '../shared/GuaranteeCard';
import { quoteMoneyText } from '../shared/DecisionSummary';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';
import { parseWholeVndInput } from '../shared/m6-amount-input';
import { formatVnd } from '../../../utils/format';
import { CASH_VOUCHER_UNCHECKED, createInspectionFeeCashController, INSPECTION_FEE_INVOICE_ONLY } from './technician-cash-controller';
import { rememberedVisitGroup } from '../navigation/visit-device-tabs';
import { backFromFlow } from '../navigation/resume-order';
import { useCashIntent } from '../customer/useCashIntent';

export const CASH_STATE_UNREAD = 'Chưa kiểm tra được trạng thái tiền mặt. Kiểm tra kết nối rồi bấm Thử lại.';

function parseAmount(text: string): number | null {
  return parseWholeVndInput(text, { min: 0, max: 999999999999 });
}

/**
 * T15a — cash declaration. Actual received amount only; the invoice total is
 * shown as reference and never prefilled as received cash. First declaration
 * only; existing rows are read/support. Explicit amount confirm.
 */
export default function CashDeclarationScreen() {
  const { key, snapshot, refresh, loadResource } = useOrderSession();
  const { controller, state } = useTechnicianCashDeclaration();
  const navigation = useNavigation<any>();
  useLoadUnloadedResources(snapshot, ['invoice', 'cash'], loadResource);

  const [amountText, setAmountText] = useState('');
  const [notes, setNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const cashIntent = useCashIntent('SOLO', key?.serviceOrderId ?? null);
  // Cash first (web #184): the customer asks, the server fixes the amount, the technician only confirms receipt.
  const [confirmingReceipt, setConfirmingReceipt] = useState(false);
  const [draftOwner, setDraftOwner] = useState(key);
  if (!(draftOwner === key || (!!key && !!draftOwner && sameOrderSession(draftOwner, key)))) {
    setDraftOwner(key);
    setAmountText('');
    setNotes('');
    setFormError(null);
    setConfirming(false);
    setConfirmingReceipt(false);
  }

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const assignmentValid = !!order && !!key && order.technician?.id === key.userId && order.id === key.serviceOrderId;
  const current = !!key && !!order && snapshot?.access === 'current' && sameOrderSession(snapshot.key, key)
    && key.role === 'technician' && assignmentValid && hasCompletionRequest(order)
    && (order.status === 'UNDER_REPAIR' || order.status === 'COMPLETED');
  const refreshing = snapshot?.order.status === 'loading';
  const canRefresh = snapshot?.access === 'current' && !!key && !refreshing;

  const busy = state.phase === 'submitting' || state.phase === 'verifying';
  const unknown = state.phase === 'unknown' || (!!key && !!snapshot?.pendingIntent);
  const frozen = busy || unknown;
  const invoice = current && key ? invoiceFact(snapshot, key) : null;
  const cash = current && key ? cashFact(snapshot, key) : undefined;
  const eligible = !!invoice && invoice.status === 'unpaid' && cash === null;
  const existingCash = cash !== null && cash !== undefined;
  const parsed = parseAmount(amountText);
  const notesTooLong = notes.trim().length > 2000;
  const sheetValid = current && confirming && state.confirmation !== null && !frozen && eligible;
  // The voucher lookup decides what may be collected: only an explicit "none" allows the invoice amount, and nothing is collected on an error.
  const voucher = state.voucher;
  const voucherReady = voucher.status === 'none' || voucher.status === 'held';
  const canSend = current && !frozen && eligible && voucherReady && parsed !== null && !notesTooLong;
  const checkVoucher = controller.checkVoucher;
  const checkingCash = cashIntent.capability === null;
  const legacy = !checkingCash && !cashIntent.cashFirst;
  const intent = cashIntent.intent;
  const pendingIntent = cashIntent.cashFirst && intent?.status === 'pending';
  // What the customer really owes once a cash request or a held voucher fixed it; the invoice's own amount does not know a voucher.
  const cashDue = cashIntent.cashFirst && intent && intent.status !== 'cancelled' ? intent.customerDueVnd : voucher.status === 'held' ? voucher.dueVnd : undefined;
  useEffect(() => { if (current && eligible && !frozen && legacy) void checkVoucher(); }, [current, eligible, frozen, legacy, checkVoucher]);

  const openConfirm = () => {
    if (!current || frozen || !eligible) return;
    if (parsed === null) {
      setFormError('Hãy nhập số tiền thực nhận là số nguyên đồng, ví dụ 120000. Không để trống.');
      return;
    }
    if (notesTooLong) {
      setFormError('Ghi chú tối đa 2.000 ký tự.');
      return;
    }
    setFormError(null);
    setConfirming(true);
    void controller.requestDeclaration({ declaredAmount: parsed, ...(notes.trim() ? { technicianNotes: notes.trim() } : {}) });
  };

  const cancelConfirm = () => {
    controller.cancelConfirmation();
    setConfirming(false);
  };

  const receiveCash = () => {
    if (!current || !pendingIntent || cashIntent.busy) return;
    void cashIntent.receive().then((done) => {
      setConfirmingReceipt(false);
      if (done) { void refresh('manual'); navigation.navigate('OrderTask'); }
    });
  };

  const submitConfirm = () => {
    if (!sheetValid || busy) return;
    setConfirming(false);
    void controller.submitConfirmation().then(() => { if (controller.getState().phase === 'resolved') navigation.navigate('OrderTask'); });
  };

  if (!current || !order) {
    return (
      <TaskScreenShell title="Khai báo tiền mặt" onBack={() => backFromFlow(navigation)}>
        <ReadOnlyNotice>Khai báo tiền mặt chỉ thực hiện trên đơn đã bàn giao thuộc về bạn.</ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  return (
    <TaskScreenShell
      title="Khai báo tiền mặt"
      stage={4}
      onBack={() => {
        if (sheetValid || confirmingReceipt) cancelConfirm();
        else backFromFlow(navigation);
      }}
      secondary={{
        label: 'Làm mới dữ liệu',
        testID: 'task-refresh',
        disabled: !canRefresh || busy,
        onPress: () => { if (canRefresh && !busy) { void refresh('manual'); void cashIntent.refresh(); } },
      }}
      primary={
        checkingCash
          ? cashIntent.readFailed
            ? { label: 'Thử lại', testID: 'cash-intent-retry', onPress: () => { void cashIntent.refresh(); } }
            : { label: 'Đang kiểm tra…', testID: 'cash-intent-checking', disabled: true, onPress: () => {} }
          : cashIntent.cashFirst
            ? pendingIntent
              ? confirmingReceipt
                ? { label: 'Xác nhận đã nhận tiền', testID: 'cash-intent-receive-submit', disabled: cashIntent.busy,
                    accessibilityHint: 'Báo đã nhận đủ số tiền mặt hệ thống đã chốt', onPress: receiveCash }
                : { label: 'Xác nhận đã nhận tiền mặt', testID: 'cash-intent-receive-open', disabled: cashIntent.busy, onPress: () => setConfirmingReceipt(true) }
              : { label: 'Kiểm tra lại', testID: 'cash-intent-recheck', disabled: cashIntent.busy,
                  onPress: () => { void cashIntent.refresh(); void refresh('manual'); } }
            : unknown
          ? { label: 'Kiểm tra lại', testID: 'cash-declare-verify', disabled: busy,
              onPress: () => { if (!busy) void controller.verify(); } }
          : sheetValid
            ? { label: 'Xác nhận đã nhận tiền', testID: 'cash-declare-submit', disabled: busy,
                accessibilityHint: 'Gửi khai báo số tiền mặt đã nhận đúng số đã chốt', onPress: submitConfirm }
            : { label: 'Xem lại và khai báo', testID: 'cash-declare-open-sheet', disabled: !canSend, onPress: openConfirm }
      }
    >
      <View style={{ backgroundColor: colors.surface, borderRadius: 14, paddingHorizontal: spacing.md }}>
        <DetailRow label="Mã hóa đơn" value={invoice ? `#${invoice.id.slice(0, 8).toUpperCase()}` : undefined} />
        <DetailRow label="Tổng hóa đơn (tham khảo)" value={invoice ? quoteMoneyText(invoice.grandTotal) : 'Chưa có dữ liệu'} />
        <GuaranteeInvoiceRows invoice={invoice} dueVnd={cashDue} />
        {existingCash ? (
          <DetailRow label="Khai báo hiện có" value={cash ? `${quoteMoneyText(cash.declaredAmount)} · ${cash.status === 'disputed' ? 'Đang chênh lệch' : cash.status === 'confirmed' ? 'Đã xác nhận' : 'Chờ khách xác nhận'}` : undefined} />
        ) : null}
      </View>
      {checkingCash ? <ReadOnlyNotice>{cashIntent.readFailed ? CASH_STATE_UNREAD : 'Đang kiểm tra trạng thái tiền mặt. Chưa khai báo khi chưa xác nhận được yêu cầu của khách.'}</ReadOnlyNotice> : null}
      {cashIntent.cashFirst ? (
        <View style={{ backgroundColor: colors.surface, borderRadius: 14, paddingHorizontal: spacing.md }} testID="cash-intent-card">
          <DetailRow label="Yêu cầu tiền mặt" value={intent?.status === 'pending' ? 'Khách đã yêu cầu, chờ bạn xác nhận' : intent?.status === 'received' ? 'Đã báo nhận tiền mặt' : intent?.status === 'cancelled' ? 'Khách đã hủy yêu cầu' : 'Chờ khách tạo yêu cầu'} />
          {intent && intent.status !== 'cancelled' ? <DetailRow label="Số tiền cần thu" value={formatVnd(intent.customerDueVnd)} /> : null}
        </View>
      ) : null}
      {cashIntent.cashFirst && (!intent || intent.status === 'cancelled') ? <ReadOnlyNotice>Chỉ nhận tiền sau khi khách gửi yêu cầu trên ứng dụng.</ReadOnlyNotice> : null}
      {cashIntent.cashFirst && intent?.status === 'received' ? <ReadOnlyNotice>Hệ thống đã ghi nhận bạn nhận tiền mặt. Đang chờ trạng thái hóa đơn được cập nhật.</ReadOnlyNotice> : null}
      {legacy && !eligible ? (
        <ReadOnlyNotice>
          {existingCash
            ? 'Đơn đã có khai báo tiền mặt; khai báo hiện có được đọc và đối soát, không ghi đè bằng khai báo mới.'
            : 'Hóa đơn hiện không cho phép khai báo tiền mặt.'}
        </ReadOnlyNotice>
      ) : legacy ? (
        <ReadOnlyNotice>Hãy nhập đúng số tiền mặt bạn đã nhận từ khách hàng. Tổng hóa đơn phía trên chỉ để tham khảo, không phải số tiền đã nhận.</ReadOnlyNotice>
      ) : null}
      {legacy && eligible && voucher.status === 'held' ? (
        <ReadOnlyNotice>Khách đang dùng voucher. Số tiền mặt cần thu là {formatVnd(voucher.dueVnd)}; hãy nhập đúng số này. Phần voucher giảm không thu từ khách.</ReadOnlyNotice>
      ) : null}
      {legacy && eligible && voucher.status === 'checking' ? <ReadOnlyNotice>Đang kiểm tra voucher của khách…</ReadOnlyNotice> : null}
      {legacy && eligible && voucher.status === 'error' ? <ReadOnlyNotice>{CASH_VOUCHER_UNCHECKED}</ReadOnlyNotice> : null}
      {unknown ? (
        <ReadOnlyNotice>Có thao tác chưa rõ kết quả. Bạn không thể gửi khai báo mới; hãy kiểm tra lại từ máy chủ trước.</ReadOnlyNotice>
      ) : null}
      {legacy && eligible && !unknown ? (
        <View style={{ backgroundColor: colors.surface, borderRadius: 14, padding: spacing.md, gap: 12 }}>
          <View>
            <Text accessibilityRole="none" style={{ color: colors.textSecondary, fontSize: 13, marginBottom: 4 }}>
              Số tiền thực nhận (đồng)
            </Text>
            <TextInput
              testID="cash-declare-amount"
              accessibilityLabel="Số tiền thực nhận"
              keyboardType="numeric"
              editable={!frozen}
              value={amountText}
              onChangeText={setAmountText}
              placeholder="Ví dụ 120000"
              placeholderTextColor={colors.muted}
              style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 8, minHeight: 52, paddingHorizontal: spacing.md, fontSize: 16, color: colors.text, backgroundColor: colors.surface }}
            />
          </View>
          <View>
            <Text accessibilityRole="none" style={{ color: colors.textSecondary, fontSize: 13, marginBottom: 4 }}>
              Ghi chú (không bắt buộc, tối đa 2.000 ký tự)
            </Text>
            <TextInput
              testID="cash-declare-notes"
              accessibilityLabel="Ghi chú khai báo"
              editable={!frozen}
              multiline
              value={notes}
              onChangeText={setNotes}
              placeholder="Ghi chú thêm nếu cần"
              placeholderTextColor={colors.muted}
              style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 8, minHeight: 96, paddingHorizontal: spacing.md, paddingVertical: 12, fontSize: 16, color: colors.text, backgroundColor: colors.surface, textAlignVertical: 'top' }}
            />
          </View>
        </View>
      ) : null}
      {sheetValid && state.confirmation ? (
        <View style={{ backgroundColor: colors.tone.warning.bg, borderColor: colors.tone.warning.fg, borderWidth: 1, borderRadius: 12, padding: spacing.md }} testID="cash-declare-sheet">
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.tone.warning.text }}>Xác nhận đã nhận tiền mặt</Text>
          <DetailRow label="Mã hóa đơn" value={`#${state.confirmation.invoiceId.slice(0, 8).toUpperCase()}`} />
          <DetailRow label="Số tiền thực nhận" value={state.confirmation.dto.declaredAmount} />
          {state.confirmation.dto.technicianNotes ? <DetailRow label="Ghi chú" value={state.confirmation.dto.technicianNotes} /> : null}
        </View>
      ) : null}
      {confirmingReceipt && pendingIntent && intent ? (
        <View style={{ backgroundColor: colors.tone.warning.bg, borderColor: colors.tone.warning.fg, borderWidth: 1, borderRadius: 12, padding: spacing.md }} testID="cash-intent-receive-sheet">
          <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '700', color: colors.tone.warning.text }}>Xác nhận đã nhận tiền mặt</Text>
          <DetailRow label="Số tiền đã nhận" value={formatVnd(intent.customerDueVnd)} />
          <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>Chỉ xác nhận sau khi bạn đã thực nhận đủ số tiền trên từ khách.</Text>
        </View>
      ) : null}
      {cashIntent.error ? <ReadOnlyNotice tone="error">{cashIntent.error}</ReadOnlyNotice> : null}
      {formError ? <ReadOnlyNotice>{formError}</ReadOnlyNotice> : null}
      {state.message && state.phase !== 'unknown' ? <ReadOnlyNotice>{state.message}</ReadOnlyNotice> : null}
    </TaskScreenShell>
  );
}

/**
 * A device of a visit collects its fee through the visit's cash panel, never here. The screen shows this card only when the
 * server named no visit for the fee (inspectionVisitGroupId); a visit this device remembers is the last guard, with no extra read.
 */
const isVisitDevice = (orderId: string): Promise<boolean> => Promise.resolve(!!rememberedVisitGroup(orderId));

/**
 * The refused quote's inspection fee for the technician who quoted a single order (now cancelled and no longer
 * theirs). Shown only while the server lets them read the unpaid INSPECTION invoice; 403 shows nothing.
 */
export function InspectionFeeCashCard({ orderId }: { orderId: string }) {
  const controller = useMemo(() => createInspectionFeeCashController({
    orderId,
    getInvoice: (id) => ordersApi.getInvoice(id),
    getCash: (id) => ordersApi.getCashSettlement(id),
    isVisitDevice,
    declareCash: (id, dto) => ordersApi.declareCashSettlement(id, dto),
  }), [orderId]);
  const state = useSyncExternalStore(controller.subscribe, controller.getState, controller.getState);
  useEffect(() => { void controller.load(); }, [controller]);
  if (state.phase === 'none' || state.phase === 'loading') return null;
  return (
    <Section title="Thu phí kiểm tra">
      <View testID="inspection-fee-cash" style={{ paddingVertical: spacing.md, gap: spacing.sm }}>
        {state.phase === 'error' ? (
          <>
            <Text accessibilityRole="alert" style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 20 }}>{state.message}</Text>
            <Pressable testID="inspection-fee-cash-retry" accessibilityRole="button" onPress={() => void controller.load()} style={{ minHeight: 48, justifyContent: 'center' }}>
              <Text style={{ color: colors.primaryStrong, fontSize: 15, fontWeight: '600' }}>Thử lại</Text>
            </Pressable>
          </>
        ) : (
          <>
            <Text style={{ color: colors.text, fontSize: 15, lineHeight: 22 }}>Khách từ chối báo giá.</Text>
            {state.phase === 'declared' ? (
              <Text testID="inspection-fee-cash-declared" style={{ color: colors.tone.success.text, fontSize: 15, lineHeight: 22, fontWeight: '600' }}>Đã báo nhận tiền mặt, chờ khách xác nhận</Text>
            ) : state.phase === 'invoice-only' ? (
              <Text testID="inspection-fee-cash-invoice-only" style={{ color: colors.textSecondary, fontSize: 15, lineHeight: 22 }}>{INSPECTION_FEE_INVOICE_ONLY}</Text>
            ) : (
              <Pressable testID="inspection-fee-cash-declare" accessibilityRole="button" disabled={state.sending}
                accessibilityState={{ disabled: state.sending, busy: state.sending }} onPress={() => void controller.declare()}
                style={{ minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md,
                  backgroundColor: state.sending ? colors.border : colors.primary }}>
                {state.sending ? <ActivityIndicator color={colors.surface} />
                  : <Text style={{ color: colors.surface, fontSize: 15, fontWeight: '700' }}>{`Tôi đã nhận tiền mặt ${formatVnd(state.amount)}`}</Text>}
              </Pressable>
            )}
            {state.phase === 'due' && !!state.message && <Text accessibilityRole="alert" style={{ color: colors.tone.danger.text, fontSize: 14, lineHeight: 20 }}>{state.message}</Text>}
          </>
        )}
      </View>
    </Section>
  );
}
