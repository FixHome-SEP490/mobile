import {
  bookingResumeTarget,
  createBookingsHistoryLoader,
  customerBookingsUserId,
  getCachedHistoryState,
  homeResumeTarget,
  initialHistoryState,
  isRepairCard,
  linkedReplacementState,
  mergeHistory,
  requestStage,
  orderTotalText,
  resolveBookingsView,
  resumeTargetFor,
  type BookingsHistoryState,
} from './customer-bookings-history';
import { UserRole, type UserInfo } from '../../types/auth.types';
import type { BookingItem, BookingsPage } from '../../api/bookings.api';
import type { OrdersPage, ServiceOrderItem } from '../../api/orders.api';

const booking = (overrides: Partial<BookingItem> = {}): BookingItem => ({
  id: 'booking-1', customerId: 'customer-1', serviceId: 'service-1', addressId: 'address-1',
  description: 'Leaking tap', status: 'SUBMITTED', urgency: 'NORMAL',
  preferredStartAt: '2030-10-21T10:00:00Z', preferredEndAt: '2030-10-21T12:00:00Z',
  createdAt: '2030-10-20T08:00:00Z',
  ...overrides,
} as BookingItem);

const order = (overrides: Partial<ServiceOrderItem> = {}): ServiceOrderItem => ({
  id: 'order-1', code: 'SO-1', bookingId: 'booking-1', serviceName: 'Tap repair',
  status: 'ACCEPTED', customerName: 'An', customerPhone: '090', addressSummary: 'HCM',
  scheduledAt: '2030-10-21T10:00:00Z', laborTotal: 100, partsTotal: 0, grandTotal: 100,
  paymentStatus: 'UNPAID', createdAt: '2030-10-20T09:00:00Z',
  ...overrides,
} as ServiceOrderItem);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

let userSequence = 0;
function setup(pagedOrders = false) {
  let userId: string | null = `customer-${++userSequence}`;
  const listeners = new Set<() => void>();
  const session = {
    getUserId: () => userId,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    change(id: string | null) { userId = id; listeners.forEach((listener) => listener()); },
  };
  const getPage = jest.fn<Promise<BookingsPage>, [number, number, string?]>()
    .mockResolvedValue({ data: [], total: 0 });
  const getOrders = jest.fn<Promise<ServiceOrderItem[]>, []>().mockResolvedValue([]);
  const getOrdersPage = jest.fn<Promise<OrdersPage>, [number, number, string?]>()
    .mockResolvedValue({ data: [], total: 0 });
  const write = jest.fn<void, [BookingsHistoryState]>();
  const loader = pagedOrders
    ? createBookingsHistoryLoader(getPage, getOrders, write, session, { getOrdersPage })
    : createBookingsHistoryLoader(getPage, getOrders, write, session);
  const state = () => write.mock.calls[write.mock.calls.length - 1][0];
  return { getPage, getOrders, getOrdersPage, write, loader, state, session };
}

it('shows a submitted Booking with no ServiceOrder as a resume candidate', async () => {
  const h = setup();
  h.getPage.mockResolvedValue({ data: [booking()], total: 1 });
  await h.loader.focus();
  expect(h.state()).toMatchObject({ bookings: [expect.objectContaining({ id: 'booking-1' })], total: 1, page: 1 });
  const cards = mergeHistory(h.state().bookings, h.state().orders);
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({ kind: 'booking', order: null });
  expect(bookingResumeTarget(booking())).toBe('booking-1');
});

it('crosswalks an assigned Booking to its real order without duplicate cards', async () => {
  const h = setup();
  h.getPage.mockResolvedValue({ data: [booking({ status: 'MATCHED', serviceOrderId: 'order-1' })], total: 1 });
  h.getOrders.mockResolvedValue([order()]);
  await h.loader.focus();
  const cards = mergeHistory(h.state().bookings, h.state().orders);
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({ kind: 'booking', order: expect.objectContaining({ id: 'order-1' }) });
  expect(bookingResumeTarget(booking({ status: 'MATCHED', serviceOrderId: 'order-1' }))).toBeNull();
});

it('keeps a ServiceOrder whose Booking page is not loaded as an honest standalone card', async () => {
  const h = setup();
  h.getPage.mockResolvedValue({ data: [], total: 5 });
  h.getOrders.mockResolvedValue([order({ bookingId: 'booking-elsewhere' })]);
  await h.loader.focus();
  const cards = mergeHistory(h.state().bookings, h.state().orders);
  expect(cards).toHaveLength(1);
  expect(cards[0]).toMatchObject({ kind: 'order', order: expect.objectContaining({ id: 'order-1' }) });
});

it('loads more pages explicitly and dedupes repeated Booking IDs', async () => {
  const h = setup();
  h.getPage.mockResolvedValueOnce({ data: [booking()], total: 3 });
  await h.loader.focus();
  h.getPage.mockResolvedValueOnce({ data: [booking(), booking({ id: 'booking-2' })], total: 2 });
  await h.loader.loadMore();
  expect(h.getPage).toHaveBeenLastCalledWith(2, 20);
  expect(h.state().bookings.map((row) => row.id)).toEqual(['booking-1', 'booking-2']);
  expect(h.state().page).toBe(2);
  h.write.mockClear();
  await h.loader.loadMore();
  expect(h.getPage).toHaveBeenCalledTimes(2);
  expect(h.write).not.toHaveBeenCalled();
});

it('ignores duplicate load-more taps while a page is in flight', async () => {
  const h = setup();
  h.getPage.mockResolvedValue({ data: [booking()], total: 3 });
  await h.loader.focus();
  const next = deferred<BookingsPage>();
  h.getPage.mockReturnValueOnce(next.promise);
  const first = h.loader.loadMore();
  const second = h.loader.loadMore();
  expect(h.getPage).toHaveBeenCalledTimes(2);
  next.resolve({ data: [booking({ id: 'booking-2' })], total: 3 });
  await Promise.all([first, second]);
  expect(h.state().bookings.map((row) => row.id)).toEqual(['booking-1', 'booking-2']);
});

