import React from 'react';
import { Text } from 'react-native';
import { act, create } from 'react-test-renderer';
import AddressMap, { Marker } from './AddressMap';

let mockAvailable = false;
jest.mock('./map-availability', () => ({
  ...jest.requireActual('./map-availability'),
  isNativeMapAvailable: () => mockAvailable,
}));
jest.mock('@maplibre/maplibre-react-native', () => {
  const ReactActual = jest.requireActual('react');
  const Native = jest.requireActual('react-native');
  const Map = ({ children, ...props }: { children?: React.ReactNode } & Record<string, unknown>) =>
    ReactActual.createElement(Native.View, { ...props, testID: 'native-map' }, children);
  const Camera = (props: Record<string, unknown>) => ReactActual.createElement(Native.View, { ...props, testID: 'native-camera' });
  const Marker = ({ children, lngLat }: { children?: React.ReactNode; lngLat: unknown }) =>
    ReactActual.createElement(Native.View, { testID: 'native-marker', lngLat }, children);
  return { __esModule: true, Map, Camera, Marker };
});

async function render(extra: Record<string, unknown> = {}) {
  let tree!: ReturnType<typeof create>;
  await act(async () => {
    tree = create(
      <AddressMap style={{ height: 200 }} initialRegion={{ latitude: 10.77, longitude: 106.7, latitudeDelta: 0.02, longitudeDelta: 0.02 }} {...extra}>
        <Marker coordinate={{ latitude: 10.77, longitude: 106.7 }} />
      </AddressMap>,
    );
  });
  return tree;
}

describe('AddressMap', () => {
  it('shows a readable placeholder instead of the map when the build has no MapTiler key', async () => {
    mockAvailable = false;
    const tree = await render();
    expect(tree.root.findAllByProps({ testID: 'native-map' })).toHaveLength(0);
    expect(tree.root.findAllByProps({ testID: 'native-marker' })).toHaveLength(0);
    expect(tree.root.findByProps({ testID: 'map-unavailable' })).toBeTruthy();
    const text = tree.root.findAllByType(Text).map(node => String(node.props.children)).join(' ');
    expect(text).toContain('Bản đồ chưa khả dụng');
    await act(async () => tree.unmount());
  });

  it('draws the MapTiler streets style with markers when the key is configured', async () => {
    mockAvailable = true;
    const tree = await render();
    const map = tree.root.findAllByProps({ testID: 'native-map' })[0];
    expect(map.props.mapStyle).toContain('https://api.maptiler.com/maps/streets-v2/style.json');
    expect(tree.root.findAllByProps({ testID: 'native-marker' }).length).toBeGreaterThan(0);
    expect(tree.root.findAllByProps({ testID: 'map-unavailable' })).toHaveLength(0);
    await act(async () => tree.unmount());
  });

  it('a read-only preview ignores every touch so a finger on it scrolls the page', async () => {
    mockAvailable = true;
    const live = await render({ region: { latitude: 10.8, longitude: 106.6, latitudeDelta: 0.01, longitudeDelta: 0.01 } });
    expect(live.root.findAllByProps({ testID: 'native-map' })[0].props.dragPan).toBe(true);
    const still = await render({ interactive: false, region: { latitude: 10.8, longitude: 106.6, latitudeDelta: 0.01, longitudeDelta: 0.01 } });
    const props = still.root.findAllByProps({ testID: 'native-map' })[0].props;
    expect([props.dragPan, props.touchZoom, props.doubleTapZoom, props.doubleTapHoldZoom, props.touchRotate, props.touchPitch]).toEqual(Array(6).fill(false));
    await act(async () => { live.unmount(); still.unmount(); });
  });

  it('keeps the press shape the screens use and centres the camera on the region', async () => {
    mockAvailable = true;
    const onPress = jest.fn();
    const tree = await render({ onPress, region: { latitude: 10.8, longitude: 106.6, latitudeDelta: 0.01, longitudeDelta: 0.01 } });
    tree.root.findAllByProps({ testID: 'native-map' })[0].props.onPress({ nativeEvent: { lngLat: [106.71, 10.78], point: [0, 0] } });
    expect(onPress).toHaveBeenCalledWith({ nativeEvent: { coordinate: { latitude: 10.78, longitude: 106.71 } } });
    expect(tree.root.findAllByProps({ testID: 'native-camera' })[0].props.center).toEqual([106.6, 10.8]);
    expect(tree.root.findAllByProps({ testID: 'native-marker' })[0].props.lngLat).toEqual([106.7, 10.77]);
    await act(async () => tree.unmount());
  });

  it('keeps the marker id when the pin moves (MapLibre throws when a marker id changes)', async () => {
    mockAvailable = true;
    const view = (lat: number) => (
      <AddressMap initialRegion={{ latitude: 10.77, longitude: 106.7, latitudeDelta: 0.02, longitudeDelta: 0.02 }}>
        <Marker coordinate={{ latitude: lat, longitude: 106.7 }} />
      </AddressMap>
    );
    let tree!: ReturnType<typeof create>;
    await act(async () => { tree = create(view(10.77)); });
    const before = tree.root.findAllByProps({ testID: 'native-marker' })[0].props.markerId;
    await act(async () => { tree.update(view(10.79)); });
    const after = tree.root.findAllByProps({ testID: 'native-marker' })[0];
    expect(after.props.lngLat).toEqual([106.7, 10.79]);
    expect(after.props.markerId).toBe(before);
    await act(async () => tree.unmount());
  });
});
