// The Activity screen with its real list loader; only the API is replaced.
import React from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { BookingItem, BookingsPage } from '../../api/bookings.api';
import type { OrdersPage, ServiceOrderItem } from '../../api/orders.api';
import CustomerBookingsScreen from './CustomerBookingsScreen';

const mockBookings = jest.fn<Promise<BookingsPage>, [number, number, Record<string, unknown>]>();
const mockOrders = jest.fn<Promise<OrdersPage>, [number, number, Record<string, unknown>]>();
const mockCounts = jest.fn(async () => ({
  repair: { all: 6, in_progress: 2, completed: 3, cancelled: 1 },
  request: { all: 42, no_technician: 33, sent: 4, cancelled: 5 },
}));

jest.mock('@react-navigation/native', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactModule = require('react');
  const navigation = { navigate: jest.fn(), addListener: () => () => undefined, isFocused: () => true };
  return { useNavigation: () => navigation, useFocusEffect: (effect: () => void) => ReactModule.useEffect(effect, [effect]) };
});
jest.mock('react-native-safe-area-context', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return { SafeAreaView: Native.View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn(), impactAsync: jest.fn(), ImpactFeedbackStyle: {} }));
jest.mock('../../hooks/useScrollHideTabBar', () => ({ useScrollHideTabBar: () => jest.fn() }));
jest.mock('../../hooks/useLiveRefresh', () => ({ useLiveRefresh: () => undefined }));
jest.mock('../../components/BookingRescheduleSheet', () => ({ __esModule: true, default: () => null }));
jest.mock('../../components/customer/BookingDraftBanner', () => ({ __esModule: true, default: () => null }));
jest.mock('../../components/customer/CustomerSkeleton', () => ({ __esModule: true, default: () => null }));
jest.mock('../../components/customer/VisitGroupsPanel', () => ({ __esModule: true, default: () => null }));
jest.mock('../../store/auth.store', () => ({
  useAuthStore: Object.assign(jest.fn(), {
    getState: () => ({ isAuthenticated: true, user: { id: 'customer-a', role: 'customer' } }),
    subscribe: () => () => undefined,
  }),
}));
jest.mock('../../api/bookings.api', () => ({
  bookingsApi: {
    getMyBookingsPage: (...args: [number, number, Record<string, unknown>]) => mockBookings(...args),
    getActivityCounts: () => mockCounts(),
  },
}));
jest.mock('../../api/orders.api', () => ({
  ordersApi: { getMyOrders: jest.fn(), getMyOrdersPage: (...args: [number, number, Record<string, unknown>]) => mockOrders(...args) },
}));

const order = (id: string, serviceName: string, over: Partial<ServiceOrderItem> = {}) => ({
  id, code: id, bookingId: `booking-of-${id}`, serviceName, status: 'UNDER_REPAIR', customerName: 'An', customerPhone: '',
  addressSummary: '', scheduledAt: '2026-09-29T02:00:00.000Z', laborTotal: 1, partsTotal: 0, grandTotal: 1, paymentStatus: 'UNPAID',
  technician: { id: 't', fullName: 'Thợ A' }, createdAt: '2026-09-29T02:00:00.000Z', ...over,
} as ServiceOrderItem);
const request = (id: string, serviceName: string, status = 'CANCELLED') => ({
  id, customerId: 'customer-a', serviceId: 's', serviceName, addressId: 'a', description: '', status, urgency: 'NORMAL',
  createdAt: '2026-09-29T02:00:00.000Z',
} as BookingItem);
const empty = { data: [], total: 0 };
const NORMAL = { excludeVisitGroups: true };

let tree: ReactTestRenderer;
const settle = (ms = 0) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const type = (word: string) => act(async () => { tree.root.findAllByType(TextInput)[0].props.onChangeText(word); });
const shown = () => tree.root.findAllByType(Text).map((node) => [node.props.children].flat().join('')).join('\n');
const press = (testID: string) => act(async () => {
  tree.root.findAllByType(TouchableOpacity).find((node) => node.props.testID === testID)!.props.onPress();
});
const label = (testID: string) => tree.root.findAllByType(TouchableOpacity).find((node) => node.props.testID === testID)!.props.accessibilityLabel;

beforeEach(async () => {
  jest.useFakeTimers();
  mockBookings.mockReset().mockResolvedValue(empty);
  mockOrders.mockReset().mockImplementation(async (_page, _size, options) => (options.search
    ? empty : { data: [order('o-normal', 'Sửa máy giặt')], total: 1 }));
  await act(async () => { tree = create(<CustomerBookingsScreen />); });
  await settle();
});
afterEach(() => { act(() => tree.unmount()); jest.useRealTimers(); });