it('shows honest partial state when orders fail but bookings succeed', async () => {
  const h = setup();
  h.getPage.mockResolvedValue({ data: [booking()], total: 1 });
  h.getOrders.mockRejectedValueOnce(new Error('offline'));
  await h.loader.focus();
  expect(h.state()).toMatchObject({ bookings: [expect.objectContaining({ id: 'booking-1' })], error: null });
  expect(h.state().ordersError).toBeTruthy();
});

it('keeps previous good data on transient bookings failure instead of faking zero results', async () => {
  const h = setup();
  h.getPage.mockResolvedValueOnce({ data: [booking()], total: 1 });
  await h.loader.focus();
  h.getPage.mockRejectedValueOnce(new Error('offline'));
  await h.loader.refresh();
  expect(h.state().bookings).toHaveLength(1);
  expect(h.state().error).toBeTruthy();
});

it.each([401, 403])('clears prior-account cache when bookings history is denied with %s', async (status) => {
  const h = setup();
  h.getPage.mockResolvedValueOnce({ data: [booking()], total: 1 });
  h.getOrders.mockResolvedValueOnce([order()]);
  await h.loader.focus();
  h.getPage.mockRejectedValue({ response: { status } });
  await h.loader.refresh(true);
  expect(h.state().bookings).toEqual([]);
  expect(h.state().orders).toEqual([]);
  expect(h.state().error).toContain('quyền');
});

it.each([401, 403])('clears cache when the assigned-orders endpoint is denied with %s', async (status) => {
  const h = setup();
  h.getPage.mockResolvedValue({ data: [booking()], total: 1 });
  h.getOrders.mockResolvedValueOnce([order()]);
  await h.loader.focus();
  h.getOrders.mockRejectedValue({ response: { status } });
  await h.loader.refresh(true);
  expect(h.state().bookings).toEqual([]);
  expect(h.state().orders).toEqual([]);
});

it('ignores stale focus responses after blur and refocus', async () => {
  const h = setup();
  const oldPage = deferred<BookingsPage>();
  const oldOrders = deferred<ServiceOrderItem[]>();
  h.getPage.mockReturnValueOnce(oldPage.promise).mockResolvedValue({ data: [booking()], total: 1 });
  h.getOrders.mockReturnValueOnce(oldOrders.promise).mockResolvedValue([]);
  const first = h.loader.focus();
  h.loader.blur();
  await h.loader.focus();
  h.write.mockClear();
  oldPage.resolve({ data: [], total: 0 });
  oldOrders.resolve([order()]);
  await first;
  expect(h.write).not.toHaveBeenCalled();
});

it('account switch clears previous cache and invalidates pending responses', async () => {
  const h = setup();
  h.getPage.mockResolvedValueOnce({ data: [booking()], total: 1 });
  await h.loader.focus();
  const pending = deferred<BookingsPage>();
  h.getPage.mockReturnValueOnce(pending.promise);
  const request = h.loader.refresh(true);
  h.session.change(null);
  expect(h.state().bookings).toEqual([]);
  h.session.change('other-customer');
  h.getPage.mockResolvedValue({ data: [], total: 0 });
  await h.loader.focus();
  h.write.mockClear();
  pending.resolve({ data: [booking()], total: 1 });
  await request;
  expect(h.write).not.toHaveBeenCalled();
});

it('fetches both endpoints again when the history tab regains focus', async () => {
  const h = setup();
  await h.loader.focus();
  expect(h.getPage).toHaveBeenCalledTimes(1);
  expect(h.getOrders).toHaveBeenCalledTimes(1);
  h.loader.blur();
  await h.loader.focus();
  expect(h.getPage).toHaveBeenCalledTimes(2);
  expect(h.getOrders).toHaveBeenCalledTimes(2);
});

it.each([
  ['SUBMITTED', 'booking-1', 'booking-1'],
  ['CLOSED', 'booking-2', 'booking-2'],
  ['MATCHING', 'booking-3', null],
  ['MATCHED', 'booking-4', null],
  ['CANCELLED', 'booking-5', null],
])('resume target for status %s uses only the actual bookingId', (status, id, expected) => {
  expect(bookingResumeTarget(booking({ id, status: status as BookingItem['status'] }))).toBe(expected);
});

it('does not resume once the booked session has ended', () => {
  expect(bookingResumeTarget(booking({ status: 'CLOSED', preferredEndAt: '2020-01-01T00:00:00Z' }))).toBeNull();
});

it('never resumes when the id is missing or an order is already linked', () => {
  expect(bookingResumeTarget(booking({ id: '' }))).toBeNull();
  expect(bookingResumeTarget(booking({ status: 'SUBMITTED', serviceOrderId: 'order-1' }))).toBeNull();
});

it.each([UserRole.TECHNICIAN, UserRole.ADMIN, UserRole.SERVICE_MANAGER])(
  'production session selector rejects role %s before any history GET',
  async (role) => {
    const user = { id: 'user-1', role } as UserInfo;
    const h = setup();
    h.session.change(customerBookingsUserId({ isAuthenticated: true, user }));
    await h.loader.focus();
    await h.loader.refresh();
    await h.loader.loadMore();
    expect(h.getPage).not.toHaveBeenCalled();
    expect(h.getOrders).not.toHaveBeenCalled();
    expect(customerBookingsUserId({ isAuthenticated: false, user: { ...user, role: UserRole.CUSTOMER } })).toBeNull();
    expect(customerBookingsUserId({ isAuthenticated: true, user: { ...user, role: UserRole.CUSTOMER } })).toBe('user-1');
  },
);

