import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { usePendingPushNotice } from '../../hooks/usePendingPushNotice';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  AlertTriangle,
  Banknote,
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
  WifiOff,
  X,
  XCircle,
} from 'lucide-react-native';
import {
  notificationsApi,
  type CustomerNotificationItem,
  type NotificationPageMeta,
} from '../../api/notifications.api';
import { supportCasesApi } from '../../api/support-cases.api';
import PillText from '../../components/PillText';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import { iconStroke, useAppTheme, type Tone, type ToneName } from '../../constants/theme';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';
import { useScrollHideTabBar } from '../../hooks/useScrollHideTabBar';
import { useAuthStore } from '../../store/auth.store';
import { useBadgeStore } from '../../store/badge.store';
import type { RootStackParamList } from '../../types';
import { notificationKind, type NotificationIconKey } from '../../utils/notification-kind';
import { isSameVnDay, vnDateString, vnTimeString } from '../../utils/vn-time';
import { prepareCustomerNotificationAction } from './customer-notification-action';
import { mergeNotificationRows, nextNotificationPage } from './customer-notification-pagination';
import { orderWarrantyRoute } from './customer-warranty';

const FALLBACK_TONES: Record<ToneName, Tone> = {
  success: { bg: '#E7F6F0', fg: '#0E8A5F', text: '#08734F' },
  warning: { bg: '#FEF6E0', fg: '#B07D00', text: '#805B00' },
  danger: { bg: '#FEECEB', fg: '#D92D20', text: '#B42318' },
  info: { bg: '#EAF1FE', fg: '#175CD3', text: '#175CD3' },
  violet: { bg: '#F3EEFE', fg: '#6335D9', text: '#6335D9' },
  repair: { bg: '#EFF6FF', fg: '#2563EB', text: '#1D4ED8' },
  neutral: { bg: '#EFECE7', fg: '#7D7468', text: '#5C554C' },
};

const KIND_LUCIDE: Record<NotificationIconKey, React.ComponentType<{ size?: number; strokeWidth?: number; color?: string }>> = {
  check: CheckCircle2,
  close: XCircle,
  truck: Truck,
  cash: Banknote,
  package: Package,
  people: Users,
  clipboard: ClipboardList,
  shield: ShieldCheck,
};

const DAY_MS = 24 * 60 * 60 * 1000;
type FilterTab = 'ALL' | 'UNREAD';

function dayGroupLabel(iso?: string | null): 'Hôm nay' | 'Hôm qua' | 'Trước đó' {
  if (!iso) return 'Trước đó';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return 'Trước đó';
  const now = new Date();
  if (isSameVnDay(date, now)) return 'Hôm nay';
  if (isSameVnDay(date, new Date(now.getTime() - DAY_MS))) return 'Hôm qua';
  return 'Trước đó';
}

