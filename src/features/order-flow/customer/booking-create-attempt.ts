import type { BookingItem, CreateBookingDto } from '../../../api/bookings.api';
import type { EntryAttemptJournal } from '../runtime/entry-attempt-journal';
import { isPendingVisitLimitError, isServiceAreaPausedError, pendingVisitLimitMessage, serviceAreaPausedMessage } from '../../../screens/customer/customer-booking-create';
import { inspectionFeePolicyFromError, isInspectionFeeConsentError, type InspectionFeePolicy } from '../../../api/inspection-fee.api';
import { guaranteeRefusal, type GuaranteeRefusal } from '../../../api/booking-guarantee.api';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { isServerRefusal } from '../../../screens/customer/customer-request-outcome';

/** An unanswered create older than this whose read-back shows nothing is treated as never sent. */
export const BOOKING_CREATE_MARKER_TTL_MS = 30 * 60 * 1000;
/** The server may still be writing just after a timeout; an empty read-back proves nothing before this. */
export const BOOKING_CREATE_SETTLE_MS = 45 * 1000;
export const BOOKING_REFUSED_FALLBACK = 'Chưa tạo được yêu cầu. Kiểm tra lại thông tin rồi thử lại.';
export interface BookingAttemptResult { phase: 'idle' | 'submitting' | 'verifying' | 'unknown' | 'denied' | 'resolved'; bookingId?: string; provenUnsent?: true; limitReached?: string; areaPaused?: string; draftConflict?: string; inspectionFeeChanged?: true;
  /** The policy the server sent with the fee refusal, when it sent one. */
  inspectionFeePolicy?: InspectionFeePolicy | null;
  /** The optional guarantee was refused; nothing was saved. */
  guaranteeRefused?: GuaranteeRefusal;
  /** The server refused for another reason (4xx); nothing was saved. Vietnamese reason to show. */
  refused?: string }
