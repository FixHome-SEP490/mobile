// src/screens/customer/customer-rebook-attempt.ts
//
// "Đặt lại thợ" (POST /bookings/:id/rebook) has no idempotency key on the server: every call that lands creates a
// new booking. Night 27/12: a timeout or a dropped connection used to say "thử lại sau" and a second tap booked the
// same job twice. An unanswered rebook is now remembered (for 30 minutes, dropped at sign-out) and settled by
// reading the customer's newest bookings back before anything can be sent again.
import type { BookingItem, BookingSlot } from '../../api/bookings.api';
import { onSessionEnd } from '../../services/session-cleanup';
import { appliedSchedule } from './customer-booking-manage';

/** An unanswered rebook older than this is forgotten; the read-back no longer proves anything about it. */
export const REBOOK_MARKER_TTL_MS = 30 * 60 * 1000;
/** Just after a timeout the server may still be writing: an empty read-back proves nothing before this. */
export const REBOOK_SETTLE_MS = 45 * 1000;
/** `createdAt` comes from the server clock and `dispatchedAt` from the phone's: this much drift is tolerated. */
const CLOCK_SKEW_MS = 10 * 60 * 1000;

export const REBOOK_UNKNOWN = 'Chưa xác nhận được kết quả đặt lại. Bấm “Kiểm tra lại” để xem yêu cầu đã được tạo chưa, hệ thống không tạo trùng.';
export const REBOOK_NOT_CREATED = 'Yêu cầu đặt lại chưa được tạo. Bạn có thể bấm Đặt lại để gửi lại.';

export interface RebookMarker {
  ownerId: string;
  sourceBookingId: string;
  date: string;
  slot: BookingSlot;
  dispatchedAt: number;
}

const markers = new Map<string, RebookMarker>();
const keyOf = (ownerId: string, sourceBookingId: string) => `${ownerId}:${sourceBookingId}`;

onSessionEnd(() => { markers.clear(); });

export function rememberRebook(marker: RebookMarker): void {
  markers.set(keyOf(marker.ownerId, marker.sourceBookingId), marker);
}

export function forgetRebook(ownerId: string, sourceBookingId: string): void {
  markers.delete(keyOf(ownerId, sourceBookingId));
}

/** The unanswered rebook of this source booking by this person, if one is still within its 30 minutes. */
export function pendingRebook(ownerId: string | null | undefined, sourceBookingId: string, now = Date.now()): RebookMarker | null {
  if (!ownerId) return null;
  const marker = markers.get(keyOf(ownerId, sourceBookingId));
  if (!marker) return null;
  if (now - marker.dispatchedAt > REBOOK_MARKER_TTL_MS) {
    markers.delete(keyOf(ownerId, sourceBookingId));
    return null;
  }
  return marker;
}

/** The newest booking that this rebook would have made: same person, the chosen day and session, made after it was sent. */
export function findRebookedBooking(rows: readonly BookingItem[], marker: RebookMarker): BookingItem | null {
  const since = marker.dispatchedAt - CLOCK_SKEW_MS;
  const matches = rows.filter((row) => {
    if (row.id === marker.sourceBookingId || (row.customerId && row.customerId !== marker.ownerId)) return false;
    const created = new Date(row.createdAt).getTime();
    if (!Number.isFinite(created) || created < since) return false;
    return appliedSchedule(row, { mode: 'scheduled', date: marker.date, slot: marker.slot });
  });
  matches.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return matches[0] ?? null;
}

export type RebookSettle = { kind: 'found'; booking: BookingItem } | { kind: 'absent' } | { kind: 'unknown' };

/**
 * Reads the newest bookings back. Found: the rebook landed. Nothing found once the settle delay has passed: it never
 * landed and may be sent again. Nothing yet, or the read failed: still unknown, nothing may be sent.
 */
export async function settleRebook(
  listRecent: () => Promise<BookingItem[]>,
  marker: RebookMarker,
  now: () => number = Date.now,
): Promise<RebookSettle> {
  let rows: BookingItem[];
  try {
    rows = await listRecent();
  } catch {
    return { kind: 'unknown' };
  }
  const found = findRebookedBooking(rows, marker);
  if (found) {
    forgetRebook(marker.ownerId, marker.sourceBookingId);
    return { kind: 'found', booking: found };
  }
  if (now() - marker.dispatchedAt >= REBOOK_SETTLE_MS) {
    forgetRebook(marker.ownerId, marker.sourceBookingId);
    return { kind: 'absent' };
  }
  return { kind: 'unknown' };
}