it('asks the server once, after the customer stops typing', async () => {
  const before = mockOrders.mock.calls.length;
  await type('d'); await settle(200);
  await type('dieu'); await settle(200);
  await type('dieu hoa '); await settle(399);
  expect(mockOrders).toHaveBeenCalledTimes(before);
  mockOrders.mockResolvedValue({ data: [order('o-found', 'Sửa điều hòa')], total: 1 });
  await settle(1);
  expect(mockOrders).toHaveBeenCalledTimes(before + 1);
  expect(mockOrders).toHaveBeenLastCalledWith(1, 20, { ...NORMAL, search: 'dieu hoa' });
  // Requests that became an order are found through the order, as on the web.
  expect(mockBookings).toHaveBeenLastCalledWith(1, 20, { ...NORMAL, search: 'dieu hoa', withoutOrder: true });
  // Typed without accents, found with them.
  expect(shown()).toContain('Sửa điều hòa');
  expect(shown()).not.toContain('Sửa máy giặt');
});

it('returns to the normal list as soon as the box is empty', async () => {
  await type('quat'); await settle(400);
  expect(shown()).toContain('Không tìm thấy kết quả cho “quat”');
  await type(''); await settle();
  expect(mockOrders).toHaveBeenLastCalledWith(1, 20, NORMAL);
  expect(mockBookings).toHaveBeenLastCalledWith(1, 20, NORMAL);
  expect(shown()).toContain('Sửa máy giặt');
});

it('leaves the full totals off the tabs and chips while searching', async () => {
  expect(label('activity-filter-open')).toBe('Đang xử lý (2)');
  await type('quat'); await settle(400);
  expect(label('activity-filter-open')).toBe('Đang xử lý');
  expect(label('activity-kind-repair')).toBe('Đơn 1 thiết bị');
  await press('activity-kind-request');
  expect(label('activity-request-filter-cancelled')).toBe('Đã hủy');
  await type(''); await settle();
  expect(label('activity-request-filter-cancelled')).toBe('Đã hủy (5)');
});

it('reads on with the word until the chosen filter has a match', async () => {
  mockOrders.mockImplementation(async (page, _size, options) => (!options.search ? empty
    : page < 3 ? { data: [order(`o-${page}`, 'Quạt đang sửa')], total: 3 }
      : { data: [order('o-3', 'Quạt đã xong', { status: 'COMPLETED' })], total: 3 }));
  await type('quat'); await settle(400);
  expect(mockOrders).toHaveBeenLastCalledWith(1, 20, { ...NORMAL, search: 'quat' });
  await press('activity-filter-history'); await settle();
  expect(mockOrders).toHaveBeenLastCalledWith(3, 20, { ...NORMAL, search: 'quat' });
  expect(shown()).toContain('Quạt đã xong');
  expect(shown()).not.toContain('Không tìm thấy');
});

it('reads the next requests with the word and says which filter is empty only when all pages are read', async () => {
  mockBookings.mockImplementation(async (page, _size, options) => (!options.search ? empty
    : { data: [request(`b-${page}`, `Yêu cầu quạt ${page}`)], total: 2 }));
  await press('activity-kind-request');
  await type('quat'); await settle(400);
  expect(shown()).toContain('Yêu cầu quạt 1');
  await press('activity-request-filter-sent'); await settle();
  expect(mockBookings).toHaveBeenLastCalledWith(2, 20, { ...NORMAL, search: 'quat', withoutOrder: true });
  expect(shown()).toContain('Không tìm thấy kết quả cho “quat”');
  expect(shown()).toContain('Tất cả');
});

it('says the search failed and tries the same word again', async () => {
  mockOrders.mockRejectedValue(new Error('offline'));
  await type('quat'); await settle(400);
  expect(shown()).toContain('Thử lại');
  expect(shown()).not.toContain('Không tìm thấy');
  expect(shown()).not.toContain('Sửa máy giặt');
  const calls = mockOrders.mock.calls.length;
  await settle(5000);
  expect(mockOrders).toHaveBeenCalledTimes(calls); // a failure never retries by itself
  mockOrders.mockResolvedValue({ data: [order('o-found', 'Sửa quạt')], total: 1 });
  const retry = tree.root.findAllByType(ScrollView).flatMap((list) => list.findAllByType(TouchableOpacity))
    .find((node) => node.findAllByType(Text).some((text) => text.props.children === 'Thử lại'))!;
  await act(async () => { retry.props.onPress(); });
  await settle();
  expect(mockOrders).toHaveBeenLastCalledWith(1, 20, { ...NORMAL, search: 'quat' });
  expect(shown()).toContain('Sửa quạt');
});
