import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useAuthStore } from '../../store/auth.store';
import { openOrResume } from '../../features/order-flow/navigation/resume-order';
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  SectionList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  StatusBar,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  Bell,
  Briefcase,
  CheckCheck,
  CheckCircle2,
  ClipboardList,
  Package,
  Search,
  ShieldCheck,
  Tag,
  Truck,
  Users,
  Wallet,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react-native';
import { notificationKind, type NotificationIconKey } from '../../utils/notification-kind';
import { useNavigation } from '@react-navigation/native';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import { useScrollHideTabBar } from '../../hooks/useScrollHideTabBar';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../types';
import { useAppTheme, type ToneName } from '../../constants/theme';
import { notificationsApi, type NotificationItem } from '../../api/notifications.api';
import { usePendingPushNotice } from '../../hooks/usePendingPushNotice';
import { useBadgeStore } from '../../store/badge.store';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import PillText from '../../components/PillText';
import {
  formatNotificationTime,
  groupNotificationsByDay,
  mergeNotificationPage,
  technicianNotificationConversationId,
  technicianNotificationOpensReviews,
  technicianNotificationOpensWallet,
  technicianNotificationClaimId,
  technicianNotificationOrderId,
  technicianNotificationOpensInvitations,
  technicianNotificationSupportCaseId,
  technicianNotificationVisitId,
  technicianVisitDevice,
} from './technician-notifications';
import { supportCasesApi } from '../../api/support-cases.api';
import { visitGroupsApi } from '../../api/visit-groups.api';
import { rememberedVisitDevice } from '../../features/order-flow/navigation/visit-device-tabs';
import BackButton from '../../components/BackButton';

const PAGE_SIZE = 20;
// Floating GlassTabBar: 64pt pill + breathing room, plus the bottom inset (min 16).
const TAB_BAR_CLEARANCE = 64 + 16;
const LOAD_ERROR = 'Không thể tải thông báo. Kiểm tra kết nối rồi thử lại.';

const TYPE_VIEW: Record<string, { tone: ToneName; Icon: typeof Bell }> = {
  BOOKING: { tone: 'repair', Icon: Briefcase },
  PAYMENT: { tone: 'success', Icon: Wallet },
  PROMOTION: { tone: 'neutral', Icon: Tag },
  // Giờ hẹn đã tới mà chưa bấm "Đang đến": cảnh báo, chạm để mở đơn.
  ORDER_DEPARTURE_WARNING: { tone: 'danger', Icon: AlertTriangle },
  // Duyệt danh tính / hẹn lên trụ sở / duyệt hồ sơ: chạm để mở màn tương ứng.
  KYC_IDENTITY_APPROVED: { tone: 'success', Icon: Bell },
  OFFICE_VISIT_MISSED: { tone: 'warning', Icon: AlertTriangle },
  OFFICE_VISIT_BLOCKED: { tone: 'danger', Icon: AlertTriangle },
  OFFICE_VISIT_RESET: { tone: 'info', Icon: Bell },
  OFFICE_VISIT_ATTENDED: { tone: 'info', Icon: Bell },
  OFFICE_VISIT_REMINDER: { tone: 'info', Icon: Bell },
  PROFILE_REJECTED: { tone: 'danger', Icon: AlertTriangle },
  // Hồ sơ được duyệt nhưng có kỹ năng chưa được xác nhận: chạm để mở trang Kỹ năng, nơi mỗi kỹ năng bị từ chối ghi lý do.
  SKILL_NOT_CONFIRMED: { tone: 'warning', Icon: AlertTriangle },
  // Quản lý dịch vụ duyệt hoặc từ chối một kỹ năng thêm sau khi hồ sơ được duyệt: chạm để mở trang Kỹ năng.
  SKILL_VERIFICATION_APPROVED: { tone: 'success', Icon: CheckCircle2 },
  SKILL_VERIFICATION_REJECTED: { tone: 'warning', Icon: AlertTriangle },
  // Quản lý dịch vụ xác nhận hoặc từ chối khuôn mặt check-in: chạm để mở đơn.
  CHECKIN_FACE_APPROVED: { tone: 'success', Icon: Bell },
  CHECKIN_FACE_REJECTED: { tone: 'danger', Icon: AlertTriangle },
  // V3 C: quản lý dịch vụ trả lời yêu cầu quay lại: chạm để mở màn Hợp tác với FixHome.
  TECHNICIAN_RETURN_DECIDED: { tone: 'info', Icon: Bell },
};

