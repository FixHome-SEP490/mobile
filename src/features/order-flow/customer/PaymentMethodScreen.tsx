import React, { useEffect, useState } from 'react';
import { NOT_OPENABLE } from '../shared/notice-copy';
import { Text, TouchableOpacity, View } from 'react-native';
import { Banknote, ClipboardCheck, CreditCard, Gift, Ticket, Wallet, type LucideIcon } from 'lucide-react-native';
import { formatVnd } from '../../../utils/format';
import { vnTimeString } from '../../../utils/vn-time';
import { useNavigation } from '@react-navigation/native';
import { isHistoricalOrder } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useCustomerOrderPayment } from './useCustomerOrderPayment';
import { invoiceFact, cashFact, GUARANTEE_COVERS_INVOICE, inspectionFeeSession, paymentStageOpen } from './payment-facts';
import { sameOrderSession } from '../domain/order-session.types';
import { DetailRow, ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import { InspectionFeeInvoiceCard, M6InvoiceSummary } from '../shared/M6InvoiceSummary';
import { HubSection, type HubLink } from '../shared/TechnicianOrderHub';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';
import type { PaymentMethod } from './payment-facts';
import VoucherCheckoutSection from './VoucherCheckoutSection';
import CashIntentPanel from './CashIntentPanel';
import { useCashIntent } from './useCashIntent';
import { secondsLeft } from './voucher-checkout';
import { useVoucherAttempt } from './voucher-attempts';
import { inspectionCashOffered, INSPECTION_NO_CASH_TEXT } from '../../../screens/customer/customer-visit';

/** VNPay does not take less than this; the backend answers 422 before it creates a payment. */
const VNPAY_MIN = 5000;

const NO_CHARGE_METHOD = { id: 'no_charge' as PaymentMethod, label: 'Xác nhận miễn phí', hint: 'Hóa đơn 0 ₫, không cần trả tiền' };
const METHODS: { id: PaymentMethod; label: string; hint: string }[] = [
  { id: 'wallet', label: 'Ví FixHome', hint: 'Thanh toán bằng số dư ví của bạn' },
  { id: 'vnpay', label: 'VNPay', hint: 'Mở cổng thanh toán VNPay trong trình duyệt' },
  { id: 'cash', label: 'Tiền mặt', hint: 'Xác nhận đã trả tiền mặt cho kỹ thuật viên' },
];

const VOUCHER_ZERO_METHOD = { id: 'voucher_zero' as PaymentMethod, label: 'Xác nhận thanh toán 0 ₫', hint: 'Voucher đã trả đủ hóa đơn, không cần trả thêm' };

const METHOD_ICONS: Record<PaymentMethod, LucideIcon> = { wallet: Wallet, vnpay: CreditCard, cash: Banknote, no_charge: Gift, voucher_zero: Ticket };

interface FrozenVnpaySheet {
  invoiceId: string;
  amount: number;
  ownerKey: string;
}

/**
 * C09 — payment method choice. Selection is navigation (wallet) or a frozen
 * explicit confirmation (VNPay/cash). Unknown locks all methods; no bypass.
 */
export default function PaymentMethodScreen() {
  const { key, snapshot, refresh, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  const { controller, state } = useCustomerOrderPayment();
  useLoadUnloadedResources(snapshot, ['invoice', 'cash'], loadResource);
  // The inspection fee of a refused quote: no voucher, no handover, no cash request; cash only once the technician declared it.
  const inspectionFee = inspectionFeeSession(snapshot);
  const cashIntent = useCashIntent('SOLO', key?.serviceOrderId ?? null);
  // Cash first: the customer asks, the server fixes the amount, the technician confirms receipt.
  const [cashAsk, setCashAsk] = useState(false);

  const [sheet, setSheet] = useState<FrozenVnpaySheet | null>(null);
  const [sheetMethod, setSheetMethod] = useState<Exclude<PaymentMethod, 'wallet'> | null>(null);
  const [draftOwner, setDraftOwner] = useState(key);
  if (!(draftOwner === key || (!!key && !!draftOwner && sameOrderSession(draftOwner, key)))) {
    setDraftOwner(key);
    setSheet(null);
    setSheetMethod(null);
    setCashAsk(false);
  }

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const current = !!key && !!order && snapshot?.access === 'current' && sameOrderSession(snapshot.key, key)
    && key.role === 'customer' && order.id === key.serviceOrderId && paymentStageOpen(order, snapshot);
  const ownerKey = key ? `${key.userId}/${key.sessionGeneration}/${key.serviceOrderId}` : null;
  const invoice = current && key ? invoiceFact(snapshot, key) : null;
  const cash = current && key ? cashFact(snapshot, key) : undefined;
  const refreshing = snapshot?.order.status === 'loading' || snapshot?.resources.invoice.status === 'loading';
  const canRefresh = snapshot?.access === 'current' && !!key && !refreshing;

  const busy = state.phase === 'submitting' || state.phase === 'verifying';
  const unknown = state.phase === 'unknown' || (!!key && !!snapshot?.pendingIntent);
  // A VNPay link already signed for this invoice: the customer finishes or lets it expire, never starts a second payment.
  const vnpayOpen = state.method === 'vnpay' && state.linkExpiresAt !== null && (state.phase === 'pending' || state.phase === 'unknown');
  const frozen = busy || unknown || state.phase === 'pending' || cashIntent.busy;
  // When that link stops taking payment the server reads an unpaid invoice as nothing in flight: check once then, so the methods reopen by themselves.
  useEffect(() => {
    if (!vnpayOpen || state.linkExpiresAt === null) return;
    const timer = setTimeout(() => { void controller.verify(); }, Math.max(0, state.linkExpiresAt - Date.now()) + 2000);
    return () => clearTimeout(timer);
  }, [vnpayOpen, state.linkExpiresAt, controller]);
  const unpaid = !!invoice && invoice.status === 'unpaid';
  const covered = !!invoice?.coveredByGuarantee;
  const cashAwaiting = !!cash && cash.status === 'pending_confirmation';
  // The hold that pays this order, and what the server says is due with it (the invoice total otherwise).
  const held = state.voucher;
  const voucher = key && held && held.scopeId === key.serviceOrderId && (cashAwaiting || secondsLeft(held) > 0) ? held : null;
  // A voucher request without a clear answer locks every method; the voucher section below settles it.
  const { locked: voucherPending, unreadable: voucherUnreadable } = useVoucherAttempt(key?.serviceOrderId ?? '', voucher);
  const payable = voucher ? voucher.customerDueVnd : invoice?.amount ?? 0;
  const sheetValid = current && !!sheet && !!sheetMethod && !!invoice && sheet.invoiceId === invoice.id
    && sheet.amount === invoice.amount && sheet.ownerKey === ownerKey && state.confirmation !== null
    && state.confirmation.invoiceId === invoice.id;

  // Cash the technician already reported is answered here even after cash-first was turned on.
  const cashOffered = !inspectionFee || cashAwaiting || inspectionCashOffered(cashIntent.capability?.cashFirstEnabled ?? null);

  const choose = (method: PaymentMethod) => {
    if (!current || frozen || voucherPending || !unpaid || !key) return;
    // Wallet opens its focused screen; that screen requests and confirms explicitly.
    if (method === 'wallet') {
      navigation.navigate('WalletPayment');
      return;
    }
    if (method === 'cash' && !cashAwaiting) {
      if (cashIntent.cashFirst && !cashIntent.active && !inspectionFee) setCashAsk(true);
      return;
    }
    if (!invoice || !ownerKey) return;
    void controller.requestPayment(method).then(() => {
      setSheet({ invoiceId: invoice.id, amount: invoice.amount, ownerKey });
      setSheetMethod(method);
    });
  };

  const cancelSheet = () => {
    controller.cancelConfirmation();
    setSheet(null);
    setSheetMethod(null);
    setCashAsk(false);
  };

  const submitCashAsk = () => {
    if (!current || frozen || voucherPending || !unpaid || inspectionFee || !cashIntent.cashFirst || cashIntent.active) return;
    setCashAsk(false);
    void cashIntent.create(voucher?.reservationId);
  };

  const submitSheet = () => {
    if (!sheetValid || !sheetMethod || busy || voucherPending) return;
    const method = sheetMethod;
    setSheet(null);
    setSheetMethod(null);
    void controller.submitConfirmation().then(() => {
      // VNPay initiation only creates the link; this explicit confirmation opens it once.
      // Cash confirm only sends the captured declaration; the dispatcher shows the outcome.
      if (method === 'vnpay') void controller.openPaymentUrl();
      else if (method === 'cash' || method === 'no_charge' || method === 'voucher_zero') navigation.navigate('OrderTask');
    });
  };

  const openBrowser = () => {
    if (busy || !state.urlReady) return;
    void controller.openPaymentUrl();
  };

  if (!current || !order) {
    return (
      <TaskScreenShell title="Thanh toán" onBack={() => navigation.goBack()}>
        <ReadOnlyNotice>
          {snapshot?.access === 'historical'
            ? 'Thanh toán không được tải cho đơn lịch sử.'
            : NOT_OPENABLE}
        </ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  return (
    <TaskScreenShell
      title={inspectionFee ? 'Hóa đơn phí kiểm tra' : 'Thanh toán'}
      stage={4}
      onBack={() => {
        if (sheetValid || cashAsk) cancelSheet();
        else navigation.goBack();
      }}
      secondary={{
        label: 'Làm mới dữ liệu',
        testID: 'task-refresh',
        disabled: !canRefresh || busy,
        onPress: () => { if (canRefresh && !busy) { void refresh('manual'); void cashIntent.refresh(); } },
      }}
      primary={
        // The same signed link is still on offer: reopening it starts no new payment, so it comes before the read-only check.
        state.phase === 'pending' && state.urlReady
          ? { label: 'Mở cổng thanh toán', testID: 'payment-open-browser', disabled: busy, onPress: openBrowser }
          : unknown || (state.phase === 'pending' && !state.urlReady)
          ? { label: 'Kiểm tra kết quả', testID: 'payment-check-result', disabled: busy,
              accessibilityHint: 'Đối chiếu kết quả thanh toán chưa rõ từ máy chủ',
              onPress: () => { void controller.verify(); navigation.navigate('OrderTask'); } }
          : cashAsk && cashIntent.cashFirst && !cashIntent.active
            ? { label: 'Gửi yêu cầu tiền mặt', testID: 'cash-intent-submit', disabled: frozen || voucherPending, onPress: submitCashAsk }
          : sheetValid && sheetMethod
            ? { label: sheetMethod === 'vnpay' ? 'Xác nhận mở VNPay' : sheetMethod === 'no_charge' ? 'Xác nhận miễn phí' : sheetMethod === 'voucher_zero' ? 'Xác nhận thanh toán 0 ₫' : 'Xác nhận tiền mặt',
                testID: 'payment-confirm-submit', disabled: busy || voucherPending, onPress: submitSheet }
            : state.urlReady
              ? { label: 'Mở cổng thanh toán', testID: 'payment-open-browser', disabled: busy, onPress: openBrowser }
              : covered
              ? { label: 'Kiểm tra lại hóa đơn', testID: 'payment-guarantee-check', disabled: !canRefresh || busy,
                  accessibilityHint: 'Đọc lại trạng thái hóa đơn từ máy chủ, không gửi thanh toán', onPress: () => { void refresh('manual'); } }
              : { label: 'Chọn phương thức bên dưới', testID: 'payment-choose-hint', disabled: true, onPress: () => {} }
      }
    >
      {!unpaid ? (
        <ReadOnlyNotice>Hóa đơn hiện không ở trạng thái chờ thanh toán. Mọi phương thức đều khóa cho đến khi máy chủ trả hóa đơn chưa thanh toán.</ReadOnlyNotice>
      ) : null}
      {vnpayOpen && state.linkExpiresAt !== null ? (
        <View testID="payment-vnpay-open">
          <ReadOnlyNotice>
            {state.urlReady
              ? `Bạn đang có một lượt thanh toán VNPay chưa xong, còn hiệu lực đến ${vnTimeString(state.linkExpiresAt, { hour: '2-digit', minute: '2-digit' })}. Bấm "Mở cổng thanh toán" để trả tiếp. Nếu không trả, sau giờ này bạn có thể chọn lại cách thanh toán.`
              : `Lượt thanh toán VNPay trước còn hiệu lực đến ${vnTimeString(state.linkExpiresAt, { hour: '2-digit', minute: '2-digit' })}. Nếu bạn đã trả, bấm "Kiểm tra kết quả". Nếu chưa trả, sau giờ này bạn có thể chọn lại cách thanh toán.`}
          </ReadOnlyNotice>
        </View>
      ) : unknown ? (
        <ReadOnlyNotice>Có thao tác thanh toán chưa rõ kết quả. Bạn không thể đổi phương thức để bỏ qua; hãy kiểm tra kết quả từ máy chủ trước.</ReadOnlyNotice>
      ) : null}
      {invoice && inspectionFee ? <InspectionFeeInvoiceCard invoice={invoice} /> : invoice ? <M6InvoiceSummary invoice={{ id: invoice.id, grandTotal: invoice.grandTotal, paymentStatus: invoice.paymentStatus, items: invoice.items, guaranteeAppliedVnd: invoice.guaranteeAppliedVnd, amountDueVnd: voucher ? voucher.customerDueVnd : invoice.amountDueVnd }} /> : (
        <ReadOnlyNotice>Đang chờ hóa đơn từ máy chủ. Tổng tiền do máy chủ trả về; ứng dụng không tự tính lại.</ReadOnlyNotice>
      )}
      {cashAsk && cashIntent.cashFirst && !cashIntent.active ? (
        <View style={{ backgroundColor: colors.tone.warning.bg, borderColor: colors.tone.warning.fg, borderWidth: 1, borderRadius: 12, padding: spacing.md }} testID="cash-intent-sheet">
          <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '700', color: colors.tone.warning.text }}>Yêu cầu trả tiền mặt</Text>
          <DetailRow label="Số tiền cần trả" value={formatVnd(payable)} />
          <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
            Hệ thống sẽ chốt số tiền hiện tại và báo cho kỹ thuật viên. Chỉ trả tiền sau khi gửi yêu cầu; kỹ thuật viên xác nhận khi đã nhận đủ.
          </Text>
          <TouchableOpacity
            testID="cash-intent-sheet-cancel"
            accessibilityRole="button"
            accessibilityLabel="Hủy"
            onPress={cancelSheet}
            style={{ minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text style={{ color: colors.primaryStrong, fontWeight: '600', fontSize: 14, lineHeight: 20 }}>Hủy</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {sheetValid && sheet && sheetMethod ? (
        <View style={{ backgroundColor: colors.tone.warning.bg, borderColor: colors.tone.warning.fg, borderWidth: 1, borderRadius: 12, padding: spacing.md }} testID="payment-confirm-sheet">
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.tone.warning.text }}>
            {sheetMethod === 'vnpay' ? 'Xác nhận mở cổng VNPay' : sheetMethod === 'no_charge' ? 'Xác nhận hóa đơn miễn phí' : sheetMethod === 'voucher_zero' ? 'Xác nhận thanh toán 0 ₫ bằng voucher' : 'Xác nhận thanh toán tiền mặt'}
          </Text>
          <DetailRow label="Mã hóa đơn" value={`#${sheet.invoiceId.slice(0, 8).toUpperCase()}`} />
          <DetailRow label="Số tiền đã chốt" value={formatVnd(voucher ? payable : sheet.amount)} />
          {voucher ? <DetailRow label="Tổng gốc / voucher giảm" value={`${formatVnd(voucher.originalGrossVnd)} / - ${formatVnd(voucher.discountVnd)}`} /> : null}
          {sheetMethod === 'cash' ? (
            <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
              Chỉ xác nhận khi bạn đã trực tiếp trả đúng số tiền trên cho kỹ thuật viên.
            </Text>
          ) : sheetMethod === 'no_charge' || sheetMethod === 'voucher_zero' ? (
            <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
              {sheetMethod === 'voucher_zero' ? 'Voucher đã trả đủ hóa đơn nên bạn không phải trả thêm. Xác nhận để hoàn tất đơn.' : 'Hóa đơn này là 0 ₫ nên không có khoản thanh toán nào. Xác nhận để hoàn tất đơn.'}
            </Text>
          ) : (
            <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
              Mỗi lần xác nhận chỉ tạo một liên kết thanh toán. Không mở thêm liên kết khi quay lại từ trình duyệt.
            </Text>
          )}
          <TouchableOpacity
            testID="payment-confirm-cancel"
            accessibilityRole="button"
            accessibilityLabel="Hủy xác nhận"
            disabled={busy}
            onPress={cancelSheet}
            style={{ minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
          >
            <Text style={{ color: colors.primaryStrong, fontWeight: '600', fontSize: 14, lineHeight: 20 }}>Hủy xác nhận</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {invoice && key && unpaid && ((invoice.amount > 0 && !inspectionFee) || voucherUnreadable) ? (
        <VoucherCheckoutSection
          scopeId={key.serviceOrderId}
          applied={voucher}
          disabled={frozen || !!sheet || cashIntent.active}
          keepWhenExpired={cashAwaiting}
          onApplied={controller.setVoucher}
          onReleased={(reason) => controller.setVoucher(null, reason)}
        />
      ) : null}
      {cashIntent.cashFirst ? <CashIntentPanel intent={cashIntent.intent} busy={cashIntent.busy} onCancel={() => { void cashIntent.cancel(); }} /> : null}
      {cashIntent.error ? <ReadOnlyNotice tone="error">{cashIntent.error}</ReadOnlyNotice> : null}
      {inspectionFee && unpaid && cashIntent.cashFirst && !cashAwaiting ? <ReadOnlyNotice>{INSPECTION_NO_CASH_TEXT}</ReadOnlyNotice> : null}
      {covered ? <ReadOnlyNotice>{GUARANTEE_COVERS_INVOICE}</ReadOnlyNotice> : null}
      {state.message && state.message !== GUARANTEE_COVERS_INVOICE && state.phase !== 'unknown' && !vnpayOpen ? <ReadOnlyNotice>{state.message}</ReadOnlyNotice> : null}
      {cashIntent.active || covered ? null : <HubSection title="Phương thức thanh toán" items={(invoice?.free ? [NO_CHARGE_METHOD] : voucher?.customerDueVnd === 0 ? [VOUCHER_ZERO_METHOD] : METHODS.filter(m => m.id !== 'cash' || cashOffered)).map((method): HubLink => {
        const cashFirstOffer = cashIntent.cashFirst && !cashIntent.active && !inspectionFee;
        const cashBlocked = method.id === 'cash' && !cashAwaiting && !cashFirstOffer;
        const vnpayTooSmall = method.id === 'vnpay' && !!invoice && payable < VNPAY_MIN;
        return {
          screen: method.id, testID: `payment-method-${method.id}`, label: method.label, Icon: METHOD_ICONS[method.id],
          accessibilityHint: method.hint,
          sub: cashBlocked ? (inspectionFee ? 'Chỉ xác nhận sau khi kỹ thuật viên báo đã nhận tiền mặt.' : 'Chờ kỹ thuật viên khai báo số tiền đã nhận.') : method.id === 'cash' && !cashAwaiting && cashFirstOffer ? 'Gửi yêu cầu để kỹ thuật viên xác nhận khi nhận tiền.' : vnpayTooSmall ? cashOffered ? 'VNPay chỉ nhận từ 5.000 ₫; hãy dùng ví hoặc tiền mặt.' : 'VNPay chỉ nhận từ 5.000 ₫; hãy dùng ví.' : method.hint,
          disabled: frozen || voucherPending || !unpaid || !invoice || cashBlocked || vnpayTooSmall || busy,
          onPress: () => choose(method.id),
        };
      })} onOpen={() => {}} />}
      {inspectionFee ? null : <HubSection title="Bàn giao" items={[{
        screen: 'HandoverReview', testID: 'payment-handover-link', label: 'Xem lại bàn giao', Icon: ClipboardCheck, disabled: !current,
        sub: 'Ảnh, ghi chú và phạm vi bàn giao trước khi thanh toán',
        onPress: () => { if (current) navigation.navigate('HandoverReview'); },
      }]} onOpen={() => {}} />}
    </TaskScreenShell>
  );
}
