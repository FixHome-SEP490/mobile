import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import {
  AlertCircle,
  ChevronRight,
  RefreshCw,
  Search,
  ShieldCheck,
  User,
  Wrench,
  X,
} from 'lucide-react-native';
import { ordersApi, type RepairHistoryItem } from '../../api/orders.api';
import BackButton from '../../components/BackButton';
import PillText from '../../components/PillText';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import WarrantyClaimLinkCard from '../../components/customer/WarrantyClaimLinkCard';
import { iconStroke, useAppTheme } from '../../constants/theme';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import type { RootStackParamList } from '../../types';
import { extractApiErrorMessage } from '../../utils/input-validation';
import {
  busyWarrantyCoverageIds,
  claimNeedsCustomerResponse,
  customerNextStep,
  formatWarrantyDate,
  historyToWarrantyGroupSeed,
  isOpenWarrantyClaim,
  isWarrantyCoverageClaimable,
  orderToWarrantyGroupSeed,
  sortWarrantyClaimsByPriority,
  warrantyClaimDisplayMeta,
  warrantyCoverageKindLabel,
  warrantyCoverageShortName,
  warrantyCoverageUiStatus,
  warrantyToneColors,
  type CustomerWarrantyGroup,
} from './customer-warranty';

const PAGE_SIZE = 10;
type WarrantyRoute = RouteProp<RootStackParamList, 'CustomerWarranties'>;
type WarrantyFilterTab = 'ALL' | 'NEEDS_REPLY' | 'ACTIVE' | 'PROCESSING' | 'EXPIRED';

const sortGroups = (list: CustomerWarrantyGroup[], focusOrderId?: string) =>
  [...list].sort((a, b) => {
    if (focusOrderId) {
      if (a.orderId === focusOrderId && b.orderId !== focusOrderId) return -1;
      if (b.orderId === focusOrderId && a.orderId !== focusOrderId) return 1;
    }
    const aNeeds = a.claims.some(claimNeedsCustomerResponse);
    const bNeeds = b.claims.some(claimNeedsCustomerResponse);
    if (aNeeds !== bNeeds) return Number(bNeeds) - Number(aNeeds);
    const at = a.completedAt ? new Date(a.completedAt).getTime() : 0;
    const bt = b.completedAt ? new Date(b.completedAt).getTime() : 0;
    return bt - at;
  });

