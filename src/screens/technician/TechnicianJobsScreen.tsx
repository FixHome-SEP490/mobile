import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  Alert,
  Linking,
  StatusBar,
  TextInput,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Briefcase,
  CheckCircle2,
  ChevronRight,
  Clock,
  MapPin,
  MessageCircle,
  Search,
  User,
  Navigation,
  RefreshCw,
  X,
} from 'lucide-react-native';
import { iconSize, iconStroke, useAppTheme } from '../../constants/theme';
import { ordersApi, type ServiceOrderItem } from '../../api/orders.api';
import { createJobsLoader, getCachedJobsState, technicianJobsUserId } from './technician-jobs-loader';
import { technicianOutcomeText } from '../../api/booking-guarantee.api';
import { historicalCancelNote, historicalSummaryDates, isHistoricalOrder, resolveJobsView, techOrderDetailTarget } from './technician-order-detail';
import { findChatForBooking } from './technician-chat-shortcut';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import { useScrollHideTabBar } from '../../hooks/useScrollHideTabBar';
import { listsNeedRead } from '../../services/live-kinds';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../types';
import { useAuthStore } from '../../store/auth.store';
import { useUIStore } from '../../store/ui.store';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import {
  checkInAttemptState,
  createCheckInController,
  type ArrivalVerificationState,
  type PermissionDecision,
} from './technician-check-in';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import StatusBadge from '../../components/StatusBadge';
import ContactActions from '../../components/ContactActions';
import CooperationExitedNotice from '../../components/CooperationExitedNotice';
import { serviceOrderDisplayView } from './technician-status';
import {
  loadReleasable,
  type ReleasableJob,
} from './technician-overrun-release';
import { formatVnd } from '../../utils/format';
import VisitGroupsPanel from '../../components/customer/VisitGroupsPanel';
import { openOrResume } from '../../features/order-flow/navigation/resume-order';
import { rememberedVisitDevice } from '../../features/order-flow/navigation/visit-device-tabs';
import { TechnicianWarrantyList } from './warranty/TechnicianWarrantyList';
import { useBadgeStore } from '../../store/badge.store';

import { vnDateTimeString } from '../../utils/vn-time';
import PillText from '../../components/PillText';

