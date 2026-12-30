import { formatVnd } from '../../utils/format';
import type { BookingItem, BookingsPage } from '../../api/bookings.api';
import type { OrdersPage, ServiceOrderItem } from '../../api/orders.api';
import { isAwaitingReplacement, isOrderWorkStopped } from '../../api/order-work-stopped';
import { UserRole, type UserInfo } from '../../types/auth.types';
import { canChooseTechnicians } from '../../utils/booking-candidate-selection';

export function customerBookingsUserId(session: { isAuthenticated: boolean; user: UserInfo | null }): string | null {
  return session.isAuthenticated && session.user?.role === UserRole.CUSTOMER
    ? session.user.id : null;
}

interface HistorySession {
  getUserId: () => string | null;
  subscribe: (listener: () => void) => () => void;
}

export interface BookingsHistoryState {
  bookings: BookingItem[];
  orders: ServiceOrderItem[];
  total: number;
  page: number;
  ordersTotal: number;
  ordersPage: number;
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  loadingMoreOrders: boolean;
  error: string | null;
  ordersError: string | null;
}

export const initialHistoryState: BookingsHistoryState = {
  bookings: [], orders: [], total: 0, page: 0, ordersTotal: 0, ordersPage: 0,
  loading: true, refreshing: false, loadingMore: false, loadingMoreOrders: false,
  error: null, ordersError: null,
};

// Module-level (not component-level) so the last-loaded list survives a screen
// remount — e.g. switching tabs away and back — instead of flashing the
// full-page spinner again while a background refresh quietly catches up.
let cachedHistoryState: BookingsHistoryState | null = null;
let cachedHistoryOwnerId: string | null = null;

/** Snapshot to seed a fresh screen mount with, instead of `initialHistoryState`. */
export function getCachedHistoryState(): BookingsHistoryState {
  return cachedHistoryState ?? initialHistoryState;
}

export const BOOKINGS_PAGE_SIZE = 20;
/** Navigate to technician selection only for these list-known statuses without a linked order. */

const deniedMessage = 'Không có quyền xem lịch sử đặt lịch. Vui lòng kiểm tra đăng nhập.';

function accessDenied(error: unknown) {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  return status === 401 || status === 403;
}

/** Real bookingId for safe resume, or null when the row must stay read-only. Never invents IDs. */
export function bookingResumeTarget(booking: BookingItem): string | null {
  if (!booking || typeof booking.id !== 'string' || booking.id.length === 0) return null;
  // Same gate as the picker (and the web): an ended session has nothing to choose from.
  return canChooseTechnicians(booking) ? booking.id : null;
}

export type LinkedReplacementState = 'waiting' | 'support';

/**
 * Read-only classification for a merged linked Booking + authoritative Order card (202).
 * DISPLAY ONLY — never an eligibility/can-shortlist signal and never an active-assignment claim.
 * Exact crosswalk: order.bookingId must equal booking.id; order ACCEPTED/EN_ROUTE only;
 * Booking MATCHING -> 'waiting', CLOSED -> 'support'. All other booking/order states -> null.
 * The historical order technician presenter is ignored: it never marks anyone as current.
 */
export function linkedReplacementState(
  booking: BookingItem | null | undefined,
  order: ServiceOrderItem | null | undefined,
): LinkedReplacementState | null {
  if (!booking || !order || isOrderWorkStopped(order)) return null;
  if (typeof booking.id !== 'string' || booking.id.length === 0) return null;
  if (order.bookingId !== booking.id) return null;
  const bookingStatus = String(booking.status).toUpperCase();
  const orderStatus = String(order.status).toUpperCase();
  if (orderStatus !== 'ACCEPTED' && orderStatus !== 'EN_ROUTE') return null;
  if (bookingStatus === 'MATCHING') return 'waiting';
  if (bookingStatus === 'CLOSED') return 'support';
  return null;
}

export type HistoryCard =
  | { kind: 'booking'; booking: BookingItem; order: ServiceOrderItem | null }
  | { kind: 'order'; order: ServiceOrderItem };

