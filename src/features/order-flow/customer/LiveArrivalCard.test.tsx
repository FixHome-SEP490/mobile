import React from 'react';
import { act, create } from 'react-test-renderer';
import type { ServiceOrderItem } from '../../../api/orders.api';
import type { LiveBatch } from '../../../hooks/useLiveRefresh';
import LiveArrivalCard from './LiveArrivalCard';

const mockRefresh = jest.fn(async () => {});
let mockLive: ((batch: LiveBatch) => void) | undefined;
let mockMatches: ((event: { name: string; payload: Record<string, unknown> }) => boolean) | undefined;

jest.mock('../runtime/OrderSessionProvider', () => ({ useOrderSession: () => ({ refresh: mockRefresh }) }));
jest.mock('../../../hooks/useReduceMotion', () => ({ useReduceMotion: () => true }));
jest.mock('../../../hooks/useLiveRefresh', () => ({
  useLiveRefresh: (_names: unknown, refresh: (batch: LiveBatch) => void, matches: typeof mockMatches) => { mockLive = refresh; mockMatches = matches; },
}));
jest.mock('../../../screens/guest/PublicOrderTrackingMap', () => {
  const Native = jest.requireActual('react-native');
  const ReactActual = jest.requireActual('react');
  return { __esModule: true, default: (props: Record<string, unknown>) => ReactActual.createElement(Native.View, { testID: 'map', ...props }) };
});

const base = { id: 'order-1', code: 'SO-1', status: 'EN_ROUTE', destination: { lat: 10.8231, lng: 106.6297 } } as unknown as ServiceOrderItem;
const text = (r: ReturnType<typeof create>) => r.root.findByProps({ testID: 'live-arrival-headline' }).props.children as string;
const render = async (order: ServiceOrderItem) => {
  let r!: ReturnType<typeof create>;
  await act(async () => { r = create(<LiveArrivalCard order={order} />); });
  return r;
};
const event = (payload: Record<string, unknown>) => ({ name: 'order:location', payload });

beforeEach(() => { mockRefresh.mockClear(); mockLive = undefined; });

it('waits for GPS and draws no map before the first position', async () => {
  const r = await render(base);
  expect(text(r)).toBe('Đang chờ tín hiệu GPS của kỹ thuật viên');
  expect(r.root.findAllByProps({ testID: 'map' })).toHaveLength(0);
});

it('shows the ETA and distance Backend worked out from MapTiler', async () => {
  const r = await render({ ...base, technicianLocation: { lat: 10.78, lng: 106.69, updatedAt: '2026-12-14T03:00:00.000Z' }, eta: { seconds: 720, distanceMeters: 3420, source: 'maptiler', updatedAt: '2026-12-14T03:00:00.000Z' } });
  expect(text(r)).toBe('Còn khoảng 12 phút · 3,4 km');
});

it('says an estimate is an estimate', async () => {
  const r = await render({ ...base, technicianLocation: { lat: 10.78, lng: 106.69, updatedAt: null }, eta: { seconds: 600, distanceMeters: 2000, source: 'estimate', updatedAt: '2026-12-14T03:00:00.000Z' } });
  expect(text(r)).toBe('Ước tính còn khoảng 10 phút · 2,0 km');
});

it('falls back to the straight-line distance when there is no ETA', async () => {
  const r = await render({ ...base, technicianLocation: { lat: 10.8131, lng: 106.6297, updatedAt: null } });
  expect(text(r)).toMatch(/^Cách địa chỉ khoảng .* \(đường chim bay\)$/);
});

it('moves with each order:location event and ignores another order', async () => {
  const r = await render(base);
  expect(mockMatches?.(event({ serviceOrderId: 'order-1' }))).toBe(true);
  expect(mockMatches?.(event({ serviceOrderId: 'other' }))).toBe(false);
  await act(async () => { mockLive?.({ resync: false, kinds: undefined, events: [event({ serviceOrderId: 'order-1', lat: 10.79, lng: 106.68, updatedAt: '2026-12-14T03:01:00.000Z', etaSeconds: 300, remainingMeters: 900, etaSource: 'maptiler' })] as never }); });
  expect(text(r)).toBe('Còn khoảng 5 phút · 900 m');
  expect(r.root.findByProps({ testID: 'map' }).props.technicianLocation).toMatchObject({ lat: 10.79, lng: 106.68 });
});

it('reads the order again after a reconnect', async () => {
  await render(base);
  await act(async () => { mockLive?.({ resync: true, kinds: undefined, events: [] }); });
  expect(mockRefresh).toHaveBeenCalledWith('location');
});
