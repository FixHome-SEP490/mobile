import React, { useId } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { lightTheme as colors } from '../constants/theme';
import { isNativeMapAvailable, MAP_UNAVAILABLE_BODY, mapTilerStyleUrl, mapUnavailableTitle, zoomForDelta } from './map-availability';

type MapLibre = typeof import('@maplibre/maplibre-react-native');
let mapLibre: MapLibre | null | undefined;
/**
 * MapLibre is loaded only when a map is really drawn. A static import ran its native module
 * lookup at start-up, which Expo Go does not have (BUG DETECTOR 211); the APK still loads it.
 */
export function loadMapLibre(): MapLibre | null {
  if (mapLibre !== undefined) return mapLibre;
  if (!isNativeMapAvailable()) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mapLibre = require('@maplibre/maplibre-react-native') as MapLibre;
  } catch {
    mapLibre = null;
  }
  return mapLibre;
}

export type MapCoordinate = { latitude: number; longitude: number };
export type MapRegion = MapCoordinate & { latitudeDelta: number; longitudeDelta: number };
export type MapPressEvent = { nativeEvent: { coordinate: MapCoordinate } };

/** The props the screens used with react-native-maps, kept so they did not change when maps moved to MapTiler. */
export type AddressMapProps = {
  style?: StyleProp<ViewStyle>;
  testID?: string;
  initialRegion?: MapRegion;
  region?: MapRegion;
  onPress?: (event: MapPressEvent) => void;
  /** false: a read-only preview. The map ignores touches, so a finger on it scrolls the page instead of panning the map. */
  interactive?: boolean;
  children?: React.ReactNode;
};

export type MarkerProps = {
  coordinate: MapCoordinate;
  title?: string;
  pinColor?: string;
  testID?: string;
  /** Makes the pin tappable (the map of technicians near the customer). */
  onPress?: () => void;
};

export type PolylineProps = { id: string; coordinates: MapCoordinate[]; color?: string; width?: number; dashed?: boolean };

/** A line on the map (a route). Draws nothing when the map is unavailable or there are fewer than two points. */
export function Polyline({ id, coordinates, color = colors.primaryStrong, width = 4, dashed }: PolylineProps) {
  const native = loadMapLibre();
  if (!native || coordinates.length < 2) return null;
  const { GeoJSONSource, Layer } = native;
  return (
    <GeoJSONSource id={`${id}-src`} data={{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coordinates.map((c) => [c.longitude, c.latitude]) } }}>
      <Layer id={`${id}-line`} type="line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': color, 'line-width': width, ...(dashed ? { 'line-dasharray': [2, 2] } : {}) }} />
    </GeoJSONSource>
  );
}

export type CircleProps = { id: string; center: MapCoordinate; radiusMeters: number; color?: string };

/** A filled circle of a given radius in metres (the check-in zone), drawn as a 64-sided polygon. */
export function Circle({ id, center, radiusMeters, color = colors.success }: CircleProps) {
  const native = loadMapLibre();
  if (!native || !(radiusMeters > 0)) return null;
  const { GeoJSONSource, Layer } = native;
  const dLat = radiusMeters / 111320;
  const dLng = radiusMeters / (111320 * Math.cos((center.latitude * Math.PI) / 180));
  const ring = Array.from({ length: 65 }, (_, i) => {
    const angle = (i / 64) * 2 * Math.PI;
    return [center.longitude + dLng * Math.cos(angle), center.latitude + dLat * Math.sin(angle)];
  });
  return (
    <GeoJSONSource id={`${id}-src`} data={{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }}>
      <Layer id={`${id}-fill`} type="fill" paint={{ 'fill-color': color, 'fill-opacity': 0.15 }} />
      <Layer id={`${id}-edge`} type="line" paint={{ 'line-color': color, 'line-width': 2 }} />
    </GeoJSONSource>
  );
}

export function MapUnavailable({ style }: { style?: StyleProp<ViewStyle> }) {
  return (
    <View testID="map-unavailable" style={[styles.placeholder, style]} accessible accessibilityLabel={`${mapUnavailableTitle()}. ${MAP_UNAVAILABLE_BODY}`}>
      <Text style={styles.title}>{mapUnavailableTitle()}</Text>
      <Text style={styles.body}>{MAP_UNAVAILABLE_BODY}</Text>
    </View>
  );
}

/** MapTiler map (MapLibre) when the build has its key, otherwise a readable placeholder. */
export default function AddressMap({ style, testID, initialRegion, region, onPress, interactive = true, children }: AddressMapProps) {
  const native = loadMapLibre();
  if (!native) return <MapUnavailable style={style} />;
  const { Map, Camera } = native;
  const view = region ?? initialRegion;
  const center: [number, number] | undefined = view ? [view.longitude, view.latitude] : undefined;
  const zoom = view ? zoomForDelta(Math.max(view.latitudeDelta, view.longitudeDelta)) : 1;
  return (
    <Map
      testID={testID}
      style={style}
      mapStyle={mapTilerStyleUrl()}
      logo={false}
      attribution
      dragPan={interactive}
      touchZoom={interactive}
      doubleTapZoom={interactive}
      doubleTapHoldZoom={interactive}
      touchRotate={interactive}
      touchPitch={interactive}
      onPress={onPress ? (event) => {
        const [longitude, latitude] = event.nativeEvent.lngLat;
        onPress({ nativeEvent: { coordinate: { latitude, longitude } } });
      } : undefined}
    >
      {region && center
        ? <Camera center={center} zoom={zoom} duration={300} />
        : <Camera initialViewState={center ? { center, zoom } : { zoom }} />}
      {children}
    </Map>
  );
}

export function Marker({ coordinate, title, pinColor = colors.primaryStrong, testID, onPress }: MarkerProps) {
  // MapLibre refuses a marker whose id changes, and the pin moves on every tap: the id must not follow the coordinate.
  const autoId = useId();
  const native = loadMapLibre();
  if (!native) return null;
  const MapLibreMarker = native.Marker;
  return (
    // A tap is reported by the map itself (it hit-tests the pins), not by a Pressable inside the marker, so the handler goes on the Marker.
    <MapLibreMarker id={testID ?? autoId} lngLat={[coordinate.longitude, coordinate.latitude]} anchor="bottom" onPress={onPress ? () => onPress() : undefined}>
      <View testID={testID} accessible accessibilityLabel={title} accessibilityRole={onPress ? 'button' : undefined} style={styles.pinWrap}>
        <View style={[styles.pinHead, { backgroundColor: pinColor }]} />
        <View style={[styles.pinTail, { borderTopColor: pinColor }]} />
      </View>
    </MapLibreMarker>
  );
}

const styles = StyleSheet.create({
  placeholder: { justifyContent: 'center', alignItems: 'center', gap: 6, padding: 16, backgroundColor: colors.divider },
  title: { color: colors.text, fontSize: 14, fontWeight: '600', textAlign: 'center' },
  body: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  pinWrap: { alignItems: 'center' },
  pinHead: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 3,
    borderColor: '#FFFFFF',
    shadowColor: '#0F172A',
    shadowOpacity: 0.2,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  pinTail: { width: 0, height: 0, marginTop: -2, borderLeftWidth: 6, borderRightWidth: 6, borderTopWidth: 9, borderLeftColor: 'transparent', borderRightColor: 'transparent' },
});
