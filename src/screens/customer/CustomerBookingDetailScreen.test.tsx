import React from 'react';
import { Alert, StyleSheet, Text, TextInput, TouchableOpacity, type ViewStyle } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

const BOOKING_ID = '11111111-1111-4111-8111-111111111111';
const ORDER_ID = '22222222-2222-4222-8222-222222222222';
const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
let mockRouteParams: Record<string, unknown> = { bookingId: BOOKING_ID };
const mockGetBooking = jest.fn();
const mockCancelBooking = jest.fn();
const mockUpdateDescription = jest.fn();
const mockReschedule = jest.fn();
const mockSheet: { props: Record<string, any> } = { props: {} };
const mockState: { booking: Record<string, unknown> | null; loading: boolean; refreshing: boolean; error: string | null } = {
  booking: null, loading: false, refreshing: false, error: 'Không thể tải chi tiết yêu cầu đặt lịch.',
};

jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: mockRouteParams }),
  useNavigation: () => ({ navigate: mockNavigate, goBack: mockGoBack }),
  // Read-only initial render: no authenticated GET, navigation or mutation.
  useFocusEffect: () => undefined,
}));
jest.mock('react-native-safe-area-context', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactModule = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return { SafeAreaView: ({ children, ...props }: { children: React.ReactNode }) =>
    ReactModule.createElement(Native.View, props, children) };
});
jest.mock('@expo/vector-icons', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactModule = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return { Ionicons: ({ name }: { name: string }) => ReactModule.createElement(Native.Text, null, name) };
});
jest.mock('../../constants/theme', () => ({
  ...jest.requireActual('../../constants/theme'),
  useAppTheme: () => ({
    isDark: false,
    colors: {
      primary: '#2563EB', primaryStrong: '#1D4ED8', primarySoft: '#EFF6FF',
      background: '#F8FAFC', surface: '#FFFFFF', text: '#0F172A',
      textSecondary: '#64748B', muted: '#94A3B8', border: '#E2E8F0',
      divider: '#F1F5F9', success: '#059669', warning: '#D97706', error: '#B91C1C',
    },
  }),
}));
jest.mock('../../components/customer/CustomerSkeleton', () => () => null);
jest.mock('../../components/RebookSheet', () => () => null);
// The sheet has its own look and picker; here only when it opens and what saving it does.
jest.mock('../../components/BookingRescheduleSheet', () => (props: Record<string, unknown>) => { mockSheet.props = props; return null; });
// V4: the booking's support card has its own tests; here only its place and scope matter.
const mockSupportCardProps: Record<string, unknown>[] = [];
jest.mock('../../features/order-flow/aftercare/ScopedSupportCasesCard', () => (props: Record<string, unknown>) => {
  mockSupportCardProps.push(props);
  return null;
});
jest.mock('../../store/auth.store', () => ({
  useAuthStore: {
    getState: () => ({ isAuthenticated: true, user: { id: 'customer-1', role: 'customer' } }),
    subscribe: () => () => undefined,
  },
}));
jest.mock('../../api/bookings.api', () => ({
  bookingsApi: {
    getBooking: (...args: unknown[]) => mockGetBooking(...args),
    cancelBooking: (...args: unknown[]) => mockCancelBooking(...args),
    updateDescription: (...args: unknown[]) => mockUpdateDescription(...args),
    reschedule: (...args: unknown[]) => mockReschedule(...args),
  },
}));
jest.mock('./customer-booking-detail', () => {
  const actual = jest.requireActual('./customer-booking-detail');
  return { ...actual, get initialBookingDetailState() { return mockState; } };
});

async function mount(): Promise<ReactTestRenderer> {
  const { default: Screen } = jest.requireActual('./CustomerBookingDetailScreen') as {
    default: React.ComponentType;
  };
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(React.createElement(Screen));
    await Promise.resolve();
  });
  return tree;
}
function touch(tree: ReactTestRenderer, label: string) {
  return tree.root.findAllByType(TouchableOpacity).find((n) => n.props.accessibilityLabel === label);
}
function textValues(tree: ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).map((n) =>
    Array.isArray(n.props.children) ? n.props.children.join('') : String(n.props.children ?? ''),
  );
}
function styleOf(node: ReactTestInstance | undefined): ViewStyle {
  return StyleSheet.flatten(node?.props.style ?? {}) as ViewStyle;
}
beforeEach(() => {
  jest.clearAllMocks();
  mockRouteParams = { bookingId: BOOKING_ID };
  Object.assign(mockState, {
    booking: null, loading: false, refreshing: false,
    error: 'Không thể tải chi tiết yêu cầu đặt lịch.',
  });
});