describe('production history view branches (resolveBookingsView)', () => {
  const pageOf = (count: number) =>
    Array.from({ length: count }, (_, index) => booking({ id: `booking-${index}` }));

  it('keeps load-more reachable when the filter hides a partially loaded first page', () => {
    const view = resolveBookingsView(
      { ...initialHistoryState, bookings: pageOf(20), total: 50, loading: false },
      '',
      'completed',
    );
    expect(view.filtered).toHaveLength(0);
    expect(view.showList).toBe(true);
    expect(view.emptyNote).toBe('more-pages');
    expect(view.showLoadMore).toBe(true);
  });

  it('selects the truly-empty branch only with no data, no errors and no pages left', () => {
    const view = resolveBookingsView({ ...initialHistoryState, loading: false }, '', 'all');
    expect(view.cards).toHaveLength(0);
    expect(view.showList).toBe(false);
    expect(view.emptyNote).toBeNull();
    expect(view.showLoadMore).toBe(false);
  });

  it('shows a distinct no-match note when the server found nothing for the word', () => {
    const view = resolveBookingsView(
      { ...initialHistoryState, loading: false },
      'zzz-no-match',
      'all',
    );
    expect(view.showList).toBe(true);
    expect(view.emptyNote).toBe('no-match');
    expect(view.showLoadMore).toBe(false);
  });

  it('shows a distinct no-match note when a tab alone filters out a fully loaded list', () => {
    const view = resolveBookingsView(
      { ...initialHistoryState, bookings: pageOf(2), total: 2, loading: false },
      '',
      'completed',
    );
    expect(view.filtered).toHaveLength(0);
    expect(view.showList).toBe(true);
    expect(view.emptyNote).toBe('no-match');
  });

  it('never claims empty when zero bookings coincide with an orders partial failure', () => {
    const view = resolveBookingsView(
      { ...initialHistoryState, loading: false, ordersError: 'Chưa tải được danh sách đơn đã gán.' },
      '',
      'all',
    );
    expect(view.showList).toBe(true);
    expect(view.emptyNote).toBeNull();
  });

  it('keeps the retry-visible list branch on primary bookings failure without cards', () => {
    const view = resolveBookingsView(
      { ...initialHistoryState, loading: false, error: 'Không thể tải lịch sử đặt lịch.' },
      '',
      'all',
    );
    expect(view.showList).toBe(true);
    expect(view.emptyNote).toBeNull();
  });

  it('stops offering load-more on the terminal page', () => {
    const view = resolveBookingsView(
      { ...initialHistoryState, bookings: pageOf(50), total: 50, loading: false },
      '',
      'all',
    );
    expect(view.showLoadMore).toBe(false);
    expect(view.filtered).toHaveLength(50);
    expect(view.emptyNote).toBeNull();
  });
});

describe('resume guard and honest pricing (production helpers)', () => {
  it('suppresses resume while the orders crosswalk is unknown', () => {
    expect(resumeTargetFor(booking({ status: 'SUBMITTED' }), true)).toBeNull();
    expect(resumeTargetFor(booking({ status: 'SUBMITTED' }), false)).toBe('booking-1');
    expect(resumeTargetFor(booking({ status: 'MATCHING' }), false)).toBeNull();
  });

  it('formats real order totals without fabricating 0đ for unknown pricing', () => {
    expect(orderTotalText(order({ grandTotal: 250000 }))).toContain('250');
    expect(orderTotalText(order({ grandTotal: 0, laborTotal: 100000, partsTotal: 0 }))).toContain('100');
    expect(orderTotalText({} as ServiceOrderItem)).toBeNull();
  });
});

