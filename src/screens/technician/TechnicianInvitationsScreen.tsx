// src/screens/technician/TechnicianInvitationsScreen.tsx
//
// Technician PENDING invitation inbox — P2. Main tab ("Lời mời").
// Shows only live PENDING invitations from GET /invitations/my.
// Privacy: only allowed preview fields (province/district/service/quantity/urgency/time) are rendered.
// Accept/Decline: single in-flight lock per invitation to prevent duplicate POST on tap or retry.
// On ACCEPT: offer the existing Technician area only after a real order id is returned.
// Ambiguous responses remain locked while GET reconciliation cannot resolve them.
import { WarrantyInvitations } from './warranty/WarrantyInvitations';
import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  RefreshControl,
  Switch,
  StatusBar,
  BackHandler,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlertTriangle, ArrowUpRight, CheckCircle2, ChevronDown, ChevronUp, Clock, FileText, Image as ImageIcon, Info, Layers, MailOpen, MapPin, RefreshCw, Wrench, Zap } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { UserRole, type RootStackParamList } from '../../types';
import { useAuthStore } from '../../store/auth.store';
import PhoneVerifyNotice from '../../components/account/PhoneVerifyNotice';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';
import { useBadgeStore } from '../../store/badge.store';
import { createInvitationInbox, initialInboxState, isActionable } from './invitation-inbox';
import { invitationClosedLabel, invitationCountdown, invitationDistanceText, sortInvitationsForDisplay } from './invitation-view';
import { type StatusView } from './technician-status';
import { bookingsApi, type InvitationItem } from '../../api/bookings.api';
import { ordersApi } from '../../api/orders.api';
import { clearApiCache } from '../../api/client';
import { iconSize, iconStroke, useAppTheme } from '../../constants/theme';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import { useScrollHideTabBar } from '../../hooks/useScrollHideTabBar';
import { useTechnicianAvailability } from '../../hooks/useTechnicianAvailability';
import { sessionLabel } from '../../utils/booking-session';
import { isSameVnDay, vnDateTimeString, vnTimeString } from '../../utils/vn-time';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import StatusBadge from '../../components/StatusBadge';
import BackButton from '../../components/BackButton';
import InvitationJobDetails from '../../components/technician/InvitationJobDetails';
import CustomerRiskBadge from '../../components/technician/CustomerRiskBadge';
import InvitationDecisionView from '../../features/order-flow/technician/InvitationDecisionView';
import GuaranteeIndicator from '../../components/technician/GuaranteeIndicator';
import PreAcceptSheet, { needsPreAccept, preAcceptPrint } from '../../components/technician/PreAcceptSheet';
import PillText from '../../components/PillText';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

// Floating GlassTabBar: 64pt pill + breathing room, plus the bottom inset (min 16).
const TAB_BAR_CLEARANCE = 64 + 16;
const TICK_MS = 30000;
const NOTICE_MS = 5000;

