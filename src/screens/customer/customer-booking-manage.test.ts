import type { BookingItem } from '../../api/bookings.api';
import {
  bookingCancelReasonError,
  canCancelBookingConservative,
  canEditBookingDescription,
  canRescheduleBookingConservative,
  cancelBookingConservative,
  rescheduleBookingConservative,
  saveBookingDescription,
  type BookingMutationDeps,
} from './customer-booking-manage';

const booking = (overrides: Partial<BookingItem> = {}): BookingItem => ({
  id: 'booking-1',
  customerId: 'customer-a',
  serviceId: 'service-1',
  addressId: 'address-1',
  description: 'fix',
  preferredAt: '2030-10-21T10:00:00Z',
  preferredStartAt: '2030-10-21T10:00:00Z',
  preferredEndAt: '2030-10-21T12:00:00Z',
  urgency: 'NORMAL',
  status: 'SUBMITTED',
  createdAt: '2030-10-20T00:00:00Z',
  ...overrides,
});

function deps(fresh: BookingItem): BookingMutationDeps {
  return {
    getCustomerId: () => 'customer-a',
    getBooking: jest.fn().mockResolvedValue(fresh),
    cancelBooking: jest.fn().mockResolvedValue(fresh),
    reschedule: jest.fn().mockResolvedValue(fresh),
  };
}

it('mirrors conservative Web visibility', () => {
  expect(canCancelBookingConservative(booking({ status: 'SUBMITTED' }))).toBe(true);
  expect(canCancelBookingConservative(booking({ status: 'MATCHING' }))).toBe(true);
  expect(canCancelBookingConservative(booking({ status: 'CLOSED' }))).toBe(true);
  expect(canCancelBookingConservative(booking({ status: 'MATCHED' }))).toBe(false);
  expect(canCancelBookingConservative(booking({ serviceOrderId: 'so-1' }))).toBe(false);

  expect(canRescheduleBookingConservative(booking({ status: 'SUBMITTED' }))).toBe(true);
  expect(canRescheduleBookingConservative(booking({ status: 'MATCHING' }))).toBe(true);
  expect(canRescheduleBookingConservative(booking({ status: 'CLOSED' }))).toBe(false);
  expect(canRescheduleBookingConservative(booking({ serviceOrderId: 'so-1' }))).toBe(false);
});

it('cancel performs one POST then owner GET reconciliation', async () => {
  const fresh = booking({ status: 'CANCELLED' });
  const d = deps(fresh);
  const result = await cancelBookingConservative(d, booking(), 'Không còn nhu cầu');
  expect(d.cancelBooking).toHaveBeenCalledTimes(1);
  expect(d.getBooking).toHaveBeenCalledTimes(1);
  expect(result.kind).toBe('cancelled');
});

it('cancel race to ServiceOrder never retries Booking cancel', async () => {
  const fresh = booking({ status: 'MATCHED', serviceOrderId: 'order-1' });
  const d = deps(fresh);
  (d.cancelBooking as jest.Mock).mockRejectedValue(new Error('race'));
  const result = await cancelBookingConservative(d, booking(), 'Không còn nhu cầu');
  expect(d.cancelBooking).toHaveBeenCalledTimes(1);
  expect(result.kind).toBe('linked');
});

it('reschedule only succeeds after the GET read-back shows the chosen session', async () => {
  // 2030-10-22 09:00 in Vietnam is 02:00 UTC.
  const fresh = booking({ preferredStartAt: '2030-10-22T01:00:00Z', preferredEndAt: '2030-10-22T05:00:00Z', bookingMode: 'scheduled', slot: 'morning' });
  const d = deps(fresh);
  const schedule = { mode: 'scheduled', date: '2030-10-22', slot: 'morning' } as const;
  const result = await rescheduleBookingConservative(d, booking(), schedule);
  expect(d.reschedule).toHaveBeenCalledWith('booking-1', schedule);
  expect(d.getBooking).toHaveBeenCalledTimes(1);
  expect(result.kind).toBe('rescheduled');
});

it('ambiguous reschedule with unchanged fresh state becomes explicit retryable, not auto-repost', async () => {
  const d = deps(booking());
  (d.reschedule as jest.Mock).mockRejectedValue(new Error('offline'));
  const result = await rescheduleBookingConservative(
    d,
    booking(),
    { mode: 'scheduled', date: '2030-10-22', slot: 'morning' },
  );
  expect(d.reschedule).toHaveBeenCalledTimes(1);
  expect(result.kind).toBe('retryable');
});

it('a "tới ngay" booking can be moved to a fixed session', async () => {
  const fresh = booking({ preferredStartAt: '2030-10-22T06:00:00Z', bookingMode: 'scheduled', slot: 'afternoon' });
  const result = await rescheduleBookingConservative(
    deps(fresh), booking({ bookingMode: 'urgent' }), { mode: 'scheduled', date: '2030-10-22', slot: 'afternoon' },
  );
  expect(result.kind).toBe('rescheduled');
});