describe('independent assigned-orders pagination (P3B1b production loader)', () => {
  const pageOfBookings = (count: number, prefix = 'booking') =>
    Array.from({ length: count }, (_, index) => booking({ id: `${prefix}-${index}` }));
  const pageOfOrders = (count: number, bookingPrefix = 'elsewhere') =>
    Array.from({ length: count }, (_, index) => order({
      id: `order-${index}`, code: `SO-${index}`, bookingId: `${bookingPrefix}-${index}`,
    }));

  it('completes the crosswalk when the matching order arrives on orders page 2', async () => {
    const h = setup(true);
    const bookings = pageOfBookings(20);
    bookings[5] = booking({ id: 'booking-target', status: 'SUBMITTED' });
    h.getPage.mockResolvedValue({ data: bookings, total: 25 });
    h.getOrdersPage
      .mockResolvedValueOnce({ data: pageOfOrders(20), total: 40 })
      .mockResolvedValueOnce({
        data: [order({ id: 'order-target', code: 'SO-T', bookingId: 'booking-target' })],
        total: 40,
      });
    await h.loader.focus();
    expect(h.getOrdersPage).toHaveBeenCalledWith(1, 20);
    expect(h.state()).toMatchObject({ ordersPage: 1 });
    let cards = mergeHistory(h.state().bookings, h.state().orders);
    expect(cards.find((card) => card.kind === 'booking'
      && card.booking.id === 'booking-target')).toMatchObject({ order: null });
    await h.loader.loadMoreOrders();
    expect(h.getOrdersPage).toHaveBeenLastCalledWith(2, 20);
    expect(h.state().ordersPage).toBe(2);
    cards = mergeHistory(h.state().bookings, h.state().orders);
    expect(cards.find((card) => card.kind === 'booking'
      && card.booking.id === 'booking-target')).toMatchObject({
        order: expect.objectContaining({ id: 'order-target' }),
      });
  });

  it('dedupes repeated order ids across pages and ignores duplicate taps', async () => {
    const h = setup(true);
    h.getOrdersPage.mockResolvedValue({ data: pageOfOrders(20), total: 40 });
    await h.loader.focus();
    const next = deferred<OrdersPage>();
    h.getOrdersPage.mockReturnValueOnce(next.promise);
    const first = h.loader.loadMoreOrders();
    const second = h.loader.loadMoreOrders();
    expect(h.getOrdersPage).toHaveBeenCalledTimes(2);
    next.resolve({ data: [...pageOfOrders(20), order({ id: 'order-new', bookingId: 'booking-new' })], total: 40 });
    await Promise.all([first, second]);
    const ids = h.state().orders.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('order-new');
  });

  it('stops on the terminal orders page', async () => {
    const h = setup(true);
    h.getOrdersPage.mockResolvedValue({ data: pageOfOrders(20), total: 20 });
    await h.loader.focus();
    h.write.mockClear();
    await h.loader.loadMoreOrders();
    expect(h.getOrdersPage).toHaveBeenCalledTimes(1);
    expect(h.write).not.toHaveBeenCalled();
  });

  it('clamps inconsistent metadata when a page returns zero rows', async () => {
    const h = setup(true);
    h.getOrdersPage.mockResolvedValue({ data: [], total: 50 });
    await h.loader.focus();
    expect(h.state().orders).toEqual([]);
    const view = resolveBookingsView(h.state(), '', 'all');
    expect(view.showLoadMoreOrders).toBe(false);
    expect(view.ordersCoverageText).toBeNull();
    h.write.mockClear();
    await h.loader.loadMoreOrders();
    expect(h.getOrdersPage).toHaveBeenCalledTimes(1);
    expect(h.write).not.toHaveBeenCalled();
  });

  it('keeps page-1 orders on transient page-2 failure with honest retry', async () => {
    const h = setup(true);
    h.getOrdersPage.mockResolvedValue({ data: pageOfOrders(20), total: 40 });
    await h.loader.focus();
    h.getOrdersPage.mockRejectedValueOnce(new Error('offline'));
    await h.loader.loadMoreOrders();
    expect(h.state().orders).toHaveLength(20);
    expect(h.state().ordersError).toBeTruthy();
    expect(h.state().ordersPage).toBe(1);
    h.getOrdersPage.mockResolvedValue({
      data: Array.from({ length: 5 }, (_, index) => order({
        id: `order-p2-${index}`, code: `SO-P2-${index}`, bookingId: `booking-p2-${index}`,
      })),
      total: 40,
    });
    await h.loader.loadMoreOrders();
    expect(h.state().orders).toHaveLength(25);
    expect(h.state().ordersError).toBeNull();
  });

  it.each([401, 403])('purges private rows on orders page-2 denial %s', async (status) => {
    const h = setup(true);
    h.getPage.mockResolvedValue({ data: pageOfBookings(2), total: 2 });
    h.getOrdersPage.mockResolvedValue({ data: pageOfOrders(20), total: 40 });
    await h.loader.focus();
    h.getOrdersPage.mockRejectedValue({ response: { status } });
    await h.loader.loadMoreOrders();
    expect(h.state().bookings).toEqual([]);
    expect(h.state().orders).toEqual([]);
    expect(h.state().error).toContain('quyền');
  });

  it('discards a stale loadMoreOrders response after blur and refocus', async () => {
    const h = setup(true);
    h.getOrdersPage.mockResolvedValue({ data: pageOfOrders(20), total: 40 });
    await h.loader.focus();
    const pending = deferred<OrdersPage>();
    h.getOrdersPage.mockReturnValueOnce(pending.promise);
    const request = h.loader.loadMoreOrders();
    h.loader.blur();
    await h.loader.focus();
    h.write.mockClear();
    pending.resolve({ data: pageOfOrders(20, 'stale'), total: 40 });
    await request;
    expect(h.write).not.toHaveBeenCalled();
  });

  it('account switch clears paged orders and invalidates the pending page', async () => {
    const h = setup(true);
    h.getOrdersPage.mockResolvedValue({ data: pageOfOrders(20), total: 40 });
    await h.loader.focus();
    const pending = deferred<OrdersPage>();
    h.getOrdersPage.mockReturnValueOnce(pending.promise);
    const request = h.loader.loadMoreOrders();
    h.session.change(null);
    expect(h.state().orders).toEqual([]);
    h.session.change('other-customer');
    h.getOrdersPage.mockResolvedValue({ data: [], total: 0 });
    await h.loader.focus();
    h.write.mockClear();
    pending.resolve({ data: pageOfOrders(20, 'stale'), total: 40 });
    await request;
    expect(h.write).not.toHaveBeenCalled();
  });
});

describe('orders coverage view-model (resolveBookingsView)', () => {
  const pageOfBookings = (count: number) =>
    Array.from({ length: count }, (_, index) => booking({ id: `booking-${index}` }));

  it('keeps order load-more reachable when filtered cards are empty and Booking pages are exhausted', () => {
    const view = resolveBookingsView(
      {
        ...initialHistoryState, loading: false, bookings: pageOfBookings(20), total: 20,
        orders: [], ordersTotal: 40, ordersPage: 1, loadingMoreOrders: false,
      },
      '',
      'cancelled',
    );
    expect(view.filtered).toHaveLength(0);
    expect(view.showList).toBe(true);
    expect(view.emptyNote).toBe('more-pages');
    expect(view.showLoadMore).toBe(false);
    expect(view.showLoadMoreOrders).toBe(true);
    expect(view.ordersCoverageText).toBe('Đang hiển thị 0/40 đơn');
  });

  it('reports complete coverage only with all order pages loaded and no pending or failed state', () => {
    const view = resolveBookingsView(
      {
        ...initialHistoryState, loading: false, bookings: pageOfBookings(2), total: 2,
        orders: [order()], ordersTotal: 1, ordersPage: 1, loadingMoreOrders: false,
      },
      '',
      'all',
    );
    expect(view.hasMoreOrders).toBe(false);
    expect(view.ordersCoverageComplete).toBe(true);
    expect(view.ordersCoverageText).toBe('Đang hiển thị 1/1 đơn');
    expect(resumeTargetFor(booking({ status: 'SUBMITTED' }), !view.ordersCoverageComplete))
      .toBe('booking-1');
  });

  it.each([
    ['more order pages remain', { ordersTotal: 40, ordersPage: 1, loadingMoreOrders: false as boolean, ordersError: null as string | null, loading: false, refreshing: false }],
    ['orders failed', { ordersTotal: 20, ordersPage: 1, loadingMoreOrders: false, ordersError: 'Lỗi.', loading: false, refreshing: false }],
    ['orders page in flight', { ordersTotal: 20, ordersPage: 1, loadingMoreOrders: true, ordersError: null, loading: false, refreshing: false }],
    ['refresh in flight', { ordersTotal: 1, ordersPage: 1, loadingMoreOrders: false, ordersError: null, loading: false, refreshing: true }],
    ['orders never loaded', { ordersTotal: 0, ordersPage: 0, loadingMoreOrders: false, ordersError: null, loading: false, refreshing: false }],
  ])('withholds early resume while %s', (_label, ordersStream) => {
    const view = resolveBookingsView(
      {
        ...initialHistoryState, bookings: pageOfBookings(1), total: 1,
        orders: ordersStream.ordersPage >= 1 && !ordersStream.ordersError ? [order()] : [],
        ...ordersStream,
      },
      '',
      'all',
    );
    expect(view.ordersCoverageComplete).toBe(false);
    expect(resumeTargetFor(booking({ status: 'SUBMITTED' }), !view.ordersCoverageComplete)).toBeNull();
  });
});

