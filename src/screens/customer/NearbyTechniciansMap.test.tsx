import React from 'react';
import { act, create } from 'react-test-renderer';
import type { TechnicianCandidate } from '../../api/bookings.api';
import NearbyTechniciansMap, { hasMappableCandidates } from './NearbyTechniciansMap';

let mockMapAvailable = true;
jest.mock('../../components/map-availability', () => ({ ...jest.requireActual('../../components/map-availability'), isNativeMapAvailable: () => mockMapAvailable }));
jest.mock('../../components/AddressMap', () => {
  const Native = jest.requireActual('react-native');
  const ReactActual = jest.requireActual('react');
  return {
    __esModule: true,
    default: ({ children }: { children?: React.ReactNode }) => ReactActual.createElement(Native.View, { testID: 'map' }, children),
    Marker: (props: Record<string, unknown>) => ReactActual.createElement(Native.View, props),
  };
});

const cand = (userId: string, extra: Partial<TechnicianCandidate> = {}) => ({ id: userId, userId, fullName: `Thợ ${userId}`, averageRating: null, ratingCount: 0, yearsExperience: 1, reliabilityScore: 90, isAvailable: true, ...extra }) as TechnicianCandidate;
const render = (ui: React.ReactElement) => { let r!: ReturnType<typeof create>; act(() => { r = create(ui); }); return r; };
const marker = (r: ReturnType<typeof create>, id: string) => r.root.findAllByProps({ testID: id }).find((n) => typeof n.type === 'string')!;

const list = [
  cand('a', { approxLocation: { lat: 10.78, lng: 106.69 }, etaSeconds: 420 }),
  cand('b', { approxLocation: { lat: 10.8, lng: 106.7 } }),
  cand('c'), // no place known: not on the map
];

it('pins the customer and every technician with a known place, with the travel time in the label', () => {
  const r = render(<NearbyTechniciansMap candidates={list} customerLocation={{ lat: 10.79, lng: 106.69 }} selectedIds={[]} onPick={jest.fn()} />);
  expect(marker(r, 'nearby-customer-marker').props.title).toBe('Địa chỉ của bạn');
  expect(marker(r, 'nearby-marker-a').props.title).toBe('Thợ a · khoảng 7 phút');
  expect(marker(r, 'nearby-marker-b').props.title).toBe('Thợ b');
  expect(r.root.findAllByProps({ testID: 'nearby-marker-c' })).toHaveLength(0);
});

it('marks the picked technicians by priority; a pin tap shows the technician card, which picks and opens the profile', () => {
  const onPick = jest.fn();
  const onOpenDetails = jest.fn();
  const r = render(<NearbyTechniciansMap candidates={list} customerLocation={null} selectedIds={['b', 'a']} onPick={onPick} onOpenDetails={onOpenDetails} />);
  expect(marker(r, 'nearby-marker-b').props.title).toMatch(/ưu tiên 1$/);
  expect(marker(r, 'nearby-marker-a').props.title).toMatch(/ưu tiên 2$/);
  expect(r.root.findAllByProps({ testID: 'nearby-focused-card' })).toHaveLength(0);
  act(() => { marker(r, 'nearby-marker-a').props.onPress(); });
  expect(onPick).not.toHaveBeenCalled();
  expect(r.root.findAllByProps({ testID: 'nearby-focused-card' }).length).toBeGreaterThan(0);
  act(() => { r.root.findAllByProps({ testID: 'nearby-focused-pick' })[0].props.onPress(); });
  expect(onPick).toHaveBeenCalledWith('a');
  act(() => { r.root.findAllByProps({ testID: 'nearby-focused-details' })[0].props.onPress(); });
  expect(onOpenDetails).toHaveBeenCalledWith(expect.objectContaining({ userId: 'a' }));
  expect(r.root.findAllByProps({ testID: 'nearby-customer-marker' })).toHaveLength(0);
});

it('asks the screen to stop scrolling while a finger is on the map', () => {
  const onScrollLock = jest.fn();
  const r = render(<NearbyTechniciansMap candidates={list} customerLocation={null} selectedIds={[]} onPick={jest.fn()} onScrollLock={onScrollLock} />);
  const box = r.root.findAll((n) => typeof n.props.onTouchStart === 'function')[0];
  act(() => { box.props.onTouchStart(); });
  act(() => { box.props.onTouchEnd(); });
  expect(onScrollLock.mock.calls).toEqual([[true], [false]]);
});

it('says the map is unavailable instead of drawing nothing', () => {
  mockMapAvailable = false;
  try {
    const r = render(<NearbyTechniciansMap candidates={[cand('a', { approxLocation: { lat: 10, lng: 106 } })]} customerLocation={null} selectedIds={[]} onPick={jest.fn()} />);
    expect(r.root.findAllByProps({ testID: 'nearby-technicians-map-unavailable' }).length).toBeGreaterThan(0);
    expect(r.root.findAllByProps({ testID: 'map' })).toHaveLength(0);
  } finally { mockMapAvailable = true; }
});

it('draws nothing when no candidate has a place', () => {
  expect(render(<NearbyTechniciansMap candidates={[cand('c')]} customerLocation={null} selectedIds={[]} onPick={jest.fn()} />).toJSON()).toBeNull();
  expect(hasMappableCandidates([cand('c')])).toBe(false);
  expect(hasMappableCandidates(list)).toBe(true);
});