/** A repair order is one a technician currently holds (or finished); an order that lost its technician is a booking request again. */
export function isRepairCard(card: HistoryCard): boolean {
  // Before its booking is loaded, such an order is told by having nobody on it, as the server counts do.
  if (card.kind === 'order') return !isAwaitingReplacement(card.order);
  return card.order !== null && linkedReplacementState(card.booking, card.order) === null;
}

/**
 * Merge customer-owned bookings with authoritative service orders.
 * An order links to at most one booking via order.bookingId; orders whose
 * booking is absent from loaded pages stay visible as honest standalone cards.
 */
export function mergeHistory(bookings: BookingItem[], orders: ServiceOrderItem[]): HistoryCard[] {
  const remaining = new Map(orders.map((order) => [order.id, order]));
  const cards: HistoryCard[] = bookings.map((booking) => {
    const order = orders.find((candidate) => candidate.bookingId === booking.id) ?? null;
    if (order) remaining.delete(order.id);
    return { kind: 'booking', booking, order };
  });
  for (const order of remaining.values()) cards.push({ kind: 'order', order });
  return cards;
}

export type RequestStage = 'no_tech' | 'sent' | 'cancelled';

/** The stage of a booking request, for the filter chips of the requests tab. */
export function requestStage(card: HistoryCard): RequestStage {
  // Only an order that lost its technician is a request card.
  if (card.kind === 'order' || card.order !== null) return 'no_tech';
  const status = String(card.booking.status).toUpperCase();
  return status === 'CANCELLED' ? 'cancelled' : status === 'CLOSED' ? 'no_tech' : 'sent';
}

function dedupeBookings(existing: BookingItem[], incoming: BookingItem[]): BookingItem[] {
  const seen = new Set(existing.map((booking) => booking.id));
  const merged = [...existing];
  for (const booking of incoming) {
    if (!seen.has(booking.id)) { seen.add(booking.id); merged.push(booking); }
  }
  return merged;
}

function dedupeOrders(existing: ServiceOrderItem[], incoming: ServiceOrderItem[]): ServiceOrderItem[] {
  const seen = new Set(existing.map((order) => order.id));
  const merged = [...existing];
  for (const order of incoming) {
    if (!seen.has(order.id)) { seen.add(order.id); merged.push(order); }
  }
  return merged;
}

/**
 * Merge one fetched orders page. An empty page clamps the total to what is actually
 * loaded so inconsistent metadata can never promise infinite further pages.
 */
function mergeOrdersPage(existing: ServiceOrderItem[], rows: ServiceOrderItem[], total: number, page: number): {
  orders: ServiceOrderItem[]; ordersTotal: number; ordersPage: number;
} {
  const orders = dedupeOrders(existing, rows);
  return {
    orders,
    ordersTotal: orders.length === existing.length ? orders.length : total,
    ordersPage: page,
  };
}

export type BookingsTab = 'all' | 'in_progress' | 'completed' | 'cancelled';
type Bucket = Exclude<BookingsTab, 'all'>;
export type BookingsEmptyNote = 'no-match' | 'more-pages';

export interface BookingsView {
  cards: HistoryCard[];
  filtered: HistoryCard[];
  /** Scrollable list branch: cards, banners, or reachable load-more — never a false empty claim. */
  showList: boolean;
  /** Distinct inline note when the list branch has zero matching cards and no error banner. */
  emptyNote: BookingsEmptyNote | null;
  showLoadMore: boolean;
  showLoadMoreOrders: boolean;
  hasMoreOrders: boolean;
  /** Crosswalk complete for the current account: no resume gating needed beyond row data. */
  ordersCoverageComplete: boolean;
  /** Honest X/Y coverage line, or null when no orders are known at all. */
  ordersCoverageText: string | null;
}

