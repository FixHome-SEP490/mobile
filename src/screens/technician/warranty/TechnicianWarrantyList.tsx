import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, type FlatListProps, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import {
  AlertTriangle,
  ChevronRight,
  Clock,
  MapPin,
  Search,
  ShieldCheck,
  User,
} from 'lucide-react-native';
import type { TechnicianWarrantyClaim } from '../../../api/technician-warranty.api';
import { useWarrantyClaims } from '../../../hooks/useWarrantyClaims';
import { iconSize, iconStroke, useAppTheme } from '../../../constants/theme';
import { vnDateString } from '../../../utils/vn-time';
import { claimsOfFilter, filterCounts, nextWarrantyStep, technicianClaimLabel, warrantyFilters, type WarrantyFilter, type WarrantyTone } from './technician-warranty-groups';
import CustomerSkeleton from '../../../components/customer/CustomerSkeleton';
import PillText from '../../../components/PillText';

type AppColors = ReturnType<typeof useAppTheme>['colors'];

function getToneMap(colors: AppColors): Record<WarrantyTone, { bg: string; text: string }> {
  return {
    info: colors.tone.info,
    warning: colors.tone.warning,
    repair: colors.tone.repair,
    success: colors.tone.success,
    neutral: colors.tone.neutral,
  };
}

/** One warranty claim card matching FixHome's order-card hierarchy: status + code, service & coverage, contact & address, customer note, then next step. */
export function WarrantyClaimRow({ claim, onOpen }: { claim: TechnicianWarrantyClaim; onOpen: () => void }) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const toneColors = useMemo(() => getToneMap(colors), [colors]);
  const status = technicianClaimLabel(claim);
  const next = nextWarrantyStep(claim);
  const tone = toneColors[status.tone];

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={`Bảo hành #${claim.order.code}, ${status.label}`}
      activeOpacity={0.85}
      onPress={onOpen}
      style={styles.card}
      testID={`warranty-claim-${claim.id}`}
    >
      <View style={styles.badgeRow}>
        <View style={styles.badgeGroup}>
          <View style={[styles.pill, { backgroundColor: tone.bg }]}>
            <PillText style={[styles.pillText, { color: tone.text }]}>{status.label}</PillText>
          </View>
          {claim.submittedAfterExpiry ? (
            <View style={[styles.pill, { backgroundColor: colors.tone.warning.bg }]}>
              <PillText style={[styles.pillText, { color: colors.tone.warning.text }]}>Gửi sau hạn</PillText>
            </View>
          ) : null}
        </View>
        <View style={styles.codeChip}>
          <PillText style={styles.code}>#{claim.order.code}</PillText>
        </View>
      </View>

      <Text style={styles.title} numberOfLines={2}>
        {claim.order.serviceName || 'Bảo hành dịch vụ'}
      </Text>

      <View style={styles.metaList}>
        <View style={styles.infoLine}>
          <Clock size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
          <Text style={styles.infoMuted} numberOfLines={1}>
            Ngày gửi: {vnDateString(claim.submittedAt)}
          </Text>
        </View>

        {claim.coverage?.itemDescription ? (
          <View style={styles.infoLine}>
            <ShieldCheck size={iconSize.sm} color={colors.primaryStrong} strokeWidth={iconStroke} style={styles.rowIcon} />
            <Text style={styles.infoText} numberOfLines={1}>Hạng mục: {claim.coverage.itemDescription}</Text>
          </View>
        ) : null}

        <View style={styles.infoLine}>
          <User size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
          <Text style={styles.infoText} numberOfLines={1}>
            {claim.order.customerName}
            {claim.order.customerPhone ? ` · ${claim.order.customerPhone}` : ''}
          </Text>
        </View>

        <View style={styles.infoLine}>
          <MapPin size={iconSize.sm} color={colors.textSecondary} strokeWidth={iconStroke} style={styles.rowIcon} />
          <Text style={styles.infoMuted} numberOfLines={2}>{claim.order.addressSummary}</Text>
        </View>
      </View>

      <View style={styles.saidQuote}>
        <Text style={styles.saidLabel}>Khách mô tả: </Text>
        <Text style={styles.saidText} numberOfLines={2}>{claim.description}</Text>
      </View>

      {next ? (
        <View style={styles.cardFooter}>
          <View style={styles.primaryBtn}>
            <PillText style={styles.primaryText}>{next.label}</PillText>
            <ChevronRight size={16} color="#FFFFFF" strokeWidth={iconStroke} />
          </View>
        </View>
      ) : (
        <View style={styles.detailCue}>
          <PillText style={styles.detailCueText}>Xem chi tiết</PillText>
          <ChevronRight size={iconSize.sm} color={colors.primaryStrong} strokeWidth={iconStroke} />
        </View>
      )}
    </TouchableOpacity>
  );
}