describe('K6/K7 reschedule once, reasons and refusals', () => {
  it('K6: hides reschedule after the one allowed reschedule', () => {
    expect(canRescheduleBookingConservative(booking({ rescheduleCount: 0 }))).toBe(true);
    expect(canRescheduleBookingConservative(booking({ rescheduleCount: 1 }))).toBe(false);
  });

  it('K6: a refused reschedule keeps the server reason', async () => {
    const d = deps(booking());
    (d.reschedule as jest.Mock).mockRejectedValueOnce({ response: { status: 409, data: { error: { message: 'Mỗi yêu cầu chỉ được đổi lịch một lần.' } } } });
    const result = await rescheduleBookingConservative(d, booking(), { mode: 'scheduled', date: '2030-10-25', slot: 'morning' } as never);
    expect(result).toMatchObject({ kind: 'retryable', refusal: 'Mỗi yêu cầu chỉ được đổi lịch một lần.' });
  });

  it('K6: a timeout without a reason stays a plain read-back result', async () => {
    const d = deps(booking());
    (d.reschedule as jest.Mock).mockRejectedValueOnce({ isAxiosError: true, request: {}, code: 'ECONNABORTED' });
    const result = await rescheduleBookingConservative(d, booking(), { mode: 'scheduled', date: '2030-10-25', slot: 'morning' } as never);
    expect(result.kind).toBe('retryable');
    expect('refusal' in result && result.refusal).toBeFalsy();
  });

  it('K7: an emoji-only reason is caught before sending, with a clear sentence', async () => {
    expect(bookingCancelReasonError('😡😡😡')).toBe('Lý do hủy cần có chữ hoặc số, không chỉ emoji hay ký hiệu.');
    expect(bookingCancelReasonError('   ')).toBe('Vui lòng nhập lý do hủy từ 1 đến 2000 ký tự.');
    expect(bookingCancelReasonError('Đổi ý 😡')).toBeNull();
    const d = deps(booking());
    expect((await cancelBookingConservative(d, booking(), '😡😡')).kind).toBe('uncertain');
    expect(d.cancelBooking).not.toHaveBeenCalled();
  });

  it('K7: a refused cancel keeps the server reason', async () => {
    const d = deps(booking());
    (d.cancelBooking as jest.Mock).mockRejectedValueOnce({ response: { status: 422, data: { error: { message: 'Lý do hủy cần có chữ hoặc số.' } } } });
    expect(await cancelBookingConservative(d, booking(), 'Không cần nữa')).toMatchObject({ kind: 'retryable', refusal: 'Lý do hủy cần có chữ hoặc số.' });
  });
});

describe('27/12: a stale local copy is read back instead of answering "not verified"', () => {
  it('cancel: local copy already cancelled after a lost response closes as cancelled without a second POST', async () => {
    const d = deps(booking({ status: 'CANCELLED' }));
    const result = await cancelBookingConservative(d, booking({ status: 'CANCELLED' }), 'Không cần nữa');
    expect(result.kind).toBe('cancelled');
    expect(d.cancelBooking).not.toHaveBeenCalled();
    expect(d.getBooking).toHaveBeenCalledTimes(1);
  });

  it('cancel: local copy stale but the server still allows it, so the cancel goes through', async () => {
    const d = deps(booking({ status: 'CANCELLED' }));
    (d.getBooking as jest.Mock).mockResolvedValueOnce(booking({ status: 'MATCHING' }));
    const result = await cancelBookingConservative(d, booking({ status: 'MATCHED' }), 'Không cần nữa');
    expect(d.cancelBooking).toHaveBeenCalledTimes(1);
    expect(result.kind).toBe('cancelled');
  });

  it('cancel: local copy stale and the server now has an order links to it', async () => {
    const d = deps(booking({ status: 'MATCHED', serviceOrderId: 'order-9' }));
    const result = await cancelBookingConservative(d, booking({ status: 'MATCHED' }), 'Không cần nữa');
    expect(result).toMatchObject({ kind: 'linked' });
    expect(d.cancelBooking).not.toHaveBeenCalled();
  });

  it('cancel: read-back fails, stays uncertain and sends nothing', async () => {
    const d = deps(booking());
    (d.getBooking as jest.Mock).mockRejectedValueOnce({ isAxiosError: true, request: {}, code: 'ERR_NETWORK' });
    const result = await cancelBookingConservative(d, booking({ status: 'CANCELLED' }), 'Không cần nữa');
    expect(result.kind).toBe('uncertain');
    expect(d.cancelBooking).not.toHaveBeenCalled();
  });

  it('reschedule: the earlier lost-response reschedule already applied is reported as done', async () => {
    const schedule = { mode: 'scheduled' as const, date: '2030-10-22', slot: 'morning' as const };
    const applied = booking({ preferredStartAt: '2030-10-22T01:00:00Z', bookingMode: 'scheduled', slot: 'morning', rescheduleCount: 1 });
    const d = deps(applied);
    const result = await rescheduleBookingConservative(d, booking({ rescheduleCount: 1 }), schedule);
    expect(result.kind).toBe('rescheduled');
    expect(d.reschedule).not.toHaveBeenCalled();
  });

  it('reschedule: the one allowed change was used for another session stays uncertain, no PATCH', async () => {
    const schedule = { mode: 'scheduled' as const, date: '2030-10-22', slot: 'morning' as const };
    const other = booking({ preferredStartAt: '2030-10-23T06:00:00Z', bookingMode: 'scheduled', slot: 'afternoon', rescheduleCount: 1 });
    const d = deps(other);
    const result = await rescheduleBookingConservative(d, booking({ rescheduleCount: 1 }), schedule);
    expect(result.kind).toBe('uncertain');
    expect(d.reschedule).not.toHaveBeenCalled();
  });
});