describe('linked replacement read-only classification (202)', () => {
  it.each([['ACCEPTED'], ['EN_ROUTE']])(
    'classifies linked MATCHING + order %s as waiting',
    (orderStatus) => {
      const linkedBooking = booking({ id: 'booking-202-wait', status: 'MATCHING', serviceOrderId: undefined });
      const linkedOrder = order({
        id: 'order-202-wait', code: 'SO-202-W', bookingId: 'booking-202-wait',
        status: orderStatus as ServiceOrderItem['status'],
      });
      expect(linkedReplacementState(linkedBooking, linkedOrder)).toBe('waiting');
    },
  );

  it.each([['ACCEPTED'], ['EN_ROUTE']])(
    'classifies linked CLOSED + order %s as support',
    (orderStatus) => {
      const linkedBooking = booking({ id: 'booking-202-support', status: 'CLOSED', serviceOrderId: undefined });
      const linkedOrder = order({
        id: 'order-202-support', code: 'SO-202-S', bookingId: 'booking-202-support',
        status: orderStatus as ServiceOrderItem['status'],
      });
      expect(linkedReplacementState(linkedBooking, linkedOrder)).toBe('support');
    },
  );

  it.each([['MATCHED'], ['CANCELLED'], ['SUBMITTED']])(
    'returns null for linked booking status %s even with a live order',
    (bookingStatus) => {
      const linkedBooking = booking({ id: 'booking-202-other', status: bookingStatus as BookingItem['status'] });
      const linkedOrder = order({ id: 'order-202-other', bookingId: 'booking-202-other', status: 'ACCEPTED' });
      expect(linkedReplacementState(linkedBooking, linkedOrder)).toBeNull();
    },
  );

  it.each([['UNDER_REPAIR'], ['COMPLETED'], ['CANCELLED']])(
    'returns null for linked MATCHING/CLOSED when order status is %s',
    (orderStatus) => {
      const waitingBooking = booking({ id: 'booking-202-terminal', status: 'MATCHING' });
      const supportBooking = booking({ id: 'booking-202-terminal', status: 'CLOSED' });
      const terminalOrder = order({
        id: 'order-202-terminal', bookingId: 'booking-202-terminal',
        status: orderStatus as ServiceOrderItem['status'],
      });
      expect(linkedReplacementState(waitingBooking, terminalOrder)).toBeNull();
      expect(linkedReplacementState(supportBooking, terminalOrder)).toBeNull();
    },
  );

  it('returns null for wrong or absent linked order bookingId', () => {
    const linkedBooking = booking({ id: 'booking-202-exact', status: 'MATCHING' });
    expect(linkedReplacementState(linkedBooking, null)).toBeNull();
    expect(linkedReplacementState(
      linkedBooking,
      order({ id: 'order-202-wrong', bookingId: 'booking-202-elsewhere', status: 'ACCEPTED' }),
    )).toBeNull();
  });

  it('matches by authoritative order.bookingId even when list booking.serviceOrderId is undefined', () => {
    const listBooking = booking({ id: 'booking-202-crosswalk', status: 'MATCHING', serviceOrderId: undefined });
    const actualOrder = order({ id: 'order-202-crosswalk', bookingId: 'booking-202-crosswalk', status: 'EN_ROUTE' });
    const cards = mergeHistory([listBooking], [actualOrder]);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ kind: 'booking', order: expect.objectContaining({ id: 'order-202-crosswalk' }) });
    expect(linkedReplacementState(listBooking, actualOrder)).toBe('waiting');
  });

  it('never infers an active assignment from order history technician presenter', () => {
    const listBooking = booking({ id: 'booking-202-historical', status: 'CLOSED', serviceOrderId: undefined });
    const historicalOrder = order({
      id: 'order-202-historical', bookingId: 'booking-202-historical', status: 'ACCEPTED',
      technician: { id: 'tech-202', fullName: 'Old KTV', phoneNumber: '090', averageRating: 5 },
    });
    expect(linkedReplacementState(listBooking, historicalOrder)).toBe('support');
    expect(linkedReplacementState(listBooking, historicalOrder)).not.toBe('waiting');
  });
});