export function createBookingAttemptController(deps: {
  journal: EntryAttemptJournal;
  api: { createBooking: (dto: CreateBookingDto) => Promise<Pick<BookingItem, 'id' | 'customerId'>>; getBooking: (id: string) => Promise<Pick<BookingItem, 'id' | 'customerId'>> };
  isCurrent: (owner: string) => boolean;
  newIntentId: () => string;
}) {
  async function verify(owner: string): Promise<BookingAttemptResult> {
    try {
      await deps.journal.restore(); if (!deps.isCurrent(owner)) return { phase: 'denied' };
      const marker = deps.journal.list(owner).find(r => r.kind === 'booking-create' && !r.resolved);
      if (!marker) return { phase: 'idle' };
      if (!marker.confirmedId) return { phase: 'unknown' };
      const row = await deps.api.getBooking(marker.confirmedId);
      if (!deps.isCurrent(owner) || row.id !== marker.confirmedId || row.customerId !== owner) return { phase: 'unknown' };
      await deps.journal.resolve(owner, marker.intentId);
      return deps.isCurrent(owner) ? { phase: 'resolved', bookingId: row.id } : { phase: 'denied' };
    } catch { return { phase: 'unknown' }; }
  }
  return { verify,
    async create(owner: string, dto: CreateBookingDto, baselineIds: string[] | null): Promise<BookingAttemptResult> {
      let dispatched = false;
      const intentId = deps.newIntentId();
      try {
        await deps.journal.restore();
        if (!deps.isCurrent(owner)) {
          const absent = !deps.journal.blocked(owner, 'booking-create') && !deps.journal.list(owner).some(marker => marker.intentId === intentId);
          return { phase: 'denied', ...(absent ? { provenUnsent: true as const } : {}) };
        }
        if (!await deps.journal.begin({ ownerUserId: owner, intentId, kind: 'booking-create', baselineIds, createdAt: Date.now() })) return { phase: 'unknown' };
        if (!deps.isCurrent(owner)) { await deps.journal.resolve(owner, intentId); return { phase: 'denied', provenUnsent: true }; }
        dispatched = true;
        const row = await deps.api.createBooking(dto);
        // Record real correlation for its original owner even when UI identity changed.
        await deps.journal.recordId(owner, intentId, row.id);
        return await verify(owner);
      } catch (error) {
        // The quota refusal happens before anything is saved: close the marker so new bookings are not blocked.
        if (dispatched && isPendingVisitLimitError(error)) {
          try { await deps.journal.resolve(owner, intentId); return { phase: 'denied', provenUnsent: true, limitReached: pendingVisitLimitMessage(error) }; } catch { /* keep unknown */ }
        }
        // FINAL F05: a paused service area is refused inside the create transaction, nothing saved.
        if (dispatched && isServiceAreaPausedError(error)) {
          try { await deps.journal.resolve(owner, intentId); return { phase: 'denied', provenUnsent: true, areaPaused: serviceAreaPausedMessage(error) }; } catch { /* keep unknown */ }
        }
        // The inspection fee was not agreed or changed: refused inside the create transaction, nothing saved.
        if (dispatched && isInspectionFeeConsentError(error)) {
          try { await deps.journal.resolve(owner, intentId); return { phase: 'denied', provenUnsent: true, inspectionFeeChanged: true, inspectionFeePolicy: inspectionFeePolicyFromError(error) }; } catch { /* keep unknown */ }
        }
        // The optional guarantee could not be held: the booking and the hold are one transaction, nothing saved.
        const refusal = guaranteeRefusal(error);
        if (dispatched && refusal) {
          try { await deps.journal.resolve(owner, intentId); return { phase: 'denied', provenUnsent: true, guaranteeRefused: refusal }; } catch { /* keep unknown */ }
        }
        // Sent through a draft and refused for a stale, expired or used draft: nothing was written, so the marker is closed.
        const draftConflict = (error as { draftConflict?: unknown } | null)?.draftConflict;
        if (dispatched && typeof draftConflict === 'string') {
          try { await deps.journal.resolve(owner, intentId); return { phase: 'denied', provenUnsent: true, draftConflict }; } catch { /* keep unknown */ }
        }
        // Any other clear refusal (phone not verified, booking suspended, slot in the past...): nothing was saved.
        if (dispatched && isServerRefusal(error)) {
          try { await deps.journal.resolve(owner, intentId); return { phase: 'denied', provenUnsent: true, refused: extractApiErrorMessage(error, BOOKING_REFUSED_FALLBACK) }; } catch { /* keep unknown */ }
        }
        return { phase: dispatched ? 'unknown' : 'denied' };
      }
    },
  };
}

/**
 * Read-back for a create that got no answer and no booking id: compares the customer's bookings
 * now with the ids seen before sending. No new booking (after the settle delay) proves the request
 * did not land and releases the lock; exactly one new booking is adopted; otherwise still unknown.
 */
export async function settleUnconfirmedBookingCreate(
  deps: { journal: EntryAttemptJournal; isCurrent: (owner: string) => boolean },
  owner: string,
  currentRows: readonly Pick<BookingItem, 'id' | 'customerId'>[],
  now = Date.now(),
): Promise<BookingAttemptResult> {
  await deps.journal.restore();
  if (!deps.isCurrent(owner)) return { phase: 'denied' };
  const marker = deps.journal.list(owner).find(r => r.kind === 'booking-create' && !r.resolved);
  if (!marker || marker.kind !== 'booking-create') return { phase: 'idle', provenUnsent: true };
  if (marker.confirmedId) return { phase: 'unknown' };
  const age = now - marker.createdAt;
  const fresh = marker.baselineIds
    ? currentRows.filter(row => row.customerId === owner && !marker.baselineIds!.includes(row.id))
    : [];
  if (fresh.length === 1) {
    await deps.journal.recordId(owner, marker.intentId, fresh[0].id);
    await deps.journal.resolve(owner, marker.intentId);
    return deps.isCurrent(owner) ? { phase: 'resolved', bookingId: fresh[0].id } : { phase: 'denied' };
  }
  const provenAbsent = marker.baselineIds ? fresh.length === 0 && age >= BOOKING_CREATE_SETTLE_MS : age >= BOOKING_CREATE_MARKER_TTL_MS;
  if (provenAbsent) {
    await deps.journal.resolve(owner, marker.intentId);
    return { phase: 'idle', provenUnsent: true };
  }
  return { phase: 'unknown' };
}