export default function CustomerNotificationsScreen() {
  const { colors, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const handleScroll = useScrollHideTabBar();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [notifications, setNotifications] = useState<CustomerNotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pageMeta, setPageMeta] = useState<NotificationPageMeta | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [resolvingReferenceId, setResolvingReferenceId] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<FilterTab>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [markingAll, setMarkingAll] = useState(false);
  const [markAllError, setMarkAllError] = useState<string | null>(null);
  const loadingMoreRef = useRef(false);
  const readRequestsRef = useRef(new Map<string, Promise<void>>());
  // V4b M3: a tap is bound to its generation and account; a later tap or another account drops its late answer.
  const tapRef = useRef(0);
  const accountId = useAuthStore((state) => state.user?.id ?? null);
  const accountRef = useRef(accountId);
  useEffect(() => { accountRef.current = accountId; tapRef.current += 1; }, [accountId]);

  const toneOf = useCallback((name: ToneName): Tone => {
    const t = colors.tone?.[name];
    return t ? { ...FALLBACK_TONES[name], ...t } : FALLBACK_TONES[name];
  }, [colors]);

  const fetchNotifications = useCallback(async () => {
    try {
      const page = await notificationsApi.getNotificationPage(1, 20);
      setNotifications(mergeNotificationRows([], page.data, true));
      setPageMeta(page.meta);
      setLoadError(null);
      setLoadMoreError(null);
      setMarkAllError(null);
      notificationsApi.getCountUnread?.().then(useBadgeStore.getState().setUnreadNotifications).catch(() => {});
    } catch (error) {
      console.error('Lỗi khi tải thông báo:', error);
      setLoadError('Không thể tải thông báo. Kiểm tra kết nối rồi thử lại.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load the first page on mount
    void fetchNotifications();
  }, [fetchNotifications]);

  const onRefresh = () => {
    if (loadingMoreRef.current) return;
    setRefreshing(true);
    setLoadError(null);
    setLoadMoreError(null);
    void fetchNotifications();
  };

  const onLoadMore = useCallback(async () => {
    const nextPage = nextNotificationPage(pageMeta);
    if (!nextPage || loading || refreshing || loadingMoreRef.current) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const page = await notificationsApi.getNotificationPage(nextPage, 20);
      setNotifications((current) => mergeNotificationRows(current, page.data));
      setPageMeta(page.meta);
    } catch (error) {
      console.error('Lỗi khi tải thêm thông báo:', error);
      setLoadMoreError('Không thể tải thêm thông báo.');
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [loading, pageMeta, refreshing]);

  const onMarkAllRead = async () => {
    if (markingAll) return;
    setMarkingAll(true);
    setMarkAllError(null);
    try {
      await notificationsApi.readAll();
      useBadgeStore.getState().setUnreadNotifications(0);
      setNotifications((prev) => prev.map((item) => ({ ...item, isRead: true })));
      setMarkAllError(null);
    } catch (error) {
      console.error('Lỗi khi đánh dấu đã đọc tất cả:', error);
      setMarkAllError('Không thể đánh dấu tất cả đã đọc. Vui lòng thử lại.');
    } finally {
      setMarkingAll(false);
    }
  };

  const onNotificationPress = async (item: CustomerNotificationItem) => {
    if (resolvingReferenceId === item.id) return;

    const mayNeedAsyncResolution = ['SUPPORT_CASE'].includes(item.referenceType?.trim().toUpperCase() ?? '');
    if (mayNeedAsyncResolution) setResolvingReferenceId(item.id);
    const tap = ++tapRef.current;
    const account = accountRef.current;
    const current = () => tap === tapRef.current && account === accountRef.current;

    try {
      const target = await prepareCustomerNotificationAction(item, {
        markReadLocal: (id) => {
          setNotifications((prev) =>
            prev.map((notification) => (
              notification.id === id ? { ...notification, isRead: true } : notification
            )),
          );
        },
        markReadRemote: (id) => {
          const pending = readRequestsRef.current.get(id);
          if (pending) return pending;
          const request = notificationsApi.readNotification(id).then(() => {
            notificationsApi.getCountUnread().then(useBadgeStore.getState().setUnreadNotifications).catch(() => {});
          }).finally(() => {
            readRequestsRef.current.delete(id);
          });
          readRequestsRef.current.set(id, request);
          return request;
        },
        onMarkReadError: (error) => {
          console.error('Lỗi khi đánh dấu đã đọc:', error);
          setMarkAllError('Không thể đánh dấu thông báo đã đọc. Vui lòng thử lại.');
        },
        getSupportCase: (id: string) => supportCasesApi.getMine(id, { fresh: true }),
      });
      if (!current()) return;
      if (!target) {
        // Never another case (for instance the newest one) in place of the one this notice names.
        if (mayNeedAsyncResolution) setMarkAllError('Không mở được yêu cầu hỗ trợ này. Vui lòng thử lại.');
        return;
      }

      if (target.name === 'CustomerBookingDetail') {
        navigation.navigate('CustomerBookingDetail', target.params);
      } else if (target.name === 'CustomerWarranties') {
        const route = orderWarrantyRoute(target.params.orderId);
        navigation.navigate(route.name as any, route.params as any);
      } else if (target.name === 'CustomerWarrantyClaimDetail') {
        navigation.navigate('CustomerWarrantyClaimDetail', target.params);
      } else if (target.name === 'CustomerVisit') {
        navigation.navigate('CustomerVisit', target.params);
      } else if (target.name === 'ChatThread') {
        navigation.navigate('ChatThread', target.params);
      } else if (target.name === 'SupportCaseStandalone') {
        navigation.navigate('SupportCaseStandalone', target.params);
      } else if (target.name === 'CustomerKyc' || target.name === 'CustomerWallet' || target.name === 'CustomerWithdraw') {
        navigation.navigate(target.name);
      } else {
        navigation.navigate('CustomerOrderDetail', target.params);
      }
    } catch (error) {
      // Never guess a destination from an inaccessible or stale reference.
      console.error('Không thể mở nội dung từ thông báo:', error);
      if (current() && mayNeedAsyncResolution) {
        const status = Number((error as { response?: { status?: number } })?.response?.status) || 0;
        setMarkAllError([403, 404].includes(status) ? 'Bạn không có quyền xem nội dung này.' : 'Không mở được yêu cầu hỗ trợ này. Vui lòng thử lại.');
      }
    } finally {
      if (mayNeedAsyncResolution) {
        setResolvingReferenceId((current) => (current === item.id ? null : current));
      }
    }
  };

  // A tapped phone push opens its notice exactly as a tap in this list would.
  usePendingPushNotice((item) => void onNotificationPress(item));

  /** Compact timestamp: same-day drops the date, otherwise skips the year/seconds noise. */
  const formatNotificationTime = (iso: string): string => {
    const date = new Date(iso);
    const now = new Date();
    const time = vnTimeString(date, { hour: '2-digit', minute: '2-digit' });
    if (isSameVnDay(date, now)) return time;
    const day = vnDateString(date, { day: '2-digit', month: '2-digit' });
    return `${day} ${time}`;
  };

  const resolveVisual = (type?: string) => {
    switch (type) {
      case 'BOOKING':
        return { Icon: Briefcase, tone: toneOf('info') };
      case 'PAYMENT':
        return { Icon: Banknote, tone: toneOf('success') };
      case 'PROMOTION':
        return { Icon: Tag, tone: toneOf('warning') };
      case 'ORDER_DEPARTURE_WARNING':
        return { Icon: AlertTriangle, tone: toneOf('danger') };
      case 'BOOKING_MATCHING_EXHAUSTED':
        return { Icon: Users, tone: toneOf('warning') };
      default: {
        const kind = notificationKind(type);
        if (kind) return { Icon: KIND_LUCIDE[kind.icon], tone: toneOf(kind.tone) };
        return { Icon: Bell, tone: toneOf('violet') };
      }
    }
  };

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

  const renderItem = ({ item, index }: { item: CustomerNotificationItem; index: number }) => {
    const isUnread = item.isRead === false;
    const { Icon, tone } = resolveVisual(item.type);
    const group = dayGroupLabel(item.createdAt);
    const prevGroup = index > 0 ? dayGroupLabel(filteredNotifications[index - 1]?.createdAt) : null;
    const showGroupHeading = index === 0 || group !== prevGroup;

    return (
      <View>
        {showGroupHeading ? (
          <Text style={[styles.groupHeading, index > 0 && { marginTop: 8 }]}>
            {group}
          </Text>
        ) : null}
        <TouchableOpacity
          style={[
            styles.card,
            isUnread && styles.unreadCard,
            resolvingReferenceId === item.id && { opacity: 0.7 },
          ]}
          activeOpacity={0.75}
          disabled={resolvingReferenceId === item.id}
          accessibilityRole="button"
          accessibilityLabel={`${isUnread ? 'Chưa đọc' : 'Đã đọc'}. ${item.title || 'Thông báo mới'}. ${item.body || item.message || ''}`}
          accessibilityState={{ busy: resolvingReferenceId === item.id, disabled: resolvingReferenceId === item.id }}
          accessibilityHint="Mở nội dung liên quan nếu thông báo có liên kết hợp lệ"
          onPress={() => void onNotificationPress(item)}
        >
          <View style={[styles.iconContainer, { backgroundColor: tone.bg }]}>
            <Icon size={20} strokeWidth={iconStroke} color={tone.fg} />
          </View>
          <View style={styles.cardContent}>
            <View style={styles.cardTopRow}>
              <Text style={[styles.title, isUnread && styles.unreadText]} numberOfLines={2} ellipsizeMode="tail">
                {item.title || 'Thông báo mới'}
              </Text>
              <View style={styles.timeMeta}>
                {!!item.createdAt && (
                  <Text style={[styles.timeText, isUnread && { color: colors.primaryStrong ?? colors.primary, fontWeight: '600' }]}>
                    {formatNotificationTime(item.createdAt)}
                  </Text>
                )}
                {isUnread ? <View style={styles.unreadDot} /> : null}
              </View>
            </View>
            <Text style={[styles.desc, isUnread && { color: colors.text }]} numberOfLines={3}>
              {item.body || item.message || 'Bạn có một thông báo từ FixHome.'}
            </Text>
          </View>
        </TouchableOpacity>
      </View>
    );
  };

  const renderEmpty = () => {
    if (loading) return null;
    if (loadError && notifications.length === 0) {
      return (
        <View style={styles.emptyContainer} accessibilityRole="alert">
          <View style={[styles.emptyIconCircle, { backgroundColor: toneOf('danger').bg }]}>
            <WifiOff size={28} strokeWidth={iconStroke} color={toneOf('danger').fg} />
          </View>
          <Text style={styles.emptyTitle}>Không tải được thông báo</Text>
          <Text style={styles.emptyDesc}>{loadError}</Text>
          <TouchableOpacity
            onPress={onRefresh}
            disabled={refreshing}
            accessibilityRole="button"
            style={styles.retryBtn}
          >
            <Text style={styles.retryText}>Thử lại</Text>
          </TouchableOpacity>
        </View>
      );
    }
    if (notifications.length > 0 && filteredNotifications.length === 0) {
      return (
        <View style={styles.emptyContainer}>
          <View style={[styles.emptyIconCircle, { backgroundColor: colors.primarySoft }]}>
            <Bell size={28} strokeWidth={iconStroke} color={colors.primaryStrong ?? colors.primary} />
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
      <View style={styles.emptyContainer}>
        <View style={[styles.emptyIconCircle, { backgroundColor: colors.primarySoft }]}>
          <Bell size={28} strokeWidth={iconStroke} color={colors.primaryStrong ?? colors.primary} />
        </View>
        <Text style={styles.emptyTitle}>Chưa có thông báo nào</Text>
        <Text style={styles.emptyDesc}>
          Khi có cập nhật về lịch hẹn, đơn sửa chữa hoặc yêu cầu hỗ trợ, thông báo sẽ hiển thị tại đây.
        </Text>
      </View>
    );
  };

  const renderFooter = () => {
    if (loadingMore) {
      return (
        <View style={styles.loadMoreFooter}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      );
    }
    if (loadMoreError) {
      return (
        <View style={styles.loadMoreFooter} accessibilityRole="alert">
          <Text style={styles.errorText}>{loadMoreError}</Text>
          <TouchableOpacity onPress={() => void onLoadMore()} accessibilityRole="button" accessibilityLabel="Thử tải thêm thông báo" style={styles.inlineRetryBtn}>
            <Text style={styles.retryText}>Thử tải lại</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return null;
  };

  // PO 18/10/2026: a new notification joins the list as it arrives.
  useLiveRefresh(['notification:new'], () => { if (!loadingMoreRef.current) void fetchNotifications(); }, undefined, { pollMs: 60_000 });

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle} accessibilityRole="header">Thông báo</Text>
        </View>
        <TouchableOpacity
          style={[styles.markAllBtn, markingAll && { opacity: 0.6 }]}
          activeOpacity={0.7}
          onPress={onMarkAllRead}
          disabled={markingAll}
          accessibilityRole="button"
          accessibilityLabel="Đánh dấu tất cả thông báo đã đọc"
          accessibilityState={{ disabled: markingAll, busy: markingAll }}
        >
          <CheckCheck size={16} strokeWidth={iconStroke} color={colors.primaryStrong ?? colors.primary} />
          <Text style={styles.markAllText}>Đã đọc tất cả</Text>
        </TouchableOpacity>
      </View>

      {/* Search & Filter Controls */}
      {notifications.length > 0 && !loading ? (
        <View style={styles.controlsWrap}>
          <View style={styles.searchBar}>
            <Search size={16} strokeWidth={iconStroke} color={colors.textSecondary} />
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
                <X size={16} strokeWidth={iconStroke} color={colors.muted} />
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
                    selected && { backgroundColor: colors.primaryStrong ?? colors.primary, borderColor: colors.primaryStrong ?? colors.primary },
                  ]}
                >
                  <PillText style={[styles.filterPillText, selected && { color: '#FFFFFF' }]}>
                    {tab.label}
                  </PillText>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {!!markAllError && <Text style={styles.markAllError} accessibilityRole="alert">{markAllError}</Text>}
      {loading && !refreshing ? (
        <View style={styles.loadingWrap}>
          <Text style={styles.loadingText}>Đang tải thông báo…</Text>
          <CustomerSkeleton variant="notification" rows={4} />
        </View>
      ) : (
        <FlatList
          data={filteredNotifications}
          keyExtractor={(item, index) => item.id?.toString() || index.toString()}
          renderItem={renderItem}
          ListHeaderComponent={
            loadError && notifications.length > 0 ? (
              <View style={styles.errorBanner} accessibilityRole="alert">
                <Text style={styles.errorText}>{loadError}</Text>
                <TouchableOpacity onPress={onRefresh} disabled={refreshing} accessibilityRole="button" accessibilityLabel="Thử tải lại thông báo" style={styles.inlineRetryBtn}>
                  <Text style={styles.retryText}>Thử lại</Text>
                </TouchableOpacity>
              </View>
            ) : undefined
          }
          ListEmptyComponent={renderEmpty}
          ListFooterComponent={renderFooter}
          onEndReached={() => void onLoadMore()}
          onEndReachedThreshold={0.4}
          contentContainerStyle={[styles.listContent, { paddingBottom: 88 + Math.max(insets.bottom, 16) }]}
          showsVerticalScrollIndicator={false}
          onScroll={handleScroll}
          scrollEventThrottle={16}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />
          }
        />
      )}
    </SafeAreaView>
  );
}

const getStyles = (colors: any) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerCopy: { flex: 1, minWidth: 0, gap: 2 },
  headerTitle: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700',
    color: colors.text,
  },
  headerSubtitle: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.primaryStrong ?? colors.primary,
  },
  markAllBtn: {
    minHeight: 44,
    flexShrink: 0,
    justifyContent: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 12,
    borderRadius: 12,
    gap: 6,
  },
  markAllText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '700',
    includeFontPadding: false,
    color: colors.primaryStrong ?? colors.primary,
  },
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
  markAllError: { fontSize: 13, lineHeight: 19, color: colors.error, paddingHorizontal: 16, paddingVertical: 10 },
  loadingWrap: { flex: 1, paddingTop: 16 },
  loadingText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, paddingHorizontal: 16, paddingBottom: 8 },
  inlineRetryBtn: { minHeight: 44, minWidth: 88, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 12, borderRadius: 10 },
  listContent: {
    padding: 16,
    paddingBottom: 100,
  },
  groupHeading: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 8,
    paddingHorizontal: 2,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    padding: 14,
    borderRadius: 16,
    marginBottom: 10,
    minHeight: 76,
    borderWidth: 1,
    borderColor: colors.border,
  },
  unreadCard: {
    backgroundColor: colors.primarySoft ?? '#EFF6FF',
    borderColor: colors.primaryTint ?? '#DBEAFE',
  },
  iconContainer: {
    width: 44,
    height: 44,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  cardContent: {
    minWidth: 0,
    flex: 1,
    gap: 4,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    flex: 1,
    flexShrink: 1,
    lineHeight: 20,
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  unreadText: {
    fontWeight: '700',
    color: colors.text,
  },
  timeMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 2,
    flexShrink: 0,
  },
  timeText: {
    fontSize: 12,
    lineHeight: 16,
    color: colors.muted,
    fontWeight: '500',
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.primaryStrong ?? colors.primary,
  },
  desc: {
    fontSize: 13,
    lineHeight: 19,
    color: colors.textSecondary,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginTop: 2,
  },
  actionCue: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '700',
    color: colors.primaryStrong ?? colors.primary,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 56,
    paddingHorizontal: 24,
  },
  emptyIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 6,
    textAlign: 'center',
  },
  emptyDesc: {
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  errorBanner: {
    padding: 12,
    marginBottom: 12,
    gap: 8,
    alignItems: 'center',
    backgroundColor: colors.tone?.warning?.bg ?? FALLBACK_TONES.warning.bg,
    borderRadius: 12,
  },
  errorText: {
    fontSize: 13,
    color: colors.tone?.warning?.text ?? FALLBACK_TONES.warning.text,
    textAlign: 'center',
    lineHeight: 18,
  },
  retryBtn: {
    minHeight: 44,
    minWidth: 112,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    marginTop: 14,
  },
  retryText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryStrong ?? colors.primary,
  },
  loadMoreFooter: {
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
});
