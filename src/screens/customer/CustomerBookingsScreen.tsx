import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useTabBarClearance } from '../../hooks/useTabBarClearance';
import {
  View,
  Image,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  StatusBar,
  Modal,
  AccessibilityInfo,
  KeyboardAvoidingView,
  Pressable,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ChevronDown, ChevronRight, ChevronUp, Clock, Hourglass, MapPin, User } from 'lucide-react-native';
import StatusBadge from '../../components/StatusBadge';
import { bookingStatusView, serviceOrderDisplayView } from '../technician/technician-status';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';
import VisitGroupsPanel, { type PendingRequestStage } from '../../components/customer/VisitGroupsPanel';
import { listsNeedRead } from '../../services/live-kinds';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../types';
import { iconSize, iconStroke, useAppTheme } from '../../constants/theme';
import { CUSTOMER_UI_ARTWORK } from '../../constants/customer-artwork';
import { useScrollHideTabBar } from '../../hooks/useScrollHideTabBar';
import { useAuthStore } from '../../store/auth.store';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import { bookingsApi, type ActivityCounts, type BookingItem } from '../../api/bookings.api';
import { ordersApi, type ServiceOrderItem } from '../../api/orders.api';
import { AWAITING_REPLACEMENT_TITLE, isAwaitingReplacement, isOrderWorkStopped } from '../../api/order-work-stopped';
import {
  createBookingsHistoryLoader,
  customerBookingsUserId,
  getCachedHistoryState,
  isRepairCard,
  requestStage,
  type RequestStage,
  linkedReplacementState,
  resolveBookingsView,
  resumeTargetFor,
  type BookingsTab,
  type HistoryCard,
} from './customer-bookings-history';
import { orderDetailTarget } from './customer-order-detail';
import { staleWaitingRequests } from './customer-stale-requests';
import { extractApiErrorMessage } from '../../utils/input-validation';
import BookingRescheduleSheet from '../../components/BookingRescheduleSheet';
import type { BookingSchedule } from '../../utils/booking-session';
import {
  canCancelBookingConservative,
  bookingCancelReasonError,
  canRescheduleBookingConservative,
  cancelBookingConservative,
  rescheduleBookingConservative,
  rescheduleProblem,
} from './customer-booking-manage';
import { formatVnd } from '../../utils/format';
import { activityCardWhen } from './activity-card-date';
import BookingDraftBanner from '../../components/customer/BookingDraftBanner';
import { KEYBOARD_AVOIDING_BEHAVIOR } from '../../constants/keyboard';

/** Same pause as the visits panel, which shares the search box. */
const SEARCH_DELAY_MS = 400;
/** Longest search the server accepts. */
const SEARCH_MAX_LENGTH = 100;