const VN_DATETIME = { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' } as const;
const VN_TIME = { hour: '2-digit', minute: '2-digit' } as const;

function formatWindow(start: string | null | undefined, end: string | null | undefined): string {
  if (!start && !end) return '';
  if (!end) return vnDateTimeString(start!, VN_DATETIME);
  if (!start) return vnDateTimeString(end, VN_DATETIME);
  return isSameVnDay(start, end)
    ? `${vnDateTimeString(start, VN_DATETIME)} – ${vnTimeString(end, VN_TIME)}`
    : `${vnDateTimeString(start, VN_DATETIME)} – ${vnDateTimeString(end, VN_DATETIME)}`;
}

export default function TechnicianInvitationsScreen() {
  const { colors, isDark } = useAppTheme();
  const styles = getStyles(colors);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NavProp>();
  const availability = useTechnicianAvailability();
  const reduceMotion = useReduceMotion();
  const handleScroll = useScrollHideTabBar();
  const setPendingInvitations = useBadgeStore((s) => s.setPendingInvitations);
  const [state, setState] = useState(initialInboxState);
  const controllerRef = useRef<ReturnType<typeof createInvitationInbox> | null>(null);
  if (controllerRef.current === null) {
    controllerRef.current = createInvitationInbox(bookingsApi, {
      getMyOrdersPage: ordersApi.getTechnicianJobsPage,
      getOrder: ordersApi.getTechnicianOrder,
    }, setState, (notice) => {
      if (!notice.orderId) { Alert.alert(notice.title, notice.message); return; }
      // #383: an accepted job always says so and offers the way to it (the banner below stays as well).
      const orderId = notice.orderId;
      Alert.alert('Đã nhận việc', 'Đơn đã chuyển sang mục Công việc. Mở đơn để chuẩn bị di chuyển.', [
        { text: 'Để sau', style: 'cancel' },
        { text: 'Xem công việc', onPress: () => navigation.navigate('TechnicianOrderDetail', { serviceOrderId: orderId }) },
      ]);
    }, {
      getUserId: () => {
        const session = useAuthStore.getState();
        return session.isAuthenticated && session.user?.role === UserRole.TECHNICIAN
          ? session.user.id : null;
      },
      getSessionKey: () => {
        const session = useAuthStore.getState();
        return session.isAuthenticated && session.user ? `${session.user.id}:${session.sessionGeneration}` : null;
      },
      subscribe: (listener) => useAuthStore.subscribe(listener),
    });
  }
  const controller = controllerRef.current;
  const { invitations, loading, error, actionInFlight, acceptedOrderId, recoveryPending } = state;
  const warrantyWaiting = useBadgeStore((badge) => badge.pendingWarranty) ?? 0;
  // Spinner only for a user pull; focus/poll reloads are silent (controller `refreshing` would shift the list).
  const [pulling, setPulling] = useState(false);
  useFocusEffect(useCallback(() => {
    void controller.focus();
    return () => controller.blur();
  }, [controller]));

  useLiveRefresh(['invitation:updated'], () => { void controller.load(); }, undefined, { pollMs: 30_000 });

  // Re-evaluate countdowns/expiry while focused. Deadlines come from the server (`expiresAt`).
  const [now, setNow] = useState(() => Date.now());
  const [reviewingInvitationId, setReviewingInvitationId] = useState<string | null>(null);
  const [openDevices, setOpenDevices] = useState<Record<string, boolean>>({});
  // After the technician answers, the detail closes by itself and a notice shows for 5 s.
  const [responded, setResponded] = useState<{ id: string; action: 'ACCEPT' | 'DECLINE' } | null>(null);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  useFocusEffect(useCallback(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []));

  // `now` is a dependency on purpose: re-sort/re-count when a deadline passes.
  const sorted = useMemo(
    () => (now > 0 ? sortInvitationsForDisplay(invitations) : invitations),
    [invitations, now],
  );
  const liveCount = useMemo(
    () => (now > 0 ? invitations.filter(isActionable).length : 0),
    [invitations, now],
  );
  const totalWaiting = liveCount + warrantyWaiting;
  // T03 focused scene (UX01A, Main M2T-20261011-011): local view-only selector.
  // When set, the viewport shows only that invitation; Back only clears this
  // selector, never POSTs, reloads or mutates controller/nav/API state.
  const responseGone = !!responded && !loading && !invitations.some((inv) => inv.id === responded.id);
  const noticeKey = acceptedOrderId
    ? `accept:${acceptedOrderId}`
    : responseGone && responded.action === 'DECLINE' ? `decline:${responded.id}` : null;
  useEffect(() => {
    if (!noticeKey) return;
    const timer = setTimeout(() => setDismissedKey(noticeKey), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [noticeKey]);
  const showAccepted = !!acceptedOrderId && dismissedKey !== noticeKey;
  const showDeclined = !!noticeKey && noticeKey.startsWith('decline:') && dismissedKey !== noticeKey;
  const focusedInvitation = reviewingInvitationId
    ? (sorted.find((inv) => inv.id === reviewingInvitationId) ?? null)
    : null;
  const isFocused = reviewingInvitationId !== null && !(responseGone && responded.id === reviewingInvitationId);
  const focusedMissing = isFocused && !loading && !error && focusedInvitation === null;
  const hasFocusedBanners = !!(
    availability.isAvailable === false ||
    showDeclined ||
    (showAccepted && acceptedOrderId) ||
    recoveryPending
  );
  useEffect(() => {
    if (!isFocused) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setReviewingInvitationId(null);
      return true;
    });
    return () => sub.remove();
  }, [isFocused]);
  // Keep the tab badge in step with what this screen shows (only once a real load finished).
  useEffect(() => {
    if (!loading && !error) setPendingInvitations(liveCount);
  }, [loading, error, liveCount, setPendingInvitations]);

  const onRefresh = () => { void controller.load(); };
  const onPull = () => {
    setPulling(true);
    void controller.load().finally(() => setPulling(false));
  };
  const respond = (inv: InvitationItem, action: 'ACCEPT' | 'DECLINE') => {
    setResponded({ id: inv.id, action });
    // Haptic nudge only; skipped when the OS Reduce Motion setting is on.
    // The mutation guard and controller flow below stay unchanged.
    if (!reduceMotion) {
      void Haptics.impactAsync(
        action === 'ACCEPT' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Heavy
      );
    }
    void controller.respond(inv.id, action);
  };

  // One sheet before every accept: what is known about the guarantee, and a way to reach the customer. Once confirmed it is
  // not repeated for the same facts; a change of risk, guarantee or invitation shows it again.
  const [sheetInvitation, setSheetInvitation] = useState<InvitationItem | null>(null);
  const confirmedPrints = useRef(new Set<string>());
  // The sheet keeps the invitation it was opened for. A read that failed empties the list but says nothing about the
  // invitation, so the sheet stays (with the last facts); a good read without it, or its deadline, closes it for good.
  const listUnread = !!error || ((loading || state.refreshing) && invitations.length === 0);
  const liveSheetInvitation = sheetInvitation ? sorted.find((inv) => inv.id === sheetInvitation.id) ?? null : null;
  const shownInvitation = liveSheetInvitation ?? (listUnread ? sheetInvitation : null);
  const preAccept = shownInvitation && isActionable(shownInvitation) ? shownInvitation : null;
  if (preAccept !== sheetInvitation) setSheetInvitation(preAccept);
  const requestAccept = (inv: InvitationItem) => {
    if (needsPreAccept(inv) && !confirmedPrints.current.has(preAcceptPrint(inv))) {
      setSheetInvitation(inv);
      // Asked again from the server: the cached answer would only repeat "unknown".
      if (inv.guaranteeStatus === 'UNKNOWN') { clearApiCache(); void controller.load(); }
      return;
    }
    respond(inv, 'ACCEPT');
  };

  // The service names the device; the stored label ("Máy 1") only repeats the number.
  const deviceName = (d: NonNullable<InvitationItem['visitDevices']>[number]) => d.booking.serviceName || d.deviceLabel || 'Thiết bị';

  const renderItem = ({ item: inv }: { item: InvitationItem }) => {
    const actionable = isActionable(inv);
    const inFlight = actionInFlight[inv.id];
    const b = inv.booking;
    const devices = inv.visitDevices;
    const serviceName = devices ? `Lượt sửa ${devices.length} thiết bị` : b?.serviceName ?? 'Chưa xác định dịch vụ';
    const countdown = actionable ? invitationCountdown(inv.expiresAt, now) : null;
    // A missing/invalid deadline is not evidence of expiry. Display only;
    // the existing controller still decides whether a response is allowed.
    const knownStatus = ['PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED'].includes(inv.status);
    const knownDeadline = inv.expiresAt !== null && Number.isFinite(Date.parse(inv.expiresAt));
    const closedView: StatusView = {
      label: !knownStatus || (inv.status === 'PENDING' && !knownDeadline)
        ? 'Chưa xác định' : invitationClosedLabel(inv.status),
      tone: 'neutral', icon: 'XCircle',
    };
    const statusView: StatusView = actionable
      ? { label: inFlight ? 'Đang xác minh phản hồi' : 'Đang chờ quyết định', tone: 'warning', icon: 'Clock' }
      : closedView;
    const countdownView: StatusView | null = countdown
      ? { label: countdown.label, tone: countdown.urgent ? 'danger' : 'warning', icon: 'Clock' }
      : null;
    const location = [b?.district, b?.province].filter(Boolean).join(', ');
    const distance = invitationDistanceText(b?.distanceBand);
    // Same wording as the web: "Buổi sáng (8:00 - 12:00), 21/10/2026" / "Tới ngay"; older bookings keep the plain window.
    const timeWindow = b && (b.bookingMode || b.slot)
      ? sessionLabel({ bookingMode: b.bookingMode, slot: b.slot, start: b.preferredStartAt })
      : formatWindow(b?.preferredStartAt, b?.preferredEndAt);
    const priority = `Ưu tiên số ${inv.priorityOrder}`;
    const reviewing = reviewingInvitationId === inv.id;

    return (
      // Privacy: only allowlisted preview fields are rendered.
      <View style={[styles.card, reviewing ? styles.detailCard : null]}>
        {reviewing ? (
          <View style={styles.detailHeroCard}>
            <View style={styles.detailHeroTop}>
              <StatusBadge view={statusView} />
              {actionable ? <Text style={styles.priorityText}>{priority}</Text> : null}
            </View>
            <View style={styles.detailTitleRow}>
              <View
                testID="invitation-service-art"
                style={styles.detailIconPlate}
                accessible={false}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <Wrench size={24} color={colors.primaryStrong} strokeWidth={1.75} />
              </View>
              <Text style={[styles.serviceName, styles.detailServiceName]} accessibilityRole="header">
                {serviceName}
              </Text>
            </View>
            {inv.customerHighRisk ? <CustomerRiskBadge context="invitation" testID={`invitation-risk-${inv.id}`} /> : null}
            <GuaranteeIndicator value={inv} highRisk={inv.customerHighRisk === true} testID={`invitation-guarantee-${inv.id}`} />
            {devices ? (
              <View testID={`invitation-visit-${inv.id}`} style={[styles.visitNoteBox, { backgroundColor: colors.tone.info.bg }]}>
                <Info size={16} color={colors.tone.info.fg} strokeWidth={1.75} style={styles.rowIcon} />
                <Text style={[styles.visitNoteText, { color: colors.tone.info.text }]}>
                  Nhận lời mời là nhận cả {devices.length} thiết bị, cùng địa chỉ và buổi hẹn. Mỗi máy báo giá riêng, khách duyệt máy nào thì sửa máy đó.
                </Text>
              </View>
            ) : null}
            <View
              style={[styles.deadlineBox, { backgroundColor: countdown?.urgent ? colors.tone.danger.bg : colors.tone.warning.bg }]}
              testID="invitation-deadline"
            >
              <Clock size={20} color={countdown?.urgent ? colors.tone.danger.fg : colors.tone.warning.fg} strokeWidth={1.75} />
              <View style={styles.deadlineText}>
                <Text style={styles.fieldLabel}>Hạn phản hồi</Text>
                <Text style={styles.deadlineValue}>{knownDeadline ? vnDateTimeString(inv.expiresAt!, VN_DATETIME) : 'Chưa xác định'}</Text>
              </View>
              {countdownView ? <StatusBadge view={countdownView} /> : null}
            </View>
          </View>
        ) : (
          /* Native fallback, not a photograph of the requested service.
              The prototype's DOM appliance art is not a native approved asset. */
          <View
            testID="invitation-service-art"
            style={styles.serviceArt}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <View style={styles.artIconPlate}>
              <Wrench size={40} color={colors.primaryStrong} strokeWidth={1.5} />
            </View>
          </View>
        )}

        <View style={[styles.cardContent, reviewing ? styles.detailContent : null]}>
          {!reviewing && (
            <>
              <View style={styles.badgeRow}>
                <StatusBadge view={statusView} />
                {countdownView ? <StatusBadge view={countdownView} /> : null}
              </View>
              {actionable ? <Text style={styles.priorityText}>{priority}</Text> : null}
              <Text style={styles.serviceName} accessibilityRole="header">
                {serviceName}
              </Text>
              {devices ? (
                <View testID={`invitation-visit-${inv.id}`} style={{ gap: 4 }}>
                  {devices.map((d) => (
                    <Text key={d.sequence} style={styles.fieldValue}>{`Máy ${d.sequence}: ${deviceName(d)}`}</Text>
                  ))}
                </View>
              ) : null}
            </>
          )}

          {reviewing ? (
            <View style={styles.previewDetails}>
              <View style={styles.groupedInfoCard}>
                <View style={styles.groupedInfoRow}>
                  <MapPin size={18} color={colors.primaryStrong} strokeWidth={1.75} style={styles.rowIcon} />
                  <View style={styles.tileBody}>
                    <Text style={styles.fieldLabel}>Khu vực được phép xem</Text>
                    <Text style={styles.fieldValue}>{location || 'Chưa xác định'}</Text>
                    {distance ? <Text style={styles.fieldValue} testID="invitation-detail-distance">{distance}</Text> : null}
                  </View>
                </View>
                <View style={[styles.groupedInfoRow, styles.groupedDivider]}>
                  <Clock size={18} color={colors.primaryStrong} strokeWidth={1.75} style={styles.rowIcon} />
                  <View style={styles.tileBody}>
                    <Text style={styles.fieldLabel}>Khung giờ mong muốn</Text>
                    <Text style={styles.fieldValue}>{timeWindow || 'Chưa xác định'}</Text>
                  </View>
                </View>
                {!devices && (
                  <View style={[styles.groupedInfoRow, styles.groupedDivider]}>
                    <Layers size={18} color={colors.primaryStrong} strokeWidth={1.75} style={styles.rowIcon} />
                    <View style={styles.tileBody}>
                      <Text style={styles.fieldLabel}>Số lượng</Text>
                      <Text style={styles.fieldValue}>{b?.quantity != null ? String(b.quantity) : 'Chưa xác định'}</Text>
                    </View>
                  </View>
                )}
              </View>
              {devices
                ? (
                  <>
                    <Text accessibilityRole="header" style={styles.detailSubheading}>
                      {`Danh sách thiết bị (${devices.length})`}
                    </Text>
                    {devices.map((d) => {
                      // Folded at first: a visit of several devices is long, and each device opens on its own.
                      const key = `${inv.id}-${d.sequence}`;
                      const open = !!openDevices[key];
                      const Chevron = open ? ChevronUp : ChevronDown;
                      return (
                        <View key={d.sequence} style={styles.deviceSection} testID={`invitation-device-${d.sequence}`}>
                          <TouchableOpacity
                            testID={`invitation-device-toggle-${d.sequence}`}
                            style={styles.deviceHead}
                            onPress={() => setOpenDevices((current) => ({ ...current, [key]: !current[key] }))}
                            activeOpacity={0.8}
                            accessibilityRole="button"
                            accessibilityLabel={`Máy ${d.sequence}: ${deviceName(d)}`}
                            accessibilityHint={open ? 'Thu gọn chi tiết máy' : 'Mở chi tiết máy'}
                            accessibilityState={{ expanded: open }}
                          >
                            <Text style={styles.deviceHeading}>{`Máy ${d.sequence}: ${deviceName(d)}`}</Text>
                            <Chevron size={20} color={colors.textSecondary} strokeWidth={1.75} />
                          </TouchableOpacity>
                          {open && (
                            <View style={styles.deviceBody} testID={`invitation-device-body-${d.sequence}`}>
                              <InvitationJobDetails booking={d.booking} hidePrivacyNote />
                            </View>
                          )}
                        </View>
                      );
                    })}
                  </>
                )
                : b ? <InvitationJobDetails booking={b} hidePrivacyNote /> : null}
            </View>
          ) : (
            <>
              {inv.customerHighRisk ? <CustomerRiskBadge context="invitation" testID={`invitation-risk-${inv.id}`} /> : null}
            <GuaranteeIndicator value={inv} highRisk={inv.customerHighRisk === true} testID={`invitation-guarantee-${inv.id}`} />
              <View style={styles.metaRow}>
                <MapPin size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
                <Text style={styles.metaText}>{[location || 'Khu vực chưa xác định', distance].filter(Boolean).join(' · ')}</Text>
              </View>
              {!devices && b?.description ? (
                <View style={styles.metaRow}>
                  <FileText size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
                  <Text style={styles.metaText} numberOfLines={2} testID="invitation-description">{b.description}</Text>
                </View>
              ) : null}
              <View style={styles.metaRow}>
                <Clock size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
                <Text style={styles.metaText}>{timeWindow || 'Khung giờ chưa xác định'}</Text>
              </View>
              {!devices && b?.quantity != null ? <Text style={styles.fieldValue}>{`Số lượng: ${b.quantity}`}</Text> : null}
              {!devices && (
              <View style={styles.badgeRow}>
                {b?.media?.length ? (
                  <View style={styles.mediaChip} testID="invitation-media-chip">
                    <ImageIcon size={14} color={colors.primaryStrong} strokeWidth={1.75} />
                    <PillText style={styles.mediaChipText}>{`${b.media.length} ảnh/video của khách`}</PillText>
                  </View>
                ) : null}
              </View>
              )}
            </>
          )}

          {!!inFlight && (
            <Text style={styles.lockText} accessibilityLiveRegion="polite">
              Đã gửi phản hồi. Nếu chờ lâu, kéo xuống để kiểm tra lại; lời mời tạm khóa để tránh gửi trùng.
            </Text>
          )}

          {/* Review trước khi Accept/Decline; mutation guard vẫn giữ nguyên. */}
          {actionable && !reviewing && (
            <TouchableOpacity
              style={[styles.reviewBtn, inFlight ? styles.btnDisabled : null]}
              disabled={!!inFlight}
              onPress={() => setReviewingInvitationId(inv.id)}
              accessibilityRole="button"
              accessibilityLabel={`Xem và quyết định lời mời ${serviceName}`}
              accessibilityHint="Mở thông tin xem trước ngay trong màn Lời mời"
              accessibilityState={{ disabled: !!inFlight, expanded: false }}
            >
              <Text style={styles.reviewBtnText}>Xem & quyết định</Text>
              <ArrowUpRight size={20} color={colors.surface} strokeWidth={2} />
            </TouchableOpacity>
          )}

          {reviewing && (
            <InvitationDecisionView
              invitation={inv}
              actionable={actionable}
              closedLabel={closedView.label}
              countdownLabel={countdown?.label ?? null}
              countdownUrgent={countdown?.urgent ?? false}
              inFlight={inFlight ?? null}
              onAccept={() => requestAccept(inv)}
              onContact={inv.contactAvailable ? () => setSheetInvitation(inv) : undefined}
              onDecline={() => respond(inv, 'DECLINE')}
            />
          )}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {isFocused ? (
        <View style={styles.topBar}>
          <BackButton onPress={() => setReviewingInvitationId(null)} label="Quay lại danh sách lời mời" />
          <Text style={styles.topBarTitle} accessibilityRole="header">Chi tiết lời mời</Text>
          <View style={styles.topBarSpacer} />
        </View>
      ) : (
        // Main tab: same header as the other tabs (no back, left-aligned page title).
        <View style={styles.tabHeader}>
          <Text style={styles.tabTitle} accessibilityRole="header">Lời mời</Text>
          {!loading && !error && (
            <Text style={styles.headerSubtitle}>
              {totalWaiting > 0 ? `${totalWaiting} lời mời chờ xác nhận` : 'Không có lời mời chờ xác nhận'}
            </Text>
          )}
        </View>
      )}

      <PreAcceptSheet
        invitation={preAccept}
        busy={!!preAccept && !!actionInFlight[preAccept.id]}
        stale={!liveSheetInvitation}
        onClose={() => setSheetInvitation(null)}
        onAccept={() => {
          if (!preAccept) return;
          confirmedPrints.current.add(preAcceptPrint(preAccept));
          setSheetInvitation(null);
          respond(preAccept, 'ACCEPT');
        }}
        onDecline={() => {
          if (!preAccept) return;
          setSheetInvitation(null);
          respond(preAccept, 'DECLINE');
        }}
        onOpenChat={(conversationId) => {
          setSheetInvitation(null);
          navigation.navigate('ChatThread', { conversationId, counterpartName: 'Khách hàng', serviceName: preAccept?.booking?.serviceName ?? undefined });
        }}
      />
      <PhoneVerifyNotice purpose="accept" inset />
      <FlatList
        data={loading || error ? [] : isFocused ? (focusedInvitation ? [focusedInvitation] : []) : sorted}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        extraData={[now, reviewingInvitationId]}
        onScroll={reduceMotion ? undefined : handleScroll}
        scrollEventThrottle={16}
        contentContainerStyle={[
          (loading || error ? true : isFocused ? !focusedInvitation : sorted.length === 0) ? styles.emptyFlex : styles.listContent,
          isFocused && !hasFocusedBanners ? { paddingTop: 16 } : null,
          { paddingBottom: TAB_BAR_CLEARANCE + Math.max(insets.bottom, 16) },
        ]}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} />}
        ListHeaderComponent={
          isFocused ? (hasFocusedBanners ? (
            <View style={styles.headerStack}>

            {availability.isAvailable === false && (
                <View style={[styles.banner, { backgroundColor: colors.tone.warning.bg }]}>
                  <AlertTriangle size={18} color={colors.tone.warning.fg} strokeWidth={1.75} />
                  <Text style={[styles.bannerText, { color: colors.tone.warning.text }]}>
                    Bạn đang tạm dừng nhận đơn mới.
                  </Text>
                  <TouchableOpacity
                    onPress={availability.toggle}
                    disabled={availability.toggling}
                    style={styles.bannerAction}
                    accessibilityRole="button"
                    accessibilityLabel="Bật lại nhận đơn mới"
                    accessibilityState={{ disabled: availability.toggling, busy: availability.toggling }}
                  >
                    {availability.toggling ? (
                      <ActivityIndicator size="small" color={colors.tone.warning.text} />
                    ) : (
                      <Text style={[styles.bannerActionText, { color: colors.tone.warning.text }]}>Bật lại</Text>
                    )}
                  </TouchableOpacity>
                </View>
              )}

              {showDeclined ? (
                <View style={[styles.banner, { backgroundColor: colors.tone.info.bg }]} accessibilityLiveRegion="polite">
                  <Info size={18} color={colors.tone.info.fg} strokeWidth={1.75} />
                  <Text style={[styles.bannerText, { color: colors.tone.info.text }]}>Đã từ chối lời mời.</Text>
                </View>
              ) : null}
              {showAccepted && acceptedOrderId ? (
                <View style={[styles.acceptedCard, { backgroundColor: colors.tone.success.bg }]}>
                  <View style={styles.acceptedTitleRow}>
                    <CheckCircle2 size={18} color={colors.tone.success.fg} strokeWidth={1.75} />
                    <Text style={[styles.acceptedTitle, { color: colors.tone.success.text }]}>Đã xác minh đơn vừa nhận</Text>
                  </View>
                  <Text style={[styles.acceptedText, { color: colors.tone.success.text }]}>
                    Đây là đơn đang được giao cho tài khoản kỹ thuật viên hiện tại.
                  </Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Xem đơn vừa nhận"
                    style={styles.acceptedButton}
                    onPress={() =>
                      navigation.navigate('TechnicianOrderDetail', {
                        serviceOrderId: acceptedOrderId,
                      })
                    }
                  >
                    <Text style={styles.acceptedButtonText}>Xem đơn vừa nhận</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              {recoveryPending ? (
                <View style={[styles.banner, { backgroundColor: colors.tone.warning.bg }]} accessibilityLiveRegion="polite">
                  <RefreshCw size={18} color={colors.tone.warning.fg} strokeWidth={1.75} />
                  <Text style={[styles.bannerText, { color: colors.tone.warning.text }]}>
                    Kết quả nhận việc chưa xác định. Kéo xuống làm mới khi có mạng, không cần nhận lại.
                  </Text>
                </View>
              ) : null}
            </View>
          ) : undefined) : (
          <View style={styles.headerStack}>
            {availability.autoAccept !== null && (
              <View style={styles.autoCard}>
                <View
                  style={[styles.autoTile, !availability.autoAccept && styles.autoTileOff]}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                >
                  <Zap
                    size={18}
                    color={availability.autoAccept ? colors.primaryStrong : colors.textSecondary}
                    strokeWidth={iconStroke}
                  />
                </View>
                <View style={styles.autoBody}>
                  <View style={styles.autoTitleRow}>
                    <Text style={styles.autoLabel}>Tự nhận việc</Text>
                    <View style={[styles.autoStatusPill, { backgroundColor: availability.autoAccept ? colors.tone.success.bg : colors.tone.neutral.bg }]}>
                      <PillText style={[styles.autoStatusText, { color: availability.autoAccept ? colors.tone.success.text : colors.tone.neutral.text }]}>
                        {availability.autoAccept ? 'Đang bật' : 'Đang tắt'}
                      </PillText>
                    </View>
                  </View>
                  <Text style={styles.autoHint}>
                    {availability.togglingAuto
                      ? 'Đang cập nhật…'
                      : availability.autoAccept
                        ? 'Hệ thống tự động nhận đơn phù hợp khi bạn rảnh'
                        : 'Bật để tự động nhận đơn phù hợp khi bạn rảnh'}
                  </Text>
                </View>
                <Switch
                  value={availability.autoAccept}
                  disabled={availability.togglingAuto}
                  trackColor={{ false: colors.border, true: colors.primaryStrong }}
                  onValueChange={() => { void availability.toggleAutoAccept().then((ok) => { if (ok) onRefresh(); }); }}
                  accessibilityRole="switch"
                  accessibilityLabel="Tự nhận việc"
                  accessibilityState={{ checked: availability.autoAccept, disabled: availability.togglingAuto }}
                  accessibilityHint={availability.togglingAuto ? 'Đang cập nhật tự nhận việc' : 'Bật hoặc tắt tự động nhận đơn phù hợp'}
                />
              </View>
            )}


            {availability.isAvailable === false && (
              <View style={[styles.banner, { backgroundColor: colors.tone.warning.bg }]}>
                <AlertTriangle size={18} color={colors.tone.warning.fg} strokeWidth={1.75} />
                <Text style={[styles.bannerText, { color: colors.tone.warning.text }]}>
                  Bạn đang tạm dừng nhận đơn mới.
                </Text>
                <TouchableOpacity
                  onPress={availability.toggle}
                  disabled={availability.toggling}
                  style={styles.bannerAction}
                  accessibilityRole="button"
                  accessibilityLabel="Bật lại nhận đơn mới"
                  accessibilityState={{ disabled: availability.toggling, busy: availability.toggling }}
                >
                  {availability.toggling ? (
                    <ActivityIndicator size="small" color={colors.tone.warning.text} />
                  ) : (
                    <Text style={[styles.bannerActionText, { color: colors.tone.warning.text }]}>Bật lại</Text>
                  )}
                </TouchableOpacity>
              </View>
            )}

            {showDeclined ? (
              <View style={[styles.banner, { backgroundColor: colors.tone.info.bg }]} accessibilityLiveRegion="polite">
                <Info size={18} color={colors.tone.info.fg} strokeWidth={1.75} />
                <Text style={[styles.bannerText, { color: colors.tone.info.text }]}>Đã từ chối lời mời.</Text>
              </View>
            ) : null}
            {showAccepted && acceptedOrderId ? (
              <View style={[styles.acceptedCard, { backgroundColor: colors.tone.success.bg }]}>
                <View style={styles.acceptedTitleRow}>
                  <CheckCircle2 size={18} color={colors.tone.success.fg} strokeWidth={1.75} />
                  <Text style={[styles.acceptedTitle, { color: colors.tone.success.text }]}>Đã xác minh đơn vừa nhận</Text>
                </View>
                <Text style={[styles.acceptedText, { color: colors.tone.success.text }]}>
                  Đây là đơn đang được giao cho tài khoản kỹ thuật viên hiện tại.
                </Text>
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Xem đơn vừa nhận"
                  style={styles.acceptedButton}
                  onPress={() =>
                    navigation.navigate('TechnicianOrderDetail', {
                      serviceOrderId: acceptedOrderId,
                    })
                  }
                >
                  <Text style={styles.acceptedButtonText}>Xem đơn vừa nhận</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            {recoveryPending ? (
              <View style={[styles.banner, { backgroundColor: colors.tone.warning.bg }]} accessibilityLiveRegion="polite">
                <RefreshCw size={18} color={colors.tone.warning.fg} strokeWidth={1.75} />
                <Text style={[styles.bannerText, { color: colors.tone.warning.text }]}>
                  Kết quả nhận việc chưa xác định. Kéo xuống làm mới khi có mạng, không cần nhận lại.
                </Text>
              </View>
            ) : null}

            <WarrantyInvitations />

            {!loading && !error && sorted.length > 0 && (
              <Text accessibilityRole="header" style={styles.sectionHeading}>
                Lời mời nhận đơn ({liveCount})
              </Text>
            )}
          </View>
          )}
        ListEmptyComponent={focusedMissing ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconPlate} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <MailOpen size={30} color={colors.primaryStrong} strokeWidth={1.75} />
            </View>
            <Text style={styles.emptyTitle} accessibilityRole="header">Không còn lời mời hợp lệ</Text>
            <Text style={styles.emptyDesc}>
              Lời mời bạn đang xem đã thay đổi hoặc hết hiệu lực. Quay lại để xem danh sách mới nhất.
            </Text>
            <TouchableOpacity
              style={styles.refreshBtn}
              onPress={onRefresh}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Làm mới danh sách lời mời"
            >
              <RefreshCw size={16} color={colors.primaryStrong} strokeWidth={iconStroke} />
              <Text style={styles.refreshBtnText}>Làm mới</Text>
            </TouchableOpacity>
          </View>
        ) : loading ? (
          <View style={styles.skeletonWrap}>
            <Text style={styles.loadingText}>Đang tải…</Text>
            <CustomerSkeleton variant="booking" />
          </View>
        ) : error ? (
          <View style={[styles.banner, { backgroundColor: colors.tone.danger.bg }]} accessibilityLiveRegion="polite">
            <AlertTriangle size={20} color={colors.tone.danger.fg} strokeWidth={1.75} />
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity
              style={styles.retryBtn}
              onPress={onRefresh}
              accessibilityRole="button"
              accessibilityLabel="Thử tải lại danh sách lời mời"
            >
              <Text style={styles.retryBtnText}>Thử lại</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconPlate} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <MailOpen size={30} color={colors.primaryStrong} strokeWidth={1.75} />
            </View>
            <Text style={styles.emptyTitle} accessibilityRole="header">
              {warrantyWaiting > 0 ? 'Chưa có lời mời nhận đơn' : 'Chưa có lời mời nào'}
            </Text>
            <Text style={styles.emptyDesc}>
              {availability.isAvailable === false
                ? 'Bạn đang tạm dừng nhận đơn mới. Hãy bật lại nhận đơn để tiếp nhận yêu cầu mới.'
                : 'Hệ thống sẽ gửi thông báo ngay khi có đơn phù hợp quanh khu vực của bạn.'}
            </Text>
            <TouchableOpacity
              style={styles.refreshBtn}
              onPress={onRefresh}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Làm mới danh sách lời mời"
            >
              <RefreshCw size={16} color={colors.primaryStrong} strokeWidth={iconStroke} />
              <Text style={styles.refreshBtnText}>Làm mới</Text>
            </TouchableOpacity>
          </View>
        )}
        ListFooterComponent={!loading && !error && !isFocused ? (
          <View style={styles.privacyNotice}>
            <Info size={18} color={colors.tone.info.fg} strokeWidth={1.75} style={styles.rowIcon} />
            <Text style={styles.privacyText}>
              Địa chỉ đầy đủ và thông tin liên lạc chỉ hiển thị sau khi bạn nhận việc thành công.
            </Text>
          </View>
        ) : undefined}
      />
    </SafeAreaView>
  );
}

const getStyles = (colors: ReturnType<typeof useAppTheme>['colors']) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  headerStack: { gap: 16, paddingTop: 16 },
  sectionHeading: { fontSize: 16, lineHeight: 22, fontWeight: '800', color: colors.text },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.divider },
  topBarTitle: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '700', color: colors.text },
  tabHeader: { minHeight: 69, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 12, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.divider }, // 69 = Home header
  tabTitle: { fontSize: 20, lineHeight: 24, fontWeight: '700', color: colors.text },
  topBarSpacer: { width: 44, height: 44 },
  headerSubtitle: { fontSize: 13, lineHeight: 18, color: colors.textSecondary, marginTop: 2 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 14,
  },
  priorityText: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.primaryStrong },
  autoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  autoTile: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  autoTileOff: { backgroundColor: colors.background },
  autoBody: { flex: 1, minWidth: 0, gap: 3 },
  autoTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  autoLabel: { fontSize: 15, lineHeight: 20, fontWeight: '700', color: colors.text },
  autoStatusPill: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, minHeight: 22, justifyContent: 'center' },
  autoStatusText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  autoHint: { fontSize: 13, lineHeight: 18, color: colors.textSecondary },
  bannerText: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  bannerAction: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  bannerActionText: { fontSize: 14, lineHeight: 20, fontWeight: '700' },
  acceptedCard: {
    padding: 16,
    borderRadius: 14,
    gap: 8,
  },
  acceptedTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  acceptedTitle: { flex: 1, fontSize: 16, lineHeight: 24, fontWeight: '700' },
  acceptedText: { fontSize: 14, lineHeight: 20 },
  acceptedButton: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
    backgroundColor: colors.success,
    paddingHorizontal: 16,
    borderRadius: 14,
  },
  acceptedButtonText: { color: colors.surface, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  skeletonWrap: { paddingVertical: 16 },
  loadingText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, paddingHorizontal: 16, paddingTop: 4 },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 24,
    paddingVertical: 32,
    alignItems: 'center',
    gap: 12,
  },
  emptyIconPlate: { width: 64, height: 64, borderRadius: 20, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center' },
  errorText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.tone.danger.text },
  retryBtn: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  retryBtnText: { color: colors.tone.danger.text, fontWeight: '700', fontSize: 14, lineHeight: 20 },
  emptyFlex: { flexGrow: 1, paddingHorizontal: 16, gap: 16 },
  emptyTitle: { fontSize: 17, lineHeight: 24, fontWeight: '700', color: colors.text, textAlign: 'center' },
  emptyDesc: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center', maxWidth: 300 },
  refreshBtn: {
    minHeight: 44,
    marginTop: 4,
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  refreshBtnText: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.primaryStrong },
  listContent: { paddingHorizontal: 16, gap: 16 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
  },
  serviceArt: { minHeight: 112, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  artIconPlate: { width: 72, height: 72, borderRadius: 20, backgroundColor: colors.surface, borderColor: colors.primaryTint, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  cardContent: { padding: 20, gap: 12 },
  detailContent: { paddingHorizontal: 0, paddingTop: 12, paddingBottom: 0 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  serviceName: { fontSize: 20, lineHeight: 28, fontWeight: '700', color: colors.text },
  metaRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  rowIcon: { marginTop: 2 },
  metaText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  lockText: { fontSize: 12, lineHeight: 18, color: colors.textSecondary },
  reviewBtn: { minHeight: 52, marginTop: 8, paddingHorizontal: 20, borderRadius: 16, backgroundColor: colors.primaryStrong, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  reviewBtnText: { flexShrink: 1, fontSize: 15, lineHeight: 22, fontWeight: '700', color: colors.surface },
  mediaChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, minHeight: 28, borderRadius: 999, backgroundColor: colors.primarySoft },
  mediaChipText: { fontSize: 12, lineHeight: 18, fontWeight: '600', color: colors.primaryStrong },
  detailCard: { borderWidth: 0, backgroundColor: colors.background, borderRadius: 0 },
  detailHeroCard: { backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 12 },
  detailHeroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  detailTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  detailIconPlate: { width: 48, height: 48, borderRadius: 14, backgroundColor: colors.primarySoft, borderColor: colors.primaryTint, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  detailServiceName: { flex: 1, fontSize: 20, lineHeight: 27 },
  visitNoteBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 12, borderRadius: 12 },
  visitNoteText: { flex: 1, fontSize: 13, lineHeight: 19, fontWeight: '500' },
  previewDetails: { marginTop: 0, gap: 12 },
  deadlineBox: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14 },
  deadlineText: { flex: 1, gap: 2 },
  deadlineValue: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: colors.text },
  groupedInfoCard: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  groupedInfoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 14 },
  groupedDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  detailSubheading: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.text, marginTop: 4 },
  tileBody: { flex: 1, gap: 2 },
  deviceSection: { borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden' },
  deviceHead: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  deviceBody: { paddingHorizontal: 16, paddingBottom: 16, gap: 4 },
  deviceHeading: { flex: 1, fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.text },
  fieldLabel: { fontSize: 12, lineHeight: 18, color: colors.textSecondary },
  fieldValue: { fontSize: 14, lineHeight: 22, color: colors.text },
  reviewSurface: { marginTop: 8, gap: 12 },
  reviewTitle: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.text },
  reviewText: { fontSize: 14, lineHeight: 22, color: colors.textSecondary },
  actionRow: {
    gap: 12,
    marginTop: 8,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  btnDecline: {
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnDeclineText: { flexShrink: 1, textAlign: 'center', color: colors.text, fontWeight: '600', fontSize: 14, lineHeight: 20 },
  btnAccept: {
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: colors.primaryStrong,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnAcceptText: { flexShrink: 1, textAlign: 'center', color: colors.surface, fontWeight: '700', fontSize: 16, lineHeight: 24 },
  btnDisabled: { opacity: 0.5 },
  privacyNotice: { padding: 14, borderRadius: 14, backgroundColor: colors.tone.info.bg, flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  privacyText: { flex: 1, fontSize: 13, lineHeight: 19, color: colors.tone.info.text },
});
