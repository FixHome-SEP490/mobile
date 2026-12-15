import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Info, MapPin } from 'lucide-react-native';
import MapView, { Marker, type MapRegion } from '../../components/AddressMap';
import { isNativeMapAvailable, mapUnavailableTitle } from '../../components/map-availability';
import PillText from '../../components/PillText';
import { iconSize, iconStroke, lightTheme as colors } from '../../constants/theme';
import type { TechnicianCandidate } from '../../api/bookings.api';
import { formatDuration } from '../../utils/geo-route';
import { ratingSummary } from '../../utils/rating';

type Point = { lat: number; lng: number };
type Props = {
  candidates: TechnicianCandidate[];
  /** The customer's own address; the map still works without it. */
  customerLocation: Point | null;
  /** User IDs the customer picked, in priority order. */
  selectedIds: string[];
  onPick: (userId: string) => void;
  /** Opens the technician's profile sheet from the card shown after a pin tap. */
  onOpenDetails?: (candidate: TechnicianCandidate) => void;
  /** True while a finger is on the map, so the screen can stop scrolling and let the map pan instead. */
  onScrollLock?: (locked: boolean) => void;
};

export const hasMappableCandidates = (candidates: TechnicianCandidate[]) => candidates.some((c) => !!c.approxLocation);

function regionOf(points: Point[]): MapRegion {
  const lats = points.map((p) => p.lat), lngs = points.map((p) => p.lng);
  return {
    latitude: (Math.min(...lats) + Math.max(...lats)) / 2, longitude: (Math.min(...lngs) + Math.max(...lngs)) / 2,
    latitudeDelta: Math.max(0.02, Math.max(...lats) - Math.min(...lats) + 0.02),
    longitudeDelta: Math.max(0.02, Math.max(...lngs) - Math.min(...lngs) + 0.02),
  };
}

/**
 * PO 14/12/2026: "technicians near you", like a ride-hailing app: the customer's pin and a pin per candidate with the
 * travel time. A technician's place is only known to about 1 km, and the map says so. Tapping a pin picks that technician
 * the same way tapping the card does.
 */