export default function CustomerWarrantiesScreen() {
  const { colors, isDark } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<WarrantyRoute>();
  const focusOrderId = route.params?.orderId;
  const generationRef = useRef(0);

  const [groups, setGroups] = useState<CustomerWarrantyGroup[]>([]);
  const [sourcePage, setSourcePage] = useState(0);
  const [sourceLoaded, setSourceLoaded] = useState(0);
  const [sourceTotal, setSourceTotal] = useState(0);
  const [activeTab, setActiveTab] = useState<WarrantyFilterTab>('ALL');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedOrders, setExpandedOrders] = useState<Record<string, boolean>>({});
  const [historyOrderId, setHistoryOrderId] = useState<string | null>(null);

  const mergeGroups = useCallback((incoming: CustomerWarrantyGroup[]) => {
    setGroups((current) => {
      const merged = new Map(current.map((group) => [group.orderId, group] as const));
      incoming.forEach((group) => merged.set(group.orderId, group));
      return sortGroups([...merged.values()], focusOrderId);
    });
  }, [focusOrderId]);

  const loadGroupFromHistory = useCallback(async (row: RepairHistoryItem): Promise<CustomerWarrantyGroup | null> => {
    const [coverages, claims] = await Promise.all([
      ordersApi.getOrderWarranties(row.orderId),
      ordersApi.getOrderWarrantyClaims(row.orderId),
    ]);
    if (!coverages.length) return null;
    return { ...historyToWarrantyGroupSeed(row), coverages, claims };
  }, []);

  const loadFocusedOrder = useCallback(async (): Promise<CustomerWarrantyGroup | null> => {
    if (!focusOrderId) return null;
    const order = await ordersApi.getOrder(focusOrderId);
    if (String(order.status).toUpperCase() !== 'COMPLETED') return null;
    const [coverages, claims] = await Promise.all([
      ordersApi.getOrderWarranties(focusOrderId),
      ordersApi.getOrderWarrantyClaims(focusOrderId),
    ]);
    if (!coverages.length) return null;
    return { ...orderToWarrantyGroupSeed(order), coverages, claims };
  }, [focusOrderId]);

  // Keep existing data on screen during background refresh so returning or pulling to refresh never flashes empty.
  const loadPage = useCallback(async (page: number, reset = false) => {
    const generation = reset ? ++generationRef.current : generationRef.current;
    if (reset) setError(null);
    try {
      const [historyResult, focusedResult] = await Promise.all([
        ordersApi.getRepairHistory(page, PAGE_SIZE, 'completed'),
        reset && focusOrderId ? loadFocusedOrder().catch(() => null) : Promise.resolve(null),
      ]);
      if (generation !== generationRef.current) return;

      const settled = await Promise.allSettled(historyResult.data.map(loadGroupFromHistory));
      if (generation !== generationRef.current) return;
      const loadedGroups = settled
        .filter((result): result is PromiseFulfilledResult<CustomerWarrantyGroup | null> => result.status === 'fulfilled')
        .map((result) => result.value)
        .filter((group): group is CustomerWarrantyGroup => group !== null);

      const failedCount = settled.filter((result) => result.status === 'rejected').length;
      if (focusedResult) loadedGroups.unshift(focusedResult);
      if (reset) setGroups(sortGroups(loadedGroups, focusOrderId));
      else mergeGroups(loadedGroups);
      setSourcePage(page);
      setSourceLoaded((current) => (reset ? historyResult.data.length : current + historyResult.data.length));
      setSourceTotal(historyResult.total);
      if (failedCount > 0) {
        setError('Một số thông tin bảo hành chưa tải được. Bạn có thể kéo xuống để thử lại.');
      }
    } catch (reason) {
      if (generation !== generationRef.current) return;
      setError(extractApiErrorMessage(reason, 'Không thể tải danh sách bảo hành. Vui lòng thử lại.'));
    }
  }, [focusOrderId, loadFocusedOrder, loadGroupFromHistory, mergeGroups]);

  const loadFirst = useCallback(async (refresh = false) => {
    if (refresh) setRefreshing(true);
    else setLoading(true);
    try {
      await loadPage(1, true);
    } finally {
      if (refresh) setRefreshing(false);
      else setLoading(false);
    }
  }, [loadPage]);

  const loadedOnce = useRef(false);
  useFocusEffect(useCallback(() => {
    if (loadedOnce.current) void loadPage(1, true);
    else { loadedOnce.current = true; void loadFirst(); }
    return () => { generationRef.current += 1; };
  }, [loadFirst, loadPage]));

  const onLoadMore = async () => {
    if (loadingMore || sourceLoaded >= sourceTotal) return;
    setLoadingMore(true);
    try {
      await loadPage(sourcePage + 1, false);
    } finally {
      setLoadingMore(false);
    }
  };

  const groupNeedsReply = (group: CustomerWarrantyGroup) => group.claims.some(claimNeedsCustomerResponse);
  const groupHasOpenClaim = (group: CustomerWarrantyGroup) => group.claims.some((c) => isOpenWarrantyClaim(c.status));
  const groupHasActiveCoverage = (group: CustomerWarrantyGroup) =>
    group.coverages.some((c) => warrantyCoverageUiStatus(c) === 'ACTIVE');

  const tabs = useMemo(() => {
    const hasNeedsReply = groups.some(groupNeedsReply);
    return [
      { key: 'ALL' as const, label: 'Tất cả' },
      ...(hasNeedsReply ? [{ key: 'NEEDS_REPLY' as const, label: 'Cần bạn phản hồi' }] : []),
      { key: 'ACTIVE' as const, label: 'Còn hiệu lực' },
      { key: 'PROCESSING' as const, label: 'Đang xử lý' },
      { key: 'EXPIRED' as const, label: 'Đã hết hạn' },
    ];
  }, [groups]);

  const effectiveTab: WarrantyFilterTab = tabs.some((t) => t.key === activeTab) ? activeTab : 'ALL';

  const visibleGroups = useMemo(() => {
    let list = sortGroups(groups, focusOrderId);
    if (effectiveTab === 'NEEDS_REPLY') {
      list = list.filter(groupNeedsReply);
    } else if (effectiveTab === 'ACTIVE') {
      list = list.filter(groupHasActiveCoverage);
    } else if (effectiveTab === 'PROCESSING') {
      list = list.filter(groupHasOpenClaim);
    } else if (effectiveTab === 'EXPIRED') {
      list = list.filter((g) => !groupHasActiveCoverage(g) && !groupHasOpenClaim(g));
    }

    const q = query.trim().toLocaleLowerCase('vi');
    if (!q) return list;
    return list.filter((group) => {
      const baseMatch = [group.orderCode, group.serviceName, group.technicianName]
        .some((value) => value.toLocaleLowerCase('vi').includes(q));
      const itemMatch = group.coverages.some((c) =>
        warrantyCoverageShortName(c).toLocaleLowerCase('vi').includes(q),
      );
      return baseMatch || itemMatch;
    });
  }, [groups, effectiveTab, query, focusOrderId]);

  const historyGroup = useMemo(
    () => groups.find((g) => g.orderId === historyOrderId) ?? null,
    [groups, historyOrderId],
  );

  /** Claims are created only by the order-flow warranty screens (idempotent controller), never by a direct POST from this list. */
  const openCreateClaim = (group: CustomerWarrantyGroup) => {
    if (__DEV__) navigation.navigate('OrderFlowDevPreview', { serviceOrderId: group.orderId, screen: 'CustomerWarranty' });
    else navigation.navigate('CustomerOrderDetail', { serviceOrderId: group.orderId, screen: 'CustomerWarranty' });
  };

  /**
   * Matches Web `openHistoryModal`:
   * a claim awaiting customer response, else an open claim, else the only claim goes straight to its detail screen;
   * multiple closed claims open the history bottom sheet.
   */
  const openClaimsOrHistory = (group: CustomerWarrantyGroup) => {
    const ordered = sortWarrantyClaimsByPriority(group.claims);
    const target = ordered.find(claimNeedsCustomerResponse)
      ?? ordered.find((c) => isOpenWarrantyClaim(c.status))
      ?? (ordered.length === 1 ? ordered[0] : null);
    if (target) {
      navigation.navigate('CustomerWarrantyClaimDetail', { claimId: target.id });
      return;
    }
    setHistoryOrderId(group.orderId);
  };

  const renderGroup = (group: CustomerWarrantyGroup) => {
    const busyIds = busyWarrantyCoverageIds(group.claims);
    const canCreate = group.coverages.some((coverage) => isWarrantyCoverageClaimable(coverage, group.claims));
    const hasActive = groupHasActiveCoverage(group);
    const hasOpen = groupHasOpenClaim(group);
    const expanded = !!expandedOrders[group.orderId];
    const visibleCoverages = expanded ? group.coverages : group.coverages.slice(0, 3);

    const startDates = group.coverages.map((c) => Date.parse(c.startsAt)).filter(Number.isFinite);
    const endDates = group.coverages.map((c) => Date.parse(c.expiresAt)).filter(Number.isFinite);
    const minStart = startDates.length ? formatWarrantyDate(new Date(Math.min(...startDates)).toISOString()) : null;
    const maxEnd = endDates.length ? formatWarrantyDate(new Date(Math.max(...endDates)).toISOString()) : null;

    const statusBadge = hasOpen
      ? { label: 'Đang xử lý', tone: warrantyToneColors(colors, 'warning') }
      : hasActive
        ? { label: 'Còn hiệu lực', tone: warrantyToneColors(colors, 'success') }
        : { label: 'Hết hạn', tone: warrantyToneColors(colors, 'neutral') };

    const orderedClaims = sortWarrantyClaimsByPriority(group.claims);
    const primaryClaim = orderedClaims[0];
    const primaryMeta = primaryClaim ? warrantyClaimDisplayMeta(primaryClaim) : null;
    const needsAction = primaryClaim ? group.claims.some(claimNeedsCustomerResponse) : false;
    const openCount = group.claims.filter((c) => isOpenWarrantyClaim(c.status)).length;
    const primaryStep = primaryClaim ? customerNextStep(primaryClaim) : null;

    return (
      <View key={group.orderId} style={styles.orderCard} testID={`warranty-order-${group.orderId}`}>
        {/* Card Header: Icon Tile + Service Name + Status Pill + Date Range */}
        <View style={styles.orderHeader}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Xem đơn ${group.orderCode}`}
            onPress={() => navigation.navigate('CustomerOrderDetail', { serviceOrderId: group.orderId })}
            style={[styles.serviceTile, { backgroundColor: colors.primarySoft, borderColor: colors.primaryTint ?? colors.primarySoft }]}
          >
            <Wrench size={20} strokeWidth={iconStroke} color={colors.primaryStrong} />
          </Pressable>

          <View style={styles.orderHeaderCopy}>
            <View style={styles.orderTitleRow}>
              <Pressable
                style={{ flex: 1 }}
                accessibilityRole="button"
                accessibilityLabel={`Xem chi tiết đơn ${group.orderCode}`}
                onPress={() => navigation.navigate('CustomerOrderDetail', { serviceOrderId: group.orderId })}
              >
                <Text style={styles.orderTitle} numberOfLines={2}>{group.serviceName}</Text>
              </Pressable>
              <View style={[styles.statusPill, { backgroundColor: statusBadge.tone.bg }]}>
                <PillText style={[styles.statusPillText, { color: statusBadge.tone.text }]}>
                  {statusBadge.label}
                </PillText>
              </View>
            </View>
            <Text style={styles.orderMeta}>
              #{group.orderCode}
              {minStart && maxEnd ? ` · ${minStart} – ${maxEnd}` : ''}
            </Text>
          </View>
        </View>

        {/* Covered Items Breakdown (mirrors Web Hạng mục list) */}
        <View style={styles.coverageSection}>
          <Text style={styles.coverageHeading}>Hạng mục ({group.coverages.length})</Text>
          <View style={styles.coverageList}>
            {visibleCoverages.map((item, idx) => {
              const uiStatus = warrantyCoverageUiStatus(item);
              const active = uiStatus === 'ACTIVE';
              const voided = uiStatus === 'VOIDED';
              const kind = warrantyCoverageKindLabel(item.itemType);
              return (
                <View
                  key={item.id}
                  style={[
                    styles.coverageRow,
                    idx === visibleCoverages.length - 1 && { borderBottomWidth: 0 },
                  ]}
                >
                  <View style={styles.coverageLeft}>
                    {kind ? (
                      <View style={[styles.kindChip, { backgroundColor: colors.divider }]}>
                        <PillText style={[styles.kindChipText, { color: colors.textSecondary }]}>{kind}</PillText>
                      </View>
                    ) : null}
                    <Text style={styles.coverageName} numberOfLines={1}>
                      {warrantyCoverageShortName(item)}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.coverageExpiry,
                      { color: active ? colors.success : voided ? colors.error : colors.muted },
                    ]}
                  >
                    {active ? formatWarrantyDate(item.expiresAt) : voided ? 'Đã hủy' : 'Hết hạn'}
                  </Text>
                </View>
              );
            })}
          </View>
          {group.coverages.length > 3 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => setExpandedOrders((cur) => ({ ...cur, [group.orderId]: !expanded }))}
              style={styles.expandToggle}
            >
              <Text style={styles.linkText}>
                {expanded ? 'Thu gọn' : `+${group.coverages.length - 3} hạng mục khác`}
              </Text>
            </Pressable>
          ) : null}
          {group.coverages.some((coverage) => busyIds.includes(coverage.id)) ? (
            <Text style={styles.helperText}>Đang có yêu cầu bảo hành chưa xử lý xong</Text>
          ) : null}
        </View>

        {/* Compact Claims Summary Banner (mirrors Web warranty-claims-summary) */}
        {primaryClaim && primaryMeta && primaryStep ? (
          <Pressable
            testID={`warranty-claims-summary-${group.orderId}`}
            accessibilityRole="button"
            accessibilityLabel={
              needsAction
                ? `${group.claims.length} yêu cầu bảo hành, cần phản hồi`
                : `${group.claims.length} yêu cầu bảo hành, xem chi tiết`
            }
            onPress={() => openClaimsOrHistory(group)}
            style={({ pressed }) => [
              styles.claimSummary,
              {
                borderColor: needsAction
                  ? colors.warning
                  : openCount > 0
                    ? (colors.primaryTint ?? colors.primarySoft)
                    : colors.border,
                backgroundColor: needsAction
                  ? warrantyToneColors(colors, 'warning').bg
                  : openCount > 0
                    ? colors.primarySoft
                    : colors.background,
                opacity: pressed ? 0.85 : 1,
              },
            ]}
          >
            <View style={{ flex: 1, gap: 4 }}>
              <View style={styles.claimSummaryTop}>
                <Text style={styles.claimSummaryCount}>
                  {group.claims.length} yêu cầu bảo hành
                </Text>
                <View style={[styles.statusPill, { backgroundColor: warrantyToneColors(colors, primaryMeta.tone).bg }]}>
                  <PillText style={[styles.statusPillText, { color: warrantyToneColors(colors, primaryMeta.tone).text }]}>
                    {primaryMeta.label}
                  </PillText>
                </View>
              </View>
              <Text style={styles.claimSummaryNext} numberOfLines={1}>
                {primaryStep.title}
              </Text>
            </View>
            <View style={styles.claimSummaryCue}>
              <Text style={[styles.linkText, { fontSize: 12 }]}>
                {needsAction ? 'Phản hồi' : openCount > 0 || group.claims.length === 1 ? 'Chi tiết' : 'Lịch sử'}
              </Text>
              <ChevronRight size={15} strokeWidth={iconStroke} color={colors.primaryStrong} />
            </View>
          </Pressable>
        ) : null}

        {/* Footer: Technician + Claim Action CTA */}
        <View style={styles.footerRow}>
          <View style={styles.techMeta}>
            <View style={styles.techRow}>
              <User size={14} strokeWidth={iconStroke} color={colors.textSecondary} />
              <Text style={styles.techName} numberOfLines={1}>{group.technicianName}</Text>
            </View>
            <TouchableOpacity
              onPress={() => navigation.navigate('CustomerOrderDetail', { serviceOrderId: group.orderId })}
              style={styles.orderLinkBtn}
              accessibilityRole="button"
              accessibilityLabel={`Xem đơn sửa chữa ${group.orderCode}`}
            >
              <Text style={styles.linkText}>Xem đơn sửa chữa</Text>
              <ChevronRight size={14} strokeWidth={iconStroke} color={colors.primaryStrong} />
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={[styles.primaryButton, !canCreate && styles.disabledButton]}
            onPress={() => openCreateClaim(group)}
            disabled={!canCreate}
            accessibilityRole="button"
            accessibilityLabel={`Yêu cầu bảo hành cho ${group.orderCode}`}
            accessibilityState={{ disabled: !canCreate }}
          >
            <ShieldCheck size={16} strokeWidth={iconStroke} color="#FFFFFF" />
            <Text style={styles.primaryButtonText}>Yêu cầu bảo hành</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* Header */}
      <View style={styles.header}>
        <BackButton />
        <View style={styles.headerCopy}>
          <Text style={styles.headerTitle} accessibilityRole="header">Bảo hành</Text>
          <Text style={styles.headerSubtitle}>Theo dõi quyền lợi và gửi yêu cầu theo đơn</Text>
        </View>
        <View style={{ width: 44, height: 44 }} />
      </View>

      {/* Search + Filter Tabs */}
      <View style={styles.controlsWrap}>
        <View style={styles.searchBar}>
          <Search size={18} strokeWidth={iconStroke} color={colors.textSecondary} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Tìm mã đơn, dịch vụ, kỹ thuật viên..."
            placeholderTextColor={colors.muted}
            style={styles.searchInput}
            accessibilityLabel="Tìm trong bảo hành đã tải"
          />
          {!!query && (
            <TouchableOpacity
              onPress={() => setQuery('')}
              style={styles.searchResetButton}
              accessibilityRole="button"
              accessibilityLabel="Xóa tìm kiếm"
            >
              <X size={18} strokeWidth={iconStroke} color={colors.muted} />
            </TouchableOpacity>
          )}
        </View>

        {groups.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tabsRow}
            accessibilityRole="tablist"
          >
            {tabs.map((t) => {
              const selected = effectiveTab === t.key;
              return (
                <Pressable
                  key={t.key}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => setActiveTab(t.key)}
                  style={[
                    styles.tabPill,
                    {
                      backgroundColor: selected ? colors.primaryStrong : colors.surface,
                      borderColor: selected ? colors.primaryStrong : colors.border,
                    },
                  ]}
                >
                  <PillText style={[styles.tabText, { color: selected ? '#FFFFFF' : colors.textSecondary }]}>
                    {t.label}
                  </PillText>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
      </View>

      {loading ? (
        <View style={styles.loadingWrap} accessibilityRole="progressbar" accessibilityLabel="Đang tải bảo hành">
          <Text style={styles.loadingHint}>Đang tải bảo hành...</Text>
          <CustomerSkeleton variant="booking" rows={3} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadFirst(true)} />}
        >
          {!!query.trim() && sourceLoaded < sourceTotal && (
            <Text style={styles.searchScopeNote}>
              Tìm kiếm chỉ áp dụng cho các đơn đã tải. Bạn có thể tải thêm để tìm tiếp.
            </Text>
          )}

          {!!error && (
            <View style={styles.warningBox}>
              <AlertCircle size={18} strokeWidth={iconStroke} color={colors.warning} />
              <Text style={[styles.warningText, { flex: 1 }]}>{error}</Text>
              {groups.length > 0 && (
                <TouchableOpacity
                  onPress={() => void loadFirst(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Thử tải lại bảo hành"
                  style={styles.inlineRetry}
                >
                  <RefreshCw size={16} strokeWidth={iconStroke} color={colors.primaryStrong} />
                </TouchableOpacity>
              )}
            </View>
          )}

          {!!error && groups.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>Chưa thể xác nhận danh sách bảo hành</Text>
              <Text style={styles.emptyText}>Một số thông tin chưa tải được. Hãy thử lại để kiểm tra trạng thái bảo hành mới nhất.</Text>
              <TouchableOpacity
                style={styles.retryButton}
                onPress={() => void loadFirst(true)}
                accessibilityRole="button"
                accessibilityLabel="Thử tải lại bảo hành"
              >
                <RefreshCw size={17} strokeWidth={iconStroke} color={colors.primaryStrong} />
                <Text style={styles.linkText}>Thử tải lại</Text>
              </TouchableOpacity>
            </View>
          ) : groups.length === 0 && sourceLoaded >= sourceTotal ? (
            <View style={styles.emptyState}>
              <View style={styles.emptyIcon}>
                <ShieldCheck size={30} strokeWidth={iconStroke} color={colors.primaryStrong} />
              </View>
              <Text style={styles.emptyTitle}>Chưa có hạng mục bảo hành</Text>
              <Text style={styles.emptyText}>
                Đơn sửa chữa hoàn tất và đã thanh toán sẽ tự động kích hoạt gói bảo hành minh bạch tại đây.
              </Text>
            </View>
          ) : visibleGroups.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>
                {query.trim() && sourceLoaded < sourceTotal
                  ? 'Không có kết quả trong bảo hành đã tải'
                  : sourceLoaded < sourceTotal && !query.trim() && effectiveTab === 'ALL'
                    ? 'Chưa có bảo hành trong các đơn đã tải'
                    : 'Không tìm thấy kết quả'}
              </Text>
              <Text style={styles.emptyText}>
                {sourceLoaded < sourceTotal && query.trim()
                  ? 'Có thể còn hạng mục bảo hành trong những đơn chưa tải.'
                  : 'Thử thay đổi từ khóa tìm kiếm hoặc chuyển sang bộ lọc khác.'}
              </Text>
              {(effectiveTab !== 'ALL' || !!query.trim()) && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => { setQuery(''); setActiveTab('ALL'); }}
                  style={styles.resetFilterBtn}
                >
                  <Text style={styles.linkText}>Đặt lại bộ lọc</Text>
                </Pressable>
              )}
            </View>
          ) : (
            visibleGroups.map(renderGroup)
          )}

          {sourceLoaded < sourceTotal && (
            <TouchableOpacity
              style={styles.loadMoreButton}
              onPress={() => void onLoadMore()}
              disabled={loadingMore}
              accessibilityRole="button"
              accessibilityLabel="Tải thêm đơn đã hoàn tất"
              accessibilityState={{ disabled: loadingMore }}
            >
              {loadingMore
                ? <ActivityIndicator size="small" color={colors.primaryStrong} />
                : <Text style={styles.linkText}>Tải thêm đơn đã hoàn tất</Text>}
            </TouchableOpacity>
          )}
        </ScrollView>
      )}

      {/* History Bottom Sheet Modal (mirrors Web warranty-history-modal) */}
      <Modal
        visible={!!historyGroup}
        transparent
        animationType={reduceMotion ? 'none' : 'slide'}
        onRequestClose={() => setHistoryOrderId(null)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setHistoryOrderId(null)}
            accessibilityRole="button"
            accessibilityLabel="Đóng lịch sử yêu cầu bảo hành"
          />
          <SafeAreaView edges={['bottom']} style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.modalTitle} numberOfLines={1}>
                  Lịch sử yêu cầu bảo hành ({historyGroup?.claims.length ?? 0})
                </Text>
                {historyGroup ? (
                  <Text style={styles.helperText} numberOfLines={1}>
                    #{historyGroup.orderCode} · {historyGroup.serviceName}
                  </Text>
                ) : null}
              </View>
              <Pressable
                onPress={() => setHistoryOrderId(null)}
                style={styles.modalCloseButton}
                accessibilityRole="button"
                accessibilityLabel="Đóng"
              >
                <X size={20} strokeWidth={iconStroke} color={colors.text} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.modalBody}>
              {historyGroup
                ? sortWarrantyClaimsByPriority(historyGroup.claims).map((claim) => {
                    const cov = historyGroup.coverages.find((c) => c.id === claim.warrantyCoverageId);
                    return (
                      <WarrantyClaimLinkCard
                        key={claim.id}
                        claim={claim}
                        coverageLabel={cov ? warrantyCoverageShortName(cov) : undefined}
                        onPress={() => {
                          setHistoryOrderId(null);
                          navigation.navigate('CustomerWarrantyClaimDetail', { claimId: claim.id });
                        }}
                      />
                    );
                  })
                : null}
            </ScrollView>
          </SafeAreaView>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const getStyles = (colors: ReturnType<typeof useAppTheme>['colors']) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 12,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    headerCopy: { flex: 1, alignItems: 'center' },
    headerTitle: { fontSize: 18, fontWeight: '700', color: colors.text, textAlign: 'center' },
    headerSubtitle: { fontSize: 12, lineHeight: 17, color: colors.textSecondary, marginTop: 2, textAlign: 'center' },
    controlsWrap: {
      paddingTop: 12,
      paddingBottom: 6,
      gap: 10,
    },
    searchBar: {
      marginHorizontal: 16,
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 14,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    searchInput: { flex: 1, fontSize: 14, color: colors.text, paddingVertical: 0 },
    searchResetButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', marginRight: -8 },
    tabsRow: {
      paddingHorizontal: 16,
      gap: 8,
    },
    tabPill: {
      minHeight: 38,
      paddingHorizontal: 14,
      borderRadius: 999,
      borderWidth: 1,
      justifyContent: 'center',
      alignItems: 'center',
    },
    tabText: {
      fontSize: 13,
      lineHeight: 18,
      fontWeight: '600',
    },
    searchScopeNote: { fontSize: 12, lineHeight: 18, color: colors.textSecondary, paddingHorizontal: 4, paddingBottom: 8 },
    content: { padding: 16, paddingBottom: 72, flexGrow: 1, gap: 12 },
    loadingWrap: { flex: 1, paddingTop: 4 },
    loadingHint: { fontSize: 12, lineHeight: 17, color: colors.textSecondary, paddingHorizontal: 16, paddingTop: 8 },
    centerState: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 32 },
    emptyState: { alignItems: 'center', paddingHorizontal: 16, paddingVertical: 40, gap: 8 },
    retryButton: {
      minHeight: 48,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingHorizontal: 18,
      borderRadius: 12,
      backgroundColor: colors.primarySoft,
      marginTop: 8,
    },
    resetFilterBtn: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 16,
      marginTop: 4,
    },
    emptyIcon: {
      width: 58,
      height: 58,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.primarySoft,
      marginBottom: 8,
    },
    emptyTitle: { fontSize: 17, fontWeight: '700', color: colors.text, textAlign: 'center' },
    emptyText: { fontSize: 13, lineHeight: 19, color: colors.textSecondary, textAlign: 'center' },
    orderCard: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 18,
      padding: 16,
      gap: 14,
    },
    orderHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    serviceTile: {
      width: 44,
      height: 44,
      borderRadius: 12,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    orderHeaderCopy: { flex: 1, gap: 4 },
    orderTitleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
    orderTitle: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.text },
    orderMeta: { fontSize: 13, lineHeight: 18, color: colors.textSecondary },
    statusPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
    statusPillText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
    coverageSection: { gap: 6 },
    coverageHeading: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.textSecondary },
    coverageList: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    coverageRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    coverageLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
    kindChip: { borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
    kindChipText: { fontSize: 11, lineHeight: 15, fontWeight: '600' },
    coverageName: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.text },
    coverageExpiry: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
    expandToggle: { minHeight: 36, justifyContent: 'center', alignSelf: 'flex-start' },
    helperText: { fontSize: 12, lineHeight: 17, color: colors.textSecondary },
    claimSummary: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      borderRadius: 14,
      borderWidth: 1,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    claimSummaryTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
    claimSummaryCount: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.text },
    claimSummaryNext: { fontSize: 13, lineHeight: 18, color: colors.textSecondary },
    claimSummaryCue: { flexDirection: 'row', alignItems: 'center', gap: 2 },
    warningBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 12,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.warning,
      backgroundColor: warrantyToneColors(colors, 'warning').bg,
    },
    warningText: { fontSize: 12, lineHeight: 17, color: warrantyToneColors(colors, 'warning').text },
    inlineRetry: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    footerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 10,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.divider,
    },
    techMeta: { flex: 1, minWidth: 130, gap: 2 },
    techRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    techName: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.text },
    orderLinkBtn: {
      minHeight: 36,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      alignSelf: 'flex-start',
    },
    linkText: { fontSize: 13, fontWeight: '700', color: colors.primaryStrong },
    primaryButton: {
      minHeight: 44,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 14,
      borderRadius: 12,
      backgroundColor: colors.primaryStrong,
    },
    primaryButtonText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
    disabledButton: { opacity: 0.45 },
    loadMoreButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
    modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,23,42,0.45)' },
    modalSheet: {
      maxHeight: '85%',
      backgroundColor: colors.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      overflow: 'hidden',
    },
    modalHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
    },
    modalTitle: { fontSize: 17, lineHeight: 23, fontWeight: '700', color: colors.text },
    modalCloseButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
    modalBody: { padding: 16, gap: 10 },
  });
