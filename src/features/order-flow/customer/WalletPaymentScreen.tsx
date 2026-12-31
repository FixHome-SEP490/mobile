import React, { useEffect, useState } from 'react';
import { NOT_OPENABLE } from '../shared/notice-copy';
import { Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { isHistoricalOrder } from '../../../api/orders.api';
import { wholeVnd } from '../../../api/customer-wallet.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useCustomerOrderPayment } from './useCustomerOrderPayment';
import { GUARANTEE_COVERS_INVOICE, invoiceFact, paymentStageOpen } from './payment-facts';
import { secondsLeft } from './voucher-checkout';
import { useVoucherAttempt, VOUCHER_UNCLEAR } from './voucher-attempts';
import { sameOrderSession } from '../domain/order-session.types';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from '../shared/TaskScreenShell';
import { GuaranteeInvoiceRows } from '../shared/GuaranteeCard';
import { quoteMoneyText } from '../shared/DecisionSummary';
import { formatVnd } from '../../../utils/format';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { useLoadUnloadedResources } from '../shared/useLoadUnloadedResources';

interface FrozenWalletSheet {
  invoiceId: string;
  amount: number;
  balance: number;
  ownerKey: string;
}

/**
 * C09a — wallet payment. Explicit request, frozen sheet with exact
 * invoice/balance, explicit submit. Top-up is a separate flow, never auto.
 */
export default function WalletPaymentScreen() {
  const { key, snapshot, refresh, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  const { controller, state } = useCustomerOrderPayment();
  useLoadUnloadedResources(snapshot, ['invoice', 'cash'], loadResource);

  const [sheet, setSheet] = useState<FrozenWalletSheet | null>(null);
  const [draftOwner, setDraftOwner] = useState(key);
  if (!(draftOwner === key || (!!key && !!draftOwner && sameOrderSession(draftOwner, key)))) {
    setDraftOwner(key);
    setSheet(null);
  }

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const current = !!key && !!order && snapshot?.access === 'current' && sameOrderSession(snapshot.key, key)
    && key.role === 'customer' && order.id === key.serviceOrderId && paymentStageOpen(order, snapshot);
  const ownerKey = key ? `${key.userId}/${key.sessionGeneration}/${key.serviceOrderId}` : null;
  const invoice = current && key ? invoiceFact(snapshot, key) : null;
  const refreshing = snapshot?.order.status === 'loading';
  const canRefresh = snapshot?.access === 'current' && !!key && !refreshing;

  const busy = state.phase === 'submitting' || state.phase === 'verifying';
  const unknown = state.phase === 'unknown' || (!!key && !!snapshot?.pendingIntent);
  const unpaid = !!invoice && invoice.status === 'unpaid';
  const covered = !!invoice?.coveredByGuarantee;
  const balance = state.wallet.status === 'ready' ? wholeVnd(state.wallet.data.balance) : null;
  const walletError = state.wallet.status === 'error';
  // With a held voucher the wallet pays the server-calculated due, not the invoice total.
  const held = state.voucher;
  const voucher = key && held && held.scopeId === key.serviceOrderId && secondsLeft(held) > 0 ? held : null;
  const voucherPending = useVoucherAttempt(key?.serviceOrderId ?? '', voucher).locked;
  const frozen = busy || unknown || voucherPending;
  const payable = voucher ? voucher.customerDueVnd : invoice?.amount ?? 0;
  const sufficient = balance !== null && !!invoice && balance >= payable;
  const sheetValid = current && !!sheet && !!invoice && sheet.invoiceId === invoice.id
    && sheet.amount === invoice.amount && sheet.ownerKey === ownerKey && state.confirmation !== null
    && state.confirmation.invoiceId === invoice.id && state.confirmation.amount === invoice.amount;

  const needsWallet = current && state.wallet.status === 'unloaded';
  useEffect(() => { if (needsWallet) void controller.loadWallet(); }, [needsWallet, controller]);

  const request = () => {
    if (!current || frozen || !unpaid || covered) return;
    setSheet(null);
    // With the balance known this is the pay button: once the server re-check holds a confirmation, open the sheet straight away.
    void controller.requestPayment('wallet').then(() => {
      const next = controller.getState();
      const fresh = next.wallet.status === 'ready' ? wholeVnd(next.wallet.data.balance) : null;
      if (next.confirmation && invoice && ownerKey && fresh !== null) setSheet({ invoiceId: invoice.id, amount: invoice.amount, balance: fresh, ownerKey });
    });
  };

  const openSheet = () => {
    if (!current || frozen || !unpaid || !invoice || !ownerKey || balance === null || !sufficient || !state.confirmation) return;
    setSheet({ invoiceId: invoice.id, amount: invoice.amount, balance, ownerKey });
  };

  const cancelSheet = () => {
    controller.cancelConfirmation();
    setSheet(null);
  };

  const submitSheet = () => {
    if (!sheetValid || busy || voucherPending) return;
    setSheet(null);
    void controller.submitConfirmation().then(() => navigation.navigate('OrderTask'));
  };

  if (!current || !order) {
    return (
      <TaskScreenShell title="Thanh toán bằng ví" onBack={() => navigation.goBack()}>
        <ReadOnlyNotice>{NOT_OPENABLE}</ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  return (
    <TaskScreenShell
      title="Thanh toán bằng ví"
      stage={4}
      onBack={() => {
        if (sheetValid) cancelSheet();
        else navigation.goBack();
      }}
      secondary={{
        label: 'Làm mới dữ liệu',
        testID: 'task-refresh',
        disabled: !canRefresh || busy,
        onPress: () => { if (canRefresh && !busy) void refresh('manual'); },
      }}
      primary={
        unknown
          ? { label: 'Kiểm tra kết quả', testID: 'wallet-check-result', disabled: busy,
              onPress: () => navigation.navigate('OrderTask') }
          : sheetValid && sheet
            ? { label: `Xác nhận thanh toán ${formatVnd(payable)}`, testID: 'wallet-confirm-submit',
                disabled: busy || voucherPending, accessibilityHint: 'Gửi yêu cầu trừ ví đúng số tiền đã chốt',
                onPress: submitSheet }
            : state.confirmation && !sheet && sufficient
              ? { label: 'Xem lại và xác nhận', testID: 'wallet-open-sheet', disabled: frozen, onPress: openSheet }
              : covered
              ? { label: 'Kiểm tra lại hóa đơn', testID: 'wallet-guarantee-check', disabled: !canRefresh || busy, onPress: () => { void refresh('manual'); } }
              : { label: busy ? 'Đang xử lý…' : sufficient && unpaid ? `Thanh toán ${formatVnd(payable)}` : 'Kiểm tra số dư ví', testID: 'wallet-request',
                  disabled: frozen || !unpaid, onPress: request }
      }
    >
      <Section title="Thanh toán bằng ví">
        <View style={{ paddingVertical: 12, gap: 4, borderBottomWidth: 0.5, borderBottomColor: colors.border }}>
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Tổng tiền phải trả</Text>
          <Text style={{ color: colors.primaryStrong, fontSize: 26, lineHeight: 34, fontWeight: '700' }}>{voucher ? formatVnd(voucher.customerDueVnd) : invoice ? quoteMoneyText(invoice.guaranteeAppliedVnd ? invoice.amount : invoice.grandTotal) : 'Chưa có dữ liệu'}</Text>
          {voucher ? <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Đã giảm {formatVnd(voucher.discountVnd)} từ tổng gốc {formatVnd(voucher.originalGrossVnd)} bằng voucher.</Text> : null}
        </View>
        <GuaranteeInvoiceRows invoice={invoice} dueVnd={voucher?.customerDueVnd} />
        <DetailRow
          label="Số dư ví"
          value={balance !== null ? formatVnd(balance) : walletError ? 'Chưa tải được số dư' : 'Đang tải…'}
        />
        <DetailRow label="Mã hóa đơn" value={invoice ? `#${invoice.id.slice(0, 8).toUpperCase()}` : undefined} />
      </Section>
      {unknown ? (
        <ReadOnlyNotice>Có thao tác thanh toán chưa rõ kết quả. Bạn không thể gửi thêm yêu cầu; hãy kiểm tra kết quả từ máy chủ trước.</ReadOnlyNotice>
      ) : null}
      {voucherPending && unpaid ? <ReadOnlyNotice>{VOUCHER_UNCLEAR}</ReadOnlyNotice> : null}
      {!unpaid ? (
        <ReadOnlyNotice>Hóa đơn hiện không ở trạng thái chờ thanh toán.</ReadOnlyNotice>
      ) : covered ? (
        <ReadOnlyNotice>{GUARANTEE_COVERS_INVOICE}</ReadOnlyNotice>
      ) : walletError ? (
        <ReadOnlyNotice>Chưa tải được số dư ví. Kiểm tra kết nối mạng rồi làm mới để xem số dư trước khi thanh toán.</ReadOnlyNotice>
      ) : balance !== null && invoice && !sufficient ? (
        <ReadOnlyNotice>Số dư ví chưa đủ để trả hóa đơn này. Hãy nạp thêm ví ở mục Ví của bạn rồi quay lại; ứng dụng không tự trừ tiền sau khi nạp.</ReadOnlyNotice>
      ) : null}
      {sheetValid && sheet ? (
        <View style={{ backgroundColor: colors.tone.warning.bg, borderColor: colors.tone.warning.fg, borderWidth: 1, borderRadius: 12, padding: spacing.md }} testID="wallet-confirm-sheet">
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.tone.warning.text }}>Xác nhận thanh toán bằng ví</Text>
          <DetailRow label="Mã hóa đơn" value={`#${sheet.invoiceId.slice(0, 8).toUpperCase()}`} />
          <DetailRow label="Số tiền trừ ví" value={formatVnd(payable)} />
          <DetailRow label="Số dư ví lúc xác nhận" value={formatVnd(sheet.balance)} />
          <TouchableOpacity
            testID="wallet-confirm-cancel"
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
      {state.message && state.message !== GUARANTEE_COVERS_INVOICE && state.phase !== 'unknown' && !voucherPending ? <ReadOnlyNotice>{state.message}</ReadOnlyNotice> : null}
    </TaskScreenShell>
  );
}
