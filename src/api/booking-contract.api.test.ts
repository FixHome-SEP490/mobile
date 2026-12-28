import apiClient from './client';
import { bookingsApi, toBookingUrgency } from './bookings.api';
import { ordersApi } from './orders.api';

jest.mock('./client', () => ({
  __esModule: true,
  default: { get: jest.fn(), post: jest.fn(), patch: jest.fn() },
}));

const api = apiClient as unknown as { get: jest.Mock; post: jest.Mock; patch: jest.Mock };
const firstUserId = '11111111-1111-4111-8111-111111111111';
const secondUserId = '22222222-2222-4222-8222-222222222222';
const technicianProfileId = '33333333-3333-4333-8333-333333333333';

beforeEach(() => jest.resetAllMocks());

describe('Mobile Booking / ServiceOrder API contract', () => {
  it('reads the Activity counts from the server and totals each list', async () => {
    api.get.mockResolvedValue({ data: { data: {
      repair: { in_progress: 2, completed: 3, cancelled: 1 },
      request: { no_technician: 33, sent: 4, cancelled: 5 },
    } } });
    const counts = await bookingsApi.getActivityCounts();
    expect(api.get).toHaveBeenCalledWith('/bookings/my/activity-counts');
    expect(counts.repair).toEqual({ all: 6, in_progress: 2, completed: 3, cancelled: 1 });
    expect(counts.request).toEqual({ all: 42, no_technician: 33, sent: 4, cancelled: 5 });
  });

  it('counts only what the Activity lists show: devices of a multi-device visit are left out the same way', async () => {
    api.get.mockResolvedValue({ data: { data: { repair: { in_progress: 1 }, request: {} } } });
    await bookingsApi.getActivityCounts({ excludeVisitGroups: true });
    expect(api.get).toHaveBeenCalledWith('/bookings/my/activity-counts', { params: { excludeVisitGroups: 'true' } });
  });

  it('treats a missing or invalid count as zero, never a made-up number', async () => {
    api.get.mockResolvedValue({ data: { data: { repair: { in_progress: '2' }, request: {} } } });
    const counts = await bookingsApi.getActivityCounts();
    expect(counts.repair.all).toBe(0);
    expect(counts.request.all).toBe(0);
  });

  it('a description edit sends the same window back, never a day and session the server would treat as a move (FH-P09)', async () => {
    api.patch.mockResolvedValue({ data: { data: { id: 'booking-1', status: 'matching', description: 'Máy chảy nước' } } });
    const window = { preferredStartAt: '2030-10-21T01:00:00.000Z', preferredEndAt: '2030-10-21T05:00:00.000Z' };
    const saved = await bookingsApi.updateDescription({ id: 'booking-1', ...window }, 'Máy chảy nước');
    expect(api.patch).toHaveBeenCalledWith('/bookings/booking-1/schedule', { ...window, description: 'Máy chảy nước' });
    expect(saved).toMatchObject({ status: 'MATCHING', description: 'Máy chảy nước' });
  });

  it('keeps technician profile ID separate from shortlist USER ID', async () => {
    api.get.mockResolvedValue({ data: { data: [{
      technicianId: technicianProfileId, userId: firstUserId, fullName: 'Demo Technician',
    }] } });
    const candidates = await bookingsApi.getCandidates('booking-1');
    expect(api.get).toHaveBeenCalledWith('/bookings/booking-1/technician-candidates', { timeout: 60000, params: { diagnostics: 1 } });
    expect(candidates[0].userId).toBe(firstUserId);
    expect(candidates[0].id).toBe(firstUserId);
    expect(candidates[0].technicianId).toBe(technicianProfileId);
  });

  it('reports why an empty list is empty, only for an empty list and a known reason', async () => {
    const seen: unknown[] = [];
    api.get.mockResolvedValue({ data: { data: [], meta: { emptyReason: 'OUTSIDE_COVERAGE' } } });
    await bookingsApi.getCandidates('booking-1', (reason) => seen.push(reason));
    api.get.mockResolvedValue({ data: { data: [], meta: { emptyReason: 'SOMETHING_NEW' } } });
    await bookingsApi.getCandidates('booking-1', (reason) => seen.push(reason));
    api.get.mockResolvedValue({ data: { data: [{ userId: firstUserId, fullName: 'A' }], meta: { emptyReason: 'OUTSIDE_COVERAGE' } } });
    await bookingsApi.getCandidates('booking-1', (reason) => seen.push(reason));
    expect(seen).toEqual(['OUTSIDE_COVERAGE', null, null]);
  });

  it('rejects candidate records lacking a valid User ID instead of falling back to profile ID', async () => {
    api.get.mockResolvedValue({ data: { data: [{ technicianId: technicianProfileId, fullName: 'No user ID' }] } });
    await expect(bookingsApi.getCandidates('booking-1')).rejects.toThrow('User ID');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('sends one or two distinct technician USER IDs in customer-selected order', async () => {
    api.post.mockResolvedValue({ data: { data: [] } });
    await bookingsApi.sendShortlist('booking-1', [firstUserId]);
    expect(api.post).toHaveBeenNthCalledWith(1, '/bookings/booking-1/shortlist', {
      technicianIds: [firstUserId],
    });

    await bookingsApi.sendShortlist('booking-1', [secondUserId, firstUserId]);
    expect(api.post).toHaveBeenCalledTimes(2);
    expect(api.post).toHaveBeenNthCalledWith(2, '/bookings/booking-1/shortlist', {
      technicianIds: [secondUserId, firstUserId],
    });
  });

  it.each([
    [[firstUserId, secondUserId, technicianProfileId], 'three candidates'],
    [[firstUserId, firstUserId], 'duplicate candidate'],
    [[firstUserId, 'profile-not-uuid'], 'invalid User ID'],
  ])('rejects %s without sending a shortlist (%s)', async (input) => {
    await expect(bookingsApi.sendShortlist('booking-1', input as [string] | [string, string]))
      .rejects.toThrow('1 or 2');
    expect(api.post).not.toHaveBeenCalled();
  });

  it('normalizes customer Booking invitation status from lowercase Backend enum', async () => {
    api.get.mockResolvedValue({ data: { data: {
      id: 'booking-1', status: 'matching', urgency: 'medium',
      serviceId: 'service-1', addressId: 'address-1', description: 'Demo issue',
      invitations: [{
        id: 'invitation-1', bookingId: 'booking-1', priorityOrder: 1,
        status: 'pending', invitedAt: '2030-10-21T08:00:00Z', expiresAt: '2030-10-21T09:00:00Z',
      }, {
        id: 'invitation-2', bookingId: 'booking-1', priorityOrder: 2,
        status: 'standby', invitedAt: '2030-10-21T08:00:00Z', expiresAt: null,
      }],
    } } });
    const booking = await bookingsApi.getBooking('booking-1');
    expect(booking.status).toBe('MATCHING');
    expect(booking.invitations?.map((invitation) => invitation.status)).toEqual(['PENDING', 'STANDBY']);
  });
  it('keeps invitation previews privacy-limited and supports null expiration', async () => {
    api.get.mockResolvedValue({ data: { data: [{
      id: 'invitation-1', bookingId: 'booking-1', priorityOrder: 1,
      status: 'pending', invitedAt: '2030-10-21T08:00:00Z', expiresAt: null,
      technicianId: firstUserId, groupId: 'internal-group-id',
      booking: {
        id: 'booking-1', province: 'Demo Province', district: 'Demo District',
        serviceName: 'Repair', quantity: 1, urgency: 'medium',
        preferredStartAt: '2030-10-21T10:00:00Z', preferredEndAt: '2030-10-21T12:00:00Z',
        customerId: 'private-customer-id', customerPhone: 'private-phone',
        addressSummary: 'private-street-address', customerNote: 'gate code 1234',
        description: 'Tap leaks',
        aiSummary: { conclusion: 'Worn washer' },
        media: [
          { id: 'm1', url: null, isPrivate: true, mimeType: 'image/jpeg', privateUploadId: 'secret' },
          { id: 'm2', url: 'leak', isPrivate: true, mimeType: 'video/mp4' },
          { url: 'no-id' },
        ],
        pricingMode: 'fixed_price', fixedUnitPrice: '150000',
        distanceBand: { minKm: 3, maxKm: 5 },
      },
    }] } });
    const [invitation] = await bookingsApi.getMyInvitations();
    expect(invitation.status).toBe('PENDING');
    expect(invitation.expiresAt).toBeNull();
    expect(invitation.booking?.province).toBe('Demo Province');
    expect(invitation).not.toHaveProperty('technicianId');
    expect(invitation).not.toHaveProperty('groupId');
    expect(invitation.booking).not.toHaveProperty('customerId');
    expect(invitation.booking).not.toHaveProperty('customerPhone');
    expect(invitation.booking).not.toHaveProperty('addressSummary');
    expect(invitation.booking).not.toHaveProperty('customerNote');
    // PO 18/10/2026: the job itself is visible before accepting, as safe fields only.
    expect(invitation.booking).toMatchObject({
      description: 'Tap leaks', aiSummary: { conclusion: 'Worn washer' },
      pricingMode: 'fixed_price', fixedUnitPrice: 150000, distanceBand: { minKm: 3, maxKm: 5 },
    });
    expect(invitation.booking?.media).toEqual([
      { id: 'm1', url: null, isPrivate: true, mimeType: 'image/jpeg' },
      { id: 'm2', url: null, isPrivate: true, mimeType: 'video/mp4' },
    ]);
  });

  it('maps Backend urgency (low, medium, high, critical) to the labels the app shows', () => {
    expect(['low', 'medium', 'high', 'critical'].map(toBookingUrgency)).toEqual(['LOW', 'NORMAL', 'HIGH', 'EMERGENCY']);
  });

  it('preserves private photo upload IDs on Booking create and normalizes urgency', async () => {
    const privatePhotoId = '44444444-4444-4444-8444-444444444444';
    api.post.mockResolvedValue({ data: { data: {
      id: 'booking-1', status: 'submitted', urgency: 'medium',
      serviceId: 'service-1', addressId: 'address-1', description: 'Demo issue',
    } } });
    await bookingsApi.createBooking({
      serviceId: 'service-1', addressId: 'address-1', description: 'Demo issue',
      preferredStartAt: '2030-10-21T10:00:00Z', preferredEndAt: '2030-10-21T12:00:00Z',
      urgency: 'NORMAL', photoUploadIds: [privatePhotoId],
    });
    expect(api.post).toHaveBeenCalledWith('/bookings', expect.objectContaining({
      urgency: 'medium', photoUploadIds: [privatePhotoId],
    }));
  });

  it('forwards required GPS accuracy when checking in, without fabricating valid arrival', async () => {
    api.post.mockResolvedValue({ data: { data: { result: 'low_accuracy' } } });
    const coords = { lat: 10.7769, lng: 106.7009, accuracyMeters: 125 };
    const result = await ordersApi.checkIn('service-order-1', coords);
    expect(api.post).toHaveBeenCalledWith('/service-orders/service-order-1/check-in', coords);
    expect(result.result).toBe('low_accuracy');
  });

  it.each([undefined, null, 'not-an-array'])(
    'normalizes a SENT quotation with missing items (%s) to an empty list instead of crashing',
    async (items) => {
      api.get.mockResolvedValue({ data: { data: {
        id: 'order-1', status: 'en_route', paymentStatus: 'unpaid',
        laborTotal: 100000, partsTotal: 0, grandTotal: 100000,
        completedAt: '2026-09-30T01:00:00.000Z',
        quotation: { id: 'quote-1', status: 'sent', laborTotal: 100000, partsTotal: 0, items },
      } } });
      const detail = await ordersApi.getOrder('order-1');
      expect(api.get).toHaveBeenCalledWith('/service-orders/order-1');
      expect(detail.completedAt).toBe('2026-09-30T01:00:00.000Z');
      expect(detail.quotation?.status).toBe('SENT');
      expect(detail.quotation?.items).toEqual([]);
    },
  );

  it('requests completed-only repair history with authoritative server pagination', async () => {
    api.get.mockResolvedValue({ data: { data: [{
      orderId: 'order-history-1', bookingId: 'booking-history-1', code: 'FH-001',
      status: 'completed', serviceName: 'Vệ sinh máy lạnh', technicianName: 'Nguyễn Văn A',
      laborTotal: 100000, partsTotal: 50000, grandTotal: 150000,
      completedAt: '2026-09-29T02:30:00.000Z',
    }], meta: { total: 7 } } });
    const page = await ordersApi.getRepairHistory(2, 20, 'completed');
    expect(api.get).toHaveBeenCalledWith('/repair-history', {
      params: { page: 2, pageSize: 20, status: 'completed' },
    });
    expect(page.total).toBe(7);
    expect(page.data).toMatchObject([{ orderId: 'order-history-1', status: 'completed' }]);
  });

  it('fetches an assigned-orders page with pagination params and server total', async () => {
    api.get.mockResolvedValue({ data: { data: [{
      id: 'order-1', code: 'SO-1', bookingId: 'booking-1', status: 'accepted',
      serviceName: 'Tap repair', paymentStatus: 'unpaid',
      laborTotal: 0, partsTotal: 0, grandTotal: 0,
    }], meta: { total: 40 } } });
    const page = await ordersApi.getMyOrdersPage(2, 20);
    expect(api.get).toHaveBeenCalledWith('/service-orders/my', { params: { page: 2, pageSize: 20 } });
    expect(page.total).toBe(40);
    expect(page.data).toMatchObject([{ id: 'order-1', status: 'ACCEPTED' }]);
  });

  it('turns money sent as numeric strings into numbers, so totals add up', async () => {
    api.get.mockResolvedValue({ data: { data: [
      { id: 'a', status: 'completed', paymentStatus: 'paid', laborTotal: '220000.00', partsTotal: '0', grandTotal: '220000.00' },
      { id: 'b', status: 'completed', paymentStatus: 'paid', laborTotal: '650000.00', partsTotal: '0', grandTotal: '650000.00' },
    ] } });
    const orders = await ordersApi.getMyOrders();
    expect(orders.map((o) => o.laborTotal)).toEqual([220000, 650000]);
    expect(orders[1].partsTotal).toBe(0);
    expect(orders.reduce((sum, o) => sum + o.laborTotal, 0)).toBe(870000);
  });

  it('clamps invalid order page bounds and asks the full list for the largest page (Backend defaults to 20)', async () => {
    api.get.mockResolvedValue({ data: { data: [], meta: { total: 0 } } });
    await ordersApi.getMyOrdersPage(0, 500);
    expect(api.get).toHaveBeenCalledWith('/service-orders/my', { params: { page: 1, pageSize: 100 } });
    api.get.mockResolvedValue({ data: { data: [] } });
    await ordersApi.getMyOrders();
    expect(api.get).toHaveBeenCalledWith('/service-orders/my', { params: { pageSize: 100 } });
  });

  it('fetches a Booking history page with pagination params and server total', async () => {
    api.get.mockResolvedValue({ data: { data: [{
      id: 'booking-1', customerId: 'customer-1', serviceId: 'service-1', addressId: 'address-1',
      description: 'Leaking tap', status: 'submitted', urgency: 'medium',
      preferredStartAt: '2030-10-21T10:00:00Z', preferredEndAt: '2030-10-21T12:00:00Z',
      createdAt: '2030-10-20T08:00:00Z',
    }], meta: { total: 3 } } });
    const page = await bookingsApi.getMyBookingsPage(1, 20);
    expect(api.get).toHaveBeenCalledWith('/bookings/my', { params: { page: 1, pageSize: 20 } });
    expect(page.total).toBe(3);
    expect(page.data).toHaveLength(1);
    expect(page.data[0]).toMatchObject({ id: 'booking-1', status: 'SUBMITTED' });
  });

  it.each([
    ['raw object', { unexpected: true }],
    ['null data', { data: null }],
    ['object data', { data: {} }],
  ])('rejects malformed successful Booking page responses (%s)', async (_shape, response) => {
    api.get.mockResolvedValue({ data: response });
    await expect(bookingsApi.getMyBookingsPage(1, 20))
      .rejects.toThrow('Invalid bookings page response');
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/bookings/my', { params: { page: 1, pageSize: 20 } });
  });

  it.each([
    ['raw array', []],
    ['wrapped array', { data: [], meta: { total: 0 } }],
  ])('accepts a valid empty Booking page response (%s)', async (_shape, response) => {
    api.get.mockResolvedValue({ data: response });
    await expect(bookingsApi.getMyBookingsPage(1, 20)).resolves.toEqual({ data: [], total: 0 });
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it('clamps invalid page bounds and caps pageSize at the server limit', async () => {
    api.get.mockResolvedValue({ data: { data: [], meta: { total: 0 } } });
    await bookingsApi.getMyBookingsPage(0, -5);
    expect(api.get).toHaveBeenCalledWith('/bookings/my', { params: { page: 1, pageSize: 20 } });
    await bookingsApi.getMyBookingsPage(2, 500);
    expect(api.get).toHaveBeenCalledWith('/bookings/my', { params: { page: 2, pageSize: 100 } });
  });

  it('falls back to loaded rows when the server omits meta.total', async () => {
    api.get.mockResolvedValue({ data: { data: [{
      id: 'booking-9', customerId: 'customer-1', serviceId: 'service-1', addressId: 'address-1',
      description: 'Noisy fan', status: 'matching', urgency: 'low',
      preferredStartAt: '2030-10-21T10:00:00Z', createdAt: '2030-10-20T08:00:00Z',
    }] } });
    const page = await bookingsApi.getMyBookingsPage(1, 20);
    expect(page.total).toBe(1);
    expect(page.data[0].status).toBe('MATCHING');
  });
  it.each([
    ['null body', null],
    ['undefined body', undefined],
    ['object body', { unexpected: true }],
    ['null data', { data: null }],
    ['object data', { data: {} }],
    ['string data', { data: 'not-array' }],
  ])('rejects malformed successful ServiceOrder page responses (%s)', async (_shape, response) => {
    api.get.mockResolvedValue({ data: response });
    await expect(ordersApi.getMyOrdersPage(2, 17))
      .rejects.toThrow('Invalid orders page response');
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/service-orders/my', { params: { page: 2, pageSize: 17 } });
    expect(api.post).not.toHaveBeenCalled();
    expect(api.patch).not.toHaveBeenCalled();
  });

  it.each([
    ['raw array', []],
    ['wrapped array', { data: [], meta: { total: 0 } }],
  ])('accepts a valid empty ServiceOrder page response (%s)', async (_shape, response) => {
    api.get.mockResolvedValue({ data: response });
    await expect(ordersApi.getMyOrdersPage(1, 20)).resolves.toEqual({ data: [], total: 0 });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/service-orders/my', { params: { page: 1, pageSize: 20 } });
  });

  it.each([
    ['raw array', [{ id: 'order-raw', status: 'accepted', paymentStatus: 'unpaid' }]],
    ['wrapped array without total', { data: [{ id: 'order-wrapped', status: 'accepted', paymentStatus: 'unpaid' }] }],
  ])('keeps valid nonempty ServiceOrder rows and falls back to row count (%s)', async (_shape, response) => {
    api.get.mockResolvedValue({ data: response });
    const page = await ordersApi.getMyOrdersPage(3, 5);
    expect(page).toMatchObject({ data: [{ status: 'ACCEPTED' }], total: 1 });
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/service-orders/my', { params: { page: 3, pageSize: 5 } });
  });
});