describe('FH-P09 description before a technician accepts', () => {
  const save = (fresh: BookingItem | Error, sent: BookingItem = booking(), update: jest.Mock = jest.fn().mockResolvedValue(sent)) => {
    const getBooking = fresh instanceof Error ? jest.fn().mockRejectedValue(fresh) : jest.fn().mockResolvedValue(fresh);
    return { update, getBooking, result: saveBookingDescription({ getCustomerId: () => 'customer-a', getBooking, updateDescription: update }, sent, '  Máy chảy nước  ') };
  };

  it('is offered only before an accept and before the window begins', () => {
    const now = Date.parse('2030-10-21T09:00:00Z');
    expect(canEditBookingDescription(booking(), now)).toBe(true);
    expect(canEditBookingDescription(booking({ status: 'MATCHING' }), now)).toBe(true);
    expect(canEditBookingDescription(booking({ status: 'MATCHED' }), now)).toBe(false);
    expect(canEditBookingDescription(booking({ status: 'CLOSED' }), now)).toBe(false);
    expect(canEditBookingDescription(booking({ status: 'CANCELLED' }), now)).toBe(false);
    expect(canEditBookingDescription(booking({ serviceOrderId: 'so-1' }), now)).toBe(false);
    // The server refuses a window that has begun, so nothing is offered that cannot be saved.
    expect(canEditBookingDescription(booking(), Date.parse('2030-10-21T10:00:00Z'))).toBe(false);
    // The one allowed move does not count against the description.
    expect(canEditBookingDescription(booking({ rescheduleCount: 1 }), now)).toBe(true);
  });

  it('sends the trimmed text once and reads the booking back', async () => {
    const { result, update, getBooking } = save(booking({ description: 'Máy chảy nước' }));
    await expect(result).resolves.toEqual({ saved: true });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ id: 'booking-1' }), 'Máy chảy nước');
    expect(getBooking).toHaveBeenCalledTimes(1);
  });

  it('a lost answer that did save counts as saved, without a second send', async () => {
    const { result, update } = save(booking({ description: 'Máy chảy nước' }), booking(), jest.fn().mockRejectedValue(new Error('offline')));
    await expect(result).resolves.toEqual({ saved: true });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('keeps the server reason, says when nothing changed, and never claims an unknown result', async () => {
    const refused = jest.fn().mockRejectedValue({ response: { status: 422, data: { error: { message: 'Mô tả cần có chữ hoặc số.' } } } });
    await expect(save(booking(), booking(), refused).result).resolves.toEqual({ saved: false, error: 'Mô tả cần có chữ hoặc số.' });
    await expect(save(booking(), booking(), jest.fn().mockRejectedValue(new Error('offline'))).result).resolves.toEqual({ saved: false, error: 'Mô tả vẫn như cũ. Bạn có thể lưu lại.' });
    await expect(save(new Error('offline')).result).resolves.toEqual({ saved: false, error: 'Chưa xác nhận được việc lưu mô tả. Kiểm tra kết nối rồi thử lại.' });
  });

  it('a technician accepting meanwhile ends the edit; an accepted order is never sent to', async () => {
    const race = await save(booking({ status: 'MATCHED', serviceOrderId: 'so-1' })).result;
    expect(race).toMatchObject({ saved: false, error: expect.stringContaining('Kỹ thuật viên vừa nhận việc') });
    const accepted = save(booking(), booking({ status: 'MATCHED', serviceOrderId: 'so-1' }));
    await expect(accepted.result).resolves.toMatchObject({ saved: false });
    expect(accepted.update).not.toHaveBeenCalled();
  });
});