const VN_DATETIME = { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' } as const;
type JobTab = 'all' | 'pending' | 'in_progress' | 'completed' | 'overrun' | 'history';

// Floating GlassTabBar: 64pt pill + breathing room, plus the bottom inset (min 16).
const TAB_BAR_CLEARANCE = 64 + 16;

export default function TechnicianJobsScreen() {
  const { colors, isDark } = useAppTheme();
  const styles = getStyles(colors);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const reduceMotion = useReduceMotion();
  const handleScroll = useScrollHideTabBar();
  const setTabBarVisible = useUIStore((s) => s.setTabBarVisible);
  const [activeTab, setActiveTab] = useState<JobTab>('all');
  // Visits of several devices are listed apart (the single-order list leaves their devices out).
  const route = useRoute<{ key: string; name: string; params?: { mode?: 'warranty' | 'visits' } }>();
  const [visitMode, setVisitMode] = useState(route.params?.mode === 'visits');
  const [visitSeen, setVisitSeen] = useState(route.params?.mode === 'visits');
  // The warranty claims of the technician sit next to the jobs: a third part of the same tab.
  const [warrantyMode, setWarrantyMode] = useState(route.params?.mode === 'warranty');
  const warrantyWaiting = useBadgeStore((state) => state.pendingWarranty);
  const openedWith = route.params;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- opening the tab with a mode (profile, notification) selects that part
    if (openedWith?.mode === 'warranty') setWarrantyMode(true);
    if (openedWith?.mode === 'visits') { setWarrantyMode(false); setVisitMode(true); setVisitSeen(true); }
  }, [openedWith]);
  // Codex T09 local code search: read-only UI state, no server query.
  const [codeQuery, setCodeQuery] = useState('');
  const [jobsState, setJobsState] = useState(getCachedJobsState);
  const { jobs, loading, refreshing, loadingMoreJobs, error, actionLoading, blockedOrderIds } = jobsState;
  const [checkInBusy, setCheckInBusy] = useState<string | null>(null);
  const [releasable, setReleasable] = useState<{ items: ReleasableJob[]; failed: number; loading: boolean }>({ items: [], failed: 0, loading: true });
  const releaseSeq = useRef(0);
  const [arrivalStates, setArrivalStates] = useState<Record<string, Exclude<ArrivalVerificationState, 'clear'>>>({});
  const technicianUserId = useAuthStore(technicianJobsUserId);
  const jobsRef = useRef(jobsState.jobs);
  useEffect(() => {
    jobsRef.current = jobsState.jobs;
  }, [jobsState.jobs]);
  const [loader] = useState(() => createJobsLoader(() => ordersApi.getTechnicianJobs({ excludeVisitGroups: true }), setJobsState, ordersApi.enRoute, {
    getUserId: () => technicianJobsUserId(useAuthStore.getState()),
    subscribe: (listener) => useAuthStore.subscribe(listener),
  }, (title, message) => Alert.alert(title, message),
  { getOrdersPage: (page, pageSize) => ordersApi.getTechnicianJobsPage(page, pageSize, { excludeVisitGroups: true }) }));
  // P3B4 real user-tapped foreground check-in: permission + one-shot position
  // happen only inside the tap handler below, never on focus. All guards live
  // in the production controller; this only adapts Expo APIs and job state.
  // Created in an effect so no ref is read during render.
  const checkInRef = useRef<ReturnType<typeof createCheckInController> | null>(null);
  useEffect(() => {
    checkInRef.current = createCheckInController({
      getJob: (id) => jobsRef.current.find((job) => job.id === id && !isHistoricalOrder(job)),
      getTechnicianId: () => technicianJobsUserId(useAuthStore.getState()),
      captureFocus: () => loader.captureFocus(),
      requestPermission: async (): Promise<PermissionDecision> => {
        try {
          const servicesEnabled = await Location.hasServicesEnabledAsync();
          if (!servicesEnabled) return 'unavailable';
          const response = await Location.requestForegroundPermissionsAsync();
          return response.status === 'granted' ? 'granted' : 'denied';
        } catch {
          return 'unavailable';
        }
      },
      getPosition: async () => {
        const position = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Highest,
        });
        return {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
          mocked: position.mocked,
        };
      },
      postCheckIn: (id, coords) => ordersApi.checkIn(id, coords),
      getOrderDetail: (id) => ordersApi.getOrder(id),
      notify: (title, message, action) => Alert.alert(title, message, action
        ? [{ text: 'Để sau', style: 'cancel' }, { text: action.label, onPress: action.onPress }]
        : undefined),
      openSettings: () => { void Linking.openSettings(); },

      refreshJobs: () => loader.refresh(true),
      onAccessDenied: () => { void loader.refresh(true); },
      setBusy: (orderId) => setCheckInBusy(orderId),
      onVerificationState: (orderId, state) => {
        setArrivalStates((previous) => {
          if (state === 'clear') {
            if (!(orderId in previous)) return previous;
            const next = { ...previous };
            delete next[orderId];
            return next;
          }
          if (previous[orderId] === state) return previous;
          return { ...previous, [orderId]: state };
        });
      },
    });
    return () => {
      checkInRef.current = null;
    };
  }, [loader]);
  useFocusEffect(useCallback(() => {
    void loader.focus();
    return () => loader.blur();
  }, [loader]));
  useLiveRefresh(['order:updated', 'invitation:updated'], (batch) => {
    if (listsNeedRead(batch)) void loader.refresh(true);
  }, undefined, { pollMs: 30_000 });
  // Switching back into this tab reuses the cached list silently (background
  // refresh, no visible spinner). Tapping the tab icon while already on it is
  // the explicit "reload" gesture — same pattern as CustomerBookingsScreen.
  const [manualRefreshing, setManualRefreshing] = useState(false);
  useEffect(() => {
    return (navigation as any).addListener('tabPress', () => {
      if (!navigation.isFocused()) return;
      setManualRefreshing(true);
      void loader.refresh(true).finally(() => setManualRefreshing(false));
    });
  }, [navigation, loader]);
  useEffect(() => {
    const controller = checkInRef.current;
    if (!controller || !technicianUserId) return;

    for (const job of jobsState.jobs) {
      if (
        isHistoricalOrder(job) ||
        String(job.status).toUpperCase() !== 'EN_ROUTE'
      ) {
        continue;
      }
      if (
        job.arrivalVerified === true ||
        checkInAttemptState(technicianUserId, job.id) !== 'clear'
      ) {
        void controller.reconcile(job.id);
      }
    }
  }, [jobsState.jobs, technicianUserId]);

  // "Không kịp tới" tab: eligibility is Backend-decided per order, so it is read only while the tab is open.
  const reloadReleasable = useCallback(async () => {
    const seq = ++releaseSeq.current;
    const result = await loadReleasable(jobsRef.current, ordersApi.overrunReleaseStatus);
    if (seq === releaseSeq.current) setReleasable({ ...result, loading: false });
  }, []);
  useEffect(() => {
    if (activeTab === 'overrun' && !loading) void reloadReleasable();
  }, [activeTab, loading, jobsState.jobs, reloadReleasable]);

  // "Đã rút, hủy" tab: summaries of orders the technician left before arrival, read only while the tab is open.
  const [withdrawn, setWithdrawn] = useState<{ items: ServiceOrderItem[]; loading: boolean; failed: boolean }>({ items: [], loading: false, failed: false });
  useEffect(() => {
    if (activeTab !== 'history') return;
    let alive = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading flag of a read that starts when the tab opens
    setWithdrawn((w) => ({ ...w, loading: true, failed: false }));
    ordersApi.getWithdrawnOrders()
      .then((items) => { if (alive) setWithdrawn({ items, loading: false, failed: false }); })
      .catch(() => { if (alive) setWithdrawn((w) => ({ ...w, loading: false, failed: true })); });
    return () => { alive = false; };
  }, [activeTab, manualRefreshing]);

  // PO 31/10/2026: the delay report (reason, photos of the job under repair) is made on that job's own screen.
  const openCurrentJob = ({ status }: ReleasableJob) => {
    const currentId = status.currentOrderId;
    if (currentId) openOrResume([currentId], () => navigation.navigate('TechnicianOrderDetail', { serviceOrderId: currentId }));
  };

  const onRefresh = () => {
    setManualRefreshing(true);
    void loader.refresh(true).finally(() => setManualRefreshing(false));
  };
  const onLoadMoreJobs = () => { void loader.loadMoreJobs(); };

  const handleEnRoute = (orderId: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    void loader.handleEnRoute(orderId);
  };

  const handleCheckIn = (orderId: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    void checkInRef.current?.checkIn(orderId);
  };
  const handleReconcileCheckIn = (orderId: string) => { void checkInRef.current?.reconcile(orderId); };

  const [openingChatFor, setOpeningChatFor] = useState<string | null>(null);
  const handleOpenChat = async (bookingId: string) => {
    if (openingChatFor) return;
    setOpeningChatFor(bookingId);
    try {
      const target = await findChatForBooking(bookingId);
      if (!target) {
        Alert.alert('Chưa có cuộc trò chuyện', 'Chưa có cuộc trò chuyện nào cho đơn này.');
        return;
      }
      navigation.navigate('ChatThread', {
        conversationId: target.conversationId,
        counterpartName: target.counterpartName,
        serviceName: target.serviceName,
      });
    } catch {
      Alert.alert('Lỗi', 'Không thể mở cuộc trò chuyện. Vui lòng thử lại.');
    } finally {
      setOpeningChatFor(null);
    }
  };

  const overrunTab = activeTab === 'overrun';
  const historyTab = activeTab === 'history';
  const jobsView = resolveJobsView(jobsState, overrunTab || historyTab ? 'pending' : activeTab);
  const { filtered: filteredJobs, showLoadMoreJobs, jobsCoverageText, emptyNote } = jobsView;
  // Local code-only search over the loaded, tab-filtered rows: trimmed,
  // case-insensitive, matching `job.code` ONLY. It is deliberately not a
  // server query — it never searches service/customer/address/phone fields
  // and cannot see pages that are not loaded yet, so tab semantics, counts
  // and coverage stay truthful and load-more stays based on the unfiltered
  // server total.
  const trimmedCodeQuery = codeQuery.trim().toLowerCase();
  const searching = trimmedCodeQuery !== '';
  const sourceJobs = historyTab ? withdrawn.items : filteredJobs;
  const visibleJobs = overrunTab ? [] : searching
    ? sourceJobs.filter((job) =>
        String(job.code ?? '').toLowerCase().includes(trimmedCodeQuery),
      )
    : sourceJobs;
  const visibleReleasable = searching
    ? releasable.items.filter(({ job }) => String(job.code ?? '').toLowerCase().includes(trimmedCodeQuery))
    : releasable.items;
  const nothingToShow = overrunTab ? !releasable.loading && visibleReleasable.length === 0 : historyTab && withdrawn.loading ? false : visibleJobs.length === 0;
  // Counts only mean something once every page is loaded (filtering is loaded-only).
  const showCounts = !showLoadMoreJobs && !loading;
  const tabCount = (tab: JobTab) => (showCounts && tab !== 'overrun' && tab !== 'history' ? ` ${resolveJobsView(jobsState, tab).filtered.length}` : '');
  const tabs: { key: JobTab; label: string }[] = [
    { key: 'all', label: 'Tất cả' },
    { key: 'pending', label: 'Chờ thực hiện' },
    { key: 'in_progress', label: 'Đang sửa chữa' },
    { key: 'completed', label: 'Hoàn thành' },
    { key: 'overrun', label: 'Không kịp tới' },
    { key: 'history', label: 'Đã rút, hủy' },
  ];

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <View style={styles.header}>
        <Text style={styles.headerTitle} accessibilityRole="header">Công việc của tôi</Text>
        <Text style={styles.headerSubtitle}>
          {warrantyMode
            ? 'Theo dõi và xử lý yêu cầu bảo hành'
            : visitMode
            ? 'Đơn sửa chữa gồm nhiều thiết bị'
            : loading
            ? 'Đang tải công việc…'
            : showCounts
            ? `${resolveJobsView(jobsState, 'all').filtered.length} công việc`
            : (jobsCoverageText ?? '')}
        </Text>
      </View>

      <View style={styles.searchWrap}>
        <View
          style={[
            styles.searchBox,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Search size={18} color={colors.textSecondary} strokeWidth={1.75} />
          <TextInput
            style={styles.searchInput}
            value={codeQuery}
            onChangeText={setCodeQuery}
            placeholder="Tìm theo mã"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Tìm theo mã"
            accessibilityHint="Lọc theo mã trong các công việc đã tải"
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
          />
          {codeQuery !== '' && (
            <TouchableOpacity
              testID="jobs-search-clear"
              onPress={() => setCodeQuery('')}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              accessibilityRole="button"
              accessibilityLabel="Xoá ô tìm"
            >
              <X size={18} color={colors.textSecondary} strokeWidth={1.75} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      <CooperationExitedNotice onOpen={() => navigation.navigate('TechnicianCooperation')} />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.modeScroll} contentContainerStyle={styles.modeRow} accessibilityRole="tablist">
        {([['orders', 'Công việc đơn'], ['visits', 'Nhiều thiết bị'], ['warranty', 'Bảo hành']] as const).map(([mode, label]) => {
          const selected = mode === 'warranty' ? warrantyMode : mode === 'visits' ? visitMode && !warrantyMode : !visitMode && !warrantyMode;
          const badgeCount = mode === 'warranty' && warrantyWaiting > 0 ? warrantyWaiting : null;
          return (
            <TouchableOpacity
              key={mode}
              testID={`jobs-mode-${mode}`}
              style={[styles.segment, selected && styles.segmentActive]}
              onPress={() => {
                setTabBarVisible(true);
                setWarrantyMode(mode === 'warranty');
                setVisitMode(mode === 'visits');
                if (mode === 'visits') setVisitSeen(true);
              }}
              accessibilityRole="tab"
              accessibilityLabel={badgeCount !== null ? `${label}, ${badgeCount}` : label}
              accessibilityState={{ selected }}
            >
              <PillText style={selected ? styles.segmentTextActive : styles.segmentText}>
                {label}
              </PillText>
              {badgeCount !== null && (
                <View style={[styles.modeCount, { backgroundColor: colors.tone.warning.bg }]}>
                  <Text style={[styles.modeCountText, { color: colors.tone.warning.text }]}>{badgeCount}</Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {warrantyMode ? <TechnicianWarrantyList search={codeQuery} bottomInset={TAB_BAR_CLEARANCE + Math.max(insets.bottom, 16)} onScroll={reduceMotion ? undefined : handleScroll} /> : null}

      {visitSeen && (
        <View style={[styles.container, (!visitMode || warrantyMode) && styles.hidden]}>
          <VisitGroupsPanel
            assigned
            search={codeQuery}
            bottomInset={TAB_BAR_CLEARANCE + Math.max(insets.bottom, 16)}
            onScroll={reduceMotion ? undefined : handleScroll}
            emptyTitle="Chưa có lượt sửa nhiều thiết bị được phân công"
            onOpen={(visit) => {
              // The device still to do first; when every device has its result, the first one.
              const remembered = rememberedVisitDevice(visit.id);
              const orderId = (visit.items.find((d) => d.orderId === remembered && !d.outcome) ?? visit.items.find((d) => d.orderId && !d.outcome) ?? visit.items.find((d) => d.orderId))?.orderId;
              if (orderId) openOrResume(visit.items.flatMap((d) => (d.orderId ? [d.orderId] : [])), () => navigation.navigate('TechnicianOrderDetail', { serviceOrderId: orderId }));
            }}
          />
        </View>
      )}
      {(
      <View style={[styles.container, (visitMode || warrantyMode) && styles.hidden]}>
        {/* Bộ lọc công việc — chỉ lọc trên phần đã tải, không bịa số lượng */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipScroll}
          contentContainerStyle={styles.chipRow}
          accessibilityRole="radiogroup"
          accessibilityLabel="Bộ lọc công việc"
        >
          {tabs.map(({ key, label }) => {
            const active = activeTab === key;
            return (
              <TouchableOpacity
                key={key}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => setActiveTab(key)}
                activeOpacity={0.8}
                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${label}${tabCount(key)}`}
              >
                <PillText style={active ? styles.chipTextActive : styles.chipText}>
                  {label}
                  {tabCount(key)}
                </PillText>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {loading ? (
          <View
            style={styles.skeletonWrap}
            accessibilityRole="progressbar"
            accessibilityLabel="Đang tải danh sách công việc"
          >
            <Text style={styles.loadingText}>Đang tải…</Text>
            <CustomerSkeleton variant="booking" rows={3} />
          </View>
        ) : (
          <ScrollView
            contentContainerStyle={[
              styles.scrollContent,
              { paddingBottom: TAB_BAR_CLEARANCE + Math.max(insets.bottom, 16) },
              nothingToShow && styles.emptyScroll,
            ]}
            style={styles.listScroll}
            alwaysBounceVertical
            onScroll={reduceMotion ? undefined : handleScroll}
            scrollEventThrottle={16}
            refreshControl={<RefreshControl refreshing={manualRefreshing} onRefresh={onRefresh} />}
          >
            {error && (
              <View
                style={[styles.errorBanner, { backgroundColor: colors.tone.danger.bg }]}
                accessibilityRole="alert"
              >
                <AlertTriangle size={22} color={colors.tone.danger.fg} strokeWidth={1.75} />
                <Text style={[styles.errorText, { color: colors.tone.danger.text }]}>{error}</Text>
                {jobs.length > 0 && (
                  <Text style={[styles.errorText, { color: colors.tone.danger.text }]}>
                    Đang hiển thị danh sách đã tải trước đó.
                  </Text>
                )}
                <TouchableOpacity
                  onPress={onRefresh}
                  disabled={refreshing}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel="Thử tải lại danh sách công việc"
                  style={styles.textBtn}
                >
                  <Text style={[styles.textBtnLabel, { color: colors.tone.danger.text }]}>Thử lại</Text>
                </TouchableOpacity>
              </View>
            )}
            {nothingToShow && !error && (
              <View style={styles.emptyContainer}>
                {searching && !overrunTab ? (
                  <Search size={56} color={colors.muted} strokeWidth={1.5} />
                ) : (
                  <Briefcase size={56} color={colors.muted} strokeWidth={1.5} />
                )}
                <Text style={styles.emptyTitle} accessibilityRole="header">
                  {historyTab ? 'Chưa có đơn nào đã rút hoặc hủy' : overrunTab ? 'Chưa có đơn nào cần báo trễ' : searching ? (showLoadMoreJobs ? 'Không tìm thấy mã phù hợp trong phần đã tải' : 'Không tìm thấy mã phù hợp') : 'Chưa có công việc nào'}
                </Text>
                <Text style={styles.emptyDesc}>
                  {historyTab
                    ? 'Các đơn bạn đã rút hoặc bị hủy trước khi tới nơi sẽ hiển thị ở đây dưới dạng tóm tắt.'
                    : overrunTab
                    ? 'Bạn chỉ báo trễ được khi đang làm dở một đơn khác và đơn này sắp tới giờ hẹn. Báo trễ không bị trừ điểm uy tín.'
                    : searching
                    // Every job is loaded: no "load more" advice for a button that is not there.
                    ? (showLoadMoreJobs
                      ? 'Chỉ các công việc đã tải mới được lọc theo mã. Chọn “Tải thêm công việc” để kiểm tra thêm.'
                      : 'Kiểm tra lại mã hoặc xoá ô tìm để xem tất cả công việc.')
                    : emptyNote === 'more-pages'
                      ? 'Mục này chưa có công việc phù hợp trong phần đã tải. Chọn “Tải thêm công việc” để xem tiếp.'
                      : 'Các công việc mới từ khách hàng sẽ hiển thị ở đây.'}
                </Text>
                <TouchableOpacity
                  onPress={onRefresh}
                  disabled={refreshing}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel="Làm mới danh sách công việc"
                  style={styles.textBtn}
                >
                  <Text style={styles.textBtnLabel}>Làm mới</Text>
                </TouchableOpacity>
              </View>
            )}
            {historyTab && withdrawn.loading && <Text style={styles.loadingText}>Đang tải lịch sử…</Text>}
            {historyTab && withdrawn.failed && (
              <View style={[styles.stateBox, styles.releaseNote, { backgroundColor: colors.tone.warning.bg }]} accessibilityRole="alert">
                <Text style={[styles.stateBoxText, { color: colors.tone.warning.text }]}>Chưa tải được lịch sử. Kéo xuống để thử lại.</Text>
              </View>
            )}
            {overrunTab && releasable.loading && (
              <Text style={styles.loadingText}>Đang kiểm tra các đơn có thể báo trễ…</Text>
            )}
            {overrunTab && releasable.failed > 0 && (
              <View style={[styles.stateBox, styles.releaseNote, { backgroundColor: colors.tone.warning.bg }]} accessibilityRole="alert">
                <Text style={[styles.stateBoxText, { color: colors.tone.warning.text }]}>
                  {`Chưa kiểm tra được ${releasable.failed} đơn. Kéo xuống để thử lại.`}
                </Text>
              </View>
            )}
            {overrunTab && visibleReleasable.length > 0 && (
              <View style={styles.list}>
                {visibleReleasable.map((item) => {
                  const { job, status } = item;
                  const code = job.code || job.id.slice(0, 8);
                  return (
                    <View key={job.id} style={styles.jobCard}>
                      <View style={styles.info}>
                        <View style={styles.badgeRow}>
                          <StatusBadge view={serviceOrderDisplayView(job)} />
                          <View style={styles.codeChip}>
                            <Text style={styles.jobCode}>#{code}</Text>
                          </View>
                        </View>
                        <Text style={styles.jobTitle}>{job.serviceName || 'Dịch vụ sửa chữa'}</Text>
                        {!!job.scheduledAt && (
                          <View style={styles.iconRow}>
                            <Clock size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
                            <Text style={styles.jobMeta}>{vnDateTimeString(job.scheduledAt, VN_DATETIME)}</Text>
                          </View>
                        )}
                        {!!job.addressSummary && (
                          <View style={styles.iconRow}>
                            <MapPin size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
                            <Text style={styles.jobAddress} numberOfLines={2}>{job.addressSummary}</Text>
                          </View>
                        )}
                        <Text style={styles.jobMeta}>
                          {status.currentOrderCode ? `Bạn đang làm đơn #${status.currentOrderCode}. ` : ''}Mở đơn đó để báo trễ kèm lý do và ảnh bằng chứng.
                        </Text>
                      </View>
                      <View style={styles.actionsRow}>
                        <TouchableOpacity
                          style={[styles.actionBtn, { backgroundColor: colors.tone.warning.text }]}
                          onPress={() => openCurrentJob(item)}
                          disabled={!status.currentOrderId}
                          activeOpacity={0.85}
                          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                          accessibilityRole="button"
                          accessibilityLabel={`Báo trễ đơn ${code}`}
                        >
                          <AlertTriangle size={18} color={colors.surface} strokeWidth={1.75} />
                          <Text style={styles.actionBtnText}>Báo trễ tại đơn đang làm</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            )}
            <View style={styles.list}>
              {visibleJobs.map((job) => {
                const statusView = serviceOrderDisplayView(job);
                if (isHistoricalOrder(job)) {
                  const dates = historicalSummaryDates(job);
                  const cancelNote = historicalCancelNote(job);
                  const cancelledAt = job.status === 'CANCELLED' && job.cancelledAt ? vnDateTimeString(job.cancelledAt) : null;
                  return (
                    <View key={job.id || job.code} style={[styles.jobCard, styles.jobCardMuted]}>
                      <View style={styles.badgeRow}>
                        <StatusBadge view={job.cancelledBy === 'technician' ? { ...statusView, label: 'Bạn đã rút' } : statusView} />
                        {!cancelNote && <Archive size={18} color={colors.muted} strokeWidth={1.75} />}
                      </View>
                      <Text style={styles.jobTitle}>
                        #{job.code || (typeof job.id === 'string' ? job.id.slice(0, 8) : '—')}
                      </Text>
                      {!!job.serviceName && <Text style={styles.jobMeta}>{job.serviceName}</Text>}
                      {!!dates.created && <Text style={styles.jobMeta}>Tạo: {dates.created}</Text>}
                      {cancelledAt
                        ? <Text style={styles.jobMeta}>Hủy lúc: {cancelledAt}</Text>
                        : !!dates.ended && <Text style={styles.jobMeta}>Kết thúc: {dates.ended}</Text>}
                      <Text style={styles.jobMeta}>{cancelNote ?? 'Bạn không còn phụ trách đơn này, chỉ xem được tóm tắt.'}</Text>
                      {job.guaranteeOutcome ? <Text style={styles.jobMeta}>{technicianOutcomeText(job.guaranteeOutcome)}</Text> : null}
                      {job.quoteDeclined && typeof job.id === 'string' && !!job.id ? (
                        <TouchableOpacity testID={`quote-declined-${job.id}`} style={styles.appealLink} accessibilityRole="button" activeOpacity={0.7}
                          onPress={() => navigation.navigate('TechnicianOrderDetail', { serviceOrderId: job.id })}>
                          <Text style={styles.appealLinkText}>Khách đã từ chối báo giá · Xem đơn ›</Text>
                        </TouchableOpacity>
                      ) : (job.cancellation?.quoteDispute || job.guaranteeOutcome) && typeof job.id === 'string' && !!job.id ? (
                        <TouchableOpacity testID={`cancelled-detail-${job.id}`} style={styles.appealLink} accessibilityRole="button" activeOpacity={0.7}
                          onPress={() => navigation.navigate('TechnicianOrderDetail', { serviceOrderId: job.id })}>
                          <Text style={styles.appealLinkText}>{job.cancellation?.quoteDispute ? 'Xem kết luận báo giá ›' : 'Xem kết luận khoản đảm bảo ›'}</Text>
                        </TouchableOpacity>
                      ) : null}
                      {/* L03: only a cancelled order offers an appeal; the server checks the technician took it and no longer handles it. */}
                      {job.status === 'CANCELLED' && typeof job.id === 'string' && !!job.id && (
                        <TouchableOpacity
                          testID={`historical-appeal-${job.id}`}
                          style={styles.appealLink}
                          onPress={() => navigation.navigate('TechnicianHistoricalAppeal', { serviceOrderId: job.id, orderCode: job.code || undefined })}
                          accessibilityRole="button"
                          accessibilityLabel={`Khiếu nại sau hủy cho đơn ${job.code || job.id.slice(0, 8)}`}
                          activeOpacity={0.7}
                        >
                          <Text style={styles.appealLinkText}>Khiếu nại sau hủy ›</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                }
                const s = String(job.status).toUpperCase();
                const isActioning = actionLoading === job.id;
                const detailId = techOrderDetailTarget(job);
                const code = job.code || job.id.slice(0, 8);
                const hasActions = s === 'ACCEPTED' || s === 'EN_ROUTE';
                const showAmount =
                  typeof job.grandTotal === 'number' &&
                  s !== 'CANCELLED' &&
                  (s === 'COMPLETED' || job.grandTotal > 0);

                const info = (
                  <View style={styles.info}>
                    <View style={styles.badgeRow}>
                      <StatusBadge view={statusView} />
                      <View style={styles.codeChip}>
                        <Text style={styles.jobCode}>#{code}</Text>
                      </View>
                    </View>
                    <Text style={styles.jobTitle}>{job.serviceName || 'Dịch vụ sửa chữa'}</Text>
                    {!!job.scheduledAt && (
                      <View style={styles.iconRow}>
                        <Clock size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
                        <Text style={styles.jobMeta}>{vnDateTimeString(job.scheduledAt, VN_DATETIME)}</Text>
                      </View>
                    )}
                    {!!job.customerName && (
                      <View style={styles.iconRow}>
                        <User size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
                        <Text style={styles.jobMeta}>
                          Khách: {job.customerName}
                          {job.customerPhone ? ` · ${job.customerPhone}` : ''}
                        </Text>
                      </View>
                    )}
                    {!!job.addressSummary && (
                      <View style={styles.iconRow}>
                        <MapPin size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
                        <Text style={styles.jobAddress} numberOfLines={2}>{job.addressSummary}</Text>
                      </View>
                    )}
                    {(showAmount || detailId) && (
                      <View style={styles.cardFooter}>
                        {showAmount ? (
                          <View style={styles.priceBlock}>
                            <Text style={styles.priceLabel}>{s === 'COMPLETED' ? 'Tổng thu' : 'Dự kiến thu'}</Text>
                            <Text style={styles.jobAmount}>{formatVnd(job.grandTotal)}</Text>
                          </View>
                        ) : (
                          <View />
                        )}
                        {detailId ? (
                          <View style={styles.detailCue}>
                            <Text style={styles.detailCueText}>Xem chi tiết</Text>
                            <ChevronRight size={iconSize.sm} strokeWidth={iconStroke} color={colors.primaryStrong} />
                          </View>
                        ) : null}
                      </View>
                    )}
                  </View>
                );

                return (
                  <View key={job.id || job.code} style={styles.jobCard}>
                    {detailId ? (
                      <TouchableOpacity
                        style={styles.detailTarget}
                        activeOpacity={0.7}
                        onPress={() => openOrResume([detailId], () => navigation.navigate('TechnicianOrderDetail', { serviceOrderId: detailId }))}
                        hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                        accessibilityRole="button"
                        accessibilityLabel={`Xem chi tiết công việc ${code}`}
                        accessibilityHint="Mở chi tiết công việc"
                      >
                        {info}
                      </TouchableOpacity>
                    ) : (
                      info
                    )}

                    {/* Actions depending on status */}
                    {hasActions && (
                      <View style={styles.actionsRow}>
                        <View style={styles.primaryCol}>
                          {s === 'ACCEPTED' && (
                            <TouchableOpacity
                              style={[styles.actionBtn, { backgroundColor: colors.primaryStrong }]}
                              onPress={() => handleEnRoute(job.id)}
                              disabled={isActioning || blockedOrderIds.includes(job.id) || checkInBusy === job.id}
                              activeOpacity={0.85}
                              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                              accessibilityRole="button"
                              accessibilityLabel={blockedOrderIds.includes(job.id) ? 'Đã gửi yêu cầu di chuyển, kéo xuống để kiểm tra' : 'Bắt đầu di chuyển'}
                            >
                              {isActioning ? (
                                <ActivityIndicator size="small" color={colors.surface} />
                              ) : (
                                <>
                                  <Navigation size={18} color={colors.surface} strokeWidth={1.75} />
                                  <Text style={styles.actionBtnText}>
                                    {blockedOrderIds.includes(job.id) ? 'Đã gửi · kéo xuống để kiểm tra' : 'Bắt đầu di chuyển'}
                                  </Text>
                                </>
                              )}
                            </TouchableOpacity>
                          )}

                          {s === 'EN_ROUTE' && arrivalStates[job.id] === 'verified' && (
                            <View style={[styles.stateBox, { backgroundColor: colors.tone.success.bg }]}>
                              <View style={styles.stateBoxRow}>
                                <CheckCircle2 size={18} color={colors.tone.success.fg} strokeWidth={1.75} style={styles.rowIcon} />
                                <Text style={[styles.stateBoxText, { color: colors.tone.success.text }]}>
                                  Đã đến nơi, tiếp tục chụp ảnh.
                                </Text>
                              </View>
                              <TouchableOpacity
                                style={[styles.actionBtn, { backgroundColor: colors.success }]}
                                onPress={() => openOrResume([job.id], () => navigation.navigate('TechnicianOrderDetail', { serviceOrderId: job.id }))}
                                activeOpacity={0.85}
                                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                accessibilityRole="button"
                                accessibilityLabel="Tiếp tục công việc"
                              >
                                <ArrowRight size={18} color={colors.surface} strokeWidth={1.75} />
                                <Text style={styles.actionBtnText}>Tiếp tục công việc</Text>
                              </TouchableOpacity>
                            </View>
                          )}

                          {s === 'EN_ROUTE' && arrivalStates[job.id] === 'pending' && (
                            <View style={[styles.stateBox, { backgroundColor: colors.tone.warning.bg }]}>
                              <Text style={[styles.stateBoxText, { color: colors.tone.warning.text }]}>
                                Đang chờ xác minh vị trí.
                              </Text>
                                <TouchableOpacity
                                  style={[styles.actionBtn, { backgroundColor: colors.tone.warning.text }]}
                                  onPress={() => handleReconcileCheckIn(job.id)}
                                  disabled={checkInBusy === job.id}
                                  activeOpacity={0.85}
                                  hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                                  accessibilityRole="button"
                                  accessibilityLabel="Kiểm tra lại check-in"
                                >
                                {checkInBusy === job.id ? (
                                  <ActivityIndicator size="small" color={colors.surface} />
                                ) : (
                                  <>
                                    <RefreshCw size={18} color={colors.surface} strokeWidth={1.75} />
                                    <Text style={styles.actionBtnText}>Kiểm tra check-in</Text>
                                  </>
                                )}
                              </TouchableOpacity>
                            </View>
                          )}

                          {s === 'EN_ROUTE' && !arrivalStates[job.id] && (
                            <TouchableOpacity
                              style={[styles.actionBtn, { backgroundColor: colors.success }]}
                              onPress={() => handleCheckIn(job.id)}
                              disabled={isActioning || checkInBusy === job.id}
                              activeOpacity={0.85}
                              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                              accessibilityRole="button"
                              accessibilityLabel="Check-in tại nhà khách"
                            >
                              {isActioning || checkInBusy === job.id ? (
                                <ActivityIndicator size="small" color={colors.surface} />
                              ) : (
                                <>
                                  <MapPin size={18} color={colors.surface} strokeWidth={1.75} />
                                  <Text style={styles.actionBtnText}>Check-in tại nhà khách</Text>
                                </>
                              )}
                            </TouchableOpacity>
                          )}
                        </View>
                      </View>
                    )}

                    {(s === 'ACCEPTED' || s === 'EN_ROUTE') && (
                      <View style={styles.contactRow}>
                        <ContactActions phone={job.customerPhone} address={job.addressSummary} />
                        {!!job.bookingId && (
                          <TouchableOpacity
                            style={styles.chatBtn}
                            onPress={() => handleOpenChat(job.bookingId)}
                            disabled={openingChatFor === job.bookingId}
                            activeOpacity={0.85}
                            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
                            accessibilityRole="button"
                            accessibilityLabel="Nhắn tin với khách hàng"
                          >
                            {openingChatFor === job.bookingId ? (
                              <ActivityIndicator size="small" color={colors.primaryStrong} />
                            ) : (
                              <>
                                <MessageCircle size={18} color={colors.primaryStrong} strokeWidth={1.75} />
                                <Text style={styles.chatBtnText}>Nhắn tin với khách</Text>
                              </>
                            )}
                          </TouchableOpacity>
                        )}
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
            {!!jobsCoverageText && !(searching && visibleJobs.length === 0) && <Text style={styles.coverageText}>{jobsCoverageText}</Text>}
            {showLoadMoreJobs && (
              <TouchableOpacity
                onPress={onLoadMoreJobs}
                disabled={loadingMoreJobs}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel="Tải thêm công việc"
                style={styles.loadMoreBtn}
              >
                {loadingMoreJobs ? (
                  <ActivityIndicator size="small" color={colors.primaryStrong} />
                ) : (
                  <Text style={styles.textBtnLabel}>Tải thêm công việc</Text>
                )}
              </TouchableOpacity>
            )}
          </ScrollView>
        )}
      </View>
      )}
    </SafeAreaView>
  );
}

const getStyles = (colors: ReturnType<typeof useAppTheme>['colors']) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  container: { flex: 1, backgroundColor: colors.background },
  header: {
    paddingHorizontal: 16,
    minHeight: 69, // = Home header
    justifyContent: 'center',
    paddingVertical: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  headerTitle: { fontSize: 20, lineHeight: 24, fontWeight: '700', color: colors.text },
  headerSubtitle: { fontSize: 12, lineHeight: 16, color: colors.textSecondary },
  hidden: { display: 'none' },
  searchWrap: { paddingHorizontal: 16, paddingTop: 12 },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    minHeight: 48,
    fontSize: 14,
    lineHeight: 20,
    color: colors.text,
  },
  chipScroll: { flexGrow: 0, flexShrink: 0, minHeight: 68 },
  modeScroll: { flexGrow: 0, flexShrink: 0, marginTop: 8 },
  modeRow: { flexGrow: 1, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: colors.border },
  segment: { flexGrow: 1, flexDirection: 'row', paddingHorizontal: 14, minHeight: 48, gap: 6, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent', marginBottom: -1 },
  segmentActive: { borderBottomColor: colors.primary },
  segmentText: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.textSecondary },
  segmentTextActive: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.primaryStrong },
  modeCount: { minWidth: 22, height: 22, paddingHorizontal: 6, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  modeCountText: { fontSize: 12, fontWeight: '700' },
  chipRow: { paddingHorizontal: 16, paddingVertical: 12, gap: 8, alignItems: 'center' },
  chip: {
    minHeight: 44,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderRadius: 22,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  chipText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.textSecondary },
  chipTextActive: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.primaryStrong },
  skeletonWrap: { flex: 1, paddingHorizontal: 16 },
  loadingText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, marginBottom: 8 },
  listScroll: { flex: 1, minHeight: 0 },
  emptyScroll: { flexGrow: 1 },
  errorBanner: { padding: 16, marginBottom: 12, gap: 8, alignItems: 'center', borderRadius: 14 },
  errorText: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  textBtn: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16 },
  textBtnLabel: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.primaryStrong },
  scrollContent: { paddingHorizontal: 16, paddingTop: 4 },
  emptyContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32, gap: 8 },
  emptyTitle: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.text, marginTop: 8 },
  emptyDesc: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center' },
  list: { gap: 12 },
  jobCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  jobCardMuted: { gap: 4 },
  appealLink: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  appealLinkText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
  detailTarget: { minHeight: 44 },
  info: { gap: 6 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  codeChip: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, backgroundColor: colors.background, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  jobCode: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  jobTitle: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.text },
  iconRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, flexShrink: 1 },
  rowIcon: { marginTop: 2 },
  jobMeta: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  cardFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 6, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  priceBlock: { gap: 1 },
  priceLabel: { fontSize: 12, lineHeight: 16, fontWeight: '500', color: colors.textSecondary },
  jobAmount: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.primaryStrong, fontVariant: ['tabular-nums'] },
  detailCue: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  detailCueText: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.primaryStrong },
  jobAddress: { flexShrink: 1, fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  actionsRow: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
  contactRow: { marginTop: 12, gap: 8 },
  primaryCol: { gap: 8 },
  stateBox: { gap: 8, padding: 12, borderRadius: 14 },
  releaseNote: { marginBottom: 12 },
  stateBoxRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  stateBoxText: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  actionBtn: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  actionBtnText: { color: colors.surface, fontSize: 14, lineHeight: 20, fontWeight: '700', flexShrink: 1 },
  chatBtn: {
    flexDirection: 'row',
    minHeight: 48,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.primarySoft,
  },
  chatBtnText: { color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  coverageText: { fontSize: 12, lineHeight: 16, color: colors.textSecondary, textAlign: 'center', paddingVertical: 8 },
  historyNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: 12,
    padding: 12,
    borderRadius: 14,
  },
  historyNoticeIcon: { marginTop: 2 },
  historyNoticeText: { flex: 1, fontSize: 12, lineHeight: 16 },
  loadMoreBtn: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
