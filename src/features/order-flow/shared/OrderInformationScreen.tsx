import React, { useCallback, useEffect, useState } from 'react';
import { NOT_OPENABLE, LOADING } from './notice-copy';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { useNavigation } from '@react-navigation/native';
import { delayNoticeState } from '../customer/delay-notice';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { isHistoricalOrder } from '../../../api/orders.api';
import { ReadOnlyNotice, Section, TaskScreenShell } from './TaskScreenShell';
import { HubSection, type HubLink } from './TechnicianOrderHub';
import { CalendarClock, Copy, FileText, Headset, Layers, MapPin, MessageCircle, Repeat, ShieldCheck, User, XCircle, type LucideIcon } from 'lucide-react-native';
import OrderCostHistory from './OrderCostHistory';
import { formatVnd } from '../../../utils/format';
import { vnDateTimeString } from '../../../utils/vn-time';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import PillText from '../../../components/PillText';
import RebookSheet from '../../../components/RebookSheet';
import { useRebookAction } from '../../../hooks/useRebookAction';
import StopReplaceSheet from '../../../components/StopReplaceSheet';
import { canRequestStopReplace } from '../../../screens/customer/stop-replace';
import { isOldFinanceReview } from '../../../api/order-work-stopped';
import { StoppedWorkFinanceNote } from '../customer/CustomerContinuationCard';
import AcceptedRescheduleSheet from '../../../components/AcceptedRescheduleSheet';
import { serviceOrderDisplayView, serviceOrderStatusView } from '../../../screens/technician/technician-status';
import { sessionLabel } from '../../../utils/booking-session';
import { findChatForBooking } from '../../../screens/technician/technician-chat-shortcut';
import { backFromFlow } from '../navigation/resume-order';
import BookingMediaViewer from '../../../components/technician/BookingMediaViewer';
import { AiSummaryCard } from '../../../components/technician/InvitationJobDetails';
import { bookingsApi, type AiBookingSummary } from '../../../api/bookings.api';
import TravelRouteSection from './TravelRouteSection';
import OrderSupportCard from '../aftercare/OrderSupportCard';
import GuaranteeCard from './GuaranteeCard';
import OrderCancellationCard from './OrderCancellationCard';
import TechnicianGuaranteeCard from '../technician/TechnicianGuaranteeCard';
import QuoteDeclinedCard from '../technician/QuoteDeclinedCard';
import ScopedSupportCasesCard from '../aftercare/ScopedSupportCasesCard';

const PRICING_LABELS: Record<string, string> = {
  FIXED_PRICE: 'Giá cố định',
  INSPECTION_REQUIRED: 'Báo giá sau khi kiểm tra',
};