export default function CustomerBookingsScreen() {
  const { colors, spacing, fontSize, isDark } = useAppTheme();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const styles = getStyles(colors, spacing, fontSize);
  const [manageBookingId, setManageBookingId] = useState<string | null>(null);
  const [manageMode, setManageMode] = useState<'cancel' | 'reschedule' | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [rescheduleSchedule, setRescheduleSchedule] = useState<BookingSchedule | null>(null);
  const [manageBusy, setManageBusy] = useState(false);
  const [manageError, setManageError] = useState<string | null>(null);
  const [staleConfirmOpen, setStaleConfirmOpen] = useState(false);
  const [staleError, setStaleError] = useState<string | null>(null);
  const [activityTab, setActivityTab] = useState<BookingsTab>('in_progress');
  // Repairs and booking requests are two lists, one shown at a time (as on the web), so nobody scrolls past one to reach the other.
  const [kindTab, setKindTab] = useState<'repair' | 'request' | null>(null);
  // Third tab: visits of several devices, listed by the server on their own (the other two lists leave those devices out).
  const [visitTab, setVisitTab] = useState(false);
  const [visitSeen, setVisitSeen] = useState(false);
  // Requests have their own stages (no technician yet, sent, cancelled) instead of the repair statuses.
  const [requestFilter, setRequestFilter] = useState<'all' | RequestStage>('all');
  const tabBarClearance = useTabBarClearance();
  const [activitySearch, setActivitySearch] = useState('');
  // The word the lists on screen were asked for; it follows the box once the customer pauses.
  const [searchedWord, setSearchedWord] = useState('');
  const searching = searchedWord !== '';
  const [expandedRequests, setExpandedRequests] = useState<Record<string, boolean>>({});
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((enabled) => { if (mounted) setReduceMotion(enabled ?? false); })
      .catch(() => undefined);
    const subscription = (AccessibilityInfo as unknown as {
      addEventListener?: (event: string, handler: (enabled: boolean) => void) => { remove: () => void };
    }).addEventListener?.('reduceMotionChanged', (enabled) => {
      if (mounted) setReduceMotion(enabled);
    });
    return () => {
      mounted = false;
      subscription?.remove();
    };
  }, []);
  const [historyState, setHistoryState] = useState(getCachedHistoryState);
  const { loading, refreshing, loadingMore, loadingMoreOrders, error, ordersError } = historyState;
  const [loader] = useState(() => createBookingsHistoryLoader(
    // A request that became an order is found through that order; on its own it would read as still waiting.
    (page, pageSize, search) => bookingsApi.getMyBookingsPage(page, pageSize, { excludeVisitGroups: true, ...(search ? { search, withoutOrder: true } : {}) }),
    () => ordersApi.getMyOrders({ excludeVisitGroups: true }),
    setHistoryState,
    {
      getUserId: () => customerBookingsUserId(useAuthStore.getState()),
      subscribe: (listener) => useAuthStore.subscribe(listener),
    },
    { getOrdersPage: (page, pageSize, search) => ordersApi.getMyOrdersPage(page, pageSize, { excludeVisitGroups: true, ...(search ? { search } : {}) }) },
  ));
  useEffect(() => {
    const word = activitySearch.trim();
    if (word === searchedWord) return;
    const timer = setTimeout(() => {
      setSearchedWord(word);
      void loader.setSearch(word);
    }, word ? SEARCH_DELAY_MS : 0);
    return () => clearTimeout(timer);
  }, [activitySearch, searchedWord, loader]);
  // Exact totals come from the server, so they do not move while the lists page in; read again after every list refresh.
  const [counts, setCounts] = useState<ActivityCounts | null>(null);
  // Multi-device visits still waiting for a technician are listed in the requests tab; the server counts leave them out.
  const [pendingVisits, setPendingVisits] = useState<Record<PendingRequestStage, number>>({ no_tech: 0, sent: 0 });
  const onPendingCounts = useCallback((next: Record<PendingRequestStage, number>) => {
    setPendingVisits((current) => (current.no_tech === next.no_tech && current.sent === next.sent ? current : next));
  }, []);
  useEffect(() => {
    if (loading || refreshing || searching) return;
    let current = true;
    bookingsApi.getActivityCounts({ excludeVisitGroups: true }).then((next) => { if (current) setCounts(next); }, () => undefined);
    return () => { current = false; };
  }, [loading, refreshing, searching]);
  useFocusEffect(useCallback(() => {
    void loader.focus();
    return () => loader.blur();
  }, [loader]));
  // Tapping the tab icon while already on this screen is the explicit
  // "reload" gesture; every other visit (switching tabs back here) reuses
  // the cached list from `loader.focus()` instead of refetching.
  useEffect(() => {
    return (navigation as any).addListener('tabPress', () => {
      if (navigation.isFocused()) void loader.refresh(true);
    });
  }, [navigation, loader]);
  // PO 18/10/2026: a technician answering, an order moving on or a new one reaching the list shows up at once.
  useLiveRefresh(['booking:updated', 'invitation:updated', 'order:updated'], (batch) => {
    if (listsNeedRead(batch)) void loader.refresh(true);
  }, undefined, { pollMs: 30_000 });
  const handleScroll = useScrollHideTabBar();

  const onRefresh = () => { void loader.refresh(); };

  const closeBookingManage = () => {
    if (manageBusy) return;
    setManageBookingId(null);
    setManageMode(null);
    setCancelReason('');
    setManageError(null);
  };

  const openBookingManage = (booking: BookingItem, mode: 'cancel' | 'reschedule') => {
    if (manageBusy) return;
    if (mode === 'cancel' && !canCancelBookingConservative(booking)) return;
    if (mode === 'reschedule' && !canRescheduleBookingConservative(booking)) return;
    setManageBookingId(booking.id);
    setManageMode(mode);
    setCancelReason('');
    setRescheduleSchedule(null);
    setManageError(null);
  };

  const bookingMutationDeps = {
    getCustomerId: () => customerBookingsUserId(useAuthStore.getState()),
    getBooking: (id: string) => bookingsApi.getBooking(id),
    cancelBooking: (id: string, reason: string) => bookingsApi.cancelBooking(id, reason),
    reschedule: (id: string, schedule: Extract<BookingSchedule, { mode: 'scheduled' }>) => bookingsApi.reschedule(id, schedule),
  };

  const handleBookingCancel = async (booking: BookingItem) => {
    const reason = cancelReason.trim();
    if (manageBusy) return;
    const reasonError = bookingCancelReasonError(reason);
    if (reasonError) {
      setManageError(reasonError);
      return;
    }
    setManageBusy(true);
    setManageError(null);
    try {
      const result = await cancelBookingConservative(
        bookingMutationDeps,
        booking,
        reason,
      );
      if (result.kind === 'cancelled') {
        setManageBookingId(null);
        setManageMode(null);
        setCancelReason('');
        await loader.refresh();
        return;
      }
      if (result.kind === 'linked' && result.booking.serviceOrderId) {
        setManageBookingId(null);
        setManageMode(null);
        const target = orderDetailTarget(result.booking.serviceOrderId);
        if (target) {
          navigation.navigate('CustomerOrderDetail', { serviceOrderId: target });
          return;
        }
      }
      setManageError(
        'refusal' in result && result.refusal
          ? result.refusal
          : result.kind === 'retryable'
            ? 'Yêu cầu vẫn chưa được hủy. Bạn có thể thử hủy lại.'
            : 'Chưa xác minh được việc hủy. Hãy làm mới danh sách rồi kiểm tra lại.',
      );
      await loader.refresh();
    } finally {
      setManageBusy(false);
    }
  };

  const handleBookingReschedule = async (booking: BookingItem) => {
    if (manageBusy) return;
    if (rescheduleSchedule?.mode !== 'scheduled') {
      setManageError('Vui lòng chọn ngày và buổi (sáng, chiều hoặc tối).');
      return;
    }
    setManageBusy(true);
    setManageError(null);
    try {
      const result = await rescheduleBookingConservative(
        bookingMutationDeps,
        booking,
        rescheduleSchedule,
      );
      if (result.kind === 'rescheduled') {
        setManageBookingId(null);
        setManageMode(null);
        // The old invitations are gone: go straight to choosing technicians for the new session, as on the web.
        navigation.navigate('CustomerMatching', { bookingId: result.booking.id });
        void loader.refresh();
        return;
      }
      if (result.kind === 'linked' && result.booking.serviceOrderId) {
        setManageBookingId(null);
        setManageMode(null);
        const target = orderDetailTarget(result.booking.serviceOrderId);
        if (target) {
          navigation.navigate('CustomerOrderDetail', { serviceOrderId: target });
          return;
        }
      }
      setManageError(rescheduleProblem(result));
      await loader.refresh();
    } finally {
      setManageBusy(false);
    }
  };

  const requestView = resolveBookingsView(historyState, searchedWord, 'all');
  const repairView = resolveBookingsView(historyState, searchedWord, activityTab);
  const repairCards = repairView.filtered.filter(isRepairCard);
  const requestCards = requestView.filtered.filter((card) => !isRepairCard(card));
  const urgentCount = requestCards.filter((card) =>
    card.kind === 'booking' && !card.order && resumeTargetFor(card.booking, !requestView.ordersCoverageComplete) !== null,
  ).length;
  // Always opens on the repairs (no jump to the requests tab); what needs the customer stays flagged on the requests tab, never by switching tab for them.
  // eslint-disable-next-line react-hooks/purity -- the 24 hour mark is read at render, like the other age checks of this list
  const now = Date.now();
  const staleRequests = staleWaitingRequests(
    requestCards.flatMap((card) => (card.kind === 'booking' && !card.order ? [card.booking] : [])), now);
  const cancelStale = () => {
    if (manageBusy || staleRequests.length === 0) return;
    setStaleError(null);
    setStaleConfirmOpen(true);
  };
  const confirmCancelStale = async () => {
    if (manageBusy) return;
    const targets = [...staleRequests];
    if (targets.length === 0) {
      setStaleConfirmOpen(false);
      return;
    }
    setManageBusy(true);
    setStaleError(null);
    try {
      const results = await Promise.allSettled(
        targets.map((b) => bookingsApi.cancelBooking(b.id, 'Khách hàng huỷ yêu cầu chờ quá 24 giờ')),
      );
      const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      await loader.refresh(true);
      if (rejected) {
        setStaleError(extractApiErrorMessage(rejected.reason, 'Không thể hủy một số yêu cầu. Vui lòng thử lại.'));
        return;
      }
      setStaleConfirmOpen(false);
    } finally {
      setManageBusy(false);
    }
  };
  const activeKind = kindTab ?? 'repair';
  const pendingVisitTotal = pendingVisits.no_tech + pendingVisits.sent;
  const pendingVisitsShown = requestFilter === 'all' ? pendingVisitTotal : requestFilter === 'cancelled' ? 0 : pendingVisits[requestFilter];
  const view = activeKind === 'request' ? requestView : repairView;
  const shownRequests = requestCards.filter((card) => requestFilter === 'all' || requestStage(card) === requestFilter);
  const { filtered: filteredCards, showList, emptyNote, showLoadMore, showLoadMoreOrders } = view;
  // More pages load by themselves, one page (20 rows) each time the customer scrolls near the end, never the whole
  // history at once. A list too short to scroll gets one extra page per filter/search choice (`fillBudget`), so a
  // filter with few matches is not stuck, and a failed page stops it until the customer retries.
  const scrollMetrics = useRef({ offset: 0, viewport: 0, content: 0 });
  const fillBudget = useRef(1);
  const filterKey = `${activityTab}|${requestFilter}|${kindTab}|${searchedWord}`;
  useEffect(() => { fillBudget.current = 1; }, [filterKey]);
  const cannotLoadMore = !!error || !!ordersError || loading || refreshing || loadingMore || loadingMoreOrders;
  // Each tab pulls only its own data: the repairs are orders, the requests are bookings (then the orders that tell them apart).
  const loadNextPage = activeKind === 'request' && showLoadMore ? loader.loadMore : showLoadMoreOrders ? loader.loadMoreOrders : null;
  const loadMoreWhenNearEnd = (fillingShortList = false) => {
    const { offset, viewport, content } = scrollMetrics.current;
    if (cannotLoadMore || content <= 0 || !loadNextPage) return;
    if (offset + viewport < content - 400) return;
    if (fillingShortList && fillBudget.current <= 0) return;
    void loadNextPage();
    if (fillingShortList) fillBudget.current -= 1;
  };
  // The server searches every status at once, so the chosen filter may have its first match on a later page:
  // read on until there is one or the results end, and only then say that nothing was found.
  const searchEmpty = searching && !loading && !error && !ordersError
    && (activeKind === 'repair' ? repairCards.length === 0 : shownRequests.length === 0 && pendingVisitsShown === 0);
  useEffect(() => {
    if (searchEmpty && !visitTab && !cannotLoadMore && loadNextPage) void loadNextPage();
  }, [searchEmpty, visitTab, cannotLoadMore, loadNextPage, historyState]);
  const emptyTitle = activityTab === 'completed' ? 'Chưa có đơn hoặc yêu cầu hoàn tất'
      : activityTab === 'cancelled' ? 'Chưa có đơn hoặc yêu cầu đã hủy'
      : activityTab === 'all' ? 'Chưa có yêu cầu hoặc đơn nào' : 'Không có đơn đang diễn ra';
  const emptyDescription = activityTab === 'completed' ? 'Các đơn sửa chữa đã hoàn tất sẽ xuất hiện tại đây.'
      : activityTab === 'cancelled' ? 'Các đơn và yêu cầu đã hủy sẽ xuất hiện tại đây.'
      : activityTab === 'all' ? 'Yêu cầu đặt lịch và đơn sửa chữa của bạn sẽ xuất hiện tại đây.'
        : 'Khi có yêu cầu hoặc đơn sửa chữa đang xử lý, chúng sẽ xuất hiện tại đây.';

  const renderOrderSummary = (
    order: ServiceOrderItem,
    bookingId: string | null,
  ) => {
    const dateStr = activityCardWhen(order.scheduledAt, order.createdAt, 'Gần đây');
    // The old quote of a stopped order is history, not an amount to pay.
    const showTotal = typeof order.grandTotal === 'number' && order.status !== 'CANCELLED' && !isOrderWorkStopped(order);
    const statusView = isAwaitingReplacement(order) ? { label: AWAITING_REPLACEMENT_TITLE, tone: 'warning' as const, icon: 'Clock' as const } : serviceOrderDisplayView(order);
    // Bug 382: before any quote the total is 0, which read as "free"; say the price is still coming instead.
    const awaitingQuote = showTotal && order.grandTotal === 0 && order.status !== 'COMPLETED';
    return (
      <View style={styles.card}>
        <View style={styles.cardInfo}>
          <View style={styles.badgeRow}>
            <StatusBadge view={statusView} />
            {!!order.code && (
              <View style={styles.orderCodeChip}>
                <Text style={styles.cardCode}>#{order.code}</Text>
              </View>
            )}
          </View>
          <Text style={styles.title} numberOfLines={2}>
            {order.serviceName || `Đơn #${order.code}`}
          </Text>
          <View style={styles.metaRow}>
            <Clock size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
            <Text style={styles.metaRowText}>{dateStr}</Text>
          </View>
          {!!order.technician?.fullName && (
            <View style={styles.metaRow}>
              <User size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
              <Text style={styles.metaRowText} numberOfLines={1}>Kỹ thuật viên: {order.technician.fullName}</Text>
            </View>
          )}
          {!!order.addressSummary && (
            <View style={styles.metaRow}>
              <MapPin size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
              <Text style={styles.metaRowText} numberOfLines={2}>{order.addressSummary}</Text>
            </View>
          )}
        </View>

        <View style={styles.orderFooter}>
          {showTotal ? (
            <View style={styles.orderPriceBlock}>
              <Text style={styles.orderPriceLabel}>Tổng thanh toán</Text>
              <Text style={styles.amount}>{awaitingQuote ? 'Chờ báo giá' : formatVnd(order.grandTotal)}</Text>
            </View>
          ) : (
            <View />
          )}
          <View style={styles.orderDetailCue}>
            <Text style={styles.orderDetailCueText}>Xem chi tiết</Text>
            <ChevronRight size={iconSize.sm} strokeWidth={iconStroke} color={colors.primaryStrong ?? colors.primary} />
          </View>
        </View>
      </View>
    );
  };

  const renderBookingCard = (booking: BookingItem) => {
    const resumeId = resumeTargetFor(booking, !view.ordersCoverageComplete);
    const dateStr = activityCardWhen(booking.preferredStartAt, booking.createdAt, 'Chưa có thời gian');
    const waiting = String(booking.status).toUpperCase() === 'MATCHING';
    return (
      <View style={styles.card}>
        <TouchableOpacity
          testID={`booking-card-detail-${booking.id}`}
          style={styles.cardHeader}
          onPress={() => navigation.navigate('CustomerBookingDetail', { bookingId: booking.id })}
          accessibilityRole="button"
          accessibilityLabel="Xem chi tiết yêu cầu đặt lịch"
          activeOpacity={0.8}
        >
          <View style={styles.cardInfo}>
            <View style={styles.badgeRow}>
              <StatusBadge view={bookingStatusView(booking.status)} />
              <Text style={styles.cardCode}>#{booking.id.slice(0, 8)}</Text>
            </View>
            <Text style={styles.title} numberOfLines={1}>
              {booking.serviceName || `Yêu cầu #${booking.id.slice(0, 8)}`}
            </Text>
            <View style={styles.metaRow}>
              <Clock size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
              <Text style={styles.metaRowText}>{dateStr}</Text>
            </View>
            {!!booking.addressSummary && (
              <View style={styles.metaRow}>
                <MapPin size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
                <Text style={styles.metaRowText} numberOfLines={2}>{booking.addressSummary}</Text>
              </View>
            )}
            {waiting && expandedRequests[booking.id] && (
              <View style={styles.waitingNote}>
                <Text style={styles.waitingNoteText}>
                  Đang chờ kỹ thuật viên phản hồi — không cần gửi lại.
                </Text>
              </View>
            )}
          </View>
        </TouchableOpacity>
        {(canCancelBookingConservative(booking) || canRescheduleBookingConservative(booking) || waiting) && (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Tùy chọn yêu cầu"
            accessibilityState={{ expanded: !!expandedRequests[booking.id] }}
            style={styles.requestOptions}
            onPress={() => setExpandedRequests((current) => ({ ...current, [booking.id]: !current[booking.id] }))}
          >
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Tùy chọn yêu cầu</Text>
            {expandedRequests[booking.id]
              ? <ChevronUp size={iconSize.sm} strokeWidth={iconStroke} color={colors.textSecondary} />
              : <ChevronDown size={iconSize.sm} strokeWidth={iconStroke} color={colors.textSecondary} />}
          </TouchableOpacity>
        )}
        {/* K09_B_BOOKING_MANAGE */}
        {expandedRequests[booking.id] && (canCancelBookingConservative(booking) ||
          canRescheduleBookingConservative(booking)) && (
          <View style={[styles.cardActionsRow, { marginTop: 12 }]}>
            {canRescheduleBookingConservative(booking) && (
              <TouchableOpacity
                style={[styles.pillBtn, { borderColor: colors.border, flex: 1 }]}
                onPress={() => openBookingManage(booking, 'reschedule')}
                disabled={manageBusy}
                accessibilityRole="button"
              >
                <Text style={[styles.pillBtnText, { color: colors.text }]}>
                  Đổi lịch
                </Text>
              </TouchableOpacity>
            )}
            {canCancelBookingConservative(booking) && (
              <TouchableOpacity
                style={[styles.pillBtn, { borderColor: colors.tone.danger.fg, flex: 1 }]}
                onPress={() => openBookingManage(booking, 'cancel')}
                disabled={manageBusy}
                accessibilityRole="button"
              >
                <Text style={[styles.pillBtnText, { color: colors.tone.danger.text }]}>
                  Hủy yêu cầu
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        <Modal
          visible={manageBookingId === booking.id && manageMode === 'cancel'}
          transparent
          animationType={reduceMotion ? 'none' : 'slide'}
          onRequestClose={closeBookingManage}
        >
          <KeyboardAvoidingView style={styles.manageModalBackdrop} behavior={KEYBOARD_AVOIDING_BEHAVIOR}>
            <Pressable style={StyleSheet.absoluteFill} onPress={closeBookingManage} accessibilityLabel="Đóng" accessibilityRole="button" />
            <View style={[styles.manageModalSheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text style={styles.manageTitle}>Hủy yêu cầu đặt lịch</Text>
            <Text style={styles.meta}>
              Chỉ áp dụng khi chưa có đơn sửa chữa. Nếu kỹ thuật viên vừa nhận đơn,
              hệ thống sẽ chuyển sang đơn sửa chữa.
            </Text>
            <TextInput accessibilityLabel="Lý do hủy"
              value={cancelReason}
              onChangeText={setCancelReason}
              editable={!manageBusy}
              maxLength={2000}
              multiline
              placeholder="Lý do hủy"
              placeholderTextColor={colors.textSecondary}
              style={[
                styles.manageInput,
                { color: colors.text, borderColor: colors.border },
              ]}
            />
            {!!manageError && (
              <Text style={styles.manageError}>{manageError}</Text>
            )}
            <View style={styles.manageActions}>
              <TouchableOpacity
                style={[
                  styles.resumeBtn,
                  { backgroundColor: colors.error, flex: 1 },
                ]}
                onPress={() => {
                  if (!reduceMotion) {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);
                  }
                  void handleBookingCancel(booking);
                }}
                disabled={manageBusy}
                accessibilityRole="button"
              >
                <Text style={styles.resumeText}>
                  {manageBusy ? 'Đang xác minh...' : 'Xác nhận hủy'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.secondaryBtn,
                  { borderColor: colors.border, flex: 1 },
                ]}
                onPress={closeBookingManage}
                disabled={manageBusy}
                accessibilityRole="button"
              >
                <Text style={[styles.secondaryText, { color: colors.text }]}>
                  Giữ yêu cầu
                </Text>
              </TouchableOpacity>
            </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        <BookingRescheduleSheet
          visible={manageBookingId === booking.id && manageMode === 'reschedule'}
          booking={booking}
          schedule={rescheduleSchedule}
          busy={manageBusy}
          error={manageError}
          animated={!reduceMotion}
          onChange={setRescheduleSchedule}
          onSave={() => {
            if (!reduceMotion) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            void handleBookingReschedule(booking);
          }}
          onClose={closeBookingManage}
        />

        {!!resumeId && (
          <TouchableOpacity
            style={[styles.resumeBtn, { backgroundColor: colors.primary }]}
            onPress={() => navigation.navigate('CustomerMatching', { bookingId: resumeId })}
            accessibilityRole="button"
            accessibilityLabel="Tiếp tục chọn kỹ thuật viên"
          >
            <Text style={styles.resumeText}>Tiếp tục chọn kỹ thuật viên</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const renderLinkedReplacementCard = (
    booking: BookingItem,
    order: ServiceOrderItem,
    replacement: 'waiting' | 'support',
  ) => {
    const detailId = orderDetailTarget(order.id);
    const dateStr = activityCardWhen(booking.preferredStartAt, booking.createdAt, 'Chưa có thời gian');
    const message = replacement === 'waiting'
      ? 'Đang tìm kỹ thuật viên thay thế; đang chờ kỹ thuật viên phản hồi'
      : 'Lượt mời kỹ thuật viên thay thế đã kết thúc. Xem khả năng chọn lại; hệ thống sẽ kiểm tra trước khi gửi.';
    return (
      <View style={styles.card}>
        <TouchableOpacity
          testID={`booking-card-detail-${booking.id}`}
          style={styles.cardHeader}
          onPress={() => navigation.navigate('CustomerBookingDetail', { bookingId: booking.id })}
          accessibilityRole="button"
          accessibilityLabel="Xem chi tiết yêu cầu đặt lịch"
          activeOpacity={0.8}
        >
          <View style={styles.cardInfo}>
            <View style={styles.badgeRow}>
              <StatusBadge view={bookingStatusView(booking.status)} />
              <Text style={styles.cardCode}>#{booking.id.slice(0, 8)}</Text>
            </View>
            <Text style={styles.title} numberOfLines={1}>
              {booking.serviceName || order.serviceName || `Yêu cầu #${booking.id.slice(0, 8)}`}
            </Text>
            <View style={styles.metaRow}>
              <Clock size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
              <Text style={styles.metaRowText}>{dateStr}</Text>
            </View>
            {!!booking.addressSummary && (
              <View style={styles.metaRow}>
                <MapPin size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
                <Text style={styles.metaRowText} numberOfLines={2}>{booking.addressSummary}</Text>
              </View>
            )}
            {expandedRequests[booking.id] && (
              <View style={styles.waitingNote}>
                <Text style={styles.waitingNoteText}>{message}</Text>
              </View>
            )}
          </View>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Thông tin lời mời"
          accessibilityState={{ expanded: !!expandedRequests[booking.id] }} style={styles.requestOptions}
          onPress={() => setExpandedRequests((current) => ({ ...current, [booking.id]: !current[booking.id] }))}>
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Thông tin lời mời</Text>
          {expandedRequests[booking.id]
              ? <ChevronUp size={iconSize.sm} strokeWidth={iconStroke} color={colors.textSecondary} />
              : <ChevronDown size={iconSize.sm} strokeWidth={iconStroke} color={colors.textSecondary} />}
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.resumeBtn, { backgroundColor: colors.primary }]}
          onPress={() => navigation.navigate('CustomerMatching', { bookingId: booking.id })}
          accessibilityRole="button"
          accessibilityLabel={replacement === 'waiting' ? 'Xem tình trạng tìm kỹ thuật viên' : 'Xem khả năng chọn lại'}
        >
          <Text style={styles.resumeText}>{replacement === 'waiting' ? 'Xem tình trạng tìm kỹ thuật viên' : 'Xem khả năng chọn lại'}</Text>
        </TouchableOpacity>
        {!!detailId && (
          <TouchableOpacity
            style={[styles.pillBtn, { borderColor: colors.border, marginTop: 8 }]}
            onPress={() => navigation.navigate('CustomerOrderDetail', { serviceOrderId: detailId })}
            accessibilityRole="button"
            accessibilityLabel="Xem chi tiết đơn lịch sử"
          >
            <Text style={[styles.pillBtnText, { color: colors.text }]}>Xem chi tiết đơn lịch sử</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

  const renderActiveCard = (card: HistoryCard) => {
    const key = card.kind === 'booking' ? `booking-${card.booking.id}` : `order-${card.order.id}`;
    if (card.kind === 'booking' && !card.order) {
      return <View key={key}>{renderBookingCard(card.booking)}</View>;
    }
    if (card.kind === 'booking' && card.order) {
      const replacement = linkedReplacementState(card.booking, card.order);
      if (replacement) {
        return <View key={key}>{renderLinkedReplacementCard(card.booking, card.order, replacement)}</View>;
      }
    }
    const order = card.kind === 'booking' ? card.order! : card.order;
    const bookingId = card.kind === 'booking' ? card.booking.id : order.bookingId ?? null;
    const detailId = orderDetailTarget(order.id);
    if (!detailId) return <View key={key}>{renderOrderSummary(order, bookingId)}</View>;
    return (
      <View key={key} style={{ gap: 8 }}>
        <TouchableOpacity
          onPress={() => navigation.navigate('CustomerOrderDetail', { serviceOrderId: detailId })}
          accessibilityRole="button"
          accessibilityLabel="Xem chi tiết đơn sửa chữa"
          activeOpacity={0.8}
        >
          {renderOrderSummary(order, bookingId)}
        </TouchableOpacity>
      </View>
    );
  };

  const kindEmptyText = activeKind === 'repair'
    ? (activityTab === 'completed' ? 'Chưa có đơn sửa chữa hoàn tất' : activityTab === 'cancelled' ? 'Chưa có đơn sửa chữa đã hủy' : activityTab === 'in_progress' ? 'Không có đơn sửa chữa đang xử lý' : 'Chưa có đơn sửa chữa nào')
    : ({ all: 'Chưa có yêu cầu đặt lịch nào', no_tech: 'Không có yêu cầu nào chưa có thợ', sent: 'Không có yêu cầu đã gửi', cancelled: 'Chưa có yêu cầu đặt lịch đã hủy' })[requestFilter];
  const withCount = (label: string, count: number | undefined) => (count === undefined ? label : `${label} (${count})`);
  const plus = (count: number | undefined, extra: number) => (count === undefined ? undefined : count + extra);
  // The totals count every row, not the matches of a search.
  const shownCounts = searching ? null : counts;
  const requestAll = plus(shownCounts?.request.all, pendingVisitTotal);
  const filterChips = activeKind === 'request'
    ? ([
      { id: 'all', label: withCount('Tất cả', requestAll), testID: 'activity-request-filter-all' },
      { id: 'no_tech', label: withCount('Chưa có thợ', plus(shownCounts?.request.no_technician, pendingVisits.no_tech)), testID: 'activity-request-filter-no-tech' },
      { id: 'sent', label: withCount('Đã gửi', plus(shownCounts?.request.sent, pendingVisits.sent)), testID: 'activity-request-filter-sent' },
      { id: 'cancelled', label: withCount('Đã hủy', shownCounts?.request.cancelled), testID: 'activity-request-filter-cancelled' },
    ] as const).map((chip) => ({ ...chip, selected: requestFilter === chip.id, onPress: () => setRequestFilter(chip.id) }))
    : ([
      { id: 'all', label: withCount('Tất cả', shownCounts?.repair.all), testID: 'activity-filter-all' },
      { id: 'in_progress', label: withCount('Đang xử lý', shownCounts?.repair.in_progress), testID: 'activity-filter-open' },
      { id: 'completed', label: withCount('Hoàn tất', shownCounts?.repair.completed), testID: 'activity-filter-history' },
      { id: 'cancelled', label: withCount('Đã hủy', shownCounts?.repair.cancelled), testID: 'activity-filter-cancelled' },
    ] as const).map((chip) => ({ ...chip, selected: activityTab === chip.id, onPress: () => setActivityTab(chip.id) }));
  const kindTabs = [
    { id: 'repair', label: 'Đơn 1 thiết bị', count: shownCounts?.repair.all ?? null, urgent: 0 },
    { id: 'visit', label: 'Đơn nhiều thiết bị', count: null, urgent: 0 },
    { id: 'request', label: 'Yêu cầu đặt lịch', count: requestAll ?? null, urgent: urgentCount },
  ] as const;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text accessibilityRole="header" style={styles.headerTitle}>Hoạt động</Text>
        </View>

      </View>

      <View style={styles.draftBannerSlot}><BookingDraftBanner /></View>
      <View style={styles.activityControls}>
        <View style={styles.searchBar}>
          <Ionicons name="search-outline" size={18} color={colors.textSecondary} />
          <TextInput
            value={activitySearch}
            onChangeText={setActivitySearch}
            maxLength={SEARCH_MAX_LENGTH}
            placeholder="Tìm yêu cầu hoặc đơn sửa chữa"
            placeholderTextColor={colors.textSecondary}
            accessibilityLabel="Tìm yêu cầu hoặc đơn sửa chữa"
            returnKeyType="search"
            style={styles.searchInput}
          />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.kindTabsScroll} contentContainerStyle={styles.kindTabs} accessibilityRole="tablist" testID="activity-kind-tabs">
          {kindTabs.map((tab) => {
            const selected = tab.id === 'visit' ? visitTab : !visitTab && activeKind === tab.id;
            return (
              <TouchableOpacity
                key={tab.id}
                testID={`activity-kind-${tab.id}`}
                style={[styles.kindTab, selected && styles.kindTabActive]}
                onPress={() => { setVisitTab(tab.id === 'visit'); if (tab.id === 'visit') setVisitSeen(true); else setKindTab(tab.id); }}
                accessibilityRole="tab"
                accessibilityLabel={`${tab.label}${tab.count === null ? '' : `, ${tab.count}`}${tab.urgent > 0 ? `, ${tab.urgent} cần bạn xử lý` : ''}`}
                accessibilityState={{ selected }}
              >
                <Text style={selected ? styles.kindTabTextActive : styles.kindTabText} numberOfLines={1}>{tab.label}</Text>
                {(tab.count !== null || tab.urgent > 0) && (
                  <View style={[styles.kindCount, { backgroundColor: tab.urgent > 0 ? colors.tone.warning.bg : selected ? colors.primarySoft : colors.divider }]}>
                    <Text style={[styles.kindCountText, { color: tab.urgent > 0 ? colors.tone.warning.text : colors.textSecondary }]}>{tab.count ?? tab.urgent}</Text>
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
        {!visitTab && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow} accessibilityRole="tablist">
          {filterChips.map((tab) => (
            <TouchableOpacity
              key={tab.id}
              testID={tab.testID}
              style={[styles.filterChip, tab.selected && styles.filterChipActive]}
              onPress={tab.onPress}
              accessibilityRole="tab"
              accessibilityLabel={tab.label}
              accessibilityState={{ selected: tab.selected }}
            >
              <Text style={tab.selected ? styles.filterChipTextActive : styles.filterChipText} numberOfLines={1}>{tab.label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>}
      </View>

      {/* Content List */}
      {visitSeen && (
        <View style={[styles.keepAlive, !visitTab && styles.hidden]}>
          <VisitGroupsPanel
            search={activitySearch}
            bottomInset={tabBarClearance}
            onOpen={(visit) => navigation.navigate('CustomerVisit', { visitGroupId: visit.id })}
          />
        </View>
      )}
      <View style={[styles.keepAlive, visitTab && styles.hidden]}>
      {loading ? (
        <View style={styles.loadingState}>
          <CustomerSkeleton variant="booking" rows={3} />
          <Text style={styles.loadingText} accessibilityLiveRegion="polite">Đang tải hoạt động...</Text>
        </View>
      ) : showList ? (
        <ScrollView
          contentContainerStyle={[styles.scrollContent, { paddingBottom: tabBarClearance }]}
          onScroll={(event) => {
            handleScroll(event);
            const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
            scrollMetrics.current = { offset: contentOffset.y, viewport: layoutMeasurement.height, content: contentSize.height };
            loadMoreWhenNearEnd();
          }}
          onLayout={(event) => { scrollMetrics.current.viewport = event.nativeEvent.layout.height; }}
          onContentSizeChange={(_, height) => { scrollMetrics.current.content = height; loadMoreWhenNearEnd(true); }}
          scrollEventThrottle={16}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        >
          {!!error && (
            <View style={styles.errorBanner} accessibilityRole="alert">
              <Text style={[styles.emptyDesc, { color: colors.tone.danger.text }]}>{error}</Text>
              <TouchableOpacity onPress={onRefresh} disabled={refreshing} accessibilityRole="button">
                <Text style={styles.retryText}>Thử lại</Text>
              </TouchableOpacity>
            </View>
          )}
          {/* Offline both reads fail: one banner, not two stacked ones. */}
          {!!ordersError && !error && (
            <View style={styles.errorBanner} accessibilityRole="alert">
              <Text style={[styles.emptyDesc, { color: colors.tone.danger.text }]}>{ordersError}</Text>
              <TouchableOpacity onPress={onRefresh} disabled={refreshing} accessibilityRole="button">
                <Text style={styles.retryText}>Thử lại</Text>
              </TouchableOpacity>
            </View>
          )}
          {searchEmpty && (
            <View style={styles.emptyContainer} testID="activity-search-empty" accessibilityLiveRegion="polite">
              {loadNextPage || loadingMore || loadingMoreOrders || refreshing ? (
                <Text style={styles.emptyDesc}>Đang tìm tiếp…</Text>
              ) : (
                <>
                  <Image source={CUSTOMER_UI_ARTWORK.emptySearch} style={{ width: 144, height: 112 }} resizeMode="contain" accessible={false} />
                  <Text style={styles.emptyTitle}>{`Không tìm thấy kết quả cho “${searchedWord}”`}</Text>
                  <Text style={styles.emptyDesc}>
                    {(activeKind === 'repair' ? activityTab : requestFilter) === 'all'
                      ? 'Hãy thử từ khóa khác hoặc xem mục khác.' : 'Hãy thử từ khóa khác hoặc chọn “Tất cả”.'}
                  </Text>
                </>
              )}
            </View>
          )}
          {!searching && filteredCards.length === 0 && emptyNote === 'more-pages' && (
            <View style={styles.emptyContainer}>
              <Ionicons name="layers-outline" size={56} color={colors.muted} />
              <Text style={styles.emptyTitle}>{emptyTitle}</Text>
              <Text style={styles.emptyDesc}>Còn dữ liệu ở các trang tiếp theo. Đang tải thêm để kiểm tra…</Text>
            </View>
          )}
          {!searching && !error && !ordersError && filteredCards.length === 0 && emptyNote === 'no-match' && (
            <View style={styles.emptyContainer}>
              <Image source={CUSTOMER_UI_ARTWORK.emptySearch} style={{ width: 144, height: 112 }} resizeMode="contain" accessible={false} testID="activity-empty-art" />
              <Text style={styles.emptyTitle}>{emptyTitle}</Text>
              <Text style={styles.emptyDesc}>{emptyDescription}</Text>
              {activityTab === 'in_progress' && (
                <TouchableOpacity
                  style={[styles.bookNowBtn, { backgroundColor: colors.primary }]}
                  onPress={() => navigation.navigate('CustomerServices')}
                  accessibilityRole="button"
                >
                  <Ionicons name="add-circle-outline" size={18} color={colors.surface} />
                  <Text style={styles.bookNowText}>Đặt dịch vụ mới</Text>
                </TouchableOpacity>
              )}
            </View>
          )}
          {activeKind === 'repair' && repairCards.map(renderActiveCard)}
          {activeKind === 'request' && staleRequests.length > 0 && (
            <View style={styles.staleCard} testID="stale-requests-banner">
              <View style={styles.staleHead}>
                <View style={styles.staleIcon}><Hourglass size={iconSize.md} strokeWidth={iconStroke} color={colors.tone.warning.text} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.staleTitle} accessibilityLiveRegion="polite">{`${staleRequests.length} yêu cầu chờ thợ quá 24 giờ`}</Text>
                  <Text style={styles.staleDesc}>Chưa có thợ nhận. Bạn có thể tiếp tục chờ, đặt lại lịch hoặc hủy để ngừng tìm thợ.</Text>
                </View>
              </View>
              <Pressable
                testID="stale-requests-cancel-btn"
                accessibilityRole="button"
                accessibilityLabel={`Hủy ${staleRequests.length} yêu cầu chờ quá 24 giờ`}
                accessibilityState={{ disabled: manageBusy }}
                disabled={manageBusy}
                hitSlop={6}
                onPress={cancelStale}
                style={({ pressed }) => [styles.staleBtn, manageBusy && { opacity: 0.5 }, pressed && !manageBusy && { opacity: 0.8 }]}
              >
                <Text style={styles.staleBtnText}>{manageBusy ? 'Đang hủy…' : `Hủy ${staleRequests.length} yêu cầu`}</Text>
              </Pressable>
            </View>
          )}
          {activeKind === 'request' && (
            <VisitGroupsPanel pendingOnly requestFilter={requestFilter} onPendingCounts={onPendingCounts} search={activitySearch} onOpen={(visit) => navigation.navigate('CustomerVisit', { visitGroupId: visit.id })} />
          )}
          {activeKind === 'request' && shownRequests.map(renderActiveCard)}
          {!searching && filteredCards.length > 0 && (activeKind === 'repair' ? repairCards.length === 0 : shownRequests.length === 0 && pendingVisitsShown === 0) && (
            <View style={styles.kindEmpty} testID="activity-kind-empty">
              <Ionicons name={activeKind === 'repair' ? 'construct-outline' : 'calendar-outline'} size={40} color={colors.muted} />
              <Text style={styles.emptyTitle}>{kindEmptyText}</Text>
            </View>
          )}
          {(loadingMore || loadingMoreOrders) && (
            <View style={styles.loadMoreBtn} testID="activity-loading-more" accessibilityLiveRegion="polite">
              <ActivityIndicator size="small" color={colors.primary} />
              <Text style={styles.loadingText}>Đang tải thêm…</Text>
            </View>
          )}
        </ScrollView>
      ) : (
        <>
        {activeKind === 'request' && (
          <VisitGroupsPanel pendingOnly requestFilter={requestFilter} onPendingCounts={onPendingCounts} search={activitySearch} onOpen={(visit) => navigation.navigate('CustomerVisit', { visitGroupId: visit.id })} />
        )}
        {!(activeKind === 'request' && pendingVisitsShown > 0) && (
        <View style={styles.emptyContainer}>
          <Image source={CUSTOMER_UI_ARTWORK.emptySearch} style={{ width: 144, height: 112 }} resizeMode="contain" accessible={false} testID="activity-empty-art" />
          <Text style={styles.emptyTitle}>{emptyTitle}</Text>
          <Text style={styles.emptyDesc}>{emptyDescription}</Text>
          <TouchableOpacity
            style={[styles.bookNowBtn, { backgroundColor: colors.primary }]}
            onPress={() => navigation.navigate('CustomerServices')}
          >
            <Ionicons name="add-circle-outline" size={18} color={colors.surface} />
            <Text style={styles.bookNowText}>Đặt dịch vụ mới</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={onRefresh} disabled={refreshing} accessibilityRole="button" style={styles.retryBtn}>
            <Text style={styles.retryText}>Làm mới</Text>
          </TouchableOpacity>
        </View>
        )}
        </>
      )}
      </View>
      {staleConfirmOpen && (
        <Modal
          visible
          transparent
          animationType={reduceMotion ? 'none' : 'slide'}
          onRequestClose={() => { if (!manageBusy) setStaleConfirmOpen(false); }}
        >
          <View style={styles.manageModalBackdrop}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => { if (!manageBusy) setStaleConfirmOpen(false); }}
              accessibilityLabel="Đóng"
              accessibilityRole="button"
            />
            <View style={[styles.manageModalSheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={styles.manageTitle}>
                {`Hủy ${staleRequests.length} yêu cầu đã chờ quá 24 giờ?`}
              </Text>
              <Text style={styles.meta}>
                Hệ thống sẽ ngừng tìm thợ cho các yêu cầu này.
              </Text>
              {!!staleError && <Text accessibilityRole="alert" style={styles.manageError}>{staleError}</Text>}
              <View style={styles.manageActions}>
                <TouchableOpacity
                  style={[styles.secondaryBtn, { borderColor: colors.border, flex: 1, marginTop: 0 }]}
                  onPress={() => setStaleConfirmOpen(false)}
                  disabled={manageBusy}
                  accessibilityRole="button"
                >
                  <Text style={[styles.secondaryText, { color: colors.text }]}>Quay lại</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  testID="stale-requests-confirm-btn"
                  style={[styles.resumeBtn, { backgroundColor: colors.error, flex: 1, marginTop: 0 }, manageBusy && { opacity: 0.6 }]}
                  onPress={() => { void confirmCancelStale(); }}
                  disabled={manageBusy}
                  accessibilityRole="button"
                >
                  <Text style={styles.resumeText}>
                    {manageBusy ? 'Đang hủy…' : 'Hủy yêu cầu'}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      )}
    </SafeAreaView>
  );
}

const getStyles = (colors: any, spacing: any, fontSize: any) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  keepAlive: { flex: 1 },
  hidden: { display: 'none' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 16,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: colors.text,
  },
  headerCopy: { flex: 1, paddingRight: 12 },
  historyButton: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  historyButtonText: { fontSize: 13, fontWeight: '700', color: colors.primary },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  sectionHeaderSpaced: { marginTop: 8 },
  kindCount: { minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  kindCountText: { fontSize: 12, fontWeight: '700' },
  kindEmpty: { alignItems: 'center', gap: 8, paddingVertical: 32, paddingHorizontal: 24 },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: colors.text },
  sectionCount: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
  draftBannerSlot: { marginHorizontal: 16, marginTop: 12 },
  activityControls: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
    gap: 8,
  },
  searchFilterContainer: {
    flexDirection: 'column',
    paddingHorizontal: 16,
    paddingTop: 16,
    gap: 12,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingHorizontal: 12,
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    fontSize: 14,
    color: colors.text,
  },
  // Two lists as tabs with an underline (the page's main choice); the status filter is a row of chips like Thông báo.
  // Two lists as tabs with an underline (the page's main choice); the status filter is a row of chips like Thông báo.
  kindTabsScroll: { flexGrow: 0, borderBottomWidth: 1, borderBottomColor: colors.border },
  kindTabs: { flexDirection: 'row' },
  kindTab: { paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, borderBottomWidth: 2, borderBottomColor: 'transparent', marginBottom: -1 },
  kindTabActive: { borderBottomColor: colors.primary },
  kindTabText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
  kindTabTextActive: { fontSize: 14, fontWeight: '700', color: colors.primaryStrong ?? colors.primary },
  filterRow: { flexDirection: 'row', gap: 8, paddingRight: 8 },
  filterChip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  filterChipActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  filterChipText: { fontSize: 13, fontWeight: '600', color: colors.textSecondary },
  filterChipTextActive: { fontSize: 13, fontWeight: '700', color: colors.primaryStrong ?? colors.primary },
  scrollContent: {
    padding: 16,
    paddingTop: 12,
  },
  loadingState: {
    flex: 1,
  },
  loadingText: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
    marginTop: 16,
    marginBottom: 8,
  },
  emptyDesc: {
    fontSize: 13,
    color: colors.primary,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 16,
  },
  bookNowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 14,
  },
  bookNowText: {
    color: colors.surface,
    fontSize: 14,
    fontWeight: '600',
  },
  retryBtn: {
    padding: 12,
    marginTop: 8,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  errorBanner: {
    padding: 16,
    marginBottom: 12,
    gap: 8,
    alignItems: 'center',
    // A load error is a warning (red), not a note (yellow).
    backgroundColor: colors.tone.danger.bg,
    borderRadius: 12,
  },
  loadMoreBtn: {
    padding: 16,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverageText: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingVertical: 4,
  },
  resumeBtn: {
    marginTop: 12,
    paddingVertical: 12,
    minHeight: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resumeText: {
    color: '#FFFFFF', // chữ trên nút nền primary/error, luôn trắng bất kể theme
    fontSize: 14,
    fontWeight: '600',
  },
  secondaryBtn: {
    marginTop: 8,
    paddingVertical: 12,
    minHeight: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  secondaryText: {
    fontSize: 14,
    fontWeight: '600',
  },
  manageActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  requestOptions: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, paddingTop: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  cardActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    gap: 8,
    marginTop: 8,
  },
  staleCard: { padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.tone.warning.fg, backgroundColor: colors.tone.warning.bg, gap: 12 },
  staleHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  staleIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  staleTitle: { fontSize: 15, fontWeight: '700', color: colors.tone.warning.text },
  staleDesc: { marginTop: 2, fontSize: 13, lineHeight: 18, color: colors.textSecondary },
  staleBtn: { minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.tone.warning.fg },
  staleBtnText: { fontSize: 14, fontWeight: '600', color: colors.tone.warning.text },
  pillBtn: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 1,
  },
  pillBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  managePanel: {
    marginTop: 12,
    padding: 12,
    borderRadius: 10,
    backgroundColor: colors.background,
    gap: 8,
  },
  manageModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'flex-end',
  },
  manageModalSheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 8,
    maxHeight: '85%',
  },
  manageTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  manageInput: {
    minHeight: 72,
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    textAlignVertical: 'top',
  },
  manageError: {
    color: colors.tone.danger.text,
    fontSize: 12,
    fontWeight: '600',
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    marginBottom: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cardInfo: {
    flex: 1,
    gap: 6,
  },
  title: {
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '700',
    color: colors.text,
  },
  meta: {
    fontSize: 13,
    color: colors.textSecondary,
    marginBottom: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  rowIcon: { marginTop: 2 },
  metaSplitRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 },
  metaRowFit: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, flexShrink: 1 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  orderCodeChip: {
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    backgroundColor: colors.background,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  cardCode: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  orderFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.divider,
  },
  orderPriceBlock: { gap: 1 },
  orderPriceLabel: { fontSize: 11, lineHeight: 15, color: colors.textSecondary, fontWeight: '500' },
  amount: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.primaryStrong ?? colors.primary, fontVariant: ['tabular-nums'] },
  orderDetailCue: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  orderDetailCueText: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.primaryStrong ?? colors.primary },
  metaRowText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    color: colors.textSecondary,
  },
  noteText: {
    fontStyle: 'italic',
  },
  waitingNote: {
    marginTop: 4,
    padding: 8,
    borderRadius: 8,
    backgroundColor: colors.primarySoft,
  },
  waitingNoteText: {
    fontSize: 12,
    color: colors.primary,
    fontWeight: '600',
  },
});
