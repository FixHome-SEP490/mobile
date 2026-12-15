import React from 'react';
import * as Location from 'expo-location';
import { act, create } from 'react-test-renderer';
import { ordersApi, type ServiceOrderItem } from '../../../api/orders.api';
import { openExternal } from '../../../utils/external-links';
import RoutePreviewCard from './RoutePreviewCard';

jest.mock('expo-location', () => ({ Accuracy: { Balanced: 3 }, getForegroundPermissionsAsync: jest.fn(), requestForegroundPermissionsAsync: jest.fn(), getCurrentPositionAsync: jest.fn() }));
jest.mock('../../../api/orders.api', () => ({ ordersApi: { getRoutePreview: jest.fn() } }));
jest.mock('../../../utils/external-links', () => ({ ...jest.requireActual('../../../utils/external-links'), openExternal: jest.fn() }));

const order = { id: 'order-1', addressSummary: '123 Đường Mẫu', destination: { lat: 10.8231, lng: 106.6297 } } as unknown as ServiceOrderItem;
const loc = Location as jest.Mocked<typeof Location>;
const api = ordersApi.getRoutePreview as jest.Mock;
const render = async (o = order) => { let r!: ReturnType<typeof create>; await act(async () => { r = create(<RoutePreviewCard order={o} />); }); return r; };
const find = (r: ReturnType<typeof create>, id: string) => r.root.findAllByProps({ testID: id });

beforeEach(() => {
  jest.clearAllMocks();
  loc.getForegroundPermissionsAsync.mockResolvedValue({ granted: true } as never);
  loc.getCurrentPositionAsync.mockResolvedValue({ coords: { latitude: 10.7769, longitude: 106.7009 } } as never);
});

it('shows distance and time from MapTiler and opens Google Maps turn by turn', async () => {
  api.mockResolvedValue({ distanceMeters: 8400, durationSeconds: 1320, geometry: null, source: 'maptiler' });
  const r = await render();
  expect(api).toHaveBeenCalledWith('order-1', { lat: 10.7769, lng: 106.7009 });
  expect(find(r, 'route-preview-summary')[0].props.children.join('')).toBe('8,4 km · khoảng 22 phút');
  expect(r.root.findAll((n) => n.props?.technicianLocation !== undefined)).toHaveLength(0); // numbers only, no in-app map
  find(r, 'route-preview-open-maps')[0].props.onPress();
  expect((openExternal as jest.Mock).mock.calls[0][0]).toBe('https://www.google.com/maps/dir/?api=1&destination=10.8231,106.6297&travelmode=driving');
});

it('calls an estimate an estimate', async () => {
  api.mockResolvedValue({ distanceMeters: 8400, durationSeconds: 1320, geometry: null, source: 'estimate' });
  const r = await render();
  expect(find(r, 'route-preview-summary')[0].props.children.join('')).toBe('8,4 km · ước tính khoảng 22 phút');
});

it('never asks for permission on its own: without it a button asks, and a tap then shows the numbers', async () => {
  loc.getForegroundPermissionsAsync.mockResolvedValue({ granted: false } as never);
  loc.requestForegroundPermissionsAsync.mockResolvedValue({ granted: true } as never);
  api.mockResolvedValue({ distanceMeters: 240, durationSeconds: 120, geometry: null, source: 'maptiler' });
  const r = await render();
  expect(api).not.toHaveBeenCalled();
  expect(loc.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  expect(find(r, 'route-preview-allow').length).toBeGreaterThan(0);
  await act(async () => { find(r, 'route-preview-allow')[0].props.onPress(); });
  expect(loc.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(find(r, 'route-preview-summary')[0].props.children.join('')).toBe('240 m · khoảng 2 phút');
  expect(find(r, 'route-preview-allow')).toHaveLength(0);
  expect(find(r, 'route-preview-open-maps').length).toBeGreaterThan(0);
});

it('keeps the Google Maps button when Backend fails', async () => {
  api.mockRejectedValue(new Error('503'));
  const r = await render();
  expect(find(r, 'route-preview-summary')).toHaveLength(0);
  expect(find(r, 'route-preview-open-maps').length).toBeGreaterThan(0);
});