export default function NearbyTechniciansMap({ candidates, customerLocation, selectedIds, onPick, onOpenDetails, onScrollLock }: Props) {
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const mappable = candidates.filter((c) => !!c.approxLocation);
  if (mappable.length === 0) return null;
  // Web, Expo Go or a build without the MapTiler key: say so, instead of an "open map" button that shows nothing.
  if (!isNativeMapAvailable()) {
    return (
      <View testID="nearby-technicians-map-unavailable" style={styles.card}>
        <Text style={styles.title}>{mapUnavailableTitle()}</Text>
        <Text style={styles.note}>Bạn vẫn chọn được thợ ở danh sách bên dưới.</Text>
      </View>
    );
  }
  const focused = mappable.find((c) => c.userId === focusedId) ?? null;
  const focusedPriority = focused ? selectedIds.indexOf(focused.userId) + 1 : 0;
  const points = [...mappable.map((c) => c.approxLocation as Point), ...(customerLocation ? [customerLocation] : [])];
  return (
    <View testID="nearby-technicians-map" style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <View style={styles.iconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <MapPin size={iconSize.sm} strokeWidth={iconStroke} color={colors.primaryStrong} />
          </View>
          <Text style={styles.title}>Thợ gần địa chỉ của bạn</Text>
        </View>
        <View style={[styles.countPill, { backgroundColor: selectedIds.length > 0 ? colors.tone.success.bg : colors.primarySoft }]}>
          <PillText style={[styles.countPillText, { color: selectedIds.length > 0 ? colors.tone.success.text : colors.primaryStrong }]}>
            {selectedIds.length > 0 ? `Đã chọn ${selectedIds.length}/2` : `${mappable.length} thợ`}
          </PillText>
        </View>
      </View>

      <View
        style={styles.mapBox}
        onTouchStart={() => onScrollLock?.(true)}
        onTouchEnd={() => onScrollLock?.(false)}
        onTouchCancel={() => onScrollLock?.(false)}
      >
        <MapView style={styles.map} region={regionOf(points)}>
          {customerLocation ? (
            <Marker testID="nearby-customer-marker" coordinate={{ latitude: customerLocation.lat, longitude: customerLocation.lng }} title="Địa chỉ của bạn" pinColor={colors.primaryStrong} />
          ) : null}
          {mappable.map((c) => {
            const priority = selectedIds.indexOf(c.userId) + 1;
            const eta = c.etaSeconds != null ? ` · khoảng ${formatDuration(c.etaSeconds)}` : '';
            return (
              <Marker
                key={c.userId}
                testID={`nearby-marker-${c.userId}`}
                coordinate={{ latitude: c.approxLocation!.lat, longitude: c.approxLocation!.lng }}
                title={`${c.fullName || 'Kỹ thuật viên'}${eta}${priority ? ` · ưu tiên ${priority}` : ''}`}
                pinColor={priority ? colors.success : c.userId === focusedId ? colors.primary : colors.muted}
                onPress={() => setFocusedId(c.userId)}
              />
            );
          })}
        </MapView>
      </View>

      {focused ? (
        <View testID="nearby-focused-card" style={styles.focusCard}>
          <Text style={styles.focusName}>{focused.fullName || 'Kỹ thuật viên'}</Text>
          <Text style={styles.focusMeta}>
            {[ratingSummary(focused.averageRating, focused.ratingCount, focused.initialRating),
              focused.etaSeconds != null ? `khoảng ${formatDuration(focused.etaSeconds)}` : null,
              focused.yearsExperience > 0 ? `${focused.yearsExperience} năm kinh nghiệm` : null].filter(Boolean).join(' · ')}
          </Text>
          <View style={styles.focusActions}>
            {onOpenDetails ? (
              <Pressable testID="nearby-focused-details" accessibilityRole="button" onPress={() => onOpenDetails(focused)} style={styles.focusBtn}>
                <Text style={styles.focusBtnText}>Xem hồ sơ</Text>
              </Pressable>
            ) : null}
            <Pressable testID="nearby-focused-pick" accessibilityRole="button" onPress={() => onPick(focused.userId)} style={[styles.focusBtn, styles.focusBtnPrimary]}>
              <Text style={[styles.focusBtnText, styles.focusBtnPrimaryText]}>{focusedPriority ? 'Bỏ chọn' : 'Chọn thợ này'}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View style={styles.legendRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {customerLocation ? (
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: colors.primaryStrong }]} />
            <Text style={styles.legendText}>Địa chỉ của bạn</Text>
          </View>
        ) : null}
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: colors.muted }]} />
          <Text style={styles.legendText}>Thợ khả dụng</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: colors.success }]} />
          <Text style={styles.legendText}>Đã chọn</Text>
        </View>
      </View>

      <View style={styles.noteBox}>
        <Info size={14} strokeWidth={iconStroke} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <Text style={styles.note}>Vị trí thợ chỉ hiển thị khoảng ±1 km. Chạm vào ghim để xem thợ.</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 14, gap: 10 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 },
  iconTile: { width: 30, height: 30, borderRadius: 8, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  title: { color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '700', flexShrink: 1 },
  countPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  countPillText: { fontSize: 12, lineHeight: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  mapBox: { height: 224, borderRadius: 12, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  map: { flex: 1 },
  focusCard: { backgroundColor: colors.primarySoft, borderRadius: 12, padding: 12, gap: 4 },
  focusName: { color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '700' },
  focusMeta: { color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
  focusActions: { flexDirection: 'row', gap: 8, marginTop: 6 },
  focusBtn: { flex: 1, minHeight: 40, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  focusBtnText: { color: colors.primaryStrong, fontSize: 13, fontWeight: '600' },
  focusBtnPrimary: { backgroundColor: colors.primaryStrong, borderColor: colors.primaryStrong },
  focusBtnPrimaryText: { color: '#FFFFFF' },
  legendRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { color: colors.textSecondary, fontSize: 12, lineHeight: 16 },
  noteBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.divider,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  note: { flex: 1, color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
});
