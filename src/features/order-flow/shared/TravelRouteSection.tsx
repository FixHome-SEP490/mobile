import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Info } from 'lucide-react-native';
import { ordersApi, type OrderRoute, type ServiceOrderItem } from '../../../api/orders.api';
import { iconStroke, lightTheme as colors } from '../../../constants/theme';
import PublicOrderTrackingMap from '../../../screens/guest/PublicOrderTrackingMap';
import { formatDistance, formatDuration } from '../../../utils/geo-route';
import { DetailRow, Section } from './TaskScreenShell';

/**
 * PO 14/12/2026: once the technician has checked in, the trip is kept: distance driven and time from setting out
 * (fixed by Backend from the recorded GPS points), with the path on a map. A customer sees only the stretch near their address.
 */
export default function TravelRouteSection({ order, role }: { order: ServiceOrderItem; role: 'customer' | 'technician' }) {
  const summary = order.travelSummary ?? null;
  const [route, setRoute] = useState<OrderRoute | null>(null);
  const hasTrip = !!summary;
  useEffect(() => {
    if (!hasTrip) return undefined;
    let alive = true;
    void (async () => {
      try { const r = await ordersApi.getOrderRoute(order.id); if (alive) setRoute(r); } catch { /* the summary rows still show */ }
    })();
    return () => { alive = false; };
  }, [order.id, hasTrip]);

  const path = useMemo(() => (route?.points ?? []).map(([lng, lat]) => ({ lat, lng })), [route]);
  if (!summary) return null;
  const last = path.length ? path[path.length - 1] : null;
  return (
    <Section title="Lộ trình di chuyển">
      <DetailRow label="Quãng đường" value={formatDistance(summary.distanceMeters)} />
      <DetailRow label="Thời gian di chuyển" value={formatDuration(summary.durationSeconds)} />
      {last ? (
        <View testID="travel-route-map" style={styles.mapWrap}>
          <PublicOrderTrackingMap technicianLocation={last} destination={order.destination ?? null} traveledPath={path} />
          <View style={styles.legendRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={styles.legendItem}>
              <View style={[styles.legendLine, { backgroundColor: colors.success }]} />
              <Text style={styles.legendText}>Đoạn đường đã đi</Text>
            </View>
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: colors.primaryStrong }]} />
              <Text style={styles.legendText}>Địa chỉ sửa chữa</Text>
            </View>
          </View>
          {role === 'customer' ? (
            <View style={styles.noteBox}>
              <Info size={14} strokeWidth={iconStroke} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
              <Text style={styles.note}>Chỉ hiển thị đoạn đường gần địa chỉ của bạn.</Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  mapWrap: { paddingTop: 4, paddingBottom: 14, gap: 8 },
  legendRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendLine: { width: 14, height: 3, borderRadius: 2 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { color: colors.textSecondary, fontSize: 12, lineHeight: 16 },
  noteBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.divider,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  note: { flex: 1, color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
});