/** The warranty part of the Jobs tab: stage-based filter pills, a clean card per claim, paged and pull to refresh. */
export function TechnicianWarrantyList({ search = '', bottomInset = 96, onScroll }: { search?: string; bottomInset?: number; onScroll?: FlatListProps<TechnicianWarrantyClaim>['onScroll'] }) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const navigation = useNavigation<any>();
  const { items, loading, refreshing, loadingMore, error, load, refresh, loadMore } = useWarrantyClaims();
  // Back from a claim (accepted, inspected, completed): read again, the cached page still shows the old state.
  useEffect(() => navigation.addListener?.('focus', () => { void load(); }), [navigation, load]);
  const [filter, setFilter] = useState<WarrantyFilter>('all');
  const counts = useMemo(() => filterCounts(items), [items]);
  const needle = search.trim().toLowerCase();
  const rows = useMemo(() => claimsOfFilter(items, filter).filter(claim => !needle || claim.order.code.toLowerCase().includes(needle)), [items, filter, needle]);
  const open = (claim: TechnicianWarrantyClaim) => navigation.navigate('TechnicianWarrantyTask', { claimId: claim.id });

  return (
    <View style={styles.wrap}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipScroll} contentContainerStyle={styles.chipRow} accessibilityRole="radiogroup" accessibilityLabel="Lọc yêu cầu bảo hành">
        {warrantyFilters.map(({ key, label }) => {
          const active = filter === key;
          return (
            <TouchableOpacity
              key={key}
              testID={`warranty-filter-${key}`}
              accessibilityRole="radio"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`${label}, ${counts[key]}`}
              onPress={() => setFilter(key)}
              style={[styles.chip, active && styles.chipActive]}
              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            >
              <PillText style={active ? styles.chipTextActive : styles.chipText}>
                {loading ? label : `${label} (${counts[key]})`}
              </PillText>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {loading ? (
        <View style={styles.skeletonWrap} accessibilityRole="progressbar" accessibilityLabel="Đang tải yêu cầu bảo hành">
          <CustomerSkeleton variant="booking" rows={3} />
          <Text style={styles.loadingHint} accessibilityLiveRegion="polite">Đang tải yêu cầu bảo hành…</Text>
        </View>
      ) : error && !items.length ? (
        <View style={styles.errorWrap}>
          <View style={[styles.errorBanner, { backgroundColor: colors.tone.danger.bg }]} accessibilityRole="alert">
            <AlertTriangle size={22} color={colors.tone.danger.fg} strokeWidth={iconStroke} />
            <Text style={[styles.error, { color: colors.tone.danger.text }]}>
              Không thể tải danh sách bảo hành. Vui lòng thử lại.
            </Text>
            <TouchableOpacity accessibilityRole="button" onPress={() => void load()} style={styles.retry}>
              <PillText style={styles.retryText}>Thử lại</PillText>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={claim => claim.id}
          renderItem={({ item }) => <WarrantyClaimRow claim={item} onOpen={() => open(item)} />}
          contentContainerStyle={[styles.list, { paddingBottom: bottomInset }, rows.length === 0 && styles.emptyList]}
          onScroll={onScroll}
          scrollEventThrottle={onScroll ? 16 : undefined}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
          onEndReached={() => void loadMore()}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <View style={styles.emptyIconCircle}>
                {needle ? (
                  <Search size={26} color={colors.primaryStrong} strokeWidth={iconStroke} />
                ) : (
                  <ShieldCheck size={26} color={colors.primaryStrong} strokeWidth={iconStroke} />
                )}
              </View>
              <Text style={styles.emptyTitle}>
                {items.length ? 'Không có yêu cầu bảo hành ở mục này' : 'Chưa có yêu cầu bảo hành'}
              </Text>
              <Text style={styles.muted}>
                {items.length
                  ? (needle ? 'Hãy đổi mã đơn hoặc chọn bộ lọc khác.' : 'Các yêu cầu ở trạng thái khác vẫn hiển thị trong tab Tất cả.')
                  : 'Yêu cầu bảo hành cho việc bạn đã làm sẽ hiện ở đây.'}
              </Text>
            </View>
          }
          ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.primary} style={styles.footerLoader} /> : undefined}
        />
      )}
    </View>
  );
}

const getStyles = (colors: AppColors) => StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.background },
  chipScroll: { flexGrow: 0, flexShrink: 0, minHeight: 56 },
  chipRow: { paddingHorizontal: 16, paddingVertical: 8, gap: 8, alignItems: 'center' },
  chip: { minHeight: 40, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  chipActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  chipText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.textSecondary },
  chipTextActive: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.primaryStrong },
  skeletonWrap: { flex: 1, paddingHorizontal: 16, paddingTop: 4 },
  loadingHint: { fontSize: 13, lineHeight: 18, color: colors.textSecondary, textAlign: 'center', marginTop: 8 },
  list: { paddingHorizontal: 16, paddingTop: 4, gap: 12 },
  emptyList: { flexGrow: 1 },
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 8 },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  badgeGroup: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  pill: { paddingHorizontal: 10, minHeight: 26, borderRadius: 999, justifyContent: 'center' },
  pillText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  codeChip: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, backgroundColor: colors.background, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  code: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  title: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.text },
  metaList: { gap: 5 },
  infoLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  rowIcon: { marginTop: 2 },
  infoText: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.text },
  infoMuted: { flex: 1, fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  saidQuote: { borderLeftWidth: 2, borderLeftColor: colors.primaryTint, paddingLeft: 10, paddingVertical: 2, marginTop: 2 },
  saidLabel: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: colors.textSecondary },
  saidText: { fontSize: 14, lineHeight: 20, color: colors.text },
  cardFooter: { marginTop: 4, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.divider },
  primaryBtn: { minHeight: 44, borderRadius: 12, backgroundColor: colors.primaryStrong, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  primaryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14, lineHeight: 18 },
  detailCue: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2, paddingTop: 4 },
  detailCueText: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.primaryStrong },
  errorWrap: { padding: 16 },
  errorBanner: { padding: 16, borderRadius: 14, alignItems: 'center', gap: 10 },
  emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 48, paddingHorizontal: 24 },
  emptyIconCircle: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  muted: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center' },
  emptyTitle: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.text, textAlign: 'center' },
  error: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  retry: { minHeight: 44, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 20, justifyContent: 'center' },
  retryText: { fontWeight: '700', fontSize: 14, color: colors.text },
  footerLoader: { marginVertical: 16 },
});
