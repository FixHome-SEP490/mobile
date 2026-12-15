import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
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

export default function PublicOrderTrackingMap({ technicianLocation, destination, plannedRoute = [], traveledPath = [] }: PublicOrderTrackingMapProps) {
  if (!isNativeMapAvailable()) {
    return (
      <View testID="public-tracking-map-unavailable" style={styles.fallback}>
        <Text style={styles.fallbackText}>{mapUnavailableTitle()}.</Text>
      </View>
    );
  }
  // The camera follows the technician and the address only: a long planned road must not zoom the map out.
  const region = mapRegion([technicianLocation, ...(destination ? [destination] : [])]);
  return (
    <View testID="public-tracking-map-container" style={styles.container}>
      <MapView interactive={false} testID="public-tracking-map" style={styles.map} region={region}>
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
    </View>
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
  fallback: { minHeight: 56, justifyContent: 'center', padding: 12, borderRadius: 12, marginTop: 8, backgroundColor: colors.divider },
  fallbackText: { color: colors.textSecondary, textAlign: 'center', fontSize: 13, lineHeight: 18 },
});