function InfoRow({ Icon, label, value, last }: { Icon?: LucideIcon; label: string; value?: React.ReactNode; last?: boolean }) {
  return (
    <View style={[styles.infoRow, !last && styles.rowDivider]}>
      {Icon ? (
        <View style={styles.infoTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon size={16} strokeWidth={iconStroke} color={colors.primaryStrong} />
        </View>
      ) : null}
      <View style={styles.infoBody}>
        <Text style={styles.infoLabel}>{label}</Text>
        <Text selectable style={styles.infoValue}>{value || 'Chưa có thông tin'}</Text>
      </View>
    </View>
  );
}

function PriceRow({ label, value, Icon, tone, last }: { label: string; value: string; Icon?: LucideIcon; tone?: 'success'; last?: boolean }) {
  return (
    <View style={[styles.kvRow, !last && styles.rowDivider]}>
      <View style={styles.kvLabelRow}>
        {Icon ? <Icon size={15} strokeWidth={iconStroke} color={tone === 'success' ? colors.tone.success.fg : colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" /> : null}
        <Text style={styles.kvLabel}>{label}</Text>
      </View>
      <Text style={[styles.kvValue, tone === 'success' && { color: colors.tone.success.text }]}>{value}</Text>
    </View>
  );
}

export default function OrderInformationScreen() {
  const { key, snapshot, refresh } = useOrderSession();
  const navigation = useNavigation<any>();
  const canRefresh = snapshot?.access === 'current' && !!key;
  const refreshing = snapshot?.order.status === 'loading';
  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const history = snapshot?.access === 'historical' && snapshot.key.role === 'technician' && !!orderValue && isHistoricalOrder(orderValue);
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const [openingChat, setOpeningChat] = useState(false);
  const [rebookOpen, setRebookOpen] = useState(false);
  const [stopOpen, setStopOpen] = useState(false);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');
  // Like the web job page: the order carries no AI summary, the booking does.
  const [aiSummary, setAiSummary] = useState<AiBookingSummary | null>(null);
  const aiBookingId = snapshot?.key.role === 'technician' ? order?.bookingId : undefined;
  useEffect(() => {
    if (!aiBookingId) return;
    let cancelled = false;
    bookingsApi.getBooking(aiBookingId).then((b) => { if (!cancelled) setAiSummary(b.aiSummary ?? null); }).catch(() => {});
    return () => { cancelled = true; };
  }, [aiBookingId]);
  const canRebook = snapshot?.key.role === 'customer' && !!order?.bookingId && ['COMPLETED', 'CANCELLED'].includes(String(order.status).toUpperCase());
  const openRebookSheet = useCallback(() => setRebookOpen(true), []);
  const rebook = useRebookAction({ bookingId: canRebook ? order?.bookingId : null, orderId: order?.id, status: order?.status, openSheet: openRebookSheet });
  // Same rule as the web: the technician accepted but has not set out yet.
  // A device of a multi-device visit is moved, cancelled and paid with the whole visit, never on its own.
  const visitGroupId = snapshot?.key.role === 'customer' ? order?.visitGroupId ?? null : null;
  // The late notice's own card cancels without losing points; do not offer the cancellation that costs them.
  const lateUnanswered = snapshot?.key.role === 'customer' && !!order && delayNoticeState(order)?.kind === 'ask';
  const canReschedule = snapshot?.key.role === 'customer' && !!order?.bookingId && !visitGroupId && String(order.status).toUpperCase() === 'ACCEPTED';
  const openChat = async (bookingId: string) => {
    if (openingChat) return;
    setOpeningChat(true);
    try {
      const target = await findChatForBooking(bookingId);
      if (!target) { Alert.alert('Chưa có cuộc trò chuyện', 'Chưa có cuộc trò chuyện nào cho đơn này.'); return; }
      navigation.navigate('ChatThread', { conversationId: target.conversationId, counterpartName: target.counterpartName, serviceName: target.serviceName });
    } catch {
      Alert.alert('Không mở được', 'Không thể mở cuộc trò chuyện. Vui lòng thử lại.');
    } finally {
      setOpeningChat(false);
    }
  };
  const copyOrderCode = async (code: string) => {
    if (snapshot?.key.role !== 'customer' || !code.trim()) return;
    try {
      await Clipboard.setStringAsync(code);
      setCopyMessage('Đã sao chép mã đơn.');
    } catch {
      setCopyMessage('Không thể sao chép mã đơn.');
    }
  };
  const actions: HubLink[] = [
    ...(order?.bookingId ? [{ screen: 'chat', testID: 'order-chat-entry', label: openingChat ? 'Đang mở…' : 'Nhắn tin', Icon: MessageCircle, disabled: openingChat, onPress: () => void openChat(order.bookingId) }] : []),
    ...(canReschedule ? [{ screen: 'reschedule', testID: 'order-reschedule-entry', label: 'Đổi lịch hẹn', Icon: CalendarClock, onPress: () => setRescheduleOpen(true) }] : []),
    ...(snapshot?.key.role === 'customer' && order?.bookingId && canRequestStopReplace(order) ? [{ screen: 'stop-replace', testID: 'order-stop-replace-entry', label: 'Yêu cầu dừng sửa / đổi thợ', Icon: Headset, onPress: () => setStopOpen(true) }] : []),
    ...(canRebook ? [{ screen: 'rebook', testID: 'order-rebook-entry', label: rebook.label, Icon: Repeat, disabled: rebook.disabled, onPress: rebook.press }] : []),
    ...(visitGroupId ? [{ screen: 'CustomerVisit', testID: 'order-visit-entry', label: 'Xem lượt sửa nhiều thiết bị', Icon: Layers, onPress: () => navigation.navigate('CustomerVisit', { visitGroupId }) }] : []),
    ...(visitGroupId || lateUnanswered || ['COMPLETED', 'CANCELLED'].includes(String(order?.status).toUpperCase()) ? [] : [{ screen: 'OrderException', testID: 'order-cancel-entry', label: 'Hủy đơn hoặc kiểm tra điều kiện', Icon: XCircle }]),
  ];
  const historicalOrder = history && orderValue && isHistoricalOrder(orderValue) ? orderValue : null;
  const statusView = order ? serviceOrderDisplayView(order) : historicalOrder ? serviceOrderStatusView(historicalOrder.status) : null;
  const statusTone = statusView ? colors.tone[statusView.tone] : colors.tone.neutral;
  const isTech = snapshot?.key.role === 'technician';
  // The order-level days belong to a fixed-price job; a quoted job carries its warranty on each labour line of the quotation.
  const fixedWarranty = !!order?.laborWarrantyDays && String(order.pricingMode ?? '').toUpperCase() === 'FIXED_PRICE';
  const paymentLabel = ({ PAID: 'Đã thanh toán', UNPAID: 'Chưa thanh toán', REFUNDED: 'Đã hoàn tiền' } as Record<string, string>)[String(order?.paymentStatus ?? '').toUpperCase()];
  const grandTotalNum = order ? (typeof order.grandTotal === 'number' ? order.grandTotal : Number.isFinite(Number(order.grandTotal)) ? Number(order.grandTotal) : undefined) : undefined;
  return <TaskScreenShell title="Thông tin đơn" onBack={() => backFromFlow(navigation)}
    secondary={{ label: 'Làm mới dữ liệu', testID: 'readonly-detail-refresh', disabled: !canRefresh || refreshing,
      onPress: () => { if (canRefresh && !refreshing) void refresh('manual'); } }}>
    {!order && !historicalOrder && <ReadOnlyNotice>{snapshot?.access === 'revoked' ? NOT_OPENABLE : LOADING}</ReadOnlyNotice>}
    {historicalOrder && <Section title="Đơn lịch sử">
      <InfoRow label="Mã đơn" value={historicalOrder.code} />
      <InfoRow label="Trạng thái" value={serviceOrderStatusView(historicalOrder.status).label} />
      <InfoRow label="Tạo lúc" value={vnDateTimeString(historicalOrder.createdAt)} />
      <InfoRow label="Hoàn tất lúc" value={historicalOrder.completedAt ? vnDateTimeString(historicalOrder.completedAt) : 'Không có dữ liệu'} />
      <InfoRow label="Hủy lúc" value={historicalOrder.cancelledAt ? vnDateTimeString(historicalOrder.cancelledAt) : 'Không có dữ liệu'} />
      <InfoRow label="Mã đơn dịch vụ" value={historicalOrder.id} />
      <InfoRow label="Loại bản ghi" value="Đơn lịch sử rút gọn" last />
    </Section>}
    {String((order ?? historicalOrder)?.status).toUpperCase() === 'CANCELLED' ? <OrderCancellationCard value={(order ?? historicalOrder)!.cancellation} reader={isTech ? 'technician' : 'customer'} /> : null}
    {isTech && historicalOrder ? <TechnicianGuaranteeCard outcome={historicalOrder.guaranteeOutcome} /> : null}
    {historicalOrder ? <ScopedSupportCasesCard scope={{ serviceOrderId: historicalOrder.id }} eyebrow="HỖ TRỢ ĐƠN CŨ"
      emptyText="Bạn không có yêu cầu hỗ trợ nào trên đơn này." readOnlyNote="Chỉ xem. Bạn không còn phụ trách đơn này."
      testID="historical-support-card" /> : null}
    {order && !history && <>
      <View style={styles.heroCard}>
        <View style={styles.heroHead}>
          <View style={styles.heroTitleWrap}>
            <Text accessibilityRole="header" style={styles.heroTitle}>{order.serviceName || 'Đơn dịch vụ'}</Text>
            <View style={styles.codeRow}>
              <Text selectable style={styles.codeText}>{order.code}</Text>
              {snapshot?.key.role === 'customer' && order.code ? (
                <Pressable testID="order-code-copy" accessibilityRole="button" accessibilityLabel="Sao chép mã đơn" hitSlop={8} onPress={() => void copyOrderCode(order.code)}
                  style={({ pressed }) => [styles.copyBtn, pressed && styles.pressed]}>
                  <Copy size={13} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                  <Text style={styles.copyText}>Sao chép</Text>
                </Pressable>
              ) : null}
            </View>
            {copyMessage ? <Text accessibilityLiveRegion="polite" style={styles.copyNotice}>{copyMessage}</Text> : null}
          </View>
          {statusView ? (
            <View style={[styles.chip, { backgroundColor: statusTone.bg }]}>
              <PillText style={[styles.chipText, { color: statusTone.text }]}>{statusView.label}</PillText>
            </View>
          ) : null}
        </View>
        <View style={styles.heroRows}>
          <InfoRow Icon={CalendarClock} label="Lịch hẹn" value={order.bookingMode || order.slot ? sessionLabel({ bookingMode: order.bookingMode, slot: order.slot, start: order.scheduledAt }) : vnDateTimeString(order.scheduledAt)} />
          {isTech && String(order.status).toUpperCase() === 'ACCEPTED' && order.departAvailableAt ? <InfoRow Icon={CalendarClock} label="Được xuất phát từ" value={vnDateTimeString(order.departAvailableAt)} /> : null}
          <InfoRow Icon={MapPin} label="Địa chỉ" value={order.addressSummary} last />
        </View>
      </View>
      <Section title="Liên hệ">
        {snapshot?.key.role === 'customer'
          ? <InfoRow Icon={User} label="Kỹ thuật viên" value={order.technician ? [order.technician.fullName, order.technician.phoneNumber].filter(Boolean).join(' · ') : 'Chưa có kỹ thuật viên'} last={!order.customerNote} />
          : <InfoRow Icon={User} label="Khách hàng" value={[order.customerName, order.customerPhone].filter(Boolean).join(' · ') || 'Chưa có thông tin'} last={!order.customerNote} />}
        {order.customerNote ? <InfoRow Icon={FileText} label={isTech ? 'Ghi chú của khách' : 'Ghi chú của bạn'} value={order.customerNote} last /> : null}
      </Section>
      {snapshot?.key.role === 'customer' && isOldFinanceReview(order) ? <StoppedWorkFinanceNote /> : null}
      <TravelRouteSection order={order} role={isTech ? 'technician' : 'customer'} />
      <Section title="Giá và bảo hành">
        <View style={styles.priceList}>
          <PriceRow label="Hình thức giá" value={PRICING_LABELS[String(order.pricingMode ?? '').toUpperCase()] ?? 'Chưa xác định'} />
          {String(order.pricingMode ?? '').toUpperCase() === 'FIXED_PRICE' ? <>
            <PriceRow label="Giá đã chốt" value={formatVnd(order.fixedUnitPrice)} />
            <PriceRow label="Số lượng" value={String(order.quantity ?? 'Chưa có dữ liệu')} last={!fixedWarranty && !paymentLabel} />
            {snapshot?.key.role === 'customer' ? <Text style={styles.fixedHint}>Tiền công chưa gồm tiền công phát sinh ngoài phạm vi; linh kiện/vật tư (nếu có) thợ khai trong báo giá và tính vào tổng thanh toán. Phần phát sinh, nếu có, bạn duyệt trước khi thực hiện.</Text> : null}
          </> : null}
          {fixedWarranty ? <PriceRow Icon={ShieldCheck} tone="success" label="Bảo hành tiền công" value={`${order.laborWarrantyDays} ngày`} last={!paymentLabel} /> : null}
          {paymentLabel ? <PriceRow label="Thanh toán" value={paymentLabel} last /> : null}
        </View>
        <View style={styles.totalBox}>
          <Text style={styles.totalLabel}>{isTech ? 'Dự kiến thu' : 'Tổng tiền'}</Text>
          {/* An inspection order has no price until the quote: 0 ₫ would read as free. */}
          <Text style={styles.totalValue}>{String(order.pricingMode ?? '').toUpperCase() === 'INSPECTION_REQUIRED' && !(grandTotalNum && grandTotalNum > 0) ? 'Chưa có báo giá' : formatVnd(grandTotalNum)}</Text>
        </View>
      </Section>
      {order.bookingDescription?.trim() || order.bookingMedia?.length ? <Section title={isTech ? 'Khách mô tả' : 'Mô tả của bạn'}>
        {order.bookingDescription?.trim() ? <Text selectable testID="order-booking-description" style={styles.bodyText}>{order.bookingDescription.trim()}</Text> : null}
        {order.bookingMedia?.length ? <BookingMediaViewer bookingId={order.bookingId} media={order.bookingMedia} /> : null}
      </Section> : null}
      {aiSummary ? <AiSummaryCard ai={aiSummary} /> : null}
      {order.scopeDescription ? <Section title="Phạm vi ban đầu"><Text selectable style={styles.bodyText}>{order.scopeDescription}</Text></Section> : null}
    </>}
    {order && !history && !isTech ? <GuaranteeCard value={order.guarantee} /> : null}
    {isTech && (order ?? historicalOrder)?.quoteDeclined ? <QuoteDeclinedCard orderCode={(order ?? historicalOrder)!.code} declined={(order ?? historicalOrder)!.quoteDeclined!} onChanged={() => void refresh('manual')} /> : null}
    {order && !history ? <OrderCostHistory /> : null}
    {order && !history ? <OrderSupportCard rebook={canRebook ? rebook : null} /> : null}
    {order && !history ? <HubSection title="Thao tác" items={actions} onOpen={screen => navigation.navigate(screen as never)} /> : null}
    {canReschedule ? <AcceptedRescheduleSheet bookingId={order!.bookingId} current={{ bookingMode: order!.bookingMode, slot: order!.slot, start: order!.scheduledAt }} visible={rescheduleOpen} onClose={() => setRescheduleOpen(false)} onDone={() => void refresh('manual')} /> : null}
    {order && snapshot?.key.role === 'customer' ? <StopReplaceSheet orderId={order.id} visible={stopOpen} onClose={() => setStopOpen(false)} /> : null}
    {canRebook ? <RebookSheet bookingId={order!.bookingId} visible={rebookOpen} onClose={() => setRebookOpen(false)} /> : null}
  </TaskScreenShell>;
}

const styles = StyleSheet.create({
  heroCard: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, paddingHorizontal: spacing.md, paddingTop: spacing.md },
  heroHead: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, paddingBottom: 12 },
  heroTitleWrap: { flex: 1, minWidth: 0, gap: 4 },
  heroTitle: { color: colors.text, fontSize: 18, lineHeight: 26, fontWeight: '700' },
  codeRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  codeText: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  copyBtn: { minHeight: 28, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 8, backgroundColor: colors.primarySoft },
  copyText: { color: colors.primaryStrong, fontSize: 12, fontWeight: '600' },
  copyNotice: { color: colors.tone.success.text, fontSize: 12, lineHeight: 18 },
  pressed: { opacity: 0.75 },
  chip: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4, minHeight: 26, justifyContent: 'center' },
  chipText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  heroRows: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  infoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 12 },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  infoTile: { width: 32, height: 32, borderRadius: 8, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  infoBody: { flex: 1, minWidth: 0, gap: 2 },
  infoLabel: { color: colors.textSecondary, fontSize: 12, lineHeight: 17, fontWeight: '500' },
  infoValue: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '500' },
  priceList: {},
  kvRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 12 },
  kvLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  kvLabel: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  kvValue: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600', textAlign: 'right', flexShrink: 1, fontVariant: ['tabular-nums'] },
  fixedHint: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, paddingBottom: 10 },
  totalBox: { backgroundColor: colors.primarySoft, borderRadius: 12, paddingHorizontal: spacing.md, paddingVertical: 12, marginTop: 4, marginBottom: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  totalLabel: { color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  totalValue: { color: colors.primaryStrong, fontSize: 17, lineHeight: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  bodyText: { color: colors.text, fontSize: 15, lineHeight: 22, paddingVertical: 12 },
});