function orderBucket(order: ServiceOrderItem): Bucket | null {
  // Stopped on site: the server keeps EN_ROUTE / UNDER_REPAIR for history, the customer finds it under "Đã hủy" (as on the web).
  if (isOrderWorkStopped(order)) return 'cancelled';
  const s = String(order.status).toUpperCase();
  if (['ACCEPTED', 'EN_ROUTE', 'UNDER_REPAIR', 'IN_PROGRESS'].includes(s)) return 'in_progress';
  if (s === 'COMPLETED') return 'completed';
  if (s === 'CANCELLED') return 'cancelled';
  return null;
}

function bookingBucket(status: BookingItem['status']): Bucket | null {
  const s = String(status).toUpperCase();
  if (['SUBMITTED', 'MATCHING', 'MATCHED', 'PENDING', 'CONFIRMED', 'CLOSED'].includes(s)) return 'in_progress';
  if (s === 'CANCELLED') return 'cancelled';
  return null;
}

function cardBucket(card: HistoryCard): Bucket | null {
  if (card.kind === 'order') return orderBucket(card.order);
  if (card.order) return orderBucket(card.order);
  return bookingBucket(card.booking.status);
}

/**
 * Production branch decisions for the history screen. The screen renders
 * exactly this: loading is handled by the caller; otherwise `showList`
 * selects the scrollable branch (cards and/or banners and/or load-more) and
 * only a truly empty, error-free, fully-loaded state falls to the empty branch.
 * The rows of a search are the server's matches already (accents ignored), so `searchQuery` never hides one here.
 */
export function resolveBookingsView(
  state: Pick<BookingsHistoryState, 'bookings' | 'orders' | 'total' | 'loading' | 'error' | 'ordersError'
    | 'ordersTotal' | 'ordersPage' | 'loadingMoreOrders' | 'refreshing'>,
  searchQuery: string,
  activeTab: BookingsTab,
): BookingsView {
  const cards = mergeHistory(state.bookings, state.orders);
  const filtered = cards.filter((card) => activeTab === 'all' || cardBucket(card) === activeTab);
  const showLoadMore = state.bookings.length < state.total;
  const hasMoreOrders = state.orders.length < state.ordersTotal;
  const showLoadMoreOrders = hasMoreOrders;
  const ordersCoverageComplete = state.ordersPage >= 1 && !state.ordersError
    && !state.loading && !state.refreshing && !state.loadingMoreOrders && !hasMoreOrders;
  const ordersCoverageText = state.ordersTotal > 0 || state.orders.length > 0
    ? `Đang hiển thị ${state.orders.length}/${state.ordersTotal} đơn` : null;
  const hasFilter = searchQuery.trim().length > 0 || activeTab !== 'all';
  const showList = filtered.length > 0
    || !!state.error || !!state.ordersError || showLoadMore || showLoadMoreOrders || hasFilter;
  const emptyNote: BookingsEmptyNote | null = (!showList || filtered.length > 0
    || !!state.error || !!state.ordersError)
    ? null : (showLoadMore || showLoadMoreOrders ? 'more-pages' : 'no-match');
  return {
    cards, filtered, showList, emptyNote, showLoadMore,
    showLoadMoreOrders, hasMoreOrders, ordersCoverageComplete, ordersCoverageText,
  };
}

/**
 * Resume affordance with crosswalk awareness. When the orders endpoint state
 * is unknown (failed), no resume button is offered even if the row itself
 * looks resumable — the authoritative check happens on the Matching screen.
 */
export function resumeTargetFor(booking: BookingItem, ordersUnknown: boolean): string | null {
  if (ordersUnknown) return null;
  return bookingResumeTarget(booking);
}

export type HomeResumeItem =
  // visitGroupId (bug 182): a device of a multi-device visit resumes on its visit, not as a lone order.
  | { kind: 'order'; orderId: string; visitGroupId?: string; title: string; detail: string }
  | { kind: 'booking'; bookingId: string; title: string; detail: string };

const HOME_ACTIVE_ORDER_STATUSES = new Set(['ACCEPTED', 'EN_ROUTE', 'UNDER_REPAIR', 'IN_PROGRESS']);