describe('homeResumeTarget', () => {
  it('returns null when nothing is active', () => {
    expect(homeResumeTarget([], [])).toBeNull();
    expect(homeResumeTarget(
      [booking({ status: 'CANCELLED' })],
      [order({ status: 'COMPLETED', bookingId: 'booking-1' })],
    )).toBeNull();
  });

  it('prefers the most recent active order over waiting bookings', () => {
    const resume = homeResumeTarget(
      [booking({ id: 'booking-wait', status: 'SUBMITTED', serviceOrderId: undefined })],
      [
        order({ id: 'order-old', bookingId: 'booking-old', status: 'ACCEPTED', createdAt: '2030-10-20T09:00:00Z' }),
        order({ id: 'order-new', bookingId: 'booking-new', status: 'EN_ROUTE', serviceName: 'AC fix', createdAt: '2030-10-21T09:00:00Z' }),
      ],
    );
    expect(resume).toEqual({
      kind: 'order', orderId: 'order-new', title: 'Kỹ thuật viên đang đến', detail: 'AC fix',
    });
  });

  it('UAT 28/12: a waiting multi-device visit names every device on the home card, not only the newest', () => {
    const resume = homeResumeTarget([
      booking({ id: 'b-1', visitGroupId: 'g-1', serviceName: 'Sửa máy giặt', createdAt: '2030-10-20T08:00:00Z' }),
      booking({ id: 'b-2', visitGroupId: 'g-1', serviceName: 'Vệ sinh máy lạnh', createdAt: '2030-10-20T08:00:01Z' }),
      booking({ id: 'b-3', visitGroupId: 'g-1', serviceName: 'Sửa máy giặt', createdAt: '2030-10-20T08:00:02Z' }),
      booking({ id: 'b-x', visitGroupId: 'g-old', serviceName: 'Sửa tủ lạnh', createdAt: '2030-10-19T08:00:00Z' }),
    ], []);
    expect(resume).toEqual({
      kind: 'booking', bookingId: 'b-3', title: 'Tiếp tục chọn kỹ thuật viên', detail: 'Sửa máy giặt, Vệ sinh máy lạnh',
    });
    expect(homeResumeTarget([booking({ serviceName: 'Sửa bếp từ' })], [])).toMatchObject({ detail: 'Sửa bếp từ' });
  });

  it('resumes a visit device on its visit and says the technician arrived (bug 182)', () => {
    const resume = homeResumeTarget([], [
      order({ id: 'order-2', bookingId: 'booking-2', status: 'EN_ROUTE', arrivalVerified: true, visitGroupId: 'group-1', serviceName: 'AC fix' }),
    ]);
    expect(resume).toEqual({
      kind: 'order', orderId: 'order-2', visitGroupId: 'group-1', title: 'Kỹ thuật viên đã đến', detail: 'AC fix',
    });
  });

  it('routes a resumable unlinked booking to technician selection', () => {
    const resume = homeResumeTarget(
      [booking({ id: 'booking-resume', status: 'SUBMITTED', serviceName: 'Tap repair', serviceOrderId: undefined })],
      [],
    );
    expect(resume).toEqual({
      kind: 'booking', bookingId: 'booking-resume', title: 'Tiếp tục chọn kỹ thuật viên', detail: 'Tap repair',
    });
  });

  it.each([['MATCHING'], ['MATCHED']])(
    'returns null for non-resumable unlinked booking status %s with no active order',
    (status) => {
      expect(homeResumeTarget(
        [booking({ id: 'booking-wait', status: status as BookingItem['status'], serviceName: 'Tap repair', serviceOrderId: undefined })],
        [],
      )).toBeNull();
    },
  );

  it('ignores bookings already linked to a loaded order', () => {
    expect(homeResumeTarget(
      [booking({ id: 'booking-1', status: 'SUBMITTED', serviceOrderId: undefined })],
      [order({ id: 'order-1', bookingId: 'booking-1', status: 'COMPLETED' })],
    )).toBeNull();
  });
});

describe('status filters like the web: all, in progress, completed, cancelled', () => {
  const state = (): BookingsHistoryState => ({
    ...initialHistoryState, loading: false, page: 1, ordersPage: 1,
    bookings: [
      booking({ id: 'b-open', status: 'MATCHING' }),
      booking({ id: 'b-cancelled', status: 'CANCELLED' }),
    ],
    orders: [
      order({ id: 'o-active', bookingId: 'x1', status: 'UNDER_REPAIR' }),
      order({ id: 'o-done', bookingId: 'x2', status: 'COMPLETED' }),
      order({ id: 'o-cancelled', bookingId: 'x3', status: 'CANCELLED' }),
    ],
    total: 2, ordersTotal: 3,
  });
  const ids = (tab: 'all' | 'in_progress' | 'completed' | 'cancelled') =>
    resolveBookingsView(state(), '', tab).filtered.map((card) => (card.kind === 'order' ? card.order.id : card.booking.id)).sort();

  it('puts each card in exactly one status filter, cancelled ones apart from completed', () => {
    expect(ids('in_progress')).toEqual(['b-open', 'o-active']);
    expect(ids('completed')).toEqual(['o-done']);
    expect(ids('cancelled')).toEqual(['b-cancelled', 'o-cancelled']);
    expect(ids('all')).toHaveLength(5);
  });
});

describe('isRepairCard: a repair order is one a technician holds', () => {
  const linked = (bookingStatus: BookingItem['status'], orderStatus: ServiceOrderItem['status']) => ({
    kind: 'booking' as const,
    booking: booking({ id: 'b-split', status: bookingStatus }),
    order: order({ id: 'o-split', bookingId: 'b-split', status: orderStatus }),
  });
  it.each([
    ['MATCHED', 'ACCEPTED', true], ['MATCHED', 'UNDER_REPAIR', true], ['MATCHED', 'COMPLETED', true],
    ['MATCHING', 'ACCEPTED', false], ['CLOSED', 'EN_ROUTE', false],
  ] as const)('booking %s + order %s -> repair %s', (b, o, expected) => {
    expect(isRepairCard(linked(b, o))).toBe(expected);
  });
  it('keeps standalone orders as repairs and unlinked bookings as requests', () => {
    expect(isRepairCard({ kind: 'order', order: order({ id: 'o-solo', technician: { id: 't1', fullName: 'Trần Lan', phoneNumber: '', averageRating: null } }) })).toBe(true);
    expect(isRepairCard({ kind: 'booking', booking: booking({ id: 'b-solo' }), order: null })).toBe(false);
  });
});