describe('CustomerBookingDetail REAL read-only presentation', () => {
  it('renders accessible error/retry/back while not falsely reporting booking success', async () => {
    const tree = await mount();
    try {
      expect(textValues(tree)).toContain('Chi tiết yêu cầu đặt lịch');
      expect(textValues(tree)).toContain('Không xem được yêu cầu');
      const header = tree.root.findAllByType(Text).find((x) => x.props.children === 'Chi tiết yêu cầu đặt lịch');
      expect(header?.props.accessibilityRole).toBe('header');
      const back = touch(tree, 'Quay lại');
      const retry = touch(tree, 'Thử tải lại yêu cầu đặt lịch');
      expect(back).toBeDefined();
      expect(retry).toBeDefined();
      expect(styleOf(back).minHeight ?? styleOf(back).height).toBeGreaterThanOrEqual(44);
      expect(styleOf(retry).minHeight ?? styleOf(retry).height).toBeGreaterThanOrEqual(44);
      expect(retry?.props.accessibilityState.disabled).toBe(false);
      expect(mockNavigate).not.toHaveBeenCalled();
      expect(mockGetBooking).not.toHaveBeenCalled();
    } finally { act(() => tree.unmount()); }
  });

  it('names the technician awaited from the booking, and leaves it to the order once there is one', async () => {
    const invitations = [{ id: 'i1', bookingId: BOOKING_ID, priorityOrder: 1, status: 'PENDING', invitedAt: '2030-10-21T08:00:00.000Z', expiresAt: null,
      technician: { id: 't1', fullName: 'Trần Lan', avatarUrl: null, ratingAverage: null, ratingCount: 0, trades: [] } }];
    Object.assign(mockState, { error: null, booking: { id: BOOKING_ID, status: 'MATCHING', urgency: 'NORMAL', invitations } });
    const tree = await mount();
    expect(textValues(tree).join('\n')).toContain('Đang chờ Trần Lan xác nhận');
    act(() => tree.unmount());
    Object.assign(mockState, { booking: { id: BOOKING_ID, status: 'MATCHED', urgency: 'NORMAL', invitations, serviceOrderId: ORDER_ID } });
    const linked = await mount();
    expect(textValues(linked).join('\n')).not.toContain('Trần Lan');
    act(() => linked.unmount());
  });

  it('keeps loading distinct from an empty or denied Booking', async () => {
    Object.assign(mockState, { loading: true, error: null });
    const tree = await mount();
    try {
      expect(textValues(tree)).toContain('Đang tải yêu cầu đặt lịch…');
      expect(textValues(tree)).not.toContain('Không xem được yêu cầu');
      expect(touch(tree, 'Thử tải lại yêu cầu đặt lịch')).toBeUndefined();
      expect(mockGetBooking).not.toHaveBeenCalled();
    } finally { act(() => tree.unmount()); }
  });

  it('shows a blocked retry while refresh is in progress', async () => {
    mockState.refreshing = true;
    const tree = await mount();
    try {
      const retry = touch(tree, 'Thử tải lại yêu cầu đặt lịch');
      expect(retry?.props.disabled).toBe(true);
      expect(retry?.props.accessibilityState.disabled).toBe(true);
      expect(mockGetBooking).not.toHaveBeenCalled();
    } finally { act(() => tree.unmount()); }
  });

  it('preserves authoritative submitted Booking navigation with one primary action', async () => {
    Object.assign(mockState, {
      booking: {
        id: BOOKING_ID, customerId: 'customer-1', serviceName: 'Sửa điều hòa',
        status: 'SUBMITTED', urgency: 'NORMAL',
        createdAt: '2030-10-20T08:00:00.000Z',
        addressSummary: '123 Đường Láng, Đống Đa',
        preferredAt: '2030-10-21T10:00:00.000Z',
      },
      error: null,
    });
    const tree = await mount();
    try {
      expect(textValues(tree)).toContain('Sửa điều hòa');
      const action = touch(tree, 'Chọn kỹ thuật viên');
      expect(action).toBeDefined();
      expect(styleOf(action).minHeight ?? styleOf(action).height).toBeGreaterThanOrEqual(44);
      act(() => action?.props.onPress());
      expect(mockNavigate).toHaveBeenCalledWith('CustomerMatching', { bookingId: BOOKING_ID });
      expect(mockGetBooking).not.toHaveBeenCalled();
    } finally { act(() => tree.unmount()); }
  });

  it('shows the session wording and the note for the technician like the web', async () => {
    Object.assign(mockState, {
      booking: {
        id: BOOKING_ID, customerId: 'customer-1', serviceName: 'Sửa điều hòa',
        status: 'SUBMITTED', urgency: 'NORMAL', createdAt: '2030-10-20T08:00:00.000Z',
        preferredAt: '2030-10-21T01:00:00.000Z', preferredStartAt: '2030-10-21T01:00:00.000Z',
        bookingMode: 'scheduled', slot: 'morning', customerNote: 'Gọi trước 15 phút',
      },
      error: null,
    });
    const tree = await mount();
    try {
      expect(textValues(tree).some((t) => t.startsWith('8:00 - 12:00, '))).toBe(true);
      expect(textValues(tree)).toContain('Ghi chú cho thợ: Gọi trước 15 phút');
    } finally { act(() => tree.unmount()); }
  });

  it('shows Booking progress separately from a ServiceOrder that does not exist yet', async () => {
    Object.assign(mockState, {
      booking: {
        id: BOOKING_ID, customerId: 'customer-1', serviceName: 'Sửa điều hòa',
        status: 'SUBMITTED', urgency: 'NORMAL',
        createdAt: '2030-10-20T08:00:00.000Z',
      },
      error: null,
    });
    const tree = await mount();
    try {
      const progress = tree.root.findByProps({ testID: 'booking-detail-status-timeline' });
      const labels = progress.findAllByType(Text).map((node) => String(node.props.children ?? ''));
      expect(labels).toContain('Yêu cầu đã gửi');
      expect(labels).not.toContain('Đơn sửa chữa chưa được tạo');
      expect(labels).not.toContain('Kỹ thuật viên đã nhận đơn');
      expect(mockGetBooking).not.toHaveBeenCalled();
      // V4 C1: a booking without an order still has its support entry, scoped to this booking only.
      expect(mockSupportCardProps.at(-1)).toMatchObject({ scope: { bookingId: BOOKING_ID }, testID: 'booking-support-card' });
    } finally { act(() => tree.unmount()); }
  });

  it('lets the customer cancel a request nobody took from its own page (bug 169)', async () => {
    const booking = {
      id: BOOKING_ID, customerId: 'customer-1', serviceName: 'Sửa điều hòa',
      status: 'CLOSED', urgency: 'NORMAL', createdAt: '2030-10-20T08:00:00.000Z',
    };
    Object.assign(mockState, { booking, error: null });
    mockCancelBooking.mockResolvedValue({ ...booking, status: 'CANCELLED' });
    mockGetBooking.mockResolvedValue({ ...booking, status: 'CANCELLED' });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const tree = await mount();
    try {
      const cancel = touch(tree, 'Hủy yêu cầu');
      expect(cancel).toBeDefined();
      act(() => cancel?.props.onPress());
      expect(mockCancelBooking).not.toHaveBeenCalled();
      const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => Promise<void> }[];
      await act(async () => { await buttons.find((b) => b.text === 'Hủy yêu cầu')?.onPress?.(); });
      expect(mockCancelBooking).toHaveBeenCalledWith(BOOKING_ID, 'Khách hủy yêu cầu');
      expect(alert).toHaveBeenCalledTimes(1);
    } finally { act(() => tree.unmount()); alert.mockRestore(); }
  });

  it('does not offer cancelling a request once a repair order exists', async () => {
    Object.assign(mockState, {
      booking: { id: BOOKING_ID, customerId: 'customer-1', serviceName: 'Sửa điều hòa', status: 'CLOSED', urgency: 'NORMAL', serviceOrderId: ORDER_ID },
      error: null,
    });
    const tree = await mount();
    try { expect(touch(tree, 'Hủy yêu cầu')).toBeUndefined(); } finally { act(() => tree.unmount()); }
  });

  it('keeps CLOSED Booking and linked ServiceOrder as distinct navigation targets', async () => {
    Object.assign(mockState, {
      booking: {
        id: BOOKING_ID, customerId: 'customer-1', serviceName: 'Sửa điều hòa',
        status: 'CLOSED', urgency: 'NORMAL', serviceOrderId: ORDER_ID,
        createdAt: '2030-10-20T08:00:00.000Z',
      },
      error: null,
    });
    const tree = await mount();
    try {
      const choose = touch(tree, 'Chọn lại kỹ thuật viên');
      const linked = touch(tree, 'Xem đơn sửa chữa liên quan');
      expect(choose).toBeDefined();
      expect(linked).toBeDefined();
      expect(styleOf(linked).minHeight ?? styleOf(linked).height).toBeGreaterThanOrEqual(44);
      act(() => linked?.props.onPress());
      expect(mockNavigate).toHaveBeenCalledWith('CustomerOrderDetail', { serviceOrderId: ORDER_ID });
      act(() => choose?.props.onPress());
      expect(mockNavigate).toHaveBeenCalledWith('CustomerMatching', { bookingId: BOOKING_ID });
      expect(mockGetBooking).not.toHaveBeenCalled();
    } finally { act(() => tree.unmount()); }
  });

  it('points a released request to choosing another technician and keeps the notice on the next screen', async () => {
    mockRouteParams = { bookingId: BOOKING_ID, released: true };
    Object.assign(mockState, {
      booking: {
        id: BOOKING_ID, customerId: 'customer-1', serviceName: 'Sửa điều hòa',
        status: 'CLOSED', urgency: 'NORMAL', serviceOrderId: ORDER_ID,
        createdAt: '2030-10-20T08:00:00.000Z',
      },
      error: null,
    });
    const tree = await mount();
    try {
      expect(textValues(tree)).toContain('Thợ trước không kịp tới buổi hẹn. Bạn chọn thợ khác, giá và lịch hẹn giữ nguyên.');
      act(() => touch(tree, 'Chọn lại kỹ thuật viên')?.props.onPress());
      expect(mockNavigate).toHaveBeenCalledWith('CustomerMatching', { bookingId: BOOKING_ID, released: true });
    } finally { act(() => tree.unmount()); }
  });

  it('hides the released notice once the request is no longer waiting for a new choice', async () => {
    mockRouteParams = { bookingId: BOOKING_ID, released: true };
    Object.assign(mockState, {
      booking: {
        id: BOOKING_ID, customerId: 'customer-1', serviceName: 'Sửa điều hòa',
        status: 'MATCHING', urgency: 'NORMAL', createdAt: '2030-10-20T08:00:00.000Z',
      },
      error: null,
    });
    const tree = await mount();
    try {
      expect(tree.root.findAllByProps({ testID: 'booking-released-notice' })).toHaveLength(0);
    } finally { act(() => tree.unmount()); }
  });
});

