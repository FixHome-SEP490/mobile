import React, { useEffect, useMemo, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { Clock, MapPin, Navigation } from 'lucide-react-native';
import type { ServiceOrderItem } from '../../../api/orders.api';
import PillText from '../../../components/PillText';
import { iconSize, iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { useLiveRefresh } from '../../../hooks/useLiveRefresh';
import { useReduceMotion } from '../../../hooks/useReduceMotion';
import PublicOrderTrackingMap from '../../../screens/guest/PublicOrderTrackingMap';
import { decodePolyline6, distanceMeters, formatDistance, formatDuration } from '../../../utils/geo-route';
import { vnTimeString } from '../../../utils/vn-time';
import { useOrderSession } from '../runtime/OrderSessionProvider';

type Ping = { lat: number; lng: number; updatedAt: string | null; etaSeconds: number | null; remainingMeters: number | null; etaSource: 'maptiler' | 'estimate' | null };

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
function readPing(payload: Record<string, unknown>): Ping | null {
  const lat = num(payload.lat), lng = num(payload.lng);
  if (lat === null || lng === null) return null;
  return {
    lat, lng,
    updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : null,
    etaSeconds: num(payload.etaSeconds), remainingMeters: num(payload.remainingMeters),
    etaSource: payload.etaSource === 'maptiler' ? 'maptiler' : payload.etaSource === 'estimate' ? 'estimate' : null,
  };
}

function PulseDot() {
  const reduce = useReduceMotion();
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    if (reduce) return undefined;
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: 0.3, duration: 800, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: 1, duration: 800, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [reduce, opacity]);
  return <Animated.View accessibilityElementsHidden importantForAccessibility="no" style={[styles.dot, { opacity }]} />;
}

/**
 * PO 14/12/2026: the customer follows the technician on the way (like a ride-hailing app): map, ETA and when the
 * position was last heard. First data comes from the order read, then every `order:location` event moves it.
 */
export default function LiveArrivalCard({ order }: { order: ServiceOrderItem }) {
  const { refresh } = useOrderSession();
  const [live, setLive] = useState<Ping | null>(null);
  useLiveRefresh(['order:location'], (batch) => {
    const last = [...batch.events].reverse().find((event) => event.name === 'order:location');
    const ping = last ? readPing(last.payload) : null;
    if (ping) setLive(ping);
    // After a reconnect or while the socket is down nothing says where the technician is: read the order again.
    if (batch.resync) void refresh('location');
  }, (event) => event.name !== 'order:location' || event.payload.serviceOrderId === order.id, { pollMs: 15_000 });

  const fromOrder = order.technicianLocation;
  // Whichever position is newer wins: an order read can land after a socket event, or the other way round.
  const useLive = !!live && (!fromOrder?.updatedAt || !live.updatedAt || Date.parse(live.updatedAt) >= Date.parse(fromOrder.updatedAt));
  const position = useLive ? live : fromOrder ? { ...fromOrder, etaSeconds: order.eta?.seconds ?? null, remainingMeters: order.eta?.distanceMeters ?? null, etaSource: order.eta?.source ?? null } : null;
  const destination = order.destination ?? null;
  const planned = useMemo(() => (order.routeGeometry ? decodePolyline6(order.routeGeometry) : []), [order.routeGeometry]);

  const estimated = position?.etaSource === 'estimate';
  let headline = 'Đang chờ tín hiệu GPS của kỹ thuật viên';
  if (position?.etaSeconds != null) {
    const distance = position.remainingMeters != null ? ` · ${formatDistance(position.remainingMeters)}` : '';
    headline = `${estimated ? 'Ước tính còn khoảng' : 'Còn khoảng'} ${formatDuration(position.etaSeconds)}${distance}`;
  } else if (position && destination) {
    headline = `Cách địa chỉ khoảng ${formatDistance(distanceMeters(position, destination))} (đường chim bay)`;
  }

  return (
    <View testID="live-arrival-card" style={styles.card} accessibilityLabel={`Theo dõi kỹ thuật viên. ${headline}`}>
      <View style={styles.headerRow}>
        <View style={[styles.livePill, { backgroundColor: position ? colors.primarySoft : colors.divider }]}>
          {position ? <PulseDot /> : null}
          <PillText style={[styles.livePillText, { color: position ? colors.primaryStrong : colors.textSecondary }]}>
            {position ? 'Theo dõi trực tiếp' : 'Đang chờ GPS'}
          </PillText>
        </View>
        {position?.updatedAt ? (
          <View style={styles.updatedBadge}>
            <Clock size={12} strokeWidth={iconStroke} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            <Text style={styles.meta}>Cập nhật {vnTimeString(position.updatedAt)}</Text>
          </View>
        ) : null}
      </View>

      <View style={[styles.etaBox, { backgroundColor: position ? colors.primarySoft : colors.divider }]}>
        <View style={styles.etaIconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Navigation size={iconSize.md} strokeWidth={iconStroke} color={position ? colors.primaryStrong : colors.textSecondary} />
        </View>
        <View style={styles.etaCopy}>
          <Text style={styles.title}>Kỹ thuật viên đang trên đường đến</Text>
          <Text testID="live-arrival-headline" style={[styles.headline, { color: position ? colors.primaryStrong : colors.text }]}>
            {headline}
          </Text>
        </View>
      </View>

      {position ? (
        <View style={styles.mapSection}>
          <PublicOrderTrackingMap technicianLocation={position} destination={destination} plannedRoute={planned} />
          <View style={styles.legendRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: colors.success }]} />
              <Text style={styles.legendText}>Vị trí thợ</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: colors.primaryStrong }]} />
              <Text style={styles.legendText}>Điểm đến</Text>
            </View>
            {planned.length > 1 ? (
              <View style={styles.legendItem}>
                <View style={[styles.legendLine, { backgroundColor: colors.primaryStrong }]} />
                <Text style={styles.legendText}>Lộ trình dự kiến</Text>
              </View>
            ) : null}
          </View>
        </View>
      ) : null}

      {order.addressSummary ? (
        <View style={styles.destinationRow}>
          <MapPin size={15} strokeWidth={iconStroke} color={colors.primaryStrong} style={styles.destinationIcon} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          <Text style={styles.destinationText} numberOfLines={2}>
            Điểm đến: <Text style={styles.destinationValue}>{order.addressSummary}</Text>
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 10,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' },
  livePill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  livePillText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.primaryStrong },
  updatedBadge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  meta: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
  etaBox: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, padding: 12 },
  etaIconTile: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  etaCopy: { flex: 1, minWidth: 0, gap: 2 },
  title: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '600' },
  headline: { fontSize: 15, lineHeight: 21, fontWeight: '700', fontVariant: ['tabular-nums'] },
  mapSection: { gap: 8 },
  legendRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendLine: { width: 14, height: 3, borderRadius: 2 },
  legendText: { color: colors.textSecondary, fontSize: 12, lineHeight: 16 },
  destinationRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  destinationIcon: { marginTop: 2 },
  destinationText: { flex: 1, color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  destinationValue: { color: colors.text, fontWeight: '500' },
});