describe('requestStage: stage chips of the requests tab', () => {
  const req = (status: BookingItem['status'], linkedOrder: ServiceOrderItem | null = null) =>
    ({ kind: 'booking' as const, booking: booking({ id: 'b-stage', status }), order: linkedOrder });
  it.each([
    ['SUBMITTED', 'sent'], ['MATCHING', 'sent'], ['MATCHED', 'sent'], ['PENDING', 'sent'], ['CONFIRMED', 'sent'],
    ['CLOSED', 'no_tech'], ['CANCELLED', 'cancelled'],
  ] as const)('booking %s -> %s', (status, stage) => {
    expect(requestStage(req(status))).toBe(stage);
  });
  it('an order that lost its technician is still without a technician', () => {
    expect(requestStage(req('MATCHING', order({ id: 'o-stage', bookingId: 'b-stage', status: 'ACCEPTED' })))).toBe('no_tech');
  });
});

// FH-P08: the server keeps EN_ROUTE / UNDER_REPAIR on an order whose technician stopped the work on site.
describe('orders grouped by what happened, not by the raw status (FH-P08)', () => {
  const tech = { id: 't1', fullName: 'Trần Lan', phoneNumber: '', averageRating: null };
  const rows = [
    order({ id: 'active', bookingId: 'b-active', status: 'UNDER_REPAIR', technician: tech }),
    order({ id: 'stopped-repair', bookingId: 'b-1', status: 'UNDER_REPAIR', workStopped: true, technician: undefined }),
    order({ id: 'stopped-route', bookingId: 'b-2', status: 'EN_ROUTE', operationalDisposition: 'STOPPED', technician: undefined }),
    order({ id: 'cancelled', bookingId: 'b-3', status: 'CANCELLED' }),
    order({ id: 'done', bookingId: 'b-4', status: 'COMPLETED', technician: tech }),
    order({ id: 'replaced', bookingId: 'b-5', status: 'EN_ROUTE', technician: undefined }),
  ];
  const bookings = [
    booking({ id: 'b-1', status: 'MATCHED', serviceOrderId: 'stopped-repair' }),
    booking({ id: 'b-2', status: 'MATCHED', serviceOrderId: 'stopped-route' }),
    booking({ id: 'b-5', status: 'MATCHING', serviceOrderId: 'replaced' }),
  ];
  const state = (loaded: BookingItem[]) => ({ ...initialHistoryState, loading: false, bookings: loaded, orders: rows, total: loaded.length, ordersTotal: rows.length, ordersPage: 1 });
  const repairIds = (loaded: BookingItem[], tab: 'all' | 'in_progress' | 'completed' | 'cancelled') =>
    resolveBookingsView(state(loaded), '', tab).filtered.filter(isRepairCard).map((card) => card.order!.id).sort();
  const requestCards = (loaded: BookingItem[]) => resolveBookingsView(state(loaded), '', 'all').filtered.filter((card) => !isRepairCard(card));

  it.each([['with their bookings loaded', bookings], ['before their bookings are loaded', []]])('puts each order under one filter only, %s', (_name, loaded) => {
    expect(repairIds(loaded, 'in_progress')).toEqual(['active']);
    expect(repairIds(loaded, 'cancelled')).toEqual(['cancelled', 'stopped-repair', 'stopped-route']);
    expect(repairIds(loaded, 'completed')).toEqual(['done']);
    expect(repairIds(loaded, 'all')).toHaveLength(5);
    // The order that lost its technician is a request again, counted once, under "no technician".
    expect(requestCards(loaded).map((card) => [card.order!.id, requestStage(card)])).toEqual([['replaced', 'no_tech']]);
  });

  it('a stopped order is never a replacement search, whatever its booking says', () => {
    expect(linkedReplacementState(booking({ id: 'b-2', status: 'CLOSED' }), rows[2])).toBeNull();
    expect(linkedReplacementState(booking({ id: 'b-5', status: 'CLOSED' }), rows[5])).toBe('support');
  });

  it('Home does not offer to resume a stopped order', () => {
    expect(homeResumeTarget([], [rows[1], rows[2]])).toBeNull();
    expect(homeResumeTarget([], rows.slice(0, 3))).toMatchObject({ orderId: 'active' });
  });
});

