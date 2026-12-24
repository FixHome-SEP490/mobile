import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AlertTriangle, RefreshCw } from 'lucide-react-native';
import BackButton from '../../../components/BackButton';
import CustomerSkeleton from '../../../components/customer/CustomerSkeleton';
import { technicianWarrantyApi, type TechnicianWarrantyClaim } from '../../../api/technician-warranty.api';
import { WarrantyClaimRow } from '../../../screens/technician/warranty/TechnicianWarrantyList';
import { formatWarrantyDate, partWarrantyStanding } from '../../../screens/customer/customer-warranty';
import { useLiveRefresh } from '../../../hooks/useLiveRefresh';
import { iconSize, iconStroke, useAppTheme, type ThemeColors } from '../../../constants/theme';

const closed = (c: TechnicianWarrantyClaim) => ['resolved', 'rejected'].includes(String(c.status).toLowerCase());

/** One order's warranty at a glance: covered lines grouped by Công sửa / Linh kiện, active claims, and history. */
export default function TechnicianOrderWarrantyScreen() {
  const { colors, isDark } = useAppTheme();
  const ui = useMemo(() => getStyles(colors), [colors]);
  const navigation = useNavigation<any>();
  const serviceOrderId = useRoute<any>().params?.serviceOrderId as string;
  const [claims, setClaims] = useState<TechnicianWarrantyClaim[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    technicianWarrantyApi.listMine({ pageSize: 100 })
      .then(r => { setClaims(r.data.filter(c => c.serviceOrderId === serviceOrderId)); setFailed(false); })
      .catch(() => setFailed(true));
  }, [serviceOrderId]);
  useFocusEffect(load);
  useLiveRefresh(['order:updated', 'realtime:resync'], load, event => !event.payload?.serviceOrderId || event.payload.serviceOrderId === serviceOrderId, { pollMs: 30_000 });
  // ponytail: one page of 100 like the old shortcut; page through if a technician ever has more.

  const open = (c: TechnicianWarrantyClaim) => navigation.navigate('TechnicianWarrantyTask', { claimId: c.id });
  const orderCode = claims?.[0]?.order.code;
  const lines = claims?.find(c => c.order.warrantyLines?.length)?.order.warrantyLines ?? [];
  const active = (claims ?? []).filter(c => !closed(c));
  const history = (claims ?? []).filter(closed);
  const [now] = useState(() => Date.now());

  // Parts the technician installed and warrants himself, tracked from the install day (FixHome warrants labour only).
  const techParts = (claims ?? []).flatMap(c => [...(c.originalPartRecords ?? []), ...(c.replacedPartRecords ?? [])])
    .filter((p, i, all) => p.status === 'installed' && p.source !== 'customer_supplied' && all.findIndex(q => q.id === p.id) === i);
  const lineGroups = [
    { key: 'labor', title: 'Công sửa', rows: lines.filter(l => l.kind !== 'part') },
    { key: 'part', title: 'Linh kiện', rows: lines.filter(l => l.kind === 'part') },
  ].filter(g => g.rows.length > 0);

  return (
    <SafeAreaView style={ui.page} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <View style={ui.header}>
        <BackButton />
        <View style={ui.headerCenter}>
          <Text accessibilityRole="header" style={ui.headerTitle} numberOfLines={1}>
            Bảo hành của đơn
          </Text>
          {orderCode ? (
            <Text style={ui.headerSubtitle} numberOfLines={1}>
              #{orderCode}
            </Text>
          ) : null}
        </View>
        <View style={ui.headerSpace} />
      </View>

      {claims === null ? (
        failed ? (
          <View style={ui.content}>
            <View style={ui.errorCard}>
              <View style={ui.errorIconTile}>
                <AlertTriangle size={iconSize.md} strokeWidth={iconStroke} color={colors.tone.danger.fg} />
              </View>
              <Text accessibilityRole="alert" style={ui.errorText}>
                Chưa tải được thông tin bảo hành của đơn này.
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Thử lại"
                onPress={load}
                style={({ pressed }) => [ui.retryBtn, pressed && { opacity: 0.85 }]}
              >
                <RefreshCw size={15} strokeWidth={iconStroke} color={colors.primaryStrong} />
                <Text style={ui.retryBtnText}>Thử lại</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={ui.skeletonWrap} accessibilityRole="progressbar" accessibilityLabel="Đang tải bảo hành của đơn">
            <CustomerSkeleton variant="orderDetail" rows={4} />
          </View>
        )
      ) : (
        <ScrollView contentContainerStyle={ui.content} showsVerticalScrollIndicator={false}>
          <View style={ui.section} testID="order-warranty-lines-card">
            <View style={ui.sectionHeader}>
              <Text accessibilityRole="header" style={ui.sectionTitle}>Hạng mục bảo hành</Text>
              {lines.length + techParts.length ? (
                <View style={ui.countPill}>
                  <Text style={ui.countPillText}>{lines.length + techParts.length}</Text>
                </View>
              ) : null}
            </View>
            <View style={ui.card}>
              {lineGroups.length || techParts.length ? (
                <View style={ui.groups}>
                  {lineGroups.map(group => (
                    <View key={group.key} style={ui.group}>
                      <Text style={ui.groupTitle}>{group.title}</Text>
                      <View style={ui.groupRows}>
                        {group.rows.map((l, idx) => {
                          const live = Date.parse(l.expiresAt) > now;
                          const until = formatWarrantyDate(l.expiresAt);
                          return (
                            <View
                              key={l.id}
                              style={[
                                ui.lineRow,
                                idx < group.rows.length - 1 && ui.lineRowDivider,
                              ]}
                            >
                              <View style={ui.lineTopRow}>
                                <Text style={ui.lineName}>
                                  {l.name}{l.quantity > 1 ? ` × ${l.quantity}` : ''}
                                </Text>
                                {l.warrantyDays ? (
                                  <Text style={ui.lineDays}>BH {l.warrantyDays} ngày</Text>
                                ) : null}
                              </View>
                              <Text style={[ui.lineStatus, { color: live ? colors.success : colors.textSecondary }]}>
                                {live ? `Còn hạn · đến ${until}` : `Hết hạn · ${until}`}
                              </Text>
                            </View>
                          );
                        })}
                      </View>
                    </View>
                  ))}
                  {techParts.length ? (
                    <View testID="order-warranty-tech-parts" style={ui.group}>
                      <Text style={ui.groupTitle}>Linh kiện bạn bảo hành</Text>
                      <View style={ui.groupRows}>
                        {techParts.map((p, idx) => {
                          const s = partWarrantyStanding(p);
                          return (
                            <View key={p.id} style={[ui.lineRow, idx < techParts.length - 1 && ui.lineRowDivider]}>
                              <View style={ui.lineTopRow}>
                                <Text style={ui.lineName}>{p.name}{p.quantity > 1 ? ` × ${p.quantity}` : ''}</Text>
                                {p.warrantyDays ? <Text style={ui.lineDays}>BH {p.warrantyDays} ngày</Text> : null}
                              </View>
                              <Text style={[ui.lineStatus, { color: s.active ? colors.success : colors.textSecondary }]}>{s.label}</Text>
                            </View>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : (
                <Text style={ui.emptyInlineText}>Chưa có thông tin hạng mục bảo hành.</Text>
              )}
            </View>
          </View>

          <View style={ui.section}>
            <View style={ui.sectionHeader}>
              <Text accessibilityRole="header" style={ui.sectionTitle}>Yêu cầu bảo hành</Text>
              <View style={ui.countPill}>
                <Text style={ui.countPillText}>{active.length}</Text>
              </View>
            </View>
            {active.length ? (
              <View style={ui.claimsList}>
                {active.map(c => <WarrantyClaimRow key={c.id} claim={c} onOpen={() => open(c)} />)}
              </View>
            ) : (
              <View style={ui.emptyBox}>
                <Text style={ui.emptyInlineText}>Không có yêu cầu đang xử lý.</Text>
              </View>
            )}
          </View>

          <View style={ui.section}>
            <View style={ui.sectionHeader}>
              <Text accessibilityRole="header" style={ui.sectionTitle}>Lịch sử bảo hành</Text>
              <View style={ui.countPill}>
                <Text style={ui.countPillText}>{history.length}</Text>
              </View>
            </View>
            {history.length ? (
              <View style={ui.claimsList}>
                {history.map(c => <WarrantyClaimRow key={c.id} claim={c} onOpen={() => open(c)} />)}
              </View>
            ) : (
              <View style={ui.emptyBox}>
                <Text style={ui.emptyInlineText}>Chưa có lịch sử bảo hành.</Text>
              </View>
            )}
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const getStyles = (colors: ThemeColors) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  header: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    backgroundColor: colors.surface,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  headerCenter: { flex: 1, alignItems: 'center' },
  headerTitle: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: colors.text, textAlign: 'center' },
  headerSubtitle: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: colors.textSecondary, marginTop: 1 },
  headerSpace: { width: 44 },
  skeletonWrap: { paddingTop: 12 },
  content: { padding: 16, paddingBottom: 32, gap: 16 },
  errorCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 20,
    alignItems: 'center',
    gap: 10,
  },
  errorIconTile: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.tone.danger.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  errorText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center' },
  retryBtn: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primaryTint,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 2,
  },
  retryBtnText: { fontSize: 14, fontWeight: '700', color: colors.primaryStrong },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 10,
  },
  groups: { gap: 12 },
  group: { gap: 4 },
  groupTitle: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: colors.textSecondary,
    paddingHorizontal: 12,
  },
  groupRows: { gap: 2 },
  lineRow: { paddingHorizontal: 12, paddingVertical: 8, gap: 3 },
  lineRowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.divider },
  lineTopRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  lineName: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.text },
  lineDays: { fontSize: 12, lineHeight: 20, fontWeight: '600', color: colors.textSecondary },
  lineStatus: { fontSize: 12, lineHeight: 17, fontWeight: '600' },
  section: { gap: 10 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sectionTitle: { fontSize: 16, lineHeight: 22, fontWeight: '700', color: colors.text },
  countPill: {
    minWidth: 24,
    height: 22,
    borderRadius: 999,
    paddingHorizontal: 8,
    backgroundColor: colors.divider,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countPillText: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: colors.textSecondary },
  claimsList: { gap: 10 },
  emptyBox: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    alignItems: 'center',
  },
  emptyInlineText: { fontSize: 13, lineHeight: 19, color: colors.textSecondary },
});
