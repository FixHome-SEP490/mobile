import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Location from 'expo-location';
import { Clock, ExternalLink, Navigation } from 'lucide-react-native';
import { ordersApi, type RoutePreview, type ServiceOrderItem } from '../../../api/orders.api';
import PillText from '../../../components/PillText';
import { iconSize, iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { directionsUrl, mapsUrl, openExternal } from '../../../utils/external-links';
import { formatDistance, formatDuration, type LatLng } from '../../../utils/geo-route';

/**
 * PO 14/12/2026: before setting out, the technician sees the distance and time to the customer (MapTiler through Backend; numbers only,
 * Google Maps shows the road) and can hand the drive to Google Maps for voice navigation. Never asks for location permission on its own:
 * without it a line and a button let the technician allow it; when Backend cannot answer, only the Google Maps button shows.
 */
export default function RoutePreviewCard({ order }: { order: ServiceOrderItem }) {
  const [state, setState] = useState<{ from: LatLng; route: RoutePreview } | null>(null);
  const [done, setDone] = useState(false);
  const [needsPermission, setNeedsPermission] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const orderId = order.id, destination = order.destination ?? null;

  useEffect(() => {
    if (!destination) return undefined;
    let cancelled = false;
    (async () => {
      try {
        let permission = await Location.getForegroundPermissionsAsync();
        // Only a tap on "Cho phép vị trí" (attempt > 0) may show the system prompt.
        if (!permission.granted && attempt > 0) permission = await Location.requestForegroundPermissionsAsync();
        if (!permission.granted) { if (!cancelled) setNeedsPermission(true); return; }
        if (!cancelled) setNeedsPermission(false);
        const p = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        const from = { lat: p.coords.latitude, lng: p.coords.longitude };
        const route = await ordersApi.getRoutePreview(orderId, from);
        if (!cancelled && route) setState({ from, route });
      } catch {
        // Only the Google Maps button stays.
      } finally {
        if (!cancelled) setDone(true);
      }
    })();
    return () => { cancelled = true; };
  }, [orderId, destination?.lat, destination?.lng, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const loading = !!destination && !done;
  const url = directionsUrl(destination) ?? mapsUrl(order.addressSummary);
  if (!url) return null;

  const isEstimate = state?.route.source === 'estimate';
  return (
    <View testID="route-preview-card" style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <View style={styles.iconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Navigation size={iconSize.sm} strokeWidth={iconStroke} color={colors.primaryStrong} />
          </View>
          <Text style={styles.title}>Đường đến nhà khách</Text>
        </View>
        {state ? (
          <View style={[styles.badge, { backgroundColor: isEstimate ? colors.tone.warning.bg : colors.primarySoft }]}>
            <PillText style={[styles.badgeText, { color: isEstimate ? colors.tone.warning.text : colors.primaryStrong }]}>
              {isEstimate ? 'Ước tính' : 'Tuyến gợi ý'}
            </PillText>
          </View>
        ) : null}
      </View>

      {loading ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator testID="route-preview-loading" size="small" color={colors.primaryStrong} />
          <Text style={styles.loadingText}>Đang tính lộ trình…</Text>
        </View>
      ) : null}

      {needsPermission && !state ? (
        <View style={styles.summaryBox}>
          <Text style={styles.loadingText}>Cho phép vị trí để xem khoảng cách và thời gian di chuyển.</Text>
          <Pressable
            testID="route-preview-allow"
            accessibilityRole="button"
            onPress={() => { setNeedsPermission(false); setDone(false); setAttempt((n) => n + 1); }}
          >
            <Text style={styles.buttonText}>Cho phép</Text>
          </Pressable>
        </View>
      ) : null}

      {state ? (
        <View style={styles.summaryBox}>
            <Clock size={15} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
            <Text testID="route-preview-summary" style={styles.summary}>
              {formatDistance(state.route.distanceMeters)} · {state.route.source === 'estimate' ? 'ước tính ' : ''}khoảng {formatDuration(state.route.durationSeconds)}
            </Text>
        </View>
      ) : null}

      <Pressable
        testID="route-preview-open-maps"
        accessibilityRole="button"
        accessibilityLabel="Mở Google Maps chỉ đường"
        onPress={() => { void openExternal(url, 'Không mở được bản đồ', 'Thiết bị không mở được Google Maps. Hãy mở ứng dụng bản đồ và nhập địa chỉ khách.'); }}
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
      >
        <ExternalLink size={iconSize.sm} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <Text style={styles.buttonText}>Mở Google Maps chỉ đường</Text>
      </Pressable>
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
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 },
  iconTile: { width: 32, height: 32, borderRadius: 8, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  title: { color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '700', flexShrink: 1 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { fontSize: 11, lineHeight: 15, fontWeight: '700' },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  loadingText: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  summaryBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.primarySoft,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  summary: { flex: 1, color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  button: {
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.primaryTint,
    backgroundColor: colors.primarySoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 14,
  },
  buttonPressed: { opacity: 0.78 },
  buttonText: { color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '700' },
});