describe('search on the server', () => {
  const ids = (state: BookingsHistoryState) => [state.bookings.map((row) => row.id), state.orders.map((row) => row.id)];
  async function loadedList() {
    const h = setup(true);
    h.getPage.mockResolvedValue({ data: [booking({ id: 'b-normal' })], total: 1 });
    h.getOrdersPage.mockResolvedValue({ data: [order({ id: 'o-normal', bookingId: 'x' })], total: 1 });
    await h.loader.focus();
    return h;
  }

  it('asks both lists for the word from page 1 and never shows the old rows meanwhile', async () => {
    const h = await loadedList();
    const orders = deferred<OrdersPage>();
    h.getPage.mockResolvedValue({ data: [], total: 0 });
    h.getOrdersPage.mockReturnValue(orders.promise);
    const done = h.loader.setSearch('  dieu hoa ');
    expect(h.getPage).toHaveBeenLastCalledWith(1, 20, 'dieu hoa');
    expect(h.getOrdersPage).toHaveBeenLastCalledWith(1, 20, 'dieu hoa');
    expect(h.state()).toMatchObject({ bookings: [], orders: [], loading: true });
    orders.resolve({ data: [order({ id: 'o-found', bookingId: 'y' })], total: 1 });
    await done;
    expect(ids(h.state())).toEqual([[], ['o-found']]);
    expect(h.state().loading).toBe(false);
  });

  it('drops the late answer of an older word', async () => {
    const h = await loadedList();
    const old = deferred<OrdersPage>();
    h.getPage.mockResolvedValue({ data: [], total: 0 });
    h.getOrdersPage.mockReturnValueOnce(old.promise);
    const first = h.loader.setSearch('tu');
    h.getOrdersPage.mockResolvedValueOnce({ data: [order({ id: 'o-new', bookingId: 'y' })], total: 1 });
    await h.loader.setSearch('tu lanh');
    old.resolve({ data: [order({ id: 'o-old', bookingId: 'z' })], total: 9 });
    await first;
    expect(ids(h.state())).toEqual([[], ['o-new']]);
    expect(h.state()).toMatchObject({ ordersTotal: 1, loading: false });
  });

  it('drops a next page of the normal list that arrives after the search began', async () => {
    const h = setup(true);
    h.getOrdersPage.mockResolvedValueOnce({ data: [order({ id: 'o1', bookingId: 'x' })], total: 2 });
    await h.loader.focus();
    const page2 = deferred<OrdersPage>();
    h.getOrdersPage.mockReturnValueOnce(page2.promise);
    const more = h.loader.loadMoreOrders();
    h.getOrdersPage.mockResolvedValueOnce({ data: [], total: 0 });
    await h.loader.setSearch('quạt');
    page2.resolve({ data: [order({ id: 'o2', bookingId: 'y' })], total: 2 });
    await more;
    expect(ids(h.state())).toEqual([[], []]);
    expect(h.state().loadingMoreOrders).toBe(false);
  });

  it('loads further pages and refreshes with the same word', async () => {
    const h = await loadedList();
    h.getPage.mockResolvedValue({ data: [booking({ id: 'b1' })], total: 2 });
    h.getOrdersPage.mockResolvedValue({ data: [order({ id: 'o1', bookingId: 'x' })], total: 2 });
    await h.loader.setSearch('quạt');
    await h.loader.loadMore();
    expect(h.getPage).toHaveBeenLastCalledWith(2, 20, 'quạt');
    await h.loader.loadMoreOrders();
    expect(h.getOrdersPage).toHaveBeenLastCalledWith(2, 20, 'quạt');
    await h.loader.refresh(true);
    expect(h.getOrdersPage).toHaveBeenLastCalledWith(1, 20, 'quạt');
    h.loader.blur();
    await h.loader.focus();
    expect(h.getPage).toHaveBeenLastCalledWith(1, 20, 'quạt');
  });

  it('goes back to the normal list at once when the word is cleared, then reads it again', async () => {
    const h = await loadedList();
    h.getPage.mockResolvedValue({ data: [], total: 0 });
    h.getOrdersPage.mockResolvedValue({ data: [], total: 0 });
    await h.loader.setSearch('quạt');
    const fresh = deferred<OrdersPage>();
    h.getOrdersPage.mockReturnValueOnce(fresh.promise);
    h.getPage.mockResolvedValueOnce({ data: [booking({ id: 'b-normal' })], total: 1 });
    const done = h.loader.setSearch('');
    expect(ids(h.state())).toEqual([['b-normal'], ['o-normal']]);
    expect(h.state()).toMatchObject({ loading: false, refreshing: true });
    expect(h.getOrdersPage).toHaveBeenLastCalledWith(1, 20);
    fresh.resolve({ data: [order({ id: 'o-fresh', bookingId: 'x' })], total: 1 });
    await done;
    expect(ids(h.state())).toEqual([['b-normal'], ['o-fresh']]);
  });

  it('reports a failure without the old rows, and trying again keeps the word', async () => {
    const h = await loadedList();
    h.getPage.mockRejectedValueOnce(new Error('offline'));
    h.getOrdersPage.mockRejectedValueOnce(new Error('offline'));
    await h.loader.setSearch('quạt');
    expect(ids(h.state())).toEqual([[], []]);
    expect(h.state()).toMatchObject({ loading: false, error: expect.any(String), ordersError: expect.any(String) });
    h.getPage.mockResolvedValue({ data: [], total: 0 });
    h.getOrdersPage.mockResolvedValue({ data: [order({ id: 'o-found', bookingId: 'x' })], total: 1 });
    await h.loader.refresh();
    expect(h.getOrdersPage).toHaveBeenLastCalledWith(1, 20, 'quạt');
    expect(h.state()).toMatchObject({ error: null, ordersError: null });
    expect(ids(h.state())).toEqual([[], ['o-found']]);
  });

  it('keeps search results out of the list a reopened screen starts with', async () => {
    const h = await loadedList();
    h.getPage.mockResolvedValue({ data: [], total: 0 });
    h.getOrdersPage.mockResolvedValue({ data: [order({ id: 'o-found', bookingId: 'x' })], total: 1 });
    await h.loader.setSearch('quạt');
    expect(ids(getCachedHistoryState())).toEqual([['b-normal'], ['o-normal']]);
  });

  it('forgets the kept list when access is lost during a search', async () => {
    const h = await loadedList();
    await h.loader.setSearch('quạt');
    h.session.change(null);
    expect(ids(getCachedHistoryState())).toEqual([[], []]);
    expect(ids(h.state())).toEqual([[], []]);
  });

  it('asks nothing when the word did not change', async () => {
    const h = await loadedList();
    await h.loader.setSearch('quạt');
    const calls = h.getPage.mock.calls.length;
    await h.loader.setSearch(' quạt ');
    expect(h.getPage).toHaveBeenCalledTimes(calls);
  });

  it('shows every row the server matched, accents or not', () => {
    const view = resolveBookingsView(
      { ...initialHistoryState, orders: [order({ serviceName: 'Sửa điều hòa' })], ordersTotal: 1, loading: false }, 'dieu hoa', 'all');
    expect(view.filtered).toHaveLength(1);
  });
});
