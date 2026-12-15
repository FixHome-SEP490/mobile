import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import MapView, { Marker, Polyline, type MapRegion as Region } from '../../components/AddressMap';
import { lightTheme as colors } from '../../constants/theme';
import { isNativeMapAvailable, mapUnavailableTitle } from '../../components/map-availability';

type Coordinates = { lat: number; lng: number };

type PublicOrderTrackingMapProps = {
  technicianLocation: Coordinates;
  destination: Coordinates | null;
  /** The road Backend planned from the technician to the address (decoded polyline). */
  plannedRoute?: Coordinates[];
  /** Where the technician already drove. */
  traveledPath?: Coordinates[];
};

function mapRegion(points: Coordinates[]): Region {
  const latitudes = points.map(point => point.lat);
  const longitudes = points.map(point => point.lng);
  return {
    latitude: (Math.min(...latitudes) + Math.max(...latitudes)) / 2,
    longitude: (Math.min(...longitudes) + Math.max(...longitudes)) / 2,
    latitudeDelta: Math.max(0.01, Math.max(...latitudes) - Math.min(...latitudes) + 0.02),
    longitudeDelta: Math.max(0.01, Math.max(...longitudes) - Math.min(...longitudes) + 0.02),
  };
}

const toMap = (points: Coordinates[]) => points.map(p => ({ latitude: p.lat, longitude: p.lng }));

/**
 * A small read-only map: a finger on it scrolls the page. Tapping it opens a full-screen map that can be panned and zoomed
 * (panning a map inside a scrolling page fights the page scroll on Android).
 */
export default function PublicOrderTrackingMap(props: PublicOrderTrackingMapProps) {
  const [expanded, setExpanded] = useState(false);
  if (!isNativeMapAvailable()) {
    return (
      <View testID="public-tracking-map-unavailable" style={styles.fallback}>
        <Text style={styles.fallbackText}>{mapUnavailableTitle()}.</Text>
      </View>
    );
  }
  return (
    <>
      <Pressable
        testID="public-tracking-map-container"
        accessibilityRole="button"
        accessibilityLabel="Phóng to bản đồ"
        accessibilityHint="Mở bản đồ toàn màn hình để di chuyển và phóng to"
        onPress={() => setExpanded(true)}
        style={styles.container}
      >
        <TrackingScene {...props} />
        <View pointerEvents="none" style={styles.expandHint}><Text style={styles.expandHintText}>Chạm để phóng to</Text></View>
      </Pressable>
      <Modal visible={expanded} animationType="slide" onRequestClose={() => setExpanded(false)}>
        <SafeAreaView style={styles.modalPage}>
          <Pressable testID="public-tracking-map-close" accessibilityRole="button" accessibilityLabel="Đóng bản đồ" onPress={() => setExpanded(false)} style={styles.modalClose}>
            <Text style={styles.modalCloseText}>Đóng</Text>
          </Pressable>
          <View style={styles.modalMap}>{expanded ? <TrackingScene {...props} interactive /> : null}</View>
        </SafeAreaView>
      </Modal>
    </>
  );
}

function TrackingScene({ technicianLocation, destination, plannedRoute = [], traveledPath = [], interactive = false }: PublicOrderTrackingMapProps & { interactive?: boolean }) {
  // The camera follows the technician and the address only: a long planned road must not zoom the map out.
  const region = mapRegion([technicianLocation, ...(destination ? [destination] : [])]);
  return (
    <MapView
      interactive={interactive}
      testID={interactive ? 'public-tracking-map-large' : 'public-tracking-map'}
      style={styles.map}
      // Full screen: the first view only, so a new position never pulls the map back while the customer is looking around.
      {...(interactive ? { initialRegion: region } : { region })}
    >
      {plannedRoute.length > 1 ? <Polyline id="planned-route" coordinates={toMap(plannedRoute)} color={colors.primaryStrong} width={4} /> : null}
      {traveledPath.length > 1 ? <Polyline id="traveled-path" coordinates={toMap(traveledPath)} color={colors.success} width={4} dashed /> : null}
      <Marker
        testID="public-tracking-technician-marker"
        coordinate={{ latitude: technicianLocation.lat, longitude: technicianLocation.lng }}
        title="Vị trí kỹ thuật viên"
        pinColor={colors.success}
      />
      {destination ? (
        <Marker
          testID="public-tracking-destination-marker"
          coordinate={{ latitude: destination.lat, longitude: destination.lng }}
          title="Địa chỉ sửa chữa"
          pinColor={colors.primaryStrong}
        />
      ) : null}
    </MapView>
  );
}

const styles = StyleSheet.create({
  container: {
    height: 220,
    overflow: 'hidden',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    marginTop: 8,
  },
  map: { flex: 1 },
  expandHint: { position: 'absolute', right: 8, top: 8, backgroundColor: 'rgba(15, 23, 42, 0.6)', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  expandHintText: { color: '#FFFFFF', fontSize: 11, lineHeight: 15, fontWeight: '600' },
  modalPage: { flex: 1, backgroundColor: colors.background, padding: 12, gap: 8 },
  modalClose: { alignSelf: 'flex-end', padding: 8 },
  modalCloseText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
  modalMap: { flex: 1, borderRadius: 12, overflow: 'hidden' },
  fallback: { minHeight: 56, justifyContent: 'center', padding: 12, borderRadius: 12, marginTop: 8, backgroundColor: colors.divider },
  fallbackText: { color: colors.textSecondary, textAlign: 'center', fontSize: 13, lineHeight: 18 },
});