function createdAtTime(value: unknown): number {
  const time = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? time : 0;
}

/**
 * At most one concise actionable item for the Customer Home resume card.
 * Pure display selection over already-loaded data: the most recent active
 * ServiceOrder wins; otherwise the most recent resumable unlinked Booking
 * for which `bookingResumeTarget()` returns a real ID.
 * Non-resumable Booking states (e.g. MATCHING/MATCHED) never produce a Home
 * item, so Home never routes a passive row into CustomerMatching.
 * Returns null on empty input — never invents status or assignment, and
 * callers must pass only successfully loaded data (never error fallbacks).
 */
export function homeResumeTarget(
  bookings: BookingItem[],
  orders: ServiceOrderItem[],
): HomeResumeItem | null {
  const activeOrders = (orders ?? []).filter(
    (order) => order
      && typeof order.id === 'string'
      && order.id.length > 0
      && !isOrderWorkStopped(order)
      && HOME_ACTIVE_ORDER_STATUSES.has(String(order.status).toUpperCase()),
  );
  if (activeOrders.length > 0) {
    activeOrders.sort((a, b) => createdAtTime(b.createdAt) - createdAtTime(a.createdAt));
    const order = activeOrders[0];
    const status = String(order.status).toUpperCase();
    // One check-in covers a visit while each device stays EN_ROUTE until its repair starts.
    const title = status === 'EN_ROUTE' && order.arrivalVerified
      ? 'Kỹ thuật viên đã đến'
      : status === 'EN_ROUTE'
      ? 'Kỹ thuật viên đang đến'
      : status === 'UNDER_REPAIR' && order.handoverUpdateRequestedAt && !order.completionRequestedAt
        ? 'Chờ cập nhật linh kiện'
      : status === 'UNDER_REPAIR' || status === 'IN_PROGRESS'
        ? 'Đơn đang sửa chữa'
        : 'Kỹ thuật viên đã nhận đơn';
    return {
      kind: 'order',
      orderId: order.id,
      ...(order.visitGroupId ? { visitGroupId: order.visitGroupId } : {}),
      title,
      detail: order.serviceName || 'Đơn sửa chữa của bạn',
    };
  }
  const linkedBookingIds = new Set(
    (orders ?? [])
      .map((order) => order?.bookingId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0),
  );
  const waiting = (bookings ?? []).filter(
    (booking) => booking
      && typeof booking.id === 'string'
      && booking.id.length > 0
      && !linkedBookingIds.has(booking.id)
      && bookingResumeTarget(booking) !== null,
  );
  if (waiting.length === 0) return null;
  waiting.sort((a, b) => createdAtTime(b.createdAt) - createdAtTime(a.createdAt));
  const booking = waiting[0];
  const resumeId = bookingResumeTarget(booking);
  if (resumeId === null) return null;
  return {
    kind: 'booking',
    bookingId: resumeId,
    title: 'Tiếp tục chọn kỹ thuật viên',
    detail: groupServiceNames(booking, waiting) || 'Yêu cầu đặt lịch của bạn',
  };
}

/**
 * UAT 28/12: a multi-device visit made the home card name only its newest device ("Sửa máy giặt") although the
 * customer was choosing a technician for all of them. Name every waiting device of the same visit instead.
 */
function groupServiceNames(booking: BookingItem, waiting: BookingItem[]): string {
  const group = booking.visitGroupId
    ? waiting.filter((item) => item.visitGroupId === booking.visitGroupId)
    : [booking];
  const names = [...new Set(group.map((item) => item.serviceName?.trim()).filter((name): name is string => !!name))];
  return names.join(', ');
}

/** Display total for an assigned order, or null when pricing is genuinely unknown (never a fake 0đ). */
export function orderTotalText(order: ServiceOrderItem): string | null {
  if (typeof order.grandTotal !== 'number'
    && typeof order.laborTotal !== 'number' && typeof order.partsTotal !== 'number') return null;
  const numberOrZero = (value: unknown) => (typeof value === 'number' ? value : 0);
  const value = numberOrZero(order.grandTotal)
    || numberOrZero(order.laborTotal) + numberOrZero(order.partsTotal);
  return formatVnd(value);
}

