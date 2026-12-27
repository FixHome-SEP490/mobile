import React, { useEffect, useState } from 'react';
import { NOT_OPENABLE } from './notice-copy';
import * as Clipboard from 'expo-clipboard';
import { Ionicons } from '@expo/vector-icons';
import { paymentStatusLabel } from './payment-status-label';
import { Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { isHistoricalOrder, ordersApi } from '../../../api/orders.api';
import { warrantyClaimDisplayMeta } from '../../../screens/customer/customer-warranty';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { goToOrderList } from '../../../components/BackButton';
import { DetailRow, ReadOnlyNotice, TaskScreenShell } from './TaskScreenShell';
import GuaranteeCard, { GuaranteeInvoiceRows } from './GuaranteeCard';
import { quoteMoneyText } from './DecisionSummary';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';
import { HubSection, type HubLink } from './TechnicianOrderHub';
import { Camera, Headset, History, Info, Package, ReceiptText, ShieldCheck, Star, Wrench } from 'lucide-react-native';
import VisitTechnicianPanel from '../technician/VisitTechnicianPanel';
import { backFromFlow } from '../navigation/resume-order';

const DETAILS: HubLink[] = [
  { screen: 'OrderInformation', label: 'Thông tin đơn', Icon: Info },
  { screen: 'InvoiceDetail', label: 'Hóa đơn', Icon: ReceiptText },
  { screen: 'EvidenceGallery', label: 'Ảnh và bằng chứng', Icon: Camera },
  { screen: 'OrderProgressHistory', label: 'Tiến độ', Icon: History },
];
/** Only for an order that has installed parts: opens the list of them. */
const PARTS_RECORD: HubLink = { screen: 'InstalledParts', label: 'Hồ sơ linh kiện', Icon: Package };
const AFTER_CUSTOMER: HubLink[] = [
  { screen: 'CustomerReview', label: 'Đánh giá dịch vụ', Icon: Star },
  { screen: 'CustomerWarranty', label: 'Bảo hành', Icon: ShieldCheck },
  { screen: 'SupportCases', label: 'Yêu cầu hỗ trợ', Icon: Headset },
];
const AFTER_TECHNICIAN: HubLink[] = [
  { screen: 'TechnicianWarrantyInbox', label: 'Công việc bảo hành', Icon: Wrench },
  { screen: 'SupportCases', label: 'Yêu cầu hỗ trợ', Icon: Headset },
];

/**
 * C12/T16 — actual COMPLETED only. Links to server invoice/scope/gallery;
 * never writes COMPLETED locally. Customer review belongs to M7.
 */
export default function CompletedOrderScreen({ role }: { role: 'customer' | 'technician' }) {
  const { key, snapshot, refresh, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  useLoadUnloadedResources(snapshot, ['invoice', 'parts'], loadResource);
  const [warrantySub, setWarrantySub] = useState<string | undefined>();
  // Cash: the customer paid the technician in hand and the wallet only lost the platform fee; online: the net went to the wallet.
  // null while unknown (not read yet, or the read failed), so the line never claims either.
  const [paidInCash, setPaidInCash] = useState<{ orderId: string; cash: boolean } | null>(null);

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const current = !!key && !!order && snapshot?.access === 'current' && snapshot.key.userId === key.userId
    && snapshot.key.serviceOrderId === key.serviceOrderId && key.role === role && order.id === key.serviceOrderId
    && order.status === 'COMPLETED';
  const historical = snapshot?.access === 'historical';
  const refreshing = snapshot?.order.status === 'loading';
  const canRefresh = snapshot?.access === 'current' && !!key && !refreshing;
  const invoice = snapshot?.resources.invoice.status === 'ready' ? snapshot.resources.invoice.data : null;
  const installedParts = snapshot?.resources.parts.status === 'ready' ? snapshot.resources.parts.data.filter(p => p.status === 'installed') : [];
  const orderCode = order && typeof order.code === 'string' && order.code.trim().length > 0 ? order.code : null;
  const canCopyCode = role === 'customer' && !!orderCode;
  const serviceOrderId = order?.id;
  // From an order, warranty work opens this order's warranty overview; a claim opens from there.
  const openWarranty = () => navigation.navigate('TechnicianOrderWarranty', { serviceOrderId });
  const open = (screen: string) => screen === 'TechnicianWarrantyInbox' ? void openWarranty() : navigation.navigate(screen as never);
  // The customer sees at a glance that a warranty request needs an answer, without opening it.
  useEffect(() => {
    if (role !== 'customer' || !serviceOrderId) return;
    let live = true;
    ordersApi.getOrderWarrantyClaims(serviceOrderId).then(rows => {
      const open = rows.find(c => !['resolved', 'rejected'].includes(String(c.status).toLowerCase()));
      if (live) setWarrantySub(open ? (open.status === 'awaiting_customer' && !open.customerResponse ? 'Cần bạn phản hồi' : warrantyClaimDisplayMeta(open).label) : undefined);
    }).catch(() => { if (live) setWarrantySub(undefined); });
    return () => { live = false; };
  }, [role, serviceOrderId]);

  useEffect(() => {
    if (role !== 'technician' || !serviceOrderId) return;
    let live = true;
    ordersApi.getCashSettlement(serviceOrderId).then((row) => {
      const status = row && typeof row === 'object' ? String((row as { status?: unknown }).status ?? '').toLowerCase() : '';
      if (live) setPaidInCash({ orderId: serviceOrderId, cash: status === 'confirmed' });
    }).catch(() => { if (live) setPaidInCash(null); });
    return () => { live = false; };
  }, [role, serviceOrderId]);
  const cashKnown = paidInCash && paidInCash.orderId === serviceOrderId ? paidInCash.cash : null;
  const walletLine = cashKnown === true
    ? 'Khách đã trả tiền mặt trực tiếp cho bạn. Ví của bạn chỉ bị trừ phí nền tảng của đơn này.'
    : cashKnown === false
      ? 'Tiền bạn nhận (công và linh kiện, sau phí nền tảng) đã được ghi nhận vào ví của bạn.'
      : 'Đơn đã thanh toán xong. Xem các khoản tiền của đơn trong Ví.';

  const copyOrderCode = async () => {
    if (!canCopyCode || !orderCode) return;
    try {
      await Clipboard.setStringAsync(orderCode);
      setCopyMessage('Đã sao chép mã đơn.');
    } catch {
      setCopyMessage('Chưa sao chép được mã đơn. Vui lòng thử lại.');
    }
  };

  if (!current || !order) {
    return (
      <TaskScreenShell title="Đơn hoàn thành" onBack={() => backFromFlow(navigation)}>
        <ReadOnlyNotice>
          {historical
            ? 'Đơn lịch sử chỉ xem được thông tin cho phép; trạng thái hoàn thành do máy chủ xác nhận.'
            : NOT_OPENABLE}
        </ReadOnlyNotice>
      </TaskScreenShell>
    );
  }

  return (
    <TaskScreenShell
      title="Đơn hoàn thành"
      stage={4}
      onBack={() => backFromFlow(navigation)}
      secondary={{
        label: 'Làm mới dữ liệu',
        testID: 'task-refresh',
        disabled: !canRefresh,
        onPress: () => { if (canRefresh) void refresh('manual'); },
      }}
      primary={{
        label: role === 'customer' ? 'Về đơn của tôi' : 'Về danh sách công việc',
        testID: 'completed-back-home',
        onPress: goToOrderList,
      }}
    >
      <View style={{ backgroundColor: colors.surface, borderRadius: 14, paddingHorizontal: spacing.md }}>
        <View testID="completed-order-code-row" style={{ paddingVertical: 12, borderBottomWidth: 0.5, borderBottomColor: colors.border, gap: 5 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Mã đơn</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Text testID="completed-order-code" selectable style={{ flex: 1, color: colors.text, fontSize: 15, lineHeight: 22 }}>
              {orderCode ?? 'Chưa có mã đơn'}
            </Text>
            {canCopyCode ? (
              <TouchableOpacity
                testID="completed-copy-order-code"
                accessibilityRole="button"
                accessibilityLabel="Sao chép mã đơn"
                accessibilityHint="Sao chép mã đơn đầy đủ vào bộ nhớ tạm"
                accessibilityState={{ busy: false, disabled: false }}
                onPress={() => void copyOrderCode()}
                activeOpacity={0.75}
                style={{ minHeight: 44, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, borderRadius: 8, backgroundColor: colors.primarySoft }}
              >
                <Ionicons name="copy-outline" size={16} color={colors.primaryStrong} />
                <Text style={{ color: colors.primaryStrong, fontSize: 13, fontWeight: '600' }}>Sao chép</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          {copyMessage ? (
            <Text
              testID="completed-copy-feedback"
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              style={{ color: copyMessage.startsWith('Đã') ? colors.success : colors.error, fontSize: 13, lineHeight: 18 }}
            >
              {copyMessage}
            </Text>
          ) : null}
        </View>
        <DetailRow label="Dịch vụ" value={order.serviceName} />
        {order.completionRequestedAt ? (
          <DetailRow label="Thời điểm bàn giao" value={vnDateTimeString(order.completionRequestedAt)} />
        ) : null}
        {order.completionNote ? <DetailRow label="Ghi chú bàn giao" value={order.completionNote} /> : null}
        <DetailRow
          label="Tổng tiền"
          value={typeof order.grandTotal === 'number' ? formatVnd(order.grandTotal) : quoteMoneyText(order.grandTotal)}
        />
        {invoice?.voucherDiscount !== undefined && invoice.amountDue !== undefined ? <>
          <DetailRow label="Giảm voucher" value={`-${formatVnd(invoice.voucherDiscount)}`} />
          <DetailRow label="Thực trả" value={formatVnd(invoice.amountDue)} />
        </> : null}
        <GuaranteeInvoiceRows invoice={invoice} />
        <DetailRow label="Thanh toán" value={invoice ? paymentStatusLabel(invoice.paymentStatus) : 'Chưa có dữ liệu'} />
      </View>
      {role === 'customer' ? <GuaranteeCard value={order.guarantee} /> : null}
      {role === 'customer' ? null : <ReadOnlyNotice>{walletLine}</ReadOnlyNotice>}
      {role === 'technician' && <VisitTechnicianPanel section="devices" />}
      <HubSection title="Chi tiết đơn" items={installedParts.length > 0 ? [DETAILS[0], DETAILS[1], PARTS_RECORD, ...DETAILS.slice(2)] : DETAILS} onOpen={open} />
      <HubSection title={role === 'customer' ? 'Sau dịch vụ' : 'Bảo hành và hỗ trợ'} items={role === 'customer' ? AFTER_CUSTOMER.map(l => l.screen === 'CustomerWarranty' && warrantySub ? { ...l, sub: warrantySub } : l) : AFTER_TECHNICIAN} onOpen={open} />
    </TaskScreenShell>
  );
}
