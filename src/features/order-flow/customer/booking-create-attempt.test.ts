import { BOOKING_CREATE_MARKER_TTL_MS, BOOKING_CREATE_SETTLE_MS, createBookingAttemptController, settleUnconfirmedBookingCreate } from './booking-create-attempt';
import { createEntryAttemptJournal } from '../runtime/entry-attempt-journal';
const dto = { serviceId: 's', addressId: 'a', description: 'PRIVATE', preferredStartAt: '', preferredEndAt: '', urgency: 'NORMAL' as const };
function fixture() {
  let raw: string | null = null, current = true, posts = 0;
  const storage = { getItem: async () => raw, setItem: async (_: string, value: string) => { raw = value; } };
  const journal = createEntryAttemptJournal(storage);
  const api = { createBooking: async () => { posts++; return { id: 'known', customerId: 'owner' }; }, getBooking: async () => ({ id: 'known', customerId: 'owner' }) };
  const deps = { journal, api, isCurrent: () => current, newIntentId: () => 'intent' };
  return { deps, api, storage, posts: () => posts, switch: () => { current = false; } };
}
it('2xx is confirmed by exact owned ID GET; duplicate same-intent cannot create again', async () => {
  const f = fixture(), c = createBookingAttemptController(f.deps);
  expect(await c.create('owner', dto, null)).toMatchObject({ phase: 'resolved', bookingId: 'known' });
  await c.create('owner', dto, null); expect(f.posts()).toBe(1);
});
it('unknown survives fresh controller/process and matching history cannot release it', async () => {
  const f = fixture(); f.api.createBooking = async () => { throw Error('timeout'); };
  const c = createBookingAttemptController(f.deps); expect((await c.create('owner', dto, ['old'])).phase).toBe('unknown');
  const next = createBookingAttemptController({ ...f.deps, journal: createEntryAttemptJournal(f.storage), newIntentId: () => 'another' });
  expect((await next.verify('owner')).phase).toBe('unknown'); await next.create('owner', dto, []); expect(f.posts()).toBe(0);
});
it('known ID is saved before failing GET and restart can reconcile it', async () => {
  const f = fixture(); f.api.getBooking = async () => { throw Error('offline'); };
  const c = createBookingAttemptController(f.deps); expect((await c.create('owner', dto, [])).phase).toBe('unknown');
  f.api.getBooking = async () => ({ id: 'known', customerId: 'owner' });
  expect(await createBookingAttemptController({ ...f.deps, journal: createEntryAttemptJournal(f.storage) }).verify('owner')).toMatchObject({ phase: 'resolved', bookingId: 'known' });
});
it('auth changes while durable marker is being saved prevent POST', async () => {
  const f = fixture(), save = f.storage.setItem;
  f.storage.setItem = async (key, value) => { await save(key, value); f.switch(); };
  expect(await createBookingAttemptController(f.deps).create('owner', dto, [])).toMatchObject({ phase: 'denied', provenUnsent: true });
  expect(f.posts()).toBe(0); expect(f.deps.journal.blocked('owner', 'booking-create')).toBe(false);
});
it('failed storage or a preexisting intent never returns proven-unsent cleanup authority', async () => {
  const failed = fixture(); failed.storage.setItem = async () => { throw Error('storage offline'); };
  const result = await createBookingAttemptController(failed.deps).create('owner', dto, []);
  expect(result).not.toHaveProperty('provenUnsent'); expect(failed.deps.journal.blocked('owner', 'booking-create')).toBe(true);
  const blocked = fixture(); await blocked.deps.journal.restore();
  await blocked.deps.journal.begin({ kind: 'booking-create', ownerUserId: 'owner', intentId: 'prior', createdAt: 1, baselineIds: null });
  expect(await createBookingAttemptController(blocked.deps).create('owner', dto, [])).toEqual({ phase: 'unknown' });
  expect(blocked.posts()).toBe(0);
});
it('wrong GET owner cannot resolve creation', async () => {
  const f = fixture(); f.api.getBooking = async () => ({ id: 'known', customerId: 'other' });
  expect((await createBookingAttemptController(f.deps).create('owner', dto, [])).phase).toBe('unknown');
});
it('a 409 pending-visit-limit refusal is proven unsent: no uncertain state, no durable block, server message kept', async () => {
  const f = fixture();
  f.api.createBooking = async () => { throw { response: { status: 409, data: { error: { code: 'PENDING_VISIT_LIMIT_REACHED', message: 'Bạn đang có hai lượt chờ.' } } } }; };
  const result = await createBookingAttemptController(f.deps).create('owner', dto, []);
  expect(result).toMatchObject({ phase: 'denied', provenUnsent: true, limitReached: 'Bạn đang có hai lượt chờ.' });
  expect(f.deps.journal.blocked('owner', 'booking-create')).toBe(false);
});
it('FINAL F05: a 422 paused-area refusal is proven unsent, the server message kept, new bookings not blocked', async () => {
  const f = fixture();
  f.api.createBooking = async () => { throw { response: { status: 422, data: { error: { code: 'SERVICE_AREA_PAUSED', message: 'Khu vực của địa chỉ này đang tạm dừng nhận đơn sửa chữa mới. Vui lòng chọn địa chỉ khác.' } } } }; };
  const result = await createBookingAttemptController(f.deps).create('owner', dto, []);
  expect(result).toMatchObject({ phase: 'denied', provenUnsent: true, areaPaused: 'Khu vực của địa chỉ này đang tạm dừng nhận đơn sửa chữa mới. Vui lòng chọn địa chỉ khác.' });
  expect(f.deps.journal.blocked('owner', 'booking-create')).toBe(false);
});
// PO 27/12 network rule: any clear 4xx (except 408/429) was refused before anything was saved.
it('K2: any other 4xx refusal is proven unsent, releases the marker and keeps the server reason', async () => {
  for (const [status, code, message] of [[409, 'SOMETHING_ELSE', 'Khung giờ này đã qua.'], [403, 'PHONE_NOT_VERIFIED', 'Vui lòng xác minh số điện thoại trước khi đặt lịch.'], [422, 'BOOKING_SUSPENDED', 'Tài khoản đang tạm ngưng đặt lịch.']] as const) {
    const f = fixture();
    f.api.createBooking = async () => { throw { response: { status, data: { error: { code, message } } } }; };
    expect(await createBookingAttemptController(f.deps).create('owner', dto, [])).toEqual({ phase: 'denied', provenUnsent: true, refused: message });
    expect(f.deps.journal.blocked('owner', 'booking-create')).toBe(false);
  }
});
it('K2: 408, 429 and 5xx stay unknown', async () => {
  for (const status of [408, 429, 500, 503]) {
    const f = fixture();
    f.api.createBooking = async () => { throw { response: { status } }; };
    expect((await createBookingAttemptController(f.deps).create('owner', dto, [])).phase).toBe('unknown');
    expect(f.deps.journal.blocked('owner', 'booking-create')).toBe(true);
  }
});
it('K2: read-back settles an unanswered create: nothing new releases, one new booking is adopted, too early stays unknown', async () => {
  const base = 1_000_000;
  const absent = fixture(); absent.api.createBooking = async () => { throw Error('timeout'); };
  const realNow = Date.now; Date.now = () => base;
  try {
    expect((await createBookingAttemptController(absent.deps).create('owner', dto, ['old'])).phase).toBe('unknown');
  } finally { Date.now = realNow; }
  const rows = [{ id: 'old', customerId: 'owner' }];
  expect((await settleUnconfirmedBookingCreate(absent.deps, 'owner', rows, base + 1000)).phase).toBe('unknown');
  expect(await settleUnconfirmedBookingCreate(absent.deps, 'owner', rows, base + BOOKING_CREATE_SETTLE_MS)).toEqual({ phase: 'idle', provenUnsent: true });
  expect(absent.deps.journal.blocked('owner', 'booking-create')).toBe(false);

  const landed = fixture(); landed.api.createBooking = async () => { throw Error('timeout'); };
  await createBookingAttemptController(landed.deps).create('owner', dto, ['old']);
  expect(await settleUnconfirmedBookingCreate(landed.deps, 'owner', [...rows, { id: 'fresh', customerId: 'owner' }, { id: 'x', customerId: 'other' }]))
    .toEqual({ phase: 'resolved', bookingId: 'fresh' });
  expect(landed.deps.journal.blocked('owner', 'booking-create')).toBe(false);

  const noBaseline = fixture(); noBaseline.api.createBooking = async () => { throw Error('timeout'); };
  await createBookingAttemptController(noBaseline.deps).create('owner', dto, null);
  expect((await settleUnconfirmedBookingCreate(noBaseline.deps, 'owner', rows)).phase).toBe('unknown');
  expect((await settleUnconfirmedBookingCreate(noBaseline.deps, 'owner', rows, Date.now() + BOOKING_CREATE_MARKER_TTL_MS + 1)).provenUnsent).toBe(true);
});
it('a refusal of a stale draft is proven unsent: marker closed, new bookings not blocked, message kept', async () => {
  const f = fixture();
  f.api.createBooking = async () => { throw Object.assign(new Error('x'), { draftConflict: 'Bản nháp đã thay đổi ở nơi khác.' }); };
  const result = await createBookingAttemptController(f.deps).create('owner', dto, []);
  expect(result).toMatchObject({ phase: 'denied', provenUnsent: true, draftConflict: 'Bản nháp đã thay đổi ở nơi khác.' });
  expect(f.deps.journal.blocked('owner', 'booking-create')).toBe(false);
});
it.each([
  [422, 'INSPECTION_FEE_CONSENT_REQUIRED'],
  [409, 'INSPECTION_FEE_POLICY_CHANGED'],
])('a %i %s refusal is proven unsent: the fee is asked again, nothing blocked', async (status, code) => {
  const f = fixture();
  f.api.createBooking = async () => { throw { response: { status, data: { error: { code, message: 'x', details: { policy: { enabled: true, amountVnd: 70000, policyVersion: 'IF1-70000' } } } } } }; };
  const result = await createBookingAttemptController(f.deps).create('owner', dto, []);
  expect(result).toMatchObject({ phase: 'denied', provenUnsent: true, inspectionFeeChanged: true });
  expect(f.deps.journal.blocked('owner', 'booking-create')).toBe(false);
});