describe('CustomerBookingDetail edits before a technician accepts (FH-P09)', () => {
  const request = {
    id: BOOKING_ID, customerId: 'customer-1', serviceName: 'Sửa điều hòa', description: 'Máy không lạnh',
    status: 'MATCHING', urgency: 'NORMAL', createdAt: '2030-10-20T08:00:00.000Z', bookingMode: 'scheduled', slot: 'morning',
    preferredAt: '2030-10-21T01:00:00.000Z', preferredStartAt: '2030-10-21T01:00:00.000Z', preferredEndAt: '2030-10-21T05:00:00.000Z',
  };
  const byId = (tree: ReactTestRenderer, testID: string) => tree.root.findAll((n) => n.props.testID === testID && typeof n.props.onPress === 'function');
  const press = async (tree: ReactTestRenderer, testID: string) => { await act(async () => { await byId(tree, testID)[0].props.onPress(); }); };
  const type = (tree: ReactTestRenderer, text: string) => act(() => { tree.root.findAllByType(TextInput)[0].props.onChangeText(text); });

  it('saves a corrected description on the page and closes the sheet', async () => {
    Object.assign(mockState, { booking: request, error: null });
    mockUpdateDescription.mockResolvedValue(request);
    mockGetBooking.mockResolvedValue({ ...request, description: 'Máy chảy nước' });
    const tree = await mount();
    try {
      await press(tree, 'booking-edit-description');
      expect(byId(tree, 'description-save')[0].props.disabled).toBe(true);
      type(tree, '  Máy chảy nước ');
      await press(tree, 'description-save');
      expect(mockUpdateDescription).toHaveBeenCalledTimes(1);
      expect(mockUpdateDescription).toHaveBeenCalledWith(expect.objectContaining({ id: BOOKING_ID }), 'Máy chảy nước');
      expect(byId(tree, 'description-save')).toHaveLength(0);
      expect(mockReschedule).not.toHaveBeenCalled();
      expect(mockCancelBooking).not.toHaveBeenCalled();
    } finally { act(() => tree.unmount()); }
  });

  it('two taps send once, and a failed save keeps the text with the reason', async () => {
    Object.assign(mockState, { booking: request, error: null });
    let refuse!: (reason: unknown) => void;
    mockUpdateDescription.mockImplementation(() => new Promise((_resolve, reject) => { refuse = reject; }));
    mockGetBooking.mockResolvedValue(request);
    const tree = await mount();
    try {
      await press(tree, 'booking-edit-description');
      type(tree, 'Máy chảy nước');
      const save = byId(tree, 'description-save')[0].props.onPress as () => void;
      act(() => { save(); save(); });
      expect(mockUpdateDescription).toHaveBeenCalledTimes(1);
      await act(async () => { refuse(new Error('offline')); });
      expect(textValues(tree)).toContain('Mô tả vẫn như cũ. Bạn có thể lưu lại.');
      expect(tree.root.findAllByType(TextInput)[0].props.value).toBe('Máy chảy nước');
    } finally { act(() => tree.unmount()); }
  });

  it('moves the appointment from the page, then goes to choosing technicians', async () => {
    Object.assign(mockState, { booking: request, error: null });
    const moved = { ...request, status: 'SUBMITTED', slot: 'afternoon', preferredStartAt: '2030-10-22T06:00:00.000Z', rescheduleCount: 1 };
    mockReschedule.mockResolvedValue(moved);
    mockGetBooking.mockResolvedValue(moved);
    const tree = await mount();
    try {
      expect(mockSheet.props.visible).toBe(false);
      await press(tree, 'booking-detail-reschedule');
      expect(mockSheet.props.visible).toBe(true);
      const schedule = { mode: 'scheduled', date: '2030-10-22', slot: 'afternoon' };
      act(() => mockSheet.props.onChange(schedule));
      await act(async () => { mockSheet.props.onSave(); });
      expect(mockReschedule).toHaveBeenCalledTimes(1);
      expect(mockReschedule).toHaveBeenCalledWith(BOOKING_ID, schedule);
      expect(mockSheet.props.visible).toBe(false);
      expect(mockNavigate).toHaveBeenCalledWith('CustomerMatching', { bookingId: BOOKING_ID });
      expect(mockCancelBooking).not.toHaveBeenCalled();
    } finally { act(() => tree.unmount()); }
  });

  it('a refused move keeps the sheet open with the server reason', async () => {
    Object.assign(mockState, { booking: request, error: null });
    mockReschedule.mockRejectedValue({ response: { status: 409, data: { error: { message: 'Buổi này đã bắt đầu, chọn buổi sau' } } } });
    mockGetBooking.mockResolvedValue(request);
    const tree = await mount();
    try {
      await press(tree, 'booking-detail-reschedule');
      act(() => mockSheet.props.onChange({ mode: 'scheduled', date: '2030-10-22', slot: 'afternoon' }));
      await act(async () => { mockSheet.props.onSave(); });
      expect(mockSheet.props).toMatchObject({ visible: true, busy: false, error: 'Buổi này đã bắt đầu, chọn buổi sau' });
      expect(mockNavigate).not.toHaveBeenCalled();
    } finally { act(() => tree.unmount()); }
  });

  it.each([
    ['accepted', { status: 'MATCHED', serviceOrderId: ORDER_ID }, false, false],
    ['cancelled', { status: 'CANCELLED' }, false, false],
    ['closed', { status: 'CLOSED' }, false, false],
    ['already moved once', { rescheduleCount: 1 }, true, false],
    ['come now, already begun', { bookingMode: 'urgent', slot: null, preferredStartAt: '2020-10-21T01:00:00.000Z' }, false, true],
  ])('%s: offers only what the server accepts', async (_name, patch, edit, move) => {
    Object.assign(mockState, { booking: { ...request, ...patch }, error: null });
    const tree = await mount();
    try {
      expect(byId(tree, 'booking-edit-description').length > 0).toBe(edit);
      expect(byId(tree, 'booking-detail-reschedule').length > 0).toBe(move);
      expect(tree.root.findAllByProps({ testID: 'booking-reschedule-used' }).length > 0).toBe('rescheduleCount' in patch);
    } finally { act(() => tree.unmount()); }
  });
});
