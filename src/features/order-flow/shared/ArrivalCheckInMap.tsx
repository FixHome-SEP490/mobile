import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AlertTriangle, CheckCircle2, MapPin } from 'lucide-react-native';
import MapView, { Circle, Marker, type MapRegion } from '../../../components/AddressMap';
import { isNativeMapAvailable } from '../../../components/map-availability';
import { iconSize, iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { distanceMeters, formatDistance, type LatLng } from '../../../utils/geo-route';
import { vnTimeString } from '../../../utils/vn-time';

type Props = {
  /** The customer's address. */
  destination: LatLng | null;
  /** Where the technician is, or checked in. */
  position: LatLng | null;
  /** The valid zone around the address in metres (Backend `geofenceRadiusMeters`). */
  radiusMeters?: number | null;
  /** Server-measured distance at check-in; when absent it is measured here from `position`. */
  distanceMeters?: number | null;
  checkedInAt?: string | null;
  /** Wording for the technician before confirming ("Bạn đang cách…") or the customer after ("Kỹ thuật viên đã check-in cách…"). */
  who: 'technician' | 'customer';
};

function region(points: LatLng[], radiusMeters: number): MapRegion {
  const lats = points.map(p => p.lat), lngs = points.map(p => p.lng);
  // The zone must fit: 1.2 × its diameter, in degrees.
  const zone = (radiusMeters * 2.4) / 111320;
  return {
    latitude: (Math.min(...lats) + Math.max(...lats)) / 2, longitude: (Math.min(...lngs) + Math.max(...lngs)) / 2,
    latitudeDelta: Math.max(0.005, zone, Math.max(...lats) - Math.min(...lats) + 0.004),
    longitudeDelta: Math.max(0.005, zone, Math.max(...lngs) - Math.min(...lngs) + 0.004),
  };
}

/**
 * PO 14/12/2026: the check-in in words (distance, inside or outside the zone) for the technician; the customer also sees it on a
 * read-only map: the valid zone around the address, their pin and where the technician stood.
 */
export default function ArrivalCheckInMap({ destination, position, radiusMeters, distanceMeters: measured, checkedInAt, who }: Props) {
  const meters = measured ?? (destination && position ? distanceMeters(position, destination) : null);
  const inside = meters != null && radiusMeters != null ? meters <= radiusMeters : null;
  const time = checkedInAt ? ` · ${vnTimeString(checkedInAt, { hour: '2-digit', minute: '2-digit' })}` : '';
  const line = meters == null ? null : who === 'technician'
    ? `Bạn đang cách địa chỉ khách ${formatDistance(meters)}${inside === null ? '' : inside ? ' · trong vùng check-in' : ' · ngoài vùng check-in'}`
    : `Kỹ thuật viên check-in cách địa chỉ của bạn ${formatDistance(meters)}${time}`;
  const points = [destination, position].filter((p): p is LatLng => !!p);
  // The technician gets words only (the zone is kilometres wide and Google Maps shows the road); the customer sees where the check-in happened.
  const showMap = who === 'customer' && isNativeMapAvailable() && !!destination && points.length > 0;
  if (!line && !showMap) return null;

  const statusTone = inside === false
    ? colors.tone.warning
    : inside === true || who === 'customer'
      ? colors.tone.success
      : colors.tone.info;
  const StatusIcon = inside === false ? AlertTriangle : inside === true || who === 'customer' ? CheckCircle2 : MapPin;

  return (
    <View testID="arrival-checkin-map" style={styles.card}>
      {line ? (
        <View style={[styles.statusBanner, { backgroundColor: statusTone.bg }]}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <StatusIcon size={iconSize.sm} color={statusTone.fg} strokeWidth={iconStroke} />
          </View>
          <Text testID="arrival-checkin-line" style={[styles.line, { color: statusTone.text }]}>{line}</Text>
        </View>
      ) : null}
      {showMap ? (
        <>
          <View style={styles.mapBox}>
            <MapView interactive={false} style={styles.map} region={region(points, radiusMeters ?? 0)}>
              {radiusMeters ? <Circle id="checkin-zone" center={{ latitude: destination.lat, longitude: destination.lng }} radiusMeters={radiusMeters} color={colors.success} /> : null}
              <Marker testID="arrival-destination-marker" coordinate={{ latitude: destination.lat, longitude: destination.lng }} title="Địa chỉ sửa chữa" pinColor={colors.primaryStrong} />
              {position ? <Marker testID="arrival-position-marker" coordinate={{ latitude: position.lat, longitude: position.lng }} title="Vị trí kỹ thuật viên" pinColor={colors.success} /> : null}
            </MapView>
          </View>
          <View style={styles.legendRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: colors.primaryStrong }]} />
              <Text style={styles.legendText}>Địa chỉ sửa chữa</Text>
            </View>
            {position ? (
              <View style={styles.legendItem}>
                <View style={[styles.legendDot, { backgroundColor: colors.success }]} />
                <Text style={styles.legendText}>Vị trí kỹ thuật viên</Text>
              </View>
            ) : null}
            {radiusMeters ? (
              <View style={styles.legendItem}>
                <View style={[styles.legendRing, { borderColor: colors.success }]} />
                <Text style={styles.legendText}>Vùng hợp lệ ({formatDistance(radiusMeters)})</Text>
              </View>
            ) : null}
          </View>
        </>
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
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
  },
  line: { flex: 1, fontSize: 13, lineHeight: 19, fontWeight: '600', fontVariant: ['tabular-nums'] },
  mapBox: { height: 200, borderRadius: 12, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  map: { flex: 1 },
  legendRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingTop: 2 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendRing: { width: 10, height: 10, borderRadius: 5, borderWidth: 1.5, backgroundColor: 'rgba(5, 150, 105, 0.15)' },
  legendText: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontVariant: ['tabular-nums'] },
});
