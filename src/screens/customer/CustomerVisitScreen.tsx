import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Linking, Modal, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { CheckCircle2, Clock, MapPin, MessageCircle, Phone, User } from 'lucide-react-native';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import * as WebBrowser from 'expo-web-browser';
import BackButton, { HomeButton, goHome } from '../../components/BackButton';
import DelayNoticeCard from '../../features/order-flow/customer/DelayNoticeCard';
import { delayNoticeState } from '../../features/order-flow/customer/delay-notice';
import OrderStepBar from '../../features/order-flow/customer/OrderStepBar';
import { findChatForVisit } from '../technician/technician-chat-shortcut';
import BookingRescheduleSheet from '../../components/BookingRescheduleSheet';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import { confirmAction } from '../../utils/confirm-action';
import { customerWalletApi, wholeVnd } from '../../api/customer-wallet.api';
import { cancelPreviewLocks, cancelPreviewToken, fetchCancelPreview, isCancelPreviewStale } from '../../api/cancel-preview.api';
import { CANCEL_STALE_TEXT, cancelBlockedText, cancelPreviewLines } from '../../features/order-flow/shared/cancel-preview-text';
import { ordersApi, type ServiceOrderItem } from '../../api/orders.api';
import { visitGroupsApi, type Visit, type VisitCheckout, type VisitDeviceState } from '../../api/visit-groups.api';
import { useAppTheme, type ToneName } from '../../constants/theme';
import { serviceOrderDisplayView, type StatusView } from '../technician/technician-status';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import type { RootStackParamList } from '../../types';
import { sessionLabel, type BookingSchedule } from '../../utils/booking-session';
import { formatVnd } from '../../utils/format';
import { extractApiErrorMessage } from '../../utils/input-validation';
import { KEYBOARD_AVOIDING_BEHAVIOR } from '../../constants/keyboard';
import { failedBookingIds } from './failed-repair-rebook';
import { fundedCheckoutApi } from '../../api/funded-checkout.api';
import VoucherCheckoutSection from '../../features/order-flow/customer/VoucherCheckoutSection';
import CashIntentPanel from '../../features/order-flow/customer/CashIntentPanel';
import { useCashIntent } from '../../features/order-flow/customer/useCashIntent';
import { secondsLeft, type AppliedVoucher } from '../../features/order-flow/customer/voucher-checkout';
import { checkVoucherHold, forgetVoucherAttempt, useVoucherAttempt, voucherLocked } from '../../features/order-flow/customer/voucher-attempts';
import { errorCodeOf } from '../../features/order-flow/technician/command-errors';
import {
  canStartVisitPayment,
  needsQuoteDecision,
  resolveVisitCheckoutState,
  visitActions,
  visitStep,
  visitDue,
  visitGrandTotal,
  visitDeviceStatusText,
  visitDeviceStateLabel,
  visitInspectionFeeLine,
  visitPayMethods,
  inspectionCashOffered,
  INSPECTION_NO_CASH_TEXT,
  VISIT_GUARANTEE_COVERS_TEXT,
  visitBeforeAssignment,
  type VisitCheckoutStatus,
  type VisitPayMethod,
} from './customer-visit';
import InvitedTechnicians from './InvitedTechnicians';
import { VISIT_CANCEL_OTHER, VISIT_CANCEL_REASONS, VISIT_CANCEL_REASON_MAX, acceptedInvitationTechnician, resolveVisitCancelReason, type VisitCancelChoice } from './visit-cancel-reasons';
import GuaranteeCard from '../../features/order-flow/shared/GuaranteeCard';
import PillText from '../../components/PillText';

type VisitRoute = RouteProp<RootStackParamList, 'CustomerVisit'>;
/** Who to contact, taken from the device still being worked on (`bookingId`) when there is one. */
type VisitTechnician = { fullName: string; phoneNumber?: string; bookingId?: string };
/** What in the visit read decides who may be contacted: a change closes the contact until the orders are read again. */
const contactStateOf = (visit: Visit): string => JSON.stringify([visit.id, visit.status, visit.items.map(({ booking }) => [booking?.id, booking?.status,
  (booking?.invitations ?? []).filter((invitation) => invitation.status === 'ACCEPTED').map((invitation) => invitation.technicianId)])]);
type Message = { type: 'success' | 'error'; text: string };

const PAY_LABEL: Record<VisitPayMethod, string> = { wallet: 'Ví FixHome', vnpay: 'Thanh toán qua VNPay', cash: 'Tiền mặt' };
/** Same optional note and same default as the web visit page; 2000 is the server limit. */
const CASH_DISPUTE_DEFAULT = 'Số tiền mặt chưa đúng';
const CASH_DISPUTE_MAX = 2000;
const DEVICE_TONE: Record<VisitDeviceState, ToneName> = { succeeded: 'success', failed: 'danger', quote_declined: 'neutral', cancelled: 'neutral', open: 'repair', interrupted: 'neutral' };

/** Visits with a payment or cash answer being sent, held synchronously: two quick taps never start two (two VNPay links, two zero settlements). */
const runningVisits = new Set<string>();

