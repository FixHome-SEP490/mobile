import type { BookingItem } from '../../api/bookings.api';
import type { BookingSchedule } from '../../utils/booking-session';
import { vnParts } from '../../utils/vn-time';
import { containsUnsafeText, extractApiErrorMessage, textLength } from '../../utils/input-validation';
import { isServerRefusal } from './customer-request-outcome';

const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** Local check of a cancel reason, like the other free-text fields: 1-2000 characters with a letter or digit. */
export function bookingCancelReasonError(reason: string): string | null {
  const trimmed = reason.trim();
  const length = textLength(trimmed);
  if (length < 1 || length > 2000) return 'Vui lòng nhập lý do hủy từ 1 đến 2000 ký tự.';
  if (!HAS_LETTER_OR_DIGIT.test(trimmed)) return 'Lý do hủy cần có chữ hoặc số, không chỉ emoji hay ký hiệu.';
  if (containsUnsafeText(trimmed)) return 'Lý do hủy không được chứa ký tự điều khiển hay ký tự vô hình.';
  return null;
}

export function canCancelBookingConservative(booking: BookingItem): boolean {
  return (
    !booking.serviceOrderId &&
    ['SUBMITTED', 'MATCHING', 'CLOSED'].includes(
      String(booking.status).toUpperCase(),
    )
  );
}

export function canRescheduleBookingConservative(
  booking: BookingItem,
): boolean {
  return (
    !booking.serviceOrderId &&
    // The server allows one reschedule per booking.
    (booking.rescheduleCount ?? 0) < 1 &&
    ['SUBMITTED', 'MATCHING'].includes(
      String(booking.status).toUpperCase(),
    )
  );
}

export type BookingMutationResult =
  | { kind: 'cancelled'; booking: BookingItem }
  | { kind: 'rescheduled'; booking: BookingItem }
  | { kind: 'linked'; booking: BookingItem }
  | { kind: 'retryable'; booking: BookingItem; refusal?: string }
  | { kind: 'uncertain'; booking: BookingItem | null; refusal?: string };

/** The server's Vietnamese reason when it clearly refused (4xx other than 408/429), else undefined. */
function refusalOf(error: unknown, fallback: string): string | undefined {
  return isServerRefusal(error) ? extractApiErrorMessage(error, fallback) : undefined;
}

export interface BookingMutationDeps {
  getCustomerId: () => string | null;
  getBooking: (id: string) => Promise<BookingItem>;
  cancelBooking: (id: string, reason: string) => Promise<BookingItem>;
  reschedule: (id: string, schedule: Extract<BookingSchedule, { mode: 'scheduled' }>) => Promise<BookingItem>;
}

function sameOwner(
  booking: BookingItem,
  customerId: string,
): boolean {
  return booking.customerId === customerId;
}

async function freshOwned(
  deps: BookingMutationDeps,
  bookingId: string,
  customerId: string,
): Promise<BookingItem | null> {
  try {
    const fresh = await deps.getBooking(bookingId);
    return sameOwner(fresh, customerId) ? fresh : null;
  } catch {
    return null;
  }
}

export async function cancelBookingConservative(
  deps: BookingMutationDeps,
  booking: BookingItem,
  reason: string,
): Promise<BookingMutationResult> {
  const customerId = deps.getCustomerId();
  const trimmed = reason.trim();
  if (
    !customerId ||
    !sameOwner(booking, customerId) ||
    bookingCancelReasonError(trimmed) !== null
  ) {
    return { kind: 'uncertain', booking: null };
  }
  if (!canCancelBookingConservative(booking)) {
    // The local copy says it can no longer be cancelled, often because a reload after a lost response
    // already shows it cancelled (27/12). Read the server instead of answering "not verified" with no request.
    const fresh = await freshOwned(deps, booking.id, customerId);
    if (!fresh) return { kind: 'uncertain', booking: null };
    if (String(fresh.status).toUpperCase() === 'CANCELLED') return { kind: 'cancelled', booking: fresh };
    if (fresh.serviceOrderId) return { kind: 'linked', booking: fresh };
    if (!canCancelBookingConservative(fresh)) return { kind: 'uncertain', booking: fresh };
  }

  let refusal: string | undefined;
  try {
    await deps.cancelBooking(booking.id, trimmed);
  } catch (error) {
    // Never blind-repost; owner GET below is authoritative. A clear refusal keeps its reason.
    refusal = refusalOf(error, 'Chưa hủy được yêu cầu. Hãy làm mới rồi thử lại.');
  }

  const fresh = await freshOwned(deps, booking.id, customerId);
  if (!fresh) return { kind: 'uncertain', booking: null, ...(refusal ? { refusal } : {}) };
  if (String(fresh.status).toUpperCase() === 'CANCELLED') {
    return { kind: 'cancelled', booking: fresh };
  }
  if (fresh.serviceOrderId) return { kind: 'linked', booking: fresh };
  if (canCancelBookingConservative(fresh)) {
    return { kind: 'retryable', booking: fresh, ...(refusal ? { refusal } : {}) };
  }
  return { kind: 'uncertain', booking: fresh, ...(refusal ? { refusal } : {}) };
}

/** The server picks the exact window, so read-back compares the chosen day and session instead. */
export function appliedSchedule(fresh: BookingItem, schedule: Extract<BookingSchedule, { mode: 'scheduled' }>): boolean {
  const p = vnParts(fresh.preferredStartAt ?? fresh.preferredAt);
  const day = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  return fresh.bookingMode === 'scheduled' && fresh.slot === schedule.slot && day === schedule.date;
}

export async function rescheduleBookingConservative(
  deps: BookingMutationDeps,
  booking: BookingItem,
  schedule: Extract<BookingSchedule, { mode: 'scheduled' }>,
): Promise<BookingMutationResult> {
  const customerId = deps.getCustomerId();
  if (!customerId || !sameOwner(booking, customerId)) {
    return { kind: 'uncertain', booking: null };
  }
  if (!canRescheduleBookingConservative(booking)) {
    // Same as cancel: a reload may already show the earlier, lost-response reschedule as applied.
    const fresh = await freshOwned(deps, booking.id, customerId);
    if (!fresh) return { kind: 'uncertain', booking: null };
    if (fresh.serviceOrderId) return { kind: 'linked', booking: fresh };
    if (appliedSchedule(fresh, schedule)) return { kind: 'rescheduled', booking: fresh };
    if (!canRescheduleBookingConservative(fresh)) return { kind: 'uncertain', booking: fresh };
  }

  let refusal: string | undefined;
  try {
    await deps.reschedule(booking.id, schedule);
  } catch (error) {
    // Unknown PATCH outcome: reconcile by GET, never blind retry. A clear refusal keeps its reason.
    refusal = refusalOf(error, 'Chưa đổi được lịch. Hãy làm mới rồi thử lại.');
  }

  const fresh = await freshOwned(deps, booking.id, customerId);
  if (!fresh) return { kind: 'uncertain', booking: null, ...(refusal ? { refusal } : {}) };
  if (fresh.serviceOrderId) return { kind: 'linked', booking: fresh };
  if (appliedSchedule(fresh, schedule)) {
    return { kind: 'rescheduled', booking: fresh };
  }
  if (canRescheduleBookingConservative(fresh)) {
    return { kind: 'retryable', booking: fresh, ...(refusal ? { refusal } : {}) };
  }
  return { kind: 'uncertain', booking: fresh, ...(refusal ? { refusal } : {}) };
}
