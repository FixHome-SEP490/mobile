import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Navigation } from 'lucide-react-native';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { ordersApi, type TravelStats } from '../../api/orders.api';
import { technicianEarningsApi, type EarningsPayout, type EarningsSummary } from '../../api/technician-earnings.api';
import { formatDistance } from '../../utils/geo-route';
import { iconStroke, useAppTheme } from '../../constants/theme';
import { formatVnd } from '../../utils/format';
import { periodRange, type EarningsPeriod } from './earnings-period';
import { feeSplit, serviceFeeLabel } from './earnings-net';

const PAGE_SIZE = 10;
const LABELS: Record<EarningsPeriod, string> = { day: 'Ngày', week: 'Tuần', month: 'Tháng' };
const fmtDay = (key: string) => `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;

/** Server-side totals and paginated completed orders for a day / week / month, with prev/next. */
export default function EarningsPeriodPanel({ nowMs }: { nowMs?: number }) {
  const { colors } = useAppTheme();
  const [now] = useState(() => nowMs ?? Date.now());
  const [period, setPeriod] = useState<EarningsPeriod>('week');
  const [offset, setOffset] = useState(0);
  const [summary, setSummary] = useState<EarningsSummary | null>(null);
  const [rows, setRows] = useState<EarningsPayout[]>([]);
  const [loading, setLoading] = useState(true);
  const [moreLoading, setMoreLoading] = useState(false);
  const [error, setError] = useState(false);
  const [travelRead, setTravelRead] = useState<{ period: string; stats: TravelStats } | null>(null);
  const seq = useRef(0);
  const range = periodRange(period, offset, now);

  const load = useCallback(async (page: number) => {
    const mine = ++seq.current;
    // Night 27/12: a new period drops the old totals too, so a failed load shows "Thử lại", never the previous period's money under the new dates.
    if (page === 1) { setLoading(true); setRows([]); setSummary(null); } else setMoreLoading(true);
    setError(false);
    try {
      const r = await technicianEarningsApi.getMyEarnings({ ...periodRange(period, offset, now), page, pageSize: PAGE_SIZE });
      if (mine !== seq.current) return;
      setSummary(r);
      setRows((prev) => (page === 1 ? r.payouts : [...prev, ...r.payouts]));
    } catch {
      if (mine === seq.current) setError(true);
    } finally {
      if (mine === seq.current) { setLoading(false); setMoreLoading(false); }
    }
  }, [period, offset, now]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- reload when the period changes
  useEffect(() => { void load(1); }, [load]);
  // PO 14/12/2026: the distance driven to customers in the same period. A failure just hides the line.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try { const stats = await ordersApi.getTravelStats(range.from, range.to); if (alive) setTravelRead({ period: `${range.from}|${range.to}`, stats }); } catch { /* the line stays hidden */ }
    })();
    return () => { alive = false; };
  }, [range.from, range.to]);

  const small = { fontSize: 12, lineHeight: 18, color: colors.textSecondary };
  const text = { fontSize: 14, lineHeight: 20, color: colors.text };
  // A reading that belongs to another period is not shown while the new one loads.
  const travel = travelRead?.period === `${range.from}|${range.to}` ? travelRead.stats : null;
  const page = Math.ceil(rows.length / PAGE_SIZE);
  const fees = summary ? feeSplit(summary) : null;
  return (
    <View testID="earnings-period-panel" style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Thu nhập theo kỳ (từ máy chủ)</Text>
      <View style={styles.row}>
        {(Object.keys(LABELS) as EarningsPeriod[]).map((p) => (
          <Pressable
            key={p}
            testID={`earnings-period-${p}`}
            accessibilityRole="button"
            accessibilityState={{ selected: period === p }}
            onPress={() => { setPeriod(p); setOffset(0); }}
            style={[styles.seg, { backgroundColor: period === p ? colors.primarySoft : 'transparent' }]}
          >
            <Text style={{ color: period === p ? colors.primaryStrong : colors.textSecondary, fontWeight: '700' }}>{LABELS[p]}</Text>
          </Pressable>
        ))}
      </View>
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Pressable testID="earnings-prev" accessibilityRole="button" accessibilityLabel="Kỳ trước" onPress={() => setOffset((o) => o + 1)} style={styles.nav}><ChevronLeft size={22} color={colors.text} strokeWidth={1.75} /></Pressable>
        <Text style={text}>{range.from === range.to ? fmtDay(range.from) : `${fmtDay(range.from)} – ${fmtDay(range.to)}`}</Text>
        <Pressable testID="earnings-next" accessibilityRole="button" accessibilityLabel="Kỳ sau" disabled={offset === 0} onPress={() => setOffset((o) => Math.max(0, o - 1))} style={[styles.nav, offset === 0 && { opacity: 0.3 }]}><ChevronRight size={22} color={colors.text} strokeWidth={1.75} /></Pressable>
      </View>

      {loading ? <ActivityIndicator color={colors.primary} /> : error && !summary ? (
        <View>
          <Text style={small}>Chưa tải được thu nhập.</Text>
          <Pressable accessibilityRole="button" onPress={() => void load(1)} style={styles.nav}><Text style={{ color: colors.primaryStrong, fontWeight: '700' }}>Thử lại</Text></Pressable>
        </View>
      ) : summary && fees ? (
        <>
          <Text testID="earnings-net" style={[styles.big, { color: colors.text }]}>{formatVnd(summary.totalNet)}</Text>
          <Text testID="earnings-net-caption" style={small}>{`Thu nhập ròng (đã trừ phí) · ${summary.totalCompletedOrders} đơn hoàn thành`}</Text>
          {/* Bugs 426/429 (PO 26/12/2026): revenue, then the service fee (its rate is on labour only) and the parts fee apart. */}
          <Text testID="earnings-revenue" style={small}>{`Doanh thu (công + linh kiện) ${formatVnd(fees.revenue)}`}</Text>
          {fees.serviceFee != null && fees.partsFee != null ? (
            <>
              <Text testID="earnings-service-fee" style={small}>{`${serviceFeeLabel(summary.commissionRatePercent)} ${formatVnd(fees.serviceFee)}`}</Text>
              <Text testID="earnings-parts-fee" style={small}>{`Phí linh kiện ${formatVnd(fees.partsFee)}`}</Text>
            </>
          ) : (
            <Text testID="earnings-platform-fee" style={small}>{`Phí nền tảng ${formatVnd(fees.platformFee)}`}</Text>
          )}
          {fees.shippingShare > 0 ? <Text testID="earnings-shipping-share" style={small}>{`Phí vận chuyển linh kiện bạn chịu ${formatVnd(fees.shippingShare)}`}</Text> : null}
          {travel && travel.trips > 0 ? (
            <View style={[styles.travelPill, { backgroundColor: colors.primarySoft }]}>
              <Navigation size={14} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
              <Text testID="earnings-travel" style={[styles.travelText, { color: colors.primaryStrong }]}>Đã di chuyển {formatDistance(travel.distanceMeters)} · {travel.trips} chuyến</Text>
            </View>
          ) : null}
          {/* Bug 469 (PO 30/12/2026): money outside a completed order, on its own lines; not in the net above. */}
          {summary.inspectionFees && summary.inspectionFees.count > 0 ? (
            <Text testID="earnings-inspection" style={small}>{`Phí kiểm tra đơn đã huỷ: ${summary.inspectionFees.count} đơn · ${formatVnd(summary.inspectionFees.net)} (đã trừ phí dịch vụ ${formatVnd(summary.inspectionFees.serviceFee)})`}</Text>
          ) : null}
          {summary.guaranteeCompensation && summary.guaranteeCompensation.count > 0 ? (
            <Text testID="earnings-guarantee" style={small}>{`Tiền đền từ khoản đảm bảo: ${summary.guaranteeCompensation.count} lần · ${formatVnd(summary.guaranteeCompensation.amount)}`}</Text>
          ) : null}
          {/* Bug 471: the whole fee still to be taken from the wallet (service fee and parts fee) on cash orders. */}
          {summary.pendingDueCount > 0 && <Text testID="earnings-pending-due" style={small}>Phí còn phải nộp FixHome: {summary.pendingDueCount} đơn · {formatVnd(summary.pendingDueAmount)}</Text>}
          {rows.length === 0 && <Text style={small}>Không có đơn hoàn thành trong kỳ này.</Text>}
          {rows.map((p) => (
            <View key={p.orderId} style={[styles.item, { borderTopColor: colors.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={{ ...text, fontWeight: '600' }}>#{p.orderCode} · {p.serviceName ?? 'Dịch vụ'}</Text>
                <Text style={small}>{p.date}{p.customer ? ` · ${p.customer}` : ''} · {p.paid ? 'Đã thanh toán' : 'Chưa thanh toán'}</Text>
                {p.serviceFee != null && p.partsFee != null ? (
                  <Text testID={`earnings-row-fees-${p.orderId}`} style={small}>{`Doanh thu ${formatVnd(p.gross)} · Phí dịch vụ ${formatVnd(p.serviceFee)}${p.partsFee > 0 ? ` · Phí linh kiện ${formatVnd(p.partsFee)}` : ''}`}</Text>
                ) : null}
              </View>
              <Text style={{ ...text, fontWeight: '700' }}>{formatVnd(p.net)}</Text>
            </View>
          ))}
          {error && <Text style={{ ...small, color: colors.error }}>Không tải thêm được.</Text>}
          {rows.length < summary.total && (
            <Pressable testID="earnings-more" accessibilityRole="button" disabled={moreLoading} onPress={() => void load(page + 1)} style={styles.nav}>
              {moreLoading ? <ActivityIndicator color={colors.primary} /> : <Text style={{ color: colors.primaryStrong, fontWeight: '700' }}>Tải thêm ({rows.length}/{summary.total})</Text>}
            </Pressable>
          )}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 16, gap: 8 },
  title: { fontSize: 16, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  seg: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  nav: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  big: { fontSize: 28, lineHeight: 36, fontWeight: '700' },
  travelPill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8 },
  travelText: { fontSize: 12, lineHeight: 18, fontWeight: '600', fontVariant: ['tabular-nums'] },
  item: { flexDirection: 'row', gap: 12, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, alignItems: 'center' },
});
