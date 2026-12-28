import type { BookingItem } from '../../api/bookings.api';
import {
  REBOOK_MARKER_TTL_MS,
  REBOOK_SETTLE_MS,
  findRebookedBooking,
  forgetRebook,
  pendingRebook,
  rememberRebook,
  settleRebook,
  type RebookMarker,
} from './customer-rebook-attempt';
import { runSessionEndTasks } from '../../services/session-cleanup';

jest.mock('../../store/auth.store', () => ({ useAuthStore: {} }));

const T0 = Date.parse('2030-10-01T03:00:00.000Z');
const marker: RebookMarker = { ownerId: 'u1', sourceBookingId: 'old', date: '2030-10-21', slot: 'morning', dispatchedAt: T0 };
const row = (patch: Partial<BookingItem>): BookingItem => ({
  id: 'nb', customerId: 'u1', serviceId: 's', addressId: 'a', description: '', preferredAt: '', urgency: 'NORMAL', status: 'SUBMITTED',
  bookingMode: 'scheduled', slot: 'morning', preferredStartAt: '2030-10-21T01:00:00.000Z', createdAt: new Date(T0 + 2000).toISOString(),
  ...patch,
});

afterEach(() => forgetRebook('u1', 'old'));

describe('findRebookedBooking', () => {
  it('finds the booking made for the chosen day and session after the send', () => {
    expect(findRebookedBooking([row({})], marker)?.id).toBe('nb');
  });
  it('ignores the source booking, an older booking, another session or day and another person', () => {
    expect(findRebookedBooking([
      row({ id: 'old' }),
      row({ id: 'early', createdAt: new Date(T0 - 60 * 60 * 1000).toISOString() }),
      row({ id: 'pm', slot: 'afternoon' }),
      row({ id: 'day', preferredStartAt: '2030-10-22T01:00:00.000Z' }),
      row({ id: 'other', customerId: 'u2' }),
      row({ id: 'urgent', bookingMode: 'urgent' }),
    ], marker)).toBeNull();
  });
  it('takes the newest when two match', () => {
    const found = findRebookedBooking([row({ id: 'a' }), row({ id: 'b', createdAt: new Date(T0 + 9000).toISOString() })], marker);
    expect(found?.id).toBe('b');
  });
});

describe('pendingRebook', () => {
  it('is kept for 30 minutes, then forgotten', () => {
    rememberRebook(marker);
    expect(pendingRebook('u1', 'old', T0 + 1000)).toEqual(marker);
    expect(pendingRebook('u2', 'old', T0 + 1000)).toBeNull();
    expect(pendingRebook('u1', 'old', T0 + REBOOK_MARKER_TTL_MS + 1)).toBeNull();
    expect(pendingRebook('u1', 'old', T0 + 1000)).toBeNull();
  });
  it('is dropped when the session ends', async () => {
    rememberRebook(marker);
    await runSessionEndTasks();
    expect(pendingRebook('u1', 'old', T0 + 1000)).toBeNull();
  });
});

describe('settleRebook', () => {
  it('found: resolved and forgotten', async () => {
    rememberRebook(marker);
    const out = await settleRebook(async () => [row({})], marker, () => T0 + 5000);
    expect(out).toEqual({ kind: 'found', booking: expect.objectContaining({ id: 'nb' }) });
    expect(pendingRebook('u1', 'old', T0 + 5000)).toBeNull();
  });
  it('nothing yet before the settle delay: still unknown', async () => {
    rememberRebook(marker);
    expect(await settleRebook(async () => [], marker, () => T0 + 5000)).toEqual({ kind: 'unknown' });
    expect(pendingRebook('u1', 'old', T0 + 5000)).toEqual(marker);
  });
  it('nothing after the settle delay: never landed, released', async () => {
    rememberRebook(marker);
    expect(await settleRebook(async () => [], marker, () => T0 + REBOOK_SETTLE_MS)).toEqual({ kind: 'absent' });
    expect(pendingRebook('u1', 'old', T0 + REBOOK_SETTLE_MS)).toBeNull();
  });
  it('the read failing: unknown, the marker stays', async () => {
    rememberRebook(marker);
    expect(await settleRebook(async () => { throw new Error('offline'); }, marker, () => T0 + REBOOK_SETTLE_MS * 2)).toEqual({ kind: 'unknown' });
    expect(pendingRebook('u1', 'old', T0 + 1000)).toEqual(marker);
  });
});
