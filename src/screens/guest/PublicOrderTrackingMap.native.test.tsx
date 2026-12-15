import React from 'react';
import { act, create } from 'react-test-renderer';
import PublicOrderTrackingMap from './PublicOrderTrackingMap.native';

jest.mock('../../components/map-availability', () => ({ ...jest.requireActual('../../components/map-availability'), isNativeMapAvailable: () => true }));
jest.mock('../../components/AddressMap', () => {
  const Native = jest.requireActual('react-native');
  const ReactActual = jest.requireActual('react');
  const el = (fallback: string) => (props: Record<string, unknown>) => ReactActual.createElement(Native.View, { ...props, testID: (props.testID as string) ?? fallback }, props.children);
  return { __esModule: true, default: el('map'), Marker: el('marker'), Polyline: el('line') };
});

const tech = { lat: 10.8, lng: 106.6 };
const dest = { lat: 10.81, lng: 106.61 };
const byId = (r: ReturnType<typeof create>, id: string) => r.root.findAllByProps({ testID: id });

it('is a read-only preview; a tap opens a full-screen map that can be panned and zoomed', () => {
  let r!: ReturnType<typeof create>;
  act(() => { r = create(<PublicOrderTrackingMap technicianLocation={tech} destination={dest} />); });
  expect(byId(r, 'public-tracking-map')[0].props.interactive).toBe(false);
  expect(byId(r, 'public-tracking-map-large')).toHaveLength(0);
  act(() => { byId(r, 'public-tracking-map-container')[0].props.onPress(); });
  const large = byId(r, 'public-tracking-map-large')[0];
  expect(large.props.interactive).toBe(true);
  expect(large.props.initialRegion).toBeTruthy(); // first view only: a new position never pulls the map back
  expect(large.props.region).toBeUndefined();
  act(() => { byId(r, 'public-tracking-map-close')[0].props.onPress(); });
  expect(byId(r, 'public-tracking-map-large')).toHaveLength(0);
});
