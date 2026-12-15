import React from 'react';
import { act, create } from 'react-test-renderer';
import { ordersApi, type ServiceOrderItem } from '../../../api/orders.api';
import TravelRouteSection from './TravelRouteSection';

jest.mock('../../../api/orders.api', () => ({ ordersApi: { getOrderRoute: jest.fn() } }));
jest.mock('./TaskScreenShell', () => {
  const Native = jest.requireActual('react-native');
  const ReactActual = jest.requireActual('react');
  return {
    Section: ({ title, children }: { title: string; children: React.ReactNode }) => ReactActual.createElement(Native.View, { testID: 'section', accessibilityLabel: title }, children),
    DetailRow: ({ label, value }: { label: string; value: string }) => ReactActual.createElement(Native.Text, { testID: 'row' }, `${label}: ${value}`),
  };
});
jest.mock('../../../screens/guest/PublicOrderTrackingMap', () => {
  const Native = jest.requireActual('react-native');
  const ReactActual = jest.requireActual('react');
  return { __esModule: true, default: (props: Record<string, unknown>) => ReactActual.createElement(Native.View, { testID: 'map', ...props }) };
});

const api = ordersApi.getOrderRoute as jest.Mock;
const base = { id: 'order-1', destination: { lat: 10.8231, lng: 106.6297 } } as unknown as ServiceOrderItem;
const render = async (order: ServiceOrderItem, role: 'customer' | 'technician' = 'technician') => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<TravelRouteSection order={order} role={role} />); });
  return r;
};
const rows = (r: ReturnType<typeof create>) => r.root.findAllByProps({ testID: 'row' }).filter(n => typeof n.type === 'string').map(n => n.props.children as string);

beforeEach(() => jest.clearAllMocks());

it('shows nothing, and asks for nothing, before a trip is recorded', async () => {
  const r = await render(base);
  expect(r.toJSON()).toBeNull();
  expect(api).not.toHaveBeenCalled();
});

it('shows the distance, the time and the path driven', async () => {
  api.mockResolvedValue({ points: [[106.69, 10.78], [106.64, 10.82]], plannedGeometry: null, travelSummary: null });
  const r = await render({ ...base, travelSummary: { distanceMeters: 4200, durationSeconds: 1080 } });
  expect(rows(r)).toEqual(['Quãng đường: 4,2 km', 'Thời gian di chuyển: 18 phút']);
  const map = r.root.findAllByProps({ testID: 'map' })[0];
  expect(map.props.traveledPath).toEqual([{ lat: 10.78, lng: 106.69 }, { lat: 10.82, lng: 106.64 }]);
});

it('tells a customer the path is only the stretch near their address', async () => {
  api.mockResolvedValue({ points: [[106.64, 10.82]], plannedGeometry: null, travelSummary: null });
  const r = await render({ ...base, travelSummary: { distanceMeters: 4200, durationSeconds: 1080 } }, 'customer');
  expect(JSON.stringify(r.toJSON())).toContain('Chỉ hiển thị đoạn đường gần địa chỉ của bạn');
});

it('keeps the summary rows when the route cannot be read', async () => {
  api.mockRejectedValue(new Error('500'));
  const r = await render({ ...base, travelSummary: { distanceMeters: 900, durationSeconds: 300 } });
  expect(rows(r)).toEqual(['Quãng đường: 900 m', 'Thời gian di chuyển: 5 phút']);
  expect(r.root.findAllByProps({ testID: 'map' })).toHaveLength(0);
});