export default function CustomerVisitScreen() {
  const { colors } = useAppTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { visitGroupId } = useRoute<VisitRoute>().params;
  const reduceMotion = useReduceMotion();
  const insets = useSafeAreaInsets();

  const [visit, setVisit] = useState<Visit | null>(null);
  const [checkout, setCheckout] = useState<VisitCheckout | null>(null);
  const [orderStatuses, setOrderStatuses] = useState<Record<string, string> | null>(null);
  const [orderViews, setOrderViews] = useState<Record<string, StatusView>>({});
  const [orderReadIncomplete, setOrderReadIncomplete] = useState(false);
  // The device the technician reported late; answering it answers for the whole visit.
  const [lateOrder, setLateOrder] = useState<ServiceOrderItem | null>(null);
  const [technician, setTechnician] = useState<VisitTechnician | null>(null);
  // The visit state the contact was read with; null after a failed read. The name may stay on screen, the contact may not.
  const [contactReadFor, setContactReadFor] = useState<string | null>(null);
  const [openingChat, setOpeningChat] = useState(false);
  const [quoteOrderBySequence, setQuoteOrderBySequence] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');
  // A checkout that could not be read is not an empty one: what needs it waits for a successful read.
  const [checkoutStatus, setCheckoutStatus] = useState<VisitCheckoutStatus>('loading');
  const [message, setMessage] = useState<Message | null>(null);
  // Night 27/12: the result banner sits at the top of the list; a cancel or payment that failed while the list was
  // scrolled down showed it out of view, so the tap looked like it did nothing. Every new message scrolls back to it.
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => { if (message) scrollRef.current?.scrollTo({ y: 0, animated: true }); }, [message]);
  const [busy, setBusy] = useState(false);
  // Bug 450 (BR-032): the customer says why the whole visit is cancelled; that reason is what is sent.
  const [cancelReasonOpen, setCancelReasonOpen] = useState(false);
  const [cancelChoice, setCancelChoice] = useState<VisitCancelChoice | null>(null);
  const [cancelOther, setCancelOther] = useState('');
  const [cancelReasonError, setCancelReasonError] = useState<string | null>(null);
  const cancelReasonRef = useRef('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [truncated, setTruncated] = useState<Record<string, boolean>>({});
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [schedule, setSchedule] = useState<BookingSchedule | null>(null);
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState<VisitPayMethod>('wallet');
  const [walletBalance, setWalletBalance] = useState<number | null>(null);
  // Set after the VNPay page was opened; only a fresh read of the visit can say whether it was paid.
  const [vnpayOpened, setVnpayOpened] = useState(false);
  // A voucher held for the whole visit; the amounts are the server's.
  const [voucher, setVoucher] = useState<AppliedVoucher | null>(null);
  const [cashNote, setCashNote] = useState('');
  const generation = useRef(0);
  // Cash first (web #184): the customer asks for cash, the server fixes the amount, the technician confirms receipt.
  const cashIntent = useCashIntent('VISIT_GROUP', visitGroupId);

  const load = useCallback(async (mode: 'first' | 'refresh' = 'refresh') => {
    const mine = ++generation.current;
    if (mode === 'refresh') setRefreshing(true);
    try {
      const nextVisit = await visitGroupsApi.get(visitGroupId);
      if (mine !== generation.current) return;
      setVisit(nextVisit);
      setLoadError('');
      let nextCheckout: VisitCheckout;
      try {
        nextCheckout = await visitGroupsApi.getCheckout(visitGroupId);
      } catch {
        // Keep what the last good read showed; its orders and amounts are locked until the next one.
        if (mine === generation.current) { setCheckoutStatus('error'); setContactReadFor(null); }
        return;
      }
      if (mine !== generation.current) return;
      setCheckout(nextCheckout); setCheckoutStatus('ready');
      // Each device order tells whether repair has started and whether a quotation waits for the customer.
      const orderIds = [...new Set(nextCheckout.devices.flatMap((d) => (d.serviceOrderId?.trim() ? [d.serviceOrderId.trim()] : [])))].slice(0, 5);
      if (orderIds.length === 0) {
        setOrderStatuses({}); setOrderViews({}); setQuoteOrderBySequence({}); setOrderReadIncomplete(false); setTechnician(null); setLateOrder(null);
        return;
      }
      const results = await Promise.allSettled(orderIds.map((id) => ordersApi.getOrder(id)));
      if (mine !== generation.current) return;
      const statuses: Record<string, string> = {};
      const views: Record<string, StatusView> = {};
      const quotes: Record<number, string> = {};
      let incomplete = false;
      let tech: VisitTechnician | null = null;
      results.forEach((result, index) => {
        const device = nextCheckout.devices.find((d) => d.serviceOrderId?.trim() === orderIds[index]);
        if (result.status !== 'fulfilled' || result.value?.id !== orderIds[index]) { incomplete = true; return; }
        statuses[orderIds[index]] = result.value.status;
        // A technician who withdrew leaves the order ACCEPTED with no assignee; do not call that "accepted".
        views[orderIds[index]] = result.value.status === 'ACCEPTED' && !result.value.technician
          ? { label: 'Chờ kỹ thuật viên', tone: 'warning', icon: 'Clock' }
          : serviceOrderDisplayView(result.value);
        // PO 30/12/2026: an ended device carries no phone; one still being worked on keeps the call open.
        if ((!tech || !tech.phoneNumber) && result.value.technician?.fullName && (!tech || result.value.technician.phoneNumber)) tech = { fullName: result.value.technician.fullName, phoneNumber: result.value.technician.phoneNumber, bookingId: device?.bookingId };
        if (device && needsQuoteDecision(result.value)) quotes[device.sequence] = orderIds[index];
      });
      const late = results.flatMap((r) => (r.status === 'fulfilled' && r.value && delayNoticeState(r.value) ? [r.value] : []));
      setLateOrder(late.find((o) => delayNoticeState(o)?.kind === 'ask') ?? late[0] ?? null);
      setOrderStatuses(statuses); setOrderViews(views); setQuoteOrderBySequence(quotes); setOrderReadIncomplete(incomplete); setTechnician(tech);
      setContactReadFor(contactStateOf(nextVisit));
    } catch (error) {
      if (mine === generation.current) { setContactReadFor(null); setLoadError(extractApiErrorMessage(error, 'Không tải được lượt sửa. Vui lòng thử lại.')); }
    } finally {
      if (mine === generation.current) { setLoading(false); setRefreshing(false); }
    }
  }, [visitGroupId]);

  const loadWallet = useCallback(async () => {
    try {
      const wallet = await customerWalletApi.getSummary({ page: 1, pageSize: 1 });
      setWalletBalance(wholeVnd(wallet.balance));
    } catch {
      setWalletBalance(null);
    }
  }, []);

  useFocusEffect(useCallback(() => { void load('first'); void loadWallet(); }, [load, loadWallet]));
  // A technician taking the visit, an outcome or a payment all show up here at once; poll only while the socket is down.
  useLiveRefresh(['order:updated', 'booking:updated', 'notification:new', 'realtime:resync'], () => { void load(); }, undefined, { pollMs: 20_000 });

  const actions = visit ? visitActions({ visit, checkout, checkoutStatus, orderStatuses, orderReadIncomplete }) : null;
  // While a late notice waits for an answer, its card holds the cancellation that costs no points.
  const canCancelVisit = !!actions?.canCancel && !(lateOrder && delayNoticeState(lateOrder)?.kind === 'ask');
  const lead = visit?.items.find((item) => item.booking?.id === visit.leadBookingId)?.booking ?? null;
  // Bug 450: after a cancel the orders no longer name the technician; the accepted invitation still does.
  const shownTechnician = technician ?? (visit?.status === 'cancelled' ? acceptedInvitationTechnician(lead?.invitations) : null);
  // Whom the customer may call or message now: only what the latest read of the visit and its orders allowed.
  const contact = visit && contactReadFor === contactStateOf(visit) ? technician : null;
  const devices = visit?.items ?? [];
  const resolved = checkout ? checkout.devices.filter((d) => d.state !== 'open').length : 0;
  // With a held voucher the visit is paid at the server-calculated due; a cash declaration made against it keeps the hold past the 15 minutes.
  const held = voucher && voucher.scopeId === visitGroupId && !checkout?.paid && (!!checkout?.pendingCash || secondsLeft(voucher) > 0) ? voucher : null;
  // A voucher request without a clear answer locks every way to pay this visit, 0 ₫ included; the voucher section settles it.
  const voucherCheck = useVoucherAttempt(visitGroupId, held);
  const voucherPending = voucherCheck.locked && !checkout?.paid;
  const payable = held ? held.customerDueVnd : checkout ? visitDue(checkout) : 0;
  const inspectionDue = checkout?.inspectionFee?.status === 'due';
  const cashFirstOffer = cashIntent.cashFirst && !cashIntent.active && !inspectionDue;
  const methods = visitPayMethods(payable, !inspectionDue || inspectionCashOffered(cashIntent.capability?.cashFirstEnabled ?? null));
  const method = methods.includes(payMethod) ? payMethod : 'wallet';
  const baseState = resolveVisitCheckoutState(checkout ? { ...checkout, total: visitDue(checkout) } : checkout, method, walletBalance);
  const checkoutFailed = checkoutStatus === 'error';
  // The checkout of a visit someone already works on could not be read: nothing that depends on it may start.
  const checkoutBlocked = checkoutFailed && !!visit && visit.status !== 'cancelled' && !visitBeforeAssignment(visit, checkout);
  const payState = checkoutFailed && !checkout?.paid ? 'waiting' : held && checkout && ['ready', 'vnpay', 'wallet_short'].includes(baseState)
    ? (payable <= 0 ? 'ready' : resolveVisitCheckoutState({ ...checkout, total: payable }, method, walletBalance))
    : baseState;
  const noTechnicianText = checkoutBlocked ? 'Chưa tải được thông tin kỹ thuật viên' : 'Chưa có kỹ thuật viên';
  const fullyFunded = !!held && payable === 0;
  const scope = { kind: 'VISIT_GROUP' as const, id: visitGroupId };
  const priorityQuote = devices.map((item) => ({ item, orderId: quoteOrderBySequence[item.sequence] })).find((entry) => entry.orderId);

  const failedIds = failedBookingIds(devices, checkout?.devices.filter((d) => !d.rebooked));
  // Stopped on site: the customer books them again, each alone or all together (the stop notification promises this).
  const stoppedIds = failedBookingIds(devices, checkout?.devices.filter((d) => !d.rebooked), 'interrupted');
  const deviceOf = (bookingId: string | undefined) => checkout?.devices.find((d) => d.bookingId === bookingId) ?? null;
  const orderViewOf = (device: { serviceOrderId?: string | null } | null) => (device?.serviceOrderId?.trim() ? orderViews[device.serviceOrderId.trim()] : undefined);
  const statusOf = (item: Visit['items'][number]) => {
    const device = deviceOf(item.booking?.id);
    return visitDeviceStatusText({
      visit: visit!, deviceState: device?.state, hasOrder: !!device?.serviceOrderId,
      quoteWaiting: !!quoteOrderBySequence[item.sequence], leadStatus: lead?.status,
      orderLabel: orderViewOf(device)?.label,
      charge: device?.charge, inspectionFee: checkout?.inspectionFee,
    });
  };

  // One write at a time. A failed or unclear write is followed by a fresh read, so the screen shows what the server holds.
  const run = async (action: () => Promise<string | void>, failure: string) => {
    if (busy || runningVisits.has(visitGroupId)) return;
    runningVisits.add(visitGroupId);
    setBusy(true); setMessage(null);
    try {
      const done = await action();
      if (done) setMessage({ type: 'success', text: done });
    } catch (error) {
      setMessage({ type: 'error', text: extractApiErrorMessage(error, failure) });
      // The server holds a voucher this screen does not show: pick it up instead of asking for the full amount again.
      if (errorCodeOf(error) === 'VOUCHER_HOLD_ACTIVE') {
        const found = await checkVoucherHold(visitGroupId);
        if (found.kind === 'held') setVoucher(found.voucher);
      }
    } finally {
      runningVisits.delete(visitGroupId);
      setBusy(false);
      void load(); void loadWallet();
    }
  };

  const openReschedule = () => { setSchedule(null); setRescheduleError(null); setRescheduleOpen(true); };
  const saveReschedule = async () => {
    if (schedule?.mode !== 'scheduled' || busy) return;
    setBusy(true); setRescheduleError(null);
    try {
      await visitGroupsApi.reschedule(visitGroupId, { date: schedule.date, slot: schedule.slot });
      setRescheduleOpen(false);
      setMessage({ type: 'success', text: 'Đã đổi lịch hẹn cho cả lượt sửa.' });
      void load();
    } catch (error) {
      setRescheduleError(extractApiErrorMessage(error, 'Chưa đổi được lịch. Vui lòng chọn buổi khác.'));
    } finally {
      setBusy(false);
    }
  };

  // L02: the server says what cancelling costs before the person confirms (at most 3 s; without an answer the confirmation
  // opens as it did before previews). What was shown is what is confirmed: its token goes with the cancel, and when that has
  // changed (409) nothing was cancelled, so the preview is read again and the person is asked again.
  const [previewing, setPreviewing] = useState(false);
  const visitKey = JSON.stringify([visit?.status, visit?.items.map((i) => i.booking?.status), orderStatuses]);
  const [cancelBlocked, setCancelBlocked] = useState<{ key: string; text: string } | null>(null);
  const blockedNow = cancelBlocked?.key === visitKey ? cancelBlocked.text : null; // asked again once the visit has changed
  const confirmCancel = async (staleToken?: string) => {
    if (previewing) return;
    setPreviewing(true);
    const preview = await fetchCancelPreview('visit', visitGroupId);
    setPreviewing(false);
    if (staleToken && !preview) { setMessage({ type: 'error', text: CANCEL_STALE_TEXT.reload_failed }); return; }
    if (cancelPreviewLocks(preview, !!staleToken)) { setCancelBlocked({ key: visitKey, text: cancelBlockedText(preview) }); return; }
    const token = cancelPreviewToken(preview);
    const lines = cancelPreviewLines(preview, 'customer');
    const notice = staleToken ? `${CANCEL_STALE_TEXT[staleToken === token ? 'unchanged' : 'changed']}\n\n` : '';
    confirmAction({
      title: 'Hủy cả lượt sửa?',
      message: `${notice}Tất cả ${devices.length} thiết bị trong lượt này sẽ bị hủy cùng lúc. ${lines.length ? `\n\n${lines.join('\n')}` : 'Nếu thợ đã nhận lịch, điểm uy tín của bạn có thể bị trừ.'}`,
      cancelLabel: 'Giữ lại lượt sửa',
      confirmLabel: 'Hủy lượt sửa',
      destructive: true,
      onConfirm: () => void cancelVisit(token),
    });
  };
  const cancelVisit = async (token?: string) => {
    let stale = false;
    await run(async () => {
      try {
        const reason = cancelReasonRef.current;
        await (token ? visitGroupsApi.cancel(visitGroupId, reason, token) : visitGroupsApi.cancel(visitGroupId, reason));
      } catch (error) {
        if (!token || !isCancelPreviewStale(error)) throw error;
        stale = true;
        return;
      }
      return 'Đã hủy lượt sửa.';
    }, 'Chưa hủy được lượt sửa.');
    if (stale) await confirmCancel(token);
  };

  const openCancelReasons = () => {
    setCancelChoice(null); setCancelOther(''); setCancelReasonError(null); setCancelReasonOpen(true);
  };
  const continueCancel = () => {
    const result = resolveVisitCancelReason(cancelChoice, cancelOther);
    if ('error' in result) { setCancelReasonError(result.error); return; }
    cancelReasonRef.current = result.reason;
    setCancelReasonOpen(false);
    void confirmCancel();
  };

  /** The voucher was spent with the payment the server just confirmed. */
  const voucherSpent = () => { forgetVoucherAttempt(visitGroupId); setVoucher(null); };
  const pay = () => {
    if (!checkout || !canStartVisitPayment(payState) || cashIntent.busy || voucherLocked(visitGroupId, held)) return;
    if (held && fullyFunded) {
      void run(async () => {
        await fundedCheckoutApi.zero(scope, held.reservationId);
        voucherSpent();
        return 'Voucher đã trả đủ cho cả lượt, bạn không phải trả thêm.';
      }, 'Chưa xác nhận được thanh toán 0 ₫. Voucher vẫn được giữ đến khi hết hạn; chưa ghi nhận thanh toán.');
    } else if (method === 'wallet') {
      if (payState === 'wallet_short' || walletBalance === null || walletBalance < payable) return;
      // Bug 450: one tap used to debit the wallet at once; ask first, as a single-device payment does.
      confirmAction({
        title: 'Xác nhận thanh toán bằng ví',
        message: `Trừ ${formatVnd(payable)} từ ví FixHome cho cả lượt ${devices.length} thiết bị. Số dư sau thanh toán: ${formatVnd(walletBalance - payable)}.`,
        cancelLabel: 'Để sau',
        confirmLabel: 'Thanh toán',
        onConfirm: () => void run(async () => {
          const result = held ? await fundedCheckoutApi.wallet(scope, held.reservationId) : await visitGroupsApi.payWithWallet(visitGroupId);
          if (held) voucherSpent();
          return `Đã thanh toán ${formatVnd(result.amount)} bằng ví cho cả lượt.`;
        }, 'Chưa thanh toán được bằng ví.'),
      });
    } else if (method === 'vnpay') {
      void run(async () => {
        const url = held ? await fundedCheckoutApi.vnpay(scope, held.reservationId) : await visitGroupsApi.createVnpayUrl(visitGroupId);
        setVnpayOpened(true);
        await WebBrowser.openAuthSessionAsync(url, 'fixhome://');
        // Coming back from VNPay is not a payment: the read after this step decides.
        return 'Đang chờ VNPay xác nhận. Nếu chưa thấy "Đã thanh toán", chạm "Kiểm tra thanh toán".';
      }, 'Chưa mở được trang thanh toán VNPay. Vui lòng thử lại.');
    } else if (method === 'cash' && cashFirstOffer) {
      void cashIntent.create(held?.reservationId);
    }
  };

  const answerCash = (agreed: boolean) => { if (!voucherLocked(visitGroupId, held)) void run(async () => {
    const disputeReason = cashNote.trim() || CASH_DISPUTE_DEFAULT;
    if (held) {
      await fundedCheckoutApi.confirmCash(scope, held.reservationId, agreed ? { agreed: true } : { agreed: false, disputeReason });
      if (agreed) voucherSpent();
    } else {
      await visitGroupsApi.confirmCash(visitGroupId, agreed, agreed ? undefined : disputeReason);
    }
    setCashNote('');
    return agreed ? 'Đã xác nhận trả tiền mặt cho cả lượt.' : 'Đã báo FixHome kiểm tra lại số tiền mặt.';
  }, agreed ? 'Chưa xác nhận được.' : 'Chưa gửi được yêu cầu kiểm tra tiền mặt. Vui lòng thử lại.'); };

  const tone = (name: ToneName) => colors.tone[name];

  const openChat = async () => {
    if (openingChat || !lead) return;
    setOpeningChat(true);
    try {
      // The same device the call button uses first, then the lead, then the others.
      const target = await findChatForVisit([...new Set([...(contact?.phoneNumber && contact.bookingId ? [contact.bookingId] : []), lead.id,
        ...devices.flatMap((item) => (item.booking ? [item.booking.id] : []))])]);
      if (!target) { Alert.alert('Chưa có cuộc trò chuyện', 'Chưa có cuộc trò chuyện nào cho lượt sửa này.'); return; }
      navigation.navigate('ChatThread', { conversationId: target.conversationId, counterpartName: target.counterpartName, serviceName: target.serviceName });
    } catch {
      Alert.alert('Không mở được', 'Không thể mở cuộc trò chuyện. Vui lòng thử lại.');
    } finally {
      setOpeningChat(false);
    }
  };

  // The one thing to do now stays at the bottom, so it is never found by scrolling past every device.
  const canPay = (payState === 'ready' || payState === 'vnpay' || payState === 'wallet_short') && !cashIntent.active && (fullyFunded || method !== 'cash' || cashFirstOffer);
  const footerPrimary = !visit || visit.status === 'cancelled' ? undefined
    : priorityQuote ? {
      label: 'Xem và duyệt báo giá', testID: 'visit-quote-shortcut',
      onPress: () => navigation.navigate('CustomerOrderDetail', { serviceOrderId: priorityQuote.orderId }),
    }
      : actions?.canChooseTechnician && lead ? {
        label: lead.status === 'CLOSED' ? 'Chọn kỹ thuật viên khác cho cả lượt' : `Chọn 1 kỹ thuật viên sửa cả ${visit.items.length} thiết bị`,
        testID: 'visit-choose-technician',
        onPress: () => navigation.navigate('CustomerMatching', { bookingId: lead.id, visitGroupId }),
      }
        : checkout && canPay ? {
          label: busy ? 'Đang xử lý…' : voucherPending ? 'Chờ kiểm tra voucher' : fullyFunded ? 'Xác nhận thanh toán 0 ₫' : method === 'cash' ? 'Yêu cầu trả tiền mặt' : method === 'vnpay' ? 'Thanh toán qua VNPay' : `Thanh toán ${formatVnd(payable)}`,
          testID: 'visit-pay-submit', disabled: busy || cashIntent.busy || voucherPending || payState === 'wallet_short', onPress: pay,
        }
          : checkout && (payState === 'paid' || payState === 'zero_due') ? { label: 'Về trang chủ', testID: 'visit-go-home', onPress: goHome }
            : undefined;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" />
      <View style={styles.header}>
        <BackButton />
        <Text accessibilityRole="header" style={styles.headerTitle}>Lượt sửa nhiều thiết bị</Text>
        <HomeButton />
      </View>

      {loading ? (
        <View style={styles.body}><CustomerSkeleton variant="booking" rows={3} /></View>
      ) : !visit ? (
        <View style={styles.center}>
          <Text style={styles.errorText} accessibilityRole="alert">{loadError || 'Không tải được lượt sửa. Vui lòng thử lại.'}</Text>
          <TouchableOpacity style={styles.primaryBtn} onPress={() => { setLoading(true); void load('first'); }} accessibilityRole="button">
            <Text style={styles.primaryText}>Thử lại</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <KeyboardAvoidingView style={styles.flex} behavior={KEYBOARD_AVOIDING_BEHAVIOR}>
        <ScrollView ref={scrollRef} style={styles.flex} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load()} />}>
          {!!loadError && <Text style={styles.errorText} accessibilityRole="alert">{loadError}</Text>}
          {message && (
            <View style={[styles.banner, { backgroundColor: tone(message.type === 'success' ? 'success' : 'danger').bg }]} accessibilityRole="alert" testID="visit-message">
              <Text style={{ color: tone(message.type === 'success' ? 'success' : 'danger').text, fontSize: 14, lineHeight: 20 }}>{message.text}</Text>
            </View>
          )}

          {visit.status !== 'cancelled' && <OrderStepBar step={visitStep({ payState, orderStatuses })} />}
          {visit.status !== 'cancelled' && !!lateOrder && <DelayNoticeCard order={{ ...lateOrder, visitGroupId }} onAnswered={() => load()} />}
          <View style={styles.card} testID="visit-summary">
            <View style={styles.row}>
              <View style={styles.flex}>
                <Text style={styles.cardTitle}>Lượt sửa · {devices.length} thiết bị</Text>
                <View style={styles.iconLine} accessible accessibilityLabel={shownTechnician ? `Kỹ thuật viên: ${shownTechnician.fullName}` : noTechnicianText}>
                  <User size={16} color={colors.textSecondary} strokeWidth={1.75} style={styles.lineIcon} />
                  <Text style={[styles.hint, styles.flex]} numberOfLines={1}>{shownTechnician ? shownTechnician.fullName : noTechnicianText}</Text>
                </View>
              </View>
              {!!contact?.phoneNumber && (
                <TouchableOpacity style={styles.iconBtn} accessibilityRole="button" accessibilityLabel="Gọi kỹ thuật viên" testID="visit-call"
                  onPress={() => void Linking.openURL(`tel:${contact.phoneNumber}`)}>
                  <Phone size={20} color={colors.primaryStrong} strokeWidth={1.75} />
                </TouchableOpacity>
              )}
              {!!contact && !!lead && (
                <TouchableOpacity style={[styles.iconBtn, openingChat && styles.disabled]} accessibilityRole="button" accessibilityLabel="Nhắn tin cho kỹ thuật viên"
                  accessibilityState={{ disabled: openingChat }} disabled={openingChat} testID="visit-chat" onPress={() => void openChat()}>
                  <MessageCircle size={20} color={colors.primaryStrong} strokeWidth={1.75} />
                </TouchableOpacity>
              )}
            </View>
            <View style={styles.iconLine}>
              <Clock size={16} color={colors.textSecondary} strokeWidth={1.75} style={styles.lineIcon} />
              <Text style={[styles.value, styles.flex]} testID="visit-schedule">
                {sessionLabel({ bookingMode: visit.bookingMode, slot: visit.slot, start: visit.preferredStartAt })}
              </Text>
            </View>
            {!!lead?.addressSummary && (
              <View style={styles.iconLine}>
                <MapPin size={16} color={colors.textSecondary} strokeWidth={1.75} style={styles.lineIcon} />
                <Text style={[styles.hint, styles.flex]} numberOfLines={2}>{lead.addressSummary}</Text>
              </View>
            )}
            {visit.status === 'cancelled'
              ? <Text style={styles.hint}>Lượt sửa đã hủy.</Text>
              : checkout && (
                <View style={styles.iconLine}>
                  <CheckCircle2 size={16} color={colors.textSecondary} strokeWidth={1.75} style={styles.lineIcon} />
                  <Text style={[styles.hint, styles.flex]}>Kết quả {resolved}/{checkout.devices.length} máy</Text>
                </View>
              )}
          </View>

          {visit.status !== 'cancelled' && !technician && !!lead && !lead.serviceOrderId && <InvitedTechnicians invitations={lead.invitations} />}

          <Text style={styles.section}>Thiết bị trong lượt ({devices.length})</Text>
          {devices.map((item) => {
            const device = deviceOf(item.booking?.id);
            const t = tone(device?.state && device.state !== 'open' ? DEVICE_TONE[device.state] : (!quoteOrderBySequence[item.sequence] && orderViewOf(device)?.tone) || DEVICE_TONE.open);
            const description = item.booking?.description?.trim();
            const open = expanded[item.id] === true;
            return (
              <View key={item.id} style={styles.card} testID={`visit-device-${item.sequence}`}>
                <View style={styles.row}>
                  <Text style={styles.cardTitle} numberOfLines={2}>Máy {item.sequence}: {item.booking?.serviceName || device?.serviceName || item.deviceLabel || 'Thiết bị'}</Text>
                  <View style={[styles.chip, { backgroundColor: t.bg }]}>
                    <PillText style={[styles.chipText, { color: t.text }]}>{statusOf(item)}</PillText>
                  </View>
                </View>
                {!!description && (
                  <TouchableOpacity style={styles.toggle} onPress={() => setExpanded((cur) => ({ ...cur, [item.id]: !open }))} accessibilityRole="button" accessibilityState={{ expanded: open }}>
                    <Text
                      style={styles.hint}
                      numberOfLines={open ? undefined : 2}
                      onTextLayout={(e) => { if (e.nativeEvent.lines.length > 2 && !truncated[item.id]) setTruncated((cur) => ({ ...cur, [item.id]: true })); }}
                    >{description}</Text>
                    {truncated[item.id] && <Text style={[styles.link, { color: colors.primaryStrong }]}>{open ? 'Thu gọn' : 'Xem mô tả'}</Text>}
                  </TouchableOpacity>
                )}
                {device?.state === 'failed' && !device.rebooked && !!item.booking?.id && (
                  <TouchableOpacity
                    style={styles.primaryBtn}
                    onPress={() => navigation.navigate('CustomerFailedRepairRebook', { sourceBookingIds: [item.booking!.id] })}
                    accessibilityRole="button"
                    testID={`visit-rebook-${item.sequence}`}
                  >
                    <Text style={styles.primaryText}>Đặt lại máy này</Text>
                  </TouchableOpacity>
                )}
                {device?.state === 'interrupted' && !device.rebooked && !!item.booking?.id && (
                  <TouchableOpacity
                    style={styles.primaryBtn}
                    onPress={() => navigation.navigate('CustomerInterruptionRebook', { bookingId: item.booking!.id, sourceBookingIds: [item.booking!.id] })}
                    accessibilityRole="button"
                    testID={`visit-rebook-stopped-${item.sequence}`}
                  >
                    <Text style={styles.primaryText}>Đặt lịch mới cho máy này</Text>
                  </TouchableOpacity>
                )}
                {!!device?.rebookedTo && (
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => (device.rebookedTo!.visitGroupId
                      ? navigation.push('CustomerVisit', { visitGroupId: device.rebookedTo!.visitGroupId })
                      : navigation.navigate('CustomerMatching', { bookingId: device.rebookedTo!.bookingId }))}
                    accessibilityRole="button"
                    testID={`visit-rebooked-${item.sequence}`}
                  >
                    <Text style={styles.secondaryText}>Đã đặt lịch mới · Xem</Text>
                  </TouchableOpacity>
                )}
                {!!device?.serviceOrderId && !!quoteOrderBySequence[item.sequence] && (
                  <TouchableOpacity
                    style={styles.primaryBtn}
                    onPress={() => navigation.navigate('CustomerOrderDetail', { serviceOrderId: device.serviceOrderId! })}
                    accessibilityRole="button"
                    accessibilityLabel={`Xem và duyệt báo giá máy ${item.sequence}`}
                    testID={`visit-quote-${item.sequence}`}
                  >
                    <Text style={styles.primaryText}>Xem và duyệt báo giá</Text>
                  </TouchableOpacity>
                )}
                {!!device?.serviceOrderId && !quoteOrderBySequence[item.sequence] && (
                  <TouchableOpacity
                    style={styles.secondaryBtn}
                    onPress={() => navigation.navigate('CustomerOrderDetail', { serviceOrderId: device.serviceOrderId! })}
                    accessibilityRole="button"
                    accessibilityLabel={`Xem đơn của máy ${item.sequence}`}
                  >
                    <Text style={styles.secondaryText}>Xem đơn sửa chữa</Text>
                  </TouchableOpacity>
                )}
              </View>
            );
          })}

          {failedIds.length > 1 && (
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => navigation.navigate('CustomerFailedRepairRebook', { sourceBookingIds: failedIds })}
              accessibilityRole="button"
              testID="visit-rebook-all"
            >
              <Text style={styles.primaryText}>Đặt lại {failedIds.length} máy không sửa được</Text>
            </TouchableOpacity>
          )}

          {stoppedIds.length > 1 && (
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => navigation.navigate('CustomerInterruptionRebook', { bookingId: stoppedIds[0], sourceBookingIds: stoppedIds })}
              accessibilityRole="button"
              testID="visit-rebook-stopped-all"
            >
              <Text style={styles.primaryText}>Đặt lịch mới cho {stoppedIds.length} máy đã dừng</Text>
            </TouchableOpacity>
          )}

          <GuaranteeCard value={visit.guarantee} />

          {checkoutFailed && (
            <View style={styles.card} testID="visit-checkout-error">
              <Text style={styles.errorText} accessibilityRole="alert">Chưa tải được thông tin thanh toán của lượt sửa.</Text>
              {checkoutBlocked && <Text style={styles.hint}>Bạn chưa thể thanh toán, đổi lịch hoặc hủy lượt cho đến khi tải lại được.</Text>}
              <TouchableOpacity style={styles.secondaryBtn} disabled={refreshing} onPress={() => void load()} accessibilityRole="button" accessibilityState={{ disabled: refreshing }} testID="visit-checkout-retry">
                <Text style={styles.secondaryText}>{refreshing ? 'Đang tải…' : 'Thử lại'}</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* A visit whose every device was refused may be cancelled yet still owe its one inspection fee. */}
          {checkout && (visit.status !== 'cancelled' || checkout.inspectionFee?.status === 'due' || checkout.inspectionFee?.status === 'paid') && (
            <View style={styles.card} testID="visit-payment">
              <Text style={styles.cardTitle}>Thanh toán cả lượt</Text>
              <View style={{ gap: 4 }}>
                {checkout.devices.map((d) => (
                  <View key={d.bookingId} style={styles.row}>
                    <Text style={styles.hint}>Máy {d.sequence}</Text>
                    <Text style={styles.value}>{d.state === 'open' ? 'Chờ kết quả' : d.charge === 'inspection' ? visitDeviceStateLabel(d.state, d.charge, checkout.inspectionFee) : formatVnd(d.amount)}</Text>
                  </View>
                ))}
                {!!visitInspectionFeeLine(checkout.inspectionFee) && (
                  <Text style={styles.value} testID="visit-inspection-fee">{visitInspectionFeeLine(checkout.inspectionFee)}</Text>
                )}
                <View style={styles.row}>
                  <Text style={styles.cardTitle}>{held ? 'Tổng gốc' : 'Tổng cộng'}</Text>
                  <Text style={styles.cardTitle} testID="visit-total">{payState === 'waiting' ? '—' : formatVnd(visitGrandTotal(checkout))}</Text>
                </View>
                {checkout.guaranteeAppliedVnd ? (
                  <View testID="visit-guarantee-applied">
                    <View style={styles.row}><Text style={styles.hint}>Đã trừ khoản đảm bảo</Text><Text style={styles.value}>{`- ${formatVnd(checkout.guaranteeAppliedVnd)}`}</Text></View>
                    {!checkout.paid && !held ? <View style={styles.row}><Text style={styles.cardTitle}>Còn phải trả</Text><Text style={styles.cardTitle}>{formatVnd(visitDue(checkout))}</Text></View> : null}
                  </View>
                ) : null}
                {held ? (
                  <>
                    <View style={styles.row}><Text style={styles.hint}>Voucher giảm</Text><Text style={styles.value}>{`- ${formatVnd(held.discountVnd)}`}</Text></View>
                    <View style={styles.row}><Text style={styles.cardTitle}>Bạn trả</Text><Text style={styles.cardTitle} testID="visit-due">{formatVnd(held.customerDueVnd)}</Text></View>
                  </>
                ) : null}
              </View>

              {payState === 'waiting' && !checkoutFailed && <Text style={styles.hint}>Chờ kết quả các thiết bị. Bạn chỉ trả tiền một lần, sau khi mọi thiết bị đã có kết quả, và chỉ trả cho máy đã sửa xong.</Text>}
              {payState === 'paid' && <Text style={[styles.value, { color: tone('success').text }]}>Đã thanh toán</Text>}
              {payState === 'zero_due' && <Text style={styles.hint}>{checkout.total > 0 ? VISIT_GUARANTEE_COVERS_TEXT : 'Không phát sinh khoản cần thanh toán.'}</Text>}
              {cashIntent.cashFirst && payState !== 'paid' ? <CashIntentPanel intent={cashIntent.intent} busy={cashIntent.busy} onCancel={() => { void cashIntent.cancel(); }} /> : null}
              {!!cashIntent.error && <Text style={styles.errorText} accessibilityRole="alert" testID="visit-cash-intent-error">{cashIntent.error}</Text>}
              {payState === 'pending_cash' && checkout.pendingCash && (
                <View style={{ gap: 8 }}>
                  <Text style={styles.value}>Kỹ thuật viên báo đã thu {formatVnd(checkout.pendingCash.amount)} tiền mặt.</Text>
                  <Text style={styles.hint}>Ghi chú nếu số tiền chưa đúng (tuỳ chọn)</Text>
                  <TextInput testID="visit-cash-dispute-reason" accessibilityLabel="Ghi chú nếu số tiền chưa đúng (tuỳ chọn)"
                    placeholder="Ví dụ: Tôi chỉ trả 200.000 ₫ tiền mặt" placeholderTextColor={colors.textSecondary}
                    value={cashNote} onChangeText={setCashNote} maxLength={CASH_DISPUTE_MAX} editable={!busy} multiline
                    style={{ minHeight: 64, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, color: colors.text, textAlignVertical: 'top' }} />
                  <View style={styles.row}>
                    <TouchableOpacity testID="visit-cash-agree" style={[styles.primaryBtn, styles.flex, voucherPending && styles.disabled]} disabled={busy || voucherPending} onPress={() => answerCash(true)} accessibilityRole="button" accessibilityState={{ disabled: busy || voucherPending }}>
                      <Text style={styles.primaryText}>Đúng, tôi đã trả</Text>
                    </TouchableOpacity>
                    <TouchableOpacity testID="visit-cash-disagree" style={[styles.secondaryBtn, styles.flex, voucherPending && styles.disabled]} disabled={busy || voucherPending} onPress={() => answerCash(false)} accessibilityRole="button" accessibilityState={{ disabled: busy || voucherPending }}>
                      <Text style={styles.secondaryText}>Chưa đúng</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
              {(payState === 'pending_cash' || payState === 'ready' || payState === 'vnpay' || payState === 'wallet_short') && !!checkout.total
                && (checkout.inspectionFee?.status !== 'due' || voucherCheck.unreadable) && (
                <VoucherCheckoutSection
                  scopeId={visitGroupId}
                  applied={held}
                  disabled={busy || cashIntent.active}
                  keepWhenExpired={payState === 'pending_cash'}
                  onApplied={setVoucher}
                  onReleased={(reason) => { setVoucher(null); if (reason) setMessage({ type: 'error', text: reason }); void load(); }}
                />
              )}
              {(payState === 'ready' || payState === 'vnpay' || payState === 'wallet_short') && !cashIntent.active && (
                <View style={{ gap: 8 }}>
                  {(fullyFunded ? [] : methods).map((m) => (
                    <TouchableOpacity
                      key={m}
                      disabled={voucherPending}
                      style={[styles.method, voucherPending && styles.disabled, method === m && { borderColor: colors.primary, backgroundColor: colors.primarySoft }]}
                      onPress={() => setPayMethod(m)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: method === m, disabled: voucherPending }}
                      testID={`visit-pay-${m}`}
                    >
                      <Text style={styles.value}>{PAY_LABEL[m]}</Text>
                      {m === 'wallet' && <Text style={styles.hint}>{walletBalance === null ? 'Chưa tải được số dư' : `Số dư ${formatVnd(walletBalance)}`}</Text>}
                    </TouchableOpacity>
                  ))}
                  {inspectionDue && cashIntent.cashFirst && <Text style={styles.hint} testID="visit-inspection-no-cash">{INSPECTION_NO_CASH_TEXT}</Text>}
                  {!fullyFunded && method === 'cash' && cashFirstOffer && <Text style={styles.hint} testID="visit-cash-intent-hint">{`Hệ thống sẽ chốt số tiền của cả lượt (${formatVnd(payable)}) và báo cho kỹ thuật viên. Chỉ trả tiền sau khi gửi yêu cầu; kỹ thuật viên xác nhận khi đã nhận đủ.`}</Text>}
                  {!fullyFunded && method === 'cash' && !cashFirstOffer && <Text style={styles.hint}>{`Trả tiền trực tiếp cho kỹ thuật viên số tiền của cả lượt: ${formatVnd(payable)}. Đây chỉ là hướng dẫn, chưa ghi nhận đã thanh toán. Kỹ thuật viên khai báo số tiền đã nhận, sau đó bạn xác nhận đúng số tiền hoặc báo chưa đúng.`}</Text>}
                  {payState === 'wallet_short' && (
                    <Text style={[styles.hint, { color: tone('danger').text }]} accessibilityRole="alert">Ví chưa đủ. Nạp thêm vào ví hoặc chọn cách thanh toán khác.</Text>
                  )}
                  {vnpayOpened && (
                    <TouchableOpacity style={styles.secondaryBtn} onPress={() => void load()} accessibilityRole="button">
                      <Text style={styles.secondaryText}>Kiểm tra thanh toán</Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </View>
          )}

          {(actions?.canReschedule || canCancelVisit) && (
            <View style={styles.row}>
              {actions?.canReschedule && (
                <TouchableOpacity style={[styles.secondaryBtn, styles.flex]} onPress={openReschedule} disabled={busy} accessibilityRole="button" testID="visit-reschedule">
                  <Text style={styles.secondaryText}>Đổi lịch cả lượt</Text>
                </TouchableOpacity>
              )}
              {canCancelVisit && (
                <TouchableOpacity style={[styles.secondaryBtn, styles.flex, blockedNow ? { opacity: 0.5 } : null]} onPress={openCancelReasons} disabled={busy || previewing || !!blockedNow} accessibilityRole="button" accessibilityState={{ disabled: busy || previewing || !!blockedNow }} accessibilityHint={blockedNow ?? undefined} testID="visit-cancel">
                  <Text style={[styles.secondaryText, { color: tone('danger').text }]}>Hủy lượt sửa</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
          {canCancelVisit && blockedNow ? <Text style={styles.hint} accessibilityRole="alert" testID="visit-cancel-blocked">{blockedNow}</Text> : null}
          {actions && !actions.canReschedule && visit.status !== 'cancelled' && visit.items.some((i) => (i.booking?.rescheduleCount ?? 0) >= 1) && (
            <Text style={styles.hint}>Đã đổi lịch một lần. Mỗi lượt sửa chỉ đổi lịch được một lần, mọi thiết bị đổi cùng nhau.</Text>
          )}
        </ScrollView>
        {footerPrimary && (
          <View style={[styles.footer, { paddingBottom: Math.max(12, insets.bottom) }]} testID="visit-footer">
            <TouchableOpacity
              style={[styles.primaryBtn, styles.footerBtn, footerPrimary.disabled && styles.disabled]}
              disabled={footerPrimary.disabled}
              onPress={footerPrimary.onPress}
              accessibilityRole="button"
              accessibilityState={{ disabled: !!footerPrimary.disabled, busy }}
              testID={footerPrimary.testID}
            >
              <Text style={styles.footerText}>{footerPrimary.label}</Text>
            </TouchableOpacity>
          </View>
        )}
        </KeyboardAvoidingView>
      )}

      <Modal visible={cancelReasonOpen} transparent animationType="slide" onRequestClose={() => setCancelReasonOpen(false)}>
        <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15, 23, 42, 0.45)' }}>
          <View style={[styles.card, { borderBottomLeftRadius: 0, borderBottomRightRadius: 0, paddingBottom: Math.max(16, insets.bottom) }]} testID="visit-cancel-reasons">
            <Text style={styles.cardTitle}>Vì sao bạn hủy lượt sửa?</Text>
            {([...VISIT_CANCEL_REASONS, VISIT_CANCEL_OTHER] as VisitCancelChoice[]).map((choice, index) => (
              <TouchableOpacity key={choice} testID={`visit-cancel-reason-${index}`} accessibilityRole="radio" accessibilityState={{ selected: cancelChoice === choice }}
                onPress={() => { setCancelChoice(choice); setCancelReasonError(null); }}
                style={[styles.secondaryBtn, { alignItems: 'flex-start' }, cancelChoice === choice && { borderColor: colors.primaryStrong }]}>
                <Text style={styles.value}>{choice}</Text>
              </TouchableOpacity>
            ))}
            {cancelChoice === VISIT_CANCEL_OTHER && (
              <TextInput testID="visit-cancel-other" accessibilityLabel="Lý do hủy khác" placeholder="Nhập lý do hủy" placeholderTextColor={colors.textSecondary}
                value={cancelOther} onChangeText={(value) => { setCancelOther(value); setCancelReasonError(null); }} maxLength={VISIT_CANCEL_REASON_MAX} multiline
                style={{ minHeight: 88, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, color: colors.text, textAlignVertical: 'top' }} />
            )}
            {cancelReasonError ? <Text style={[styles.hint, { color: tone('danger').text }]} accessibilityRole="alert">{cancelReasonError}</Text> : null}
            <View style={styles.row}>
              <TouchableOpacity style={[styles.secondaryBtn, styles.flex]} onPress={() => setCancelReasonOpen(false)} accessibilityRole="button" testID="visit-cancel-keep">
                <Text style={styles.secondaryText}>Giữ lại lượt sửa</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.primaryBtn, styles.flex]} onPress={continueCancel} accessibilityRole="button" testID="visit-cancel-continue">
                <Text style={styles.primaryText}>Tiếp tục</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {visit && lead && (
        <BookingRescheduleSheet
          visible={rescheduleOpen}
          booking={{ ...lead, serviceName: `Cả lượt sửa ${devices.length} thiết bị` }}
          notice="Mỗi lượt sửa chỉ đổi lịch được một lần, mọi thiết bị đổi cùng nhau. Thợ đã nhận có thể không rảnh buổi mới; khi đó bạn sẽ cần chọn lại."
          schedule={schedule}
          busy={busy}
          error={rescheduleError}
          animated={!reduceMotion}
          onChange={setSchedule}
          onSave={() => void saveReschedule()}
          onClose={() => { if (!busy) setRescheduleOpen(false); }}
        />
      )}
    </SafeAreaView>
  );
}

const getStyles = (colors: ReturnType<typeof useAppTheme>['colors']) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, gap: 4 },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 18, lineHeight: 24, fontWeight: '700', color: colors.text },
  body: { padding: 16, gap: 12, paddingBottom: 48 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 16, padding: 16, gap: 8 },
  cardTitle: { flexShrink: 1, fontSize: 16, lineHeight: 24, fontWeight: '600', color: colors.text },
  section: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.text, marginTop: 4 },
  value: { fontSize: 14, lineHeight: 20, fontWeight: '500', color: colors.text },
  hint: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  link: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  errorText: { fontSize: 14, lineHeight: 20, color: colors.tone.danger.text },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  iconLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  // The text line is 20 high and the icon 16: 2 down puts the icon on the middle of the first line.
  lineIcon: { marginTop: 2 },
  flex: { flex: 1 },
  chip: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, maxWidth: '55%' },
  chipText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  banner: { borderRadius: 12, padding: 12 },
  method: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, gap: 4, justifyContent: 'center' },
  primaryBtn: { minHeight: 48, borderRadius: 14, backgroundColor: colors.primaryStrong, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  primaryText: { color: colors.surface, fontSize: 14, fontWeight: '600' },
  secondaryBtn: { minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  secondaryText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  disabled: { opacity: 0.5 },
  toggle: { minHeight: 44, justifyContent: 'center' },
  footer: { backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingHorizontal: 16, paddingTop: 12 },
  footerBtn: { minHeight: 52 },
  footerText: { color: colors.surface, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  iconBtn: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
});