/** Thông báo onboarding -> màn xử lý tiếp. */
const ONBOARDING_TARGET: Record<string, 'TechnicianOfficeVisit' | 'TechnicianOnboarding'> = {
  KYC_IDENTITY_APPROVED: 'TechnicianOfficeVisit',
  KYC_REJECTED: 'TechnicianOnboarding',
  OFFICE_VISIT_MISSED: 'TechnicianOfficeVisit',
  OFFICE_VISIT_BLOCKED: 'TechnicianOnboarding',
  OFFICE_VISIT_RESET: 'TechnicianOfficeVisit',
  OFFICE_VISIT_ATTENDED: 'TechnicianOnboarding',
  OFFICE_VISIT_REMINDER: 'TechnicianOfficeVisit',
  PROFILE_REJECTED: 'TechnicianOnboarding',
};
const DEFAULT_VIEW = { tone: 'info' as ToneName, Icon: Bell };
const KIND_ICON: Record<NotificationIconKey, typeof Bell> = {
  check: CheckCircle2, close: XCircle, truck: Truck, cash: Wallet, package: Package, people: Users, clipboard: ClipboardList, shield: ShieldCheck,
};
function typeView(type?: string | null): { tone: ToneName; Icon: typeof Bell } {
  const exact = TYPE_VIEW[type ?? ''];
  if (exact) return exact;
  const kind = notificationKind(type);
  return kind ? { tone: kind.tone, Icon: KIND_ICON[kind.icon] } : DEFAULT_VIEW;
}

function pageItems(res: Awaited<ReturnType<typeof notificationsApi.getNotifications>>): NotificationItem[] | null {
  if (!res.success) return null;
  if (res.data && Array.isArray(res.data.data)) return res.data.data;
  if (Array.isArray(res.data)) return res.data;
  return null;
}