export interface BookingsHistoryOptions {
  pageSize?: number;
  getOrdersPage?: (page: number, pageSize: number, search?: string) => Promise<OrdersPage>;
}

export function createBookingsHistoryLoader(
  getBookingsPage: (page: number, pageSize: number, search?: string) => Promise<BookingsPage>,
  getOrders: () => Promise<ServiceOrderItem[]>,
  write: (state: BookingsHistoryState) => void,
  session: HistorySession,
  options: BookingsHistoryOptions = {},
) {
  const pageSize = options.pageSize ?? BOOKINGS_PAGE_SIZE;
  const getOrdersPage = options.getOrdersPage;
  let state = cachedHistoryState ?? initialHistoryState;
  let active = false;
  let ownerId: string | null = cachedHistoryOwnerId;
  let requestGeneration = 0;
  let loaded = cachedHistoryState !== null;
  let inFlight: Promise<void> | null = null;
  let unsubscribe: (() => void) | undefined;
  /** The word both lists are searched with on the server; '' is the normal list. */
  let search = '';
  const readBookings = (page: number) => (search ? getBookingsPage(page, pageSize, search) : getBookingsPage(page, pageSize));
  const readOrders = (read: NonNullable<typeof getOrdersPage>, page: number) => (search ? read(page, pageSize, search) : read(page, pageSize));
  const authorized = () => ownerId !== null && session.getUserId() === ownerId;
  const publish = (patch: Partial<BookingsHistoryState>) => {
    state = { ...state, ...patch };
    // A reopened screen starts with an empty search box, so only the normal list is kept for it.
    if (!search) {
      cachedHistoryState = state;
      cachedHistoryOwnerId = ownerId;
    }
    if (active) write(state);
  };
  function invalidate() { ++requestGeneration; inFlight = null; }
  function denyAccess() {
    invalidate();
    loaded = false;
    publish({ ...initialHistoryState, loading: false, error: deniedMessage });
    cachedHistoryState = state;
    cachedHistoryOwnerId = ownerId;
  }
  function refresh(force = false): Promise<void> {
    if (!active || !authorized()) return Promise.resolve();
    if (inFlight && !force) return inFlight;
    const generation = ++requestGeneration;
    const valid = () => active && authorized() && generation === requestGeneration;
    publish({ loading: !loaded, refreshing: loaded, loadingMore: false, loadingMoreOrders: false, error: null, ordersError: null });
    const request = (async () => {
      // Launch both endpoints together; a slow bookings page must not delay the orders fetch.
      const bookingsPending = readBookings(1).then(
        (page) => ({ ok: true as const, page }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      const ordersPending = (getOrdersPage
        ? readOrders(getOrdersPage, 1).then(
          (page) => ({ ok: true as const, rows: page.data, total: page.total }),
          (error: unknown) => ({ ok: false as const, error }),
        )
        : getOrders().then(
          (rows) => ({ ok: true as const, rows, total: rows.length }),
          (error: unknown) => ({ ok: false as const, error }),
        ));
      const bookingsOutcome = await bookingsPending;
      const ordersOutcome = await ordersPending;
      if (!valid()) return;
      if (!bookingsOutcome.ok) {
        if (accessDenied(bookingsOutcome.error)) { denyAccess(); return; }
        publish({ error: 'Không thể tải lịch sử đặt lịch. Vui lòng thử lại.' });
      } else {
        loaded = true;
        publish({
          bookings: dedupeBookings([], bookingsOutcome.page.data),
          total: bookingsOutcome.page.total,
          page: 1,
          error: null,
        });
      }
      if (!valid()) return;
      if (!ordersOutcome.ok) {
        if (accessDenied(ordersOutcome.error)) { denyAccess(); return; }
        publish({ ordersError: 'Chưa tải được danh sách đơn đã gán. Lịch Booking vẫn hiển thị; hãy thử lại.' });
      } else if (valid()) {
        const merged = mergeOrdersPage([], ordersOutcome.rows, ordersOutcome.total, 1);
        publish({ orders: merged.orders, ordersTotal: merged.ordersTotal, ordersPage: merged.ordersPage, ordersError: null });
      }
    })().finally(() => {
      if (valid()) publish({ loading: false, refreshing: false });
    });
    inFlight = request;
    void request.then(() => { if (valid()) inFlight = null; });
    return request;
  }
  function loadMore(): Promise<void> {
    if (!active || !authorized() || state.loading || state.refreshing || state.loadingMore) return Promise.resolve();
    if (state.bookings.length >= state.total) return Promise.resolve();
    const nextPage = state.page + 1;
    const generation = requestGeneration;
    const valid = () => active && authorized() && generation === requestGeneration;
    publish({ loadingMore: true });
    return (async () => {
      try {
        const result = await readBookings(nextPage);
        if (!valid()) return;
        const merged = dedupeBookings(state.bookings, result.data);
        // A page that adds nothing (empty, or only rows already held) ends the list: the screen loads
        // further pages by itself while scrolling, so inconsistent totals must not promise pages forever.
        publish({
          bookings: merged,
          total: merged.length === state.bookings.length ? merged.length : result.total,
          page: nextPage,
        });
      } catch (error) {
        if (!valid()) return;
        if (accessDenied(error)) { denyAccess(); return; }
        publish({ error: 'Không thể tải thêm lịch sử. Vui lòng thử lại.' });
      } finally {
        if (valid()) publish({ loadingMore: false });
      }
    })();
  }
  function loadMoreOrders(): Promise<void> {
    if (!active || !authorized() || !getOrdersPage) return Promise.resolve();
    if (state.loading || state.refreshing || state.loadingMoreOrders) return Promise.resolve();
    if (state.orders.length >= state.ordersTotal) return Promise.resolve();
    const nextPage = state.ordersPage + 1;
    const generation = requestGeneration;
    const valid = () => active && authorized() && generation === requestGeneration;
    publish({ loadingMoreOrders: true });
    return (async () => {
      try {
        const result = await readOrders(getOrdersPage, nextPage);
        if (!valid()) return;
        const merged = mergeOrdersPage(state.orders, result.data, result.total, nextPage);
        publish({ orders: merged.orders, ordersTotal: merged.ordersTotal, ordersPage: merged.ordersPage, ordersError: null });
      } catch (error) {
        if (!valid()) return;
        if (accessDenied(error)) { denyAccess(); return; }
        publish({ ordersError: 'Không thể tải thêm đơn đã nhận. Danh sách đã tải được giữ lại; hãy thử lại.' });
      } finally {
        if (valid()) publish({ loadingMoreOrders: false });
      }
    })();
  }
  /** Search both lists on the server, from page 1; answers still on their way for the previous word are dropped. */
  function setSearch(word: string): Promise<void> {
    const next = word.trim();
    if (next === search) return Promise.resolve();
    search = next;
    invalidate();
    // Clearing the word shows the kept list at once; another word starts empty, never with rows that do not match it.
    const kept = !search && cachedHistoryOwnerId === ownerId ? cachedHistoryState : null;
    state = kept ?? initialHistoryState;
    loaded = kept !== null && kept.page > 0;
    return refresh();
  }
  function blur() {
    active = false;
    invalidate();
    unsubscribe?.();
    unsubscribe = undefined;
  }
  return {
    refresh, blur, loadMore, loadMoreOrders, setSearch,
    focus() {
      blur();
      const nextOwner = session.getUserId();
      if (nextOwner !== ownerId) { state = initialHistoryState; loaded = false; }
      ownerId = nextOwner;
      active = true;
      unsubscribe = session.subscribe(() => {
        if (session.getUserId() === ownerId) return;
        ownerId = null;
        denyAccess();
      });
      if (!authorized()) { denyAccess(); return Promise.resolve(); }
      return refresh();
    },
  };
}
