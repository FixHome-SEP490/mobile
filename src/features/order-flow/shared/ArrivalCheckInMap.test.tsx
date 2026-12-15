import React from 'react';
import { act, create } from 'react-test-renderer';
import ArrivalCheckInMap from './ArrivalCheckInMap';

jest.mock('../../../components/map-availability', () => ({ ...jest.requireActual('../../../components/map-availability'), isNativeMapAvailable: () => true }));
jest.mock('../../../components/AddressMap', () => {
  const Native = jest.requireActual('react-native');
  const ReactActual = jest.requireActual('react');
  const el = (testID: string) => (props: Record<string, unknown>) => ReactActual.createElement(Native.View, { testID, ...props });
  return { __esModule: true, default: el('map'), Marker: el('marker'), Circle: el('zone') };
});

const render = (ui: React.ReactElement) => { let r!: ReturnType<typeof create>; act(() => { r = create(ui); }); return r; };
const dest = { lat: 10.8231, lng: 106.6297 };
const text = (r: ReturnType<typeof create>) => r.root.findByProps({ testID: 'arrival-checkin-line' }).props.children as string;

it('tells the technician how far they are and whether that is inside the zone', () => {
  const inside = render(<ArrivalCheckInMap who="technician" destination={dest} position={{ lat: 10.8234, lng: 106.6297 }} radiusMeters={300} />);
  expect(text(inside)).toBe('Bạn đang cách địa chỉ khách 30 m · trong vùng check-in');
  const outside = render(<ArrivalCheckInMap who="technician" destination={dest} position={{ lat: 10.8331, lng: 106.6297 }} radiusMeters={300} />);
  expect(text(outside)).toMatch(/ngoài vùng check-in$/);
  expect(inside.root.findAllByProps({ testID: 'map' })).toHaveLength(0); // words only for the technician
});

it('tells the customer the server-measured check-in distance and time', () => {
  const r = render(<ArrivalCheckInMap who="customer" destination={dest} position={dest} distanceMeters={35} checkedInAt="2026-12-14T07:02:00.000Z" />);
  expect(text(r)).toBe('Kỹ thuật viên check-in cách địa chỉ của bạn 40 m · 14:02');
  expect(r.root.findAllByProps({ testID: 'zone' })).toHaveLength(0);
  expect(r.root.findAllByProps({ testID: 'map' }).length).toBeGreaterThan(0);
  expect(r.root.findAllByProps({ testID: 'map' })[0].props.interactive).toBe(false); // read-only: a finger on it scrolls the page
});

it('draws nothing without an address or a position', () => {
  expect(render(<ArrivalCheckInMap who="customer" destination={null} position={null} />).toJSON()).toBeNull();
});