export default function TechnicianNotificationsScreen({ route }: { route?: { name: string } }) {
  const isTab = route?.name === 'Notifications';
  const reduceMotion = useReduceMotion();
  const handleScroll = useScrollHideTabBar();
  const { colors, isDark } = useAppTheme();
  const styles = getStyles(colors);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const unreadCount = useBadgeStore((s) => s.unreadNotifications);
  const setUnreadCount = useBadgeStore((s) => s.setUnreadNotifications);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Day grouping is evaluated at fetch time (render must stay pure).
  const [loadedAt, setLoadedAt] = useState(0);
  const [filterTab, setFilterTab] = useState<'ALL' | 'UNREAD'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const pageRef = useRef(1);
  const pendingReadIdsRef = useRef(new Set<string>());
  const mutationEpochRef = useRef(0);
  const countRequestRef = useRef(0);
  const feedEpochRef = useRef(0);
  const firstPageRequestRef = useRef(0);
  const firstPagePendingRef = useRef(false);
  const moreRequestRef = useRef<object | null>(null);
  const markingAllRef = useRef(false);
  // V4b M3: a support case tap is bound to its generation and account; a later tap or another account drops its answer.
  const tapRef = useRef(0);
  const accountId = useAuthStore((state) => state.user?.id ?? null);
  const accountRef = useRef(accountId);
  useEffect(() => { accountRef.current = accountId; tapRef.current += 1; }, [accountId]);

  const syncUnreadCount = useCallback(() => {
    const request = ++countRequestRef.current;
    const epoch = mutationEpochRef.current;
    void notificationsApi.getCountUnread().then((count) => {
      if (request === countRequestRef.current && epoch === mutationEpochRef.current) {
        setUnreadCount(count);
      }
    }).catch(() => {});
  }, [setUnreadCount]);

  const fetchFirstPage = useCallback(async () => {
    const epoch = ++feedEpochRef.current;
    const request = ++firstPageRequestRef.current;
    firstPagePendingRef.current = true;
    // A refresh replaces the paging session, including any pending next page.
    moreRequestRef.current = null;
    setLoadingMore(false);
    try {
      const items = pageItems(await notificationsApi.getNotifications(1, PAGE_SIZE));
      if (epoch !== feedEpochRef.current) return;
      if (items === null) {
        setLoadError(LOAD_ERROR);
      } else {
        pageRef.current = 1;
        setNotifications(items);
        setHasMore(items.length >= PAGE_SIZE);
        setLoadedAt(Date.now());
        setLoadError(null);
        syncUnreadCount();
      }
    } catch {
      // A failed load is not an empty inbox: keep the last list and show retry.
      if (epoch === feedEpochRef.current) setLoadError(LOAD_ERROR);
    } finally {
      // A confirmed PATCH invalidates rows, but this request still owns its spinner.
      if (request === firstPageRequestRef.current) {
        firstPagePendingRef.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [syncUnreadCount]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-on-mount
    void fetchFirstPage();
  }, [fetchFirstPage]);

  const onRefresh = () => {
    setRefreshing(true);
    void fetchFirstPage();
  };

  const onBackPress = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    navigation.navigate('TechnicianMain');
  };

  const onEndReached = async () => {
    if (!hasMore || moreRequestRef.current || firstPagePendingRef.current || loading || refreshing) return;
    const request = {};
    moreRequestRef.current = request;
    const epoch = feedEpochRef.current;
    setLoadingMore(true);
    try {
      const next = pageRef.current + 1;
      const items = pageItems(await notificationsApi.getNotifications(next, PAGE_SIZE));
      if (epoch !== feedEpochRef.current) return;
      if (items === null) {
        setLoadError(LOAD_ERROR);
        return;
      }
      pageRef.current = next;
      setNotifications((prev) => mergeNotificationPage(prev, items));
      setHasMore(items.length >= PAGE_SIZE);
      setLoadError(null);
    } catch {
      // Keep what is loaded; scrolling to the end again retries.
      if (epoch === feedEpochRef.current) setLoadError(LOAD_ERROR);
    } finally {
      if (request === moreRequestRef.current) {
        moreRequestRef.current = null;
        setLoadingMore(false);
      }
    }
  };

  const [markingAll, setMarkingAll] = useState(false);
  // Huy hiệu chỉ từ hai nguồn server đã xác nhận: /unread-count và cờ
  // isRead của trang đã tải. Không tự suy diễn push hay unread khác.
  const localUnread = notifications.filter((n) => n.isRead === false).length;
  const totalUnread = Math.max(unreadCount, localUnread);

  const onMarkAllRead = async () => {
    if (loading || markingAllRef.current) return;
    markingAllRef.current = true;
    setMarkingAll(true);
    try {
      await notificationsApi.readAll();
      // Only confirmed mutations invalidate GETs; no optimistic read/count changes.
      mutationEpochRef.current += 1;
      feedEpochRef.current += 1;
      setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
      setUnreadCount(0);
    } catch {
      setLoadError('Không thể đánh dấu đã đọc. Vui lòng thử lại.');
    } finally {
      markingAllRef.current = false;
      setMarkingAll(false);
    }
  };

  const setRead = (id: string, isRead: boolean) =>
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead } : n)));

  const onNotificationPress = (item: NotificationItem) => {
    if (item.isRead === false && item.id && !pendingReadIdsRef.current.has(item.id)) {
      const id = item.id;
      pendingReadIdsRef.current.add(id);

      void notificationsApi.readNotification(id)
        .then(() => {
          mutationEpochRef.current += 1;
          feedEpochRef.current += 1;
          setRead(id, true);
          pendingReadIdsRef.current.delete(id);
          syncUnreadCount();
        })
        .catch(() => {
          // Keep unread state until the server confirms the PATCH.
          pendingReadIdsRef.current.delete(id);
          setLoadError('Không thể đánh dấu đã đọc. Vui lòng thử lại.');
          syncUnreadCount();
        });
    }
    if (item.type === 'SKILL_NOT_CONFIRMED' || item.type === 'SKILL_VERIFICATION_REJECTED' || item.type === 'SKILL_VERIFICATION_APPROVED') {
      navigation.navigate('TechnicianSkills');
      return;
    }
    // V3 C: a manager decided the technician's return request; the cooperation screen reads the outcome fresh.
    if (item.type === 'TECHNICIAN_RETURN_DECIDED' || item.referenceType === 'TECHNICIAN_COOPERATION') {
      navigation.navigate('TechnicianCooperation');
      return;
    }
    const onboardingTarget = ONBOARDING_TARGET[String(item.type ?? '')];
    if (onboardingTarget) {
      navigation.navigate(onboardingTarget);
      return;
    }
    // A support case notice opens that very case by its id (V3 S13). The order may no longer be the technician's (replaced
    // after the customer's consent), so the case screen reads only GET /support/cases/mine/:id and links to the order itself.
    const supportCaseId = technicianNotificationSupportCaseId(item);
    if (supportCaseId) {
      const tap = ++tapRef.current;
      const account = accountRef.current;
      const current = () => tap === tapRef.current && account === accountRef.current;
      void supportCasesApi.getMine(supportCaseId, { fresh: true })
        .then((supportCase) => {
          if (!current()) return;
          if (supportCase.id !== supportCaseId) { setLoadError('Không mở được yêu cầu hỗ trợ này. Vui lòng thử lại.'); return; }
          navigation.navigate('SupportCaseStandalone', { caseId: supportCaseId });
        })
        .catch((error: unknown) => current() && setLoadError([403, 404].includes(Number((error as { response?: { status?: number } })?.response?.status))
          ? 'Bạn không có quyền xem nội dung này.' : 'Không mở được yêu cầu hỗ trợ này. Vui lòng thử lại.'));
      return;
    }
    const conversationId = technicianNotificationConversationId(item);
    if (conversationId) {
      navigation.navigate('ChatThread', { conversationId, counterpartName: '' });
      return;
    }
    if (technicianNotificationOpensReviews(item)) {
      navigation.navigate('TechnicianReviews');
      return;
    }
    if (technicianNotificationOpensWallet(item)) {
      navigation.navigate('TechnicianWallet');
      return;
    }
    // A warranty notice opens the very claim it is about, a new one included.
    const claimId = technicianNotificationClaimId(item);
    if (claimId) {
      navigation.navigate('TechnicianWarrantyTask', { claimId });
      return;
    }
    // A new invitation (booking, or a warranty claim an older server named by its order) lives on the Invitations tab (web bell: /tech/invitations).
    if (technicianNotificationOpensInvitations(item)) {
      navigation.navigate('TechnicianMain', { screen: 'Invitations' });
      return;
    }
    // Other warranty notices open the warranty part of the Jobs tab, where the claims are managed, not the original order.
    if (String(item.type ?? '').startsWith('WARRANTY_')) {
      navigation.navigate('TechnicianMain', { screen: 'Jobs', params: { mode: 'warranty' } });
      return;
    }
    // FH-P07: a notice of a whole visit names the visit. The server says which orders it holds (and whether this
    // technician may read it); anything else opens the technician's own visit list, never the visit id as an order.
    const visitId = technicianNotificationVisitId(item);
    if (visitId) {
      const tap = ++tapRef.current;
      const account = accountRef.current;
      const current = () => tap === tapRef.current && account === accountRef.current;
      void visitGroupsApi.getCheckout(visitId)
        .then((visit) => (visit.visitGroupId === visitId ? technicianVisitDevice(visit, rememberedVisitDevice(visitId)) : null))
        .catch(() => null)
        .then((target) => {
          if (!current()) return;
          if (target) openOrResume(target.orderIds, () => navigation.navigate('TechnicianOrderDetail', { serviceOrderId: target.orderId }));
          else navigation.navigate('TechnicianMain', { screen: 'Jobs', params: { mode: 'visits' } });
        });
      return;
    }
    const serviceOrderId = technicianNotificationOrderId(item);
    if (serviceOrderId) openOrResume([serviceOrderId], () => navigation.navigate('TechnicianOrderDetail', { serviceOrderId }));
  };

  // A tapped phone push opens its notice exactly as a tap in this list would.
  usePendingPushNotice(onNotificationPress);

  const filteredNotifications = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase('vi');
    return notifications.filter((item) => {
      if (filterTab === 'UNREAD' && item.isRead !== false) return false;
      if (!q) return true;
      const title = (item.title || '').toLocaleLowerCase('vi');
      const body = (item.body || item.message || '').toLocaleLowerCase('vi');
      return title.includes(q) || body.includes(q);
    });
  }, [notifications, filterTab, searchQuery]);

  const sections = useMemo(() => groupNotificationsByDay(filteredNotifications, loadedAt), [filteredNotifications, loadedAt]);

  const renderItem = ({ item }: { item: NotificationItem }) => {
    const isUnread = item.isRead === false;
    const { tone, Icon } = typeView(item.type);
    // Tiêu đề/nội dung lấy nguyên văn từ server; thiếu thì dùng câu trung tính.
    const title = item.title || 'Thông báo mới';
    const body = item.body || item.message || 'Bạn có một thông báo từ FixHome.';
    return (
      <TouchableOpacity
        style={[styles.row, isUnread && styles.rowUnread]}
        activeOpacity={0.75}
        onPress={() => onNotificationPress(item)}
        accessibilityRole="button"
        accessibilityLabel={`${isUnread ? 'Chưa đọc. ' : ''}${title}. ${body}`}
        accessibilityState={{ selected: isUnread }}
      >
        <View style={[styles.iconTile, { backgroundColor: colors.tone[tone].bg }]}>
          <Icon size={20} color={colors.tone[tone].fg} strokeWidth={1.75} />
        </View>
        <View style={styles.rowContent}>
          <View style={styles.rowTop}>
            <Text style={[styles.title, isUnread && styles.titleUnread]} numberOfLines={2} ellipsizeMode="tail">
              {title}
            </Text>
            <View style={styles.timeMeta}>
              {!!item.createdAt && (
                <Text style={[styles.timeText, isUnread && styles.timeTextUnread]}>
                  {formatNotificationTime(item.createdAt, loadedAt)}
                </Text>
              )}
              {isUnread ? <View style={styles.unreadDot} /> : null}
            </View>
          </View>
          <Text style={[styles.desc, isUnread && styles.descUnread]} numberOfLines={3}>{body}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  const renderEmpty = () => {
    if (loading) return null;
    if (loadError) {
      return (
        <View style={styles.empty} accessibilityRole="alert">
          <View style={[styles.emptyIconCircle, { backgroundColor: colors.tone.danger.bg }]}>
            <WifiOff size={28} color={colors.tone.danger.fg} strokeWidth={1.75} />
          </View>
          <Text style={styles.emptyTitle}>Không thể tải thông báo</Text>
          <Text style={styles.emptyDesc}>{loadError}</Text>
          <TouchableOpacity onPress={onRefresh} style={styles.retryBtn} accessibilityRole="button">
            <Text style={styles.retryText}>Thử lại</Text>
          </TouchableOpacity>
        </View>
      );
    }
    if (notifications.length > 0 && filteredNotifications.length === 0) {
      return (
        <View style={styles.empty}>
          <View style={[styles.emptyIconCircle, { backgroundColor: colors.primarySoft }]}>
            <Bell size={28} color={colors.primaryStrong} strokeWidth={1.75} />
          </View>
          <Text style={styles.emptyTitle}>Không có thông báo phù hợp</Text>
          <Text style={styles.emptyDesc}>
            Hãy thử đổi từ khóa tìm kiếm hoặc chuyển về tất cả thông báo.
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => { setFilterTab('ALL'); setSearchQuery(''); }}
            style={styles.retryBtn}
          >
            <Text style={styles.retryText}>Xóa bộ lọc</Text>
          </Pressable>
        </View>
      );
    }
    return (
      <View style={styles.empty}>
        <View style={[styles.emptyIconCircle, { backgroundColor: colors.primarySoft }]}>
          <Bell size={28} color={colors.primaryStrong} strokeWidth={1.75} />
        </View>
        <Text style={styles.emptyTitle}>Chưa có thông báo nào</Text>
        <Text style={styles.emptyDesc}>
          Khi có lời mời nhận việc hoặc cập nhật đơn, thông báo sẽ hiển thị tại đây.
        </Text>
      </View>
    );
  };

  // PO 18/10/2026: a new notification joins the list as it arrives.
  useLiveRefresh(['notification:new'], () => { void fetchFirstPage(); }, undefined, { pollMs: 60_000 });

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      <View style={styles.header}>
        {!isTab && <BackButton onPress={onBackPress} />}
        <View style={styles.headerText}>
          <Text style={isTab ? styles.pageTitle : styles.headerTitle} accessibilityRole="header">Thông báo</Text>
        </View>
        {totalUnread > 0 && (
          <TouchableOpacity
            style={[styles.markAllBtn, (loading || markingAll) && styles.disabled]}
            activeOpacity={0.7}
            onPress={onMarkAllRead}
            disabled={loading || markingAll}
            accessibilityRole="button"
            accessibilityLabel="Đánh dấu đã đọc tất cả"
            accessibilityState={{ disabled: loading || markingAll, busy: markingAll }}
          >
            <CheckCheck size={16} color={colors.primaryStrong} strokeWidth={1.75} />
            <Text style={styles.markAllText}>Đã đọc tất cả</Text>
          </TouchableOpacity>
        )}
      </View>

      {notifications.length > 0 && !loading ? (
        <View style={styles.controlsWrap}>
          <View style={styles.searchBar}>
            <Search size={16} strokeWidth={1.75} color={colors.textSecondary} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Tìm theo nội dung thông báo..."
              placeholderTextColor={colors.muted}
              style={styles.searchInput}
              accessibilityLabel="Tìm thông báo"
            />
            {!!searchQuery && (
              <Pressable
                onPress={() => setSearchQuery('')}
                style={styles.clearSearchBtn}
                accessibilityRole="button"
                accessibilityLabel="Xóa tìm kiếm"
              >
                <X size={16} strokeWidth={1.75} color={colors.muted} />
              </Pressable>
            )}
          </View>
          <View style={styles.filterRow} accessibilityRole="tablist">
            {([
              { key: 'ALL' as const, label: 'Tất cả' },
              { key: 'UNREAD' as const, label: 'Chưa đọc' },
            ]).map((tab) => {
              const selected = filterTab === tab.key;
              return (
                <Pressable
                  key={tab.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => setFilterTab(tab.key)}
                  style={[
                    styles.filterPill,
                    selected && { backgroundColor: colors.primaryStrong, borderColor: colors.primaryStrong },
                  ]}
                >
                  <PillText style={[styles.filterPillText, selected && styles.filterPillTextActive]}>
                    {tab.label}
                  </PillText>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {loadError && notifications.length > 0 && (
        <View style={[styles.errorBanner, { backgroundColor: colors.tone.warning.bg }]} accessibilityRole="alert">
          <Text style={[styles.errorBannerText, { color: colors.tone.warning.text }]}>{loadError}</Text>
          <TouchableOpacity onPress={onRefresh} style={styles.textBtn} accessibilityRole="button">
            <Text style={[styles.textBtnLabel, { color: colors.tone.warning.text }]}>Thử lại</Text>
          </TouchableOpacity>
        </View>
      )}

      {loading && !refreshing ? (
        <View style={styles.skeletonWrap}>
          <Text style={styles.loadingText} accessibilityRole="text">Đang tải…</Text>
          <CustomerSkeleton variant="notification" />
        </View>
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(item, index) => item.id?.toString() || index.toString()}
          renderItem={renderItem}
          renderSectionHeader={({ section }) => (
            <Text style={styles.sectionTitle} accessibilityRole="header">{section.title}</Text>
          )}
          stickySectionHeadersEnabled={false}
          onScroll={isTab && !reduceMotion ? handleScroll : undefined}
          scrollEventThrottle={isTab ? 16 : undefined}
          ListEmptyComponent={renderEmpty}
          ListFooterComponent={loadingMore ? <ActivityIndicator style={styles.footerSpinner} color={colors.primaryStrong} /> : undefined}
          onEndReached={onEndReached}
          onEndReachedThreshold={0.4}
          contentContainerStyle={[
            sections.length === 0 && styles.emptyFlex,
            { paddingBottom: TAB_BAR_CLEARANCE + Math.max(insets.bottom, 16) },
          ]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primaryStrong]} />
          }
        />
      )}
    </SafeAreaView>
  );
}

const getStyles = (colors: ReturnType<typeof useAppTheme>['colors']) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 69,
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerText: { flex: 1, minWidth: 0, gap: 2 },
  headerTitle: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: colors.text },
  pageTitle: { fontSize: 22, lineHeight: 28, fontWeight: '700', color: colors.text },
  markAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
  },
  markAllText: { fontSize: 13, lineHeight: 18, fontWeight: '700', includeFontPadding: false, color: colors.primaryStrong },
  disabled: { opacity: 0.6 },
  controlsWrap: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 4,
    gap: 10,
  },
  searchBar: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.text,
    paddingVertical: 0,
  },
  clearSearchBtn: {
    minWidth: 40,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: -6,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
  },
  filterPill: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterPillText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 16,
    marginTop: 12,
    paddingLeft: 12,
    borderRadius: 12,
  },
  errorBannerText: { flex: 1, fontSize: 13, lineHeight: 19 },
  skeletonWrap: { flex: 1, padding: 16 },
  loadingText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, marginBottom: 8 },
  sectionTitle: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: colors.textSecondary,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 8,
    backgroundColor: colors.background,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 76,
    marginHorizontal: 16,
    marginBottom: 10,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  rowUnread: { backgroundColor: colors.primarySoft, borderColor: colors.primaryTint },
  iconTile: { width: 44, height: 44, borderRadius: 12, justifyContent: 'center', alignItems: 'center', marginRight: 12 },
  rowContent: { flex: 1, gap: 4, minWidth: 0 },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, flexShrink: 1, fontSize: 15, lineHeight: 20, fontWeight: '600', color: colors.text },
  titleUnread: { fontWeight: '700' },
  timeMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingTop: 2, flexShrink: 0 },
  timeText: { fontSize: 12, lineHeight: 16, fontWeight: '500', color: colors.muted },
  timeTextUnread: { fontWeight: '600', color: colors.primaryStrong },
  desc: { fontSize: 13, lineHeight: 19, color: colors.textSecondary },
  descUnread: { color: colors.text },
  unreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primaryStrong },
  emptyFlex: { flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 48 },
  emptyIconCircle: { width: 64, height: 64, borderRadius: 20, justifyContent: 'center', alignItems: 'center', marginBottom: 14 },
  emptyTitle: { fontSize: 17, lineHeight: 24, fontWeight: '700', color: colors.text, marginBottom: 6, textAlign: 'center' },
  emptyDesc: { fontSize: 13, lineHeight: 19, color: colors.textSecondary, textAlign: 'center' },
  retryBtn: { minHeight: 44, minWidth: 112, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16, borderRadius: 12, backgroundColor: colors.primarySoft, marginTop: 14 },
  retryText: { fontSize: 13, fontWeight: '700', color: colors.primaryStrong },
  textBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12 },
  textBtnLabel: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.primaryStrong },
  footerSpinner: { paddingVertical: 16 },
});
