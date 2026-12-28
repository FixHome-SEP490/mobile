// Controller unit tests: real production orchestration, mocked transport only.
// Component rendering, device and HTTP E2E are NOT VERIFIED here.
import { createInvitationInbox, isActionable, type InboxState } from './invitation-inbox';
import type { InvitationItem } from '../../api/bookings.api';
import type { TechnicianOrdersPage, TechnicianOrderItem, ServiceOrderItem } from '../../api/orders.api';
jest.mock('@react-native-async-storage/async-storage', () => jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const BOOKING_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ORDER_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const OTHER_ORDER_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

const invitation: InvitationItem = {
  id: 'inv-1', bookingId: BOOKING_ID, priorityOrder: 1, status: 'PENDING',
  invitedAt: '2030-01-01T00:00:00Z', expiresAt: '2030-01-02T00:00:00Z',
};
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function drain() { for (let i = 0; i < 30; i++) await Promise.resolve(); }
let accountSequence = 0;
function session(userId: string | null = `technician-${++accountSequence}`) {
  let id = userId;
  const listeners = new Set<() => void>();
  return {
    getUserId: () => id,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    change(next: string | null) { id = next; listeners.forEach(listener => listener()); },
  };
}
function makeOrder(
  id: string,
  technicianId: string,
  overrides: Partial<ServiceOrderItem> = {},
): ServiceOrderItem {
  return {
    id,
    code: 'SO-TEST',
    bookingId: BOOKING_ID,
    serviceName: 'Điều hòa',
    status: 'ACCEPTED',
    customerName: 'Customer',
    customerPhone: '',
    addressSummary: '',
    scheduledAt: '2030-01-02T00:00:00Z',
    technician: {
      id: technicianId,
      fullName: 'Technician',
      phoneNumber: '',
      averageRating: 0,
    },
    laborTotal: 0,
    partsTotal: 0,
    grandTotal: 0,
    paymentStatus: 'UNPAID',
    createdAt: '2030-01-01T00:00:00Z',
    ...overrides,
  };
}

function setup(
  allowed = true,
  auth = session(allowed ? 'technician-' + ++accountSequence : null),
) {
  const api = {
    getMyInvitations: jest
      .fn<Promise<InvitationItem[]>, []>()
      .mockResolvedValue([invitation]),
    respondInvitation: jest
      .fn<
        Promise<{ serviceOrder?: { id: string }; invitation?: { id: string; bookingId: string; status: string } }>,
        [string, 'ACCEPT' | 'DECLINE']
      >()
      .mockResolvedValue({}),
  };
  const orders = {
    getMyOrdersPage: jest
      .fn<Promise<TechnicianOrdersPage>, [number?, number?]>()
      .mockResolvedValue({ data: [], total: 0 }),
    getOrder: jest
      .fn<Promise<TechnicianOrderItem>, [string]>()
      .mockImplementation(async (id) =>
        makeOrder(id, auth.getUserId() ?? 'logged-out'),
      ),
  };
  const write = jest.fn<void, [InboxState]>();
  const notify = jest.fn();
  const controller = createInvitationInbox(api, orders, write, notify, auth);
  const state = () => write.mock.calls[write.mock.calls.length - 1][0];
  return { api, orders, write, notify, controller, state, auth };
}
beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2030-01-01T12:00:00Z')));
afterEach(() => jest.useRealTimers());

it.each(['ACCEPT', 'DECLINE'] as const)('locks synchronous concurrent %s and opposite action before POST settles', async action => {
  const h = setup();
  await h.controller.focus();
  const post = deferred<{ serviceOrder?: { id: string } }>();
  h.api.respondInvitation.mockReturnValue(post.promise);
  const first = h.controller.respond(invitation.id, action);
  await drain();
  await h.controller.respond(invitation.id, action === 'ACCEPT' ? 'DECLINE' : 'ACCEPT');
  expect(h.api.respondInvitation).toHaveBeenCalledTimes(1);
  expect(h.state().actionInFlight[invitation.id]).toBe(action);
  post.resolve({});
  await first;
});
it.each([undefined, 500])(
  'keeps lock after ambiguous POST error %s until a later GET confirms the same live PENDING invitation',
  async status => {
    const h = setup();
    await h.controller.focus();
    h.api.respondInvitation.mockRejectedValue({
      response: { status, data: { message: 'PRIVATE' } },
    });
    h.api.getMyInvitations.mockResolvedValueOnce([invitation]).mockRejectedValueOnce(new Error('offline'));
    await h.controller.respond(invitation.id, 'ACCEPT');
    expect(h.state().recoveryPending).toBe(true);
    expect(h.api.respondInvitation).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(h.notify.mock.calls)).not.toContain('PRIVATE');
    await h.controller.load();
    expect(h.state().recoveryPending).toBe(false);
    expect(h.state().actionInFlight[invitation.id]).toBeUndefined();
    expect(h.api.respondInvitation).toHaveBeenCalledTimes(1);
    await h.controller.respond(invitation.id, 'ACCEPT');
    expect(h.api.respondInvitation).toHaveBeenCalledTimes(2);
    h.api.getMyInvitations.mockResolvedValue([]);
    await h.controller.load();
    expect(h.state().invitations).toEqual([]);
    expect(h.state().recoveryPending).toBe(false);
  },
);

it.each([400, 401, 403, 404, 409, 422])(
  'does not auto-retry server rejection %s; an explicit retry follows only a positive PENDING GET',
  async status => {
    const h = setup();
    await h.controller.focus();
    h.api.respondInvitation.mockRejectedValue({ response: { status } });
    await h.controller.respond(invitation.id, 'ACCEPT');
    expect(h.api.respondInvitation).toHaveBeenCalledTimes(1);
    expect(h.state().acceptedOrderId).toBeNull();
    expect(h.state().actionInFlight[invitation.id]).toBeUndefined();
    expect(h.state().recoveryPending).toBe(false);
    await h.controller.respond(invitation.id, 'ACCEPT');
    expect(h.api.respondInvitation).toHaveBeenCalledTimes(2);
  },
);
it.each(['success', 'error'])('ignores older GET %s including error/loading writes', async outcome => {
  const h = setup();
  const old = deferred<InvitationItem[]>();
  h.api.getMyInvitations.mockReturnValueOnce(old.promise);
  const initial = h.controller.focus();
  await drain();
  await h.controller.load();
  h.write.mockClear();
  if (outcome === 'success') old.resolve([]); else old.reject(new Error('stale'));
  await initial;
  expect(h.write).not.toHaveBeenCalled();
});
it.each(['success', 'error'])('ignores GET %s after blur/unmount and refocus', async outcome => {
  const h = setup();
  const old = deferred<InvitationItem[]>();
  h.api.getMyInvitations.mockReturnValueOnce(old.promise);
  const initial = h.controller.focus();
  await drain();
  h.controller.blur();
  await h.controller.focus();
  h.write.mockClear();
  if (outcome === 'success') old.resolve([]); else old.reject(new Error('stale'));
  await initial;
  expect(h.write).not.toHaveBeenCalled();
});
it.each([true, false])('suppresses late POST effects after blur (success=%s)', async success => {
  const h = setup();
  await h.controller.focus();
  const post = deferred<{ serviceOrder?: { id: string } }>();
  h.api.respondInvitation.mockReturnValue(post.promise);
  const request = h.controller.respond(invitation.id, 'ACCEPT');
  await drain();
  h.controller.blur();
  h.write.mockClear();
  if (success) post.resolve({ serviceOrder: { id: ORDER_ID } }); else post.reject(new Error('offline'));
  await request;
  expect(h.write).not.toHaveBeenCalled();
  expect(h.notify).not.toHaveBeenCalled();
  await h.controller.focus();
  await h.controller.respond(invitation.id, 'ACCEPT');
  expect(h.api.respondInvitation).toHaveBeenCalledTimes(success ? 1 : 2);
});
it('invalidates GET started before POST so it cannot restore the responded row', async () => {
  const h = setup();
  await h.controller.focus();
  const old = deferred<InvitationItem[]>();
  h.api.getMyInvitations.mockReturnValueOnce(old.promise).mockResolvedValue([]);
  const refresh = h.controller.load();
  await drain();
  await h.controller.respond(invitation.id, 'DECLINE');
  h.write.mockClear();
  old.resolve([invitation]);
  await refresh;
  expect(h.write).not.toHaveBeenCalled();
});
it('fails closed for role, expiry and invitations absent from the current inbox', async () => {
  const denied = setup(false);
  await denied.controller.focus();
  await denied.controller.respond(invitation.id, 'ACCEPT');
  expect(denied.api.getMyInvitations).not.toHaveBeenCalled();
  expect(denied.api.respondInvitation).not.toHaveBeenCalled();
  for (const expiresAt of [null, 'invalid', '2030-01-01T12:00:00Z']) {
    expect(isActionable({ ...invitation, expiresAt })).toBe(false);
  }
  expect(isActionable({ ...invitation, status: 'ACCEPTED' })).toBe(false);
  const h = setup();
  await h.controller.focus();
  await h.controller.respond('missing', 'ACCEPT');
  expect(h.api.respondInvitation).not.toHaveBeenCalled();
});
it('handles GET 403 with a safe message and completes loading', async () => {
  const h = setup();
  h.api.getMyInvitations.mockRejectedValue({ response: { status: 403 } });
  await h.controller.focus();
  expect(h.state()).toMatchObject({ invitations: [], loading: false, refreshing: false });
  expect(h.state().error).toContain('quyền');
});
it.each([{}, { serviceOrder: { id: ORDER_ID } }])(
  'reports only a GET-verified current order, with a focus-scoped callback guard',
  async result => {
    const h = setup();
    await h.controller.focus();
    h.api.respondInvitation.mockResolvedValue(result);
    await h.controller.respond(invitation.id, 'ACCEPT');
    const orderNotice = h.notify.mock.calls.find(
      ([notice]) => notice.orderId === ORDER_ID,
    );
    expect(orderNotice?.[0].orderId).toBe(result.serviceOrder?.id);
    if (result.serviceOrder?.id) {
      expect(h.orders.getOrder).toHaveBeenCalledWith(ORDER_ID);
      expect(h.state().acceptedOrderId).toBe(ORDER_ID);
      const isCurrent = orderNotice?.[1];
      expect(isCurrent()).toBe(true);
      h.controller.blur();
      await h.controller.focus();
      expect(isCurrent()).toBe(false);
    } else {
      expect(h.state().acceptedOrderId).toBeNull();
      expect(h.state().recoveryPending).toBe(false);
    }
  },
);
it('does not let an old GET clear loading while the newest refresh is pending', async () => {
  const h = setup();
  const old = deferred<InvitationItem[]>();
  const newest = deferred<InvitationItem[]>();
  h.api.getMyInvitations.mockReturnValueOnce(old.promise).mockReturnValueOnce(newest.promise);
  const first = h.controller.focus();
  await drain();
  const second = h.controller.load();
  await drain();
  old.reject(new Error('old failure'));
  await first;
  expect(h.state()).toMatchObject({ refreshing: true, error: null });
  newest.resolve([]);
  await second;
  expect(h.state()).toMatchObject({ refreshing: false, loading: false, invitations: [] });
});
it('locks by invitation ID without blocking a different invitation', async () => {
  const h = setup();
  h.api.getMyInvitations.mockResolvedValue([invitation, { ...invitation, id: 'inv-2' }]);
  await h.controller.focus();
  const post = deferred<{ serviceOrder?: { id: string } }>();
  h.api.respondInvitation.mockReturnValue(post.promise);
  const first = h.controller.respond(invitation.id, 'ACCEPT');
  const second = h.controller.respond('inv-2', 'DECLINE');
  await drain();
  expect(h.api.respondInvitation.mock.calls).toEqual([['inv-1', 'ACCEPT'], ['inv-2', 'DECLINE']]);
  post.resolve({});
  await Promise.all([first, second]);
});
it('an old POST cannot affect a new focus session or its GET', async () => {
  const h = setup();
  await h.controller.focus();
  const post = deferred<{ serviceOrder?: { id: string } }>();
  h.api.respondInvitation.mockReturnValue(post.promise);
  const response = h.controller.respond(invitation.id, 'ACCEPT');
  await drain();
  h.controller.blur();
  await h.controller.focus();
  h.write.mockClear();
  post.resolve({ serviceOrder: { id: ORDER_ID } });
  await response;
  expect(h.write).not.toHaveBeenCalled();
  expect(h.notify).not.toHaveBeenCalled();
});

it.each(['ACCEPT', 'DECLINE'] as const)('blocks %s from a second controller while the first POST is deferred', async action => {
  const first = setup();
  await first.controller.focus();
  const post = deferred<{ serviceOrder?: { id: string } }>();
  first.api.respondInvitation.mockReturnValue(post.promise);
  const pending = first.controller.respond(invitation.id, 'ACCEPT');
  await drain();
  first.controller.blur();
  const second = setup(true, first.auth);
  await second.controller.focus();
  expect(second.state().actionInFlight[invitation.id]).toBe('ACCEPT');
  await second.controller.respond(invitation.id, action);
  expect(second.api.respondInvitation).not.toHaveBeenCalled();
  post.reject(new Error('timeout'));
  await pending;
  await second.controller.load();
  expect(second.api.respondInvitation).not.toHaveBeenCalled();
  await second.controller.respond(invitation.id, action);
  expect(second.api.respondInvitation).toHaveBeenCalledTimes(1);
});
it('does not auto-retry across logout but permits an explicit ACCEPT after exact live PENDING readback', async () => {
  const first = setup();
  const user = first.auth.getUserId();
  await first.controller.focus();
  first.api.respondInvitation.mockRejectedValue(new Error('timeout'));
  await first.controller.respond(invitation.id, 'ACCEPT');
  first.auth.change(null);
  expect(first.state().invitations).toEqual([]);
  first.controller.blur();
  first.auth.change(user);
  const second = setup(true, first.auth);
  await second.controller.focus();
  expect(second.api.respondInvitation).not.toHaveBeenCalled();
  await second.controller.respond(invitation.id, 'ACCEPT');
  expect(second.api.respondInvitation).toHaveBeenCalledTimes(1);
});
it('isolates account locks and suppresses old-account GET, POST and notification effects', async () => {
  const first = setup();
  const user = first.auth.getUserId();
  await first.controller.focus();
  const post = deferred<{ serviceOrder?: { id: string } }>();
  const get = deferred<InvitationItem[]>();
  first.api.respondInvitation.mockReturnValue(post.promise);
  const response = first.controller.respond(invitation.id, 'ACCEPT');
  await drain();
  first.api.getMyInvitations.mockReturnValue(get.promise);
  const refresh = first.controller.load();
  await drain();
  first.auth.change(`other-${++accountSequence}`);
  expect(first.state().invitations).toEqual([]);
  const second = setup(true, first.auth);
  await second.controller.focus();
  expect(second.state().actionInFlight).toEqual({});
  second.api.respondInvitation.mockRejectedValue(new Error('timeout'));
  await second.controller.respond(invitation.id, 'DECLINE');
  expect(second.api.respondInvitation).toHaveBeenCalledTimes(1);
  first.write.mockClear();
  get.resolve([invitation]);
  post.resolve({ serviceOrder: { id: ORDER_ID } });
  await Promise.all([response, refresh]);
  expect(first.write).not.toHaveBeenCalled();
  expect(first.notify).not.toHaveBeenCalled();
  // T9: the second account's lost DECLINE was settled by its own fresh list (still PENDING = never applied), not by the old account.
  expect(second.state().actionInFlight[invitation.id]).toBeUndefined();
  first.auth.change(user);
  const third = setup(true, first.auth);
  third.orders.getOrder.mockRejectedValue(new Error('offline'));
  await third.controller.focus();
  expect(third.state().invitations.map((item) => item.id)).toEqual([invitation.id]);
  expect(third.state().actionInFlight[invitation.id]).toBe('ACCEPT');
  await third.controller.respond(invitation.id, 'ACCEPT');
  expect(third.api.respondInvitation).not.toHaveBeenCalled();
});
it.each(['ACCEPT', 'DECLINE'] as const)('clears the waiting lock on proven %s result but retains a terminal replay guard', async action => {
  const first = setup();
  await first.controller.focus();
  first.api.respondInvitation.mockResolvedValue(action === 'ACCEPT' ? { serviceOrder: { id: ORDER_ID } } : { invitation: { id: invitation.id, bookingId: BOOKING_ID, status: 'DECLINED' } });
  await first.controller.respond(invitation.id, action);
  const second = setup(true, first.auth);
  await second.controller.focus();
  expect(second.state().invitations).toEqual([]);
  expect(second.state().actionInFlight).toEqual({});
  await second.controller.respond(invitation.id, 'ACCEPT');
  expect(second.api.respondInvitation).not.toHaveBeenCalled();
});
it('does not clear ambiguity from an empty GET, failed GET, or ACCEPT lacking a real order ID', async () => {
  const first = setup();
  await first.controller.focus();
  first.api.respondInvitation.mockResolvedValue({});
  first.api.getMyInvitations.mockResolvedValueOnce([invitation]).mockResolvedValue([]);
  await first.controller.respond(invitation.id, 'ACCEPT');
  first.controller.blur();
  const second = setup(true, first.auth);
  second.api.getMyInvitations.mockRejectedValueOnce(new Error('offline'));
  await second.controller.focus();
  await second.controller.load();
  expect(second.state().recoveryPending).toBe(false);
  await second.controller.respond(invitation.id, 'DECLINE');
  expect(second.api.respondInvitation).toHaveBeenCalledTimes(1);
});

it('unlocks only after an exact live PENDING GET and requires an explicit retry tap', async () => {
  const h = setup();
  await h.controller.focus();
  h.api.respondInvitation
    .mockRejectedValueOnce(new Error('response lost'))
    .mockResolvedValueOnce({ serviceOrder: { id: ORDER_ID } });
  h.orders.getOrder.mockResolvedValue(makeOrder(ORDER_ID, h.auth.getUserId()!));

  await h.controller.respond(invitation.id, 'ACCEPT');

  expect(h.api.respondInvitation).toHaveBeenCalledTimes(1);
  expect(h.api.respondInvitation).toHaveBeenNthCalledWith(1, invitation.id, 'ACCEPT');
  expect(h.state().invitations).toContainEqual(expect.objectContaining({ id: invitation.id, bookingId: BOOKING_ID, status: 'PENDING' }));
  expect(h.state().actionInFlight[invitation.id]).toBeUndefined();
  expect(h.state().recoveryPending).toBe(false);

  await h.controller.respond(invitation.id, 'ACCEPT');

  expect(h.api.respondInvitation).toHaveBeenCalledTimes(2);
  expect(h.api.respondInvitation).toHaveBeenNthCalledWith(2, invitation.id, 'ACCEPT');
  expect(h.state().acceptedOrderId).toBe(ORDER_ID);
});

it('clears the uncertainty banner after PENDING readback and a confirmed DECLINED response', async () => {
  const h = setup();
  await h.controller.focus();
  h.api.respondInvitation
    .mockRejectedValueOnce(new Error('response lost'))
    .mockResolvedValueOnce({ invitation: { id: invitation.id, bookingId: BOOKING_ID, status: 'DECLINED' } });

  await h.controller.respond(invitation.id, 'ACCEPT');
  expect(h.state().recoveryPending).toBe(false);
  expect(h.state().actionInFlight[invitation.id]).toBeUndefined();
  await h.controller.respond(invitation.id, 'DECLINE');

  expect(h.state().recoveryPending).toBe(false);
  expect(h.state().invitations).toEqual([]);
  expect(h.state().actionInFlight[invitation.id]).toBeUndefined();
});

it('keeps an absent invitation locked across timeout and restart while the Jobs list cannot be read in full', async () => {
  const first = setup();
  await first.controller.focus();
  first.api.respondInvitation.mockRejectedValue(new Error('timeout'));
  first.api.getMyInvitations.mockResolvedValueOnce([invitation]).mockResolvedValue([]);
  first.orders.getMyOrdersPage.mockRejectedValue(new Error('offline'));
  await first.controller.respond(invitation.id, 'ACCEPT');
  first.controller.blur();

  const restarted = setup(true, first.auth);
  restarted.api.getMyInvitations.mockResolvedValue([]);
  restarted.orders.getMyOrdersPage.mockRejectedValue(new Error('offline'));
  await restarted.controller.focus();

  expect(restarted.state().recoveryPending).toBe(true);
  expect(restarted.state().invitations).toEqual([]);
  await restarted.controller.respond(invitation.id, 'ACCEPT');
  expect(restarted.api.respondInvitation).not.toHaveBeenCalled();
});

it('recovers lost ACCEPT ACK from paginated own Jobs and verifies exact active assignment', async () => {
  const h = setup();
  const owner = h.auth.getUserId()!;
  await h.controller.focus();

  h.api.respondInvitation.mockRejectedValue(new Error('timeout'));
  h.orders.getMyOrdersPage
    .mockResolvedValueOnce({
      data: [
        { id: 'historical-only', code: 'SO-HISTORY', status: 'COMPLETED',
          createdAt: '2030-01-01T00:00:00Z', historical: true },
        makeOrder(OTHER_ORDER_ID, owner, { bookingId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
      ],
      total: 3,
    })
    .mockResolvedValueOnce({
      data: [makeOrder(ORDER_ID, owner)],
      total: 3,
    });
  h.orders.getOrder.mockResolvedValue(makeOrder(ORDER_ID, owner));

  await h.controller.respond(invitation.id, 'ACCEPT');

  expect(h.api.respondInvitation).toHaveBeenCalledTimes(1);
  expect(h.orders.getMyOrdersPage.mock.calls).toEqual([
    [1, 100],
    [2, 100],
  ]);
  expect(h.orders.getOrder).toHaveBeenCalledWith(ORDER_ID);
  expect(h.state().acceptedOrderId).toBe(ORDER_ID);
  expect(h.state().recoveryPending).toBe(false);

  await h.controller.respond(invitation.id, 'ACCEPT');
  expect(h.api.respondInvitation).toHaveBeenCalledTimes(1);
});

it('does not treat disappearing inbox item or incomplete Jobs scan as proof of ACCEPT', async () => {
  const h = setup();
  await h.controller.focus();
  h.api.respondInvitation.mockRejectedValue(new Error('timeout'));
  h.api.getMyInvitations.mockResolvedValueOnce([invitation]).mockResolvedValue([]);
  h.orders.getMyOrdersPage.mockRejectedValue(new Error('offline'));

  await h.controller.respond(invitation.id, 'ACCEPT');

  expect(h.state().acceptedOrderId).toBeNull();
  expect(h.state().recoveryPending).toBe(true);
  await h.controller.respond(invitation.id, 'DECLINE');
  expect(h.api.respondInvitation).toHaveBeenCalledTimes(1);
});
it('T9: a lost ACCEPT for an invitation that is gone, with no order in the full Jobs list, stops spinning and says why', async () => {
  const h = setup();
  await h.controller.focus();
  h.api.respondInvitation.mockRejectedValue(new Error('timeout'));
  h.api.getMyInvitations.mockResolvedValueOnce([invitation]).mockResolvedValue([]);
  await h.controller.respond(invitation.id, 'ACCEPT');
  expect(h.state().recoveryPending).toBe(false);
  expect(h.state().actionInFlight).toEqual({});
  expect(h.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Chưa nhận được việc' }), expect.any(Function));
});
it('T9: a lost DECLINE is released when the fresh list still shows the invitation PENDING, so it can be sent again', async () => {
  const h = setup();
  await h.controller.focus();
  h.api.respondInvitation.mockRejectedValueOnce(new Error('timeout'));
  await h.controller.respond(invitation.id, 'DECLINE');
  expect(h.state().actionInFlight).toEqual({});
  h.api.respondInvitation.mockResolvedValueOnce({ invitation: { id: invitation.id, bookingId: BOOKING_ID, status: 'DECLINED' } });
  await h.controller.respond(invitation.id, 'DECLINE');
  expect(h.api.respondInvitation).toHaveBeenCalledTimes(2);
  expect(h.state().invitations).toEqual([]);
});
it('T9: a lost DECLINE while the list cannot be read stays waiting (no second POST) until a later list read', async () => {
  const h = setup();
  await h.controller.focus();
  h.api.respondInvitation.mockRejectedValueOnce(new Error('timeout'));
  h.api.getMyInvitations.mockResolvedValueOnce([invitation]).mockRejectedValueOnce(new Error('offline'));
  await h.controller.respond(invitation.id, 'DECLINE');
  await h.controller.respond(invitation.id, 'DECLINE');
  expect(h.api.respondInvitation).toHaveBeenCalledTimes(1);
  await h.controller.load();
  expect(h.state().actionInFlight).toEqual({});
});
it.each([
  [{ response: { status: 409, data: { success: false, error: { code: 'TECHNICIAN_NOT_ELIGIBLE', message: 'Minimum wallet balance is required to accept new jobs' } } } }, 'Số dư ví chưa đạt mức tối thiểu'],
  [{ response: { status: 409, data: { success: false, error: { code: 'TECHNICIAN_NOT_ELIGIBLE', message: 'Outside working schedule' } } } }, 'ngoài lịch làm việc'],
  [{ response: { status: 403, data: { success: false, error: { code: 'WORK_SUSPENDED', message: 'Technician is unavailable or suspended' } } } }, 'tạm ngưng nhận việc'],
  [{ response: { status: 403, data: { success: false, error: { code: 'PHONE_NOT_VERIFIED', message: 'Vui lòng xác thực số điện thoại' } } } }, 'xác thực số điện thoại'],
  [{ response: { status: 409, data: { success: false, error: { code: 'INVITATION_ALREADY_TAKEN', message: 'Invitation is no longer active' } } } }, 'không còn hiệu lực'],
])('T7: a refused ACCEPT shows the real reason and unlocks the invitation (%#)', async (error, text) => {
  const h = setup();
  await h.controller.focus();
  h.api.respondInvitation.mockRejectedValueOnce(error);
  await h.controller.respond(invitation.id, 'ACCEPT');
  const notice = h.notify.mock.calls.at(-1)![0];
  expect(notice.title).toBe('Chưa nhận được việc'); expect(notice.message).toContain(text);
  expect(notice.message).not.toMatch(/\b(403|409)\b|[A-Z_]{6,}/);
  expect(h.state().actionInFlight).toEqual({}); expect(h.state().recoveryPending).toBe(false);
  await h.controller.respond(invitation.id, 'ACCEPT');
  expect(h.api.respondInvitation).toHaveBeenCalledTimes(2);
});

it('rejects wrong-booking, historical, or other-technician detail as accepted CTA proof', async () => {
  const h = setup();
  const owner = h.auth.getUserId()!;
  await h.controller.focus();

  h.api.respondInvitation.mockResolvedValue({
    serviceOrder: { id: ORDER_ID },
  });
  h.orders.getOrder.mockResolvedValue(
    makeOrder(ORDER_ID, owner, {
      bookingId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    }),
  );
  await h.controller.respond(invitation.id, 'ACCEPT');
  expect(h.state().acceptedOrderId).toBeNull();

  const h2 = setup();
  // Historical summary has no technician identity or private assignment fields.
  await h2.controller.focus();
  h2.api.respondInvitation.mockResolvedValue({
    serviceOrder: { id: ORDER_ID },
  });
  h2.orders.getOrder.mockResolvedValue(
    { id: ORDER_ID, code: 'SO-HISTORY', status: 'COMPLETED',
      createdAt: '2030-01-01T00:00:00Z', historical: true },
  );
  await h2.controller.respond(invitation.id, 'ACCEPT');
  expect(h2.state().acceptedOrderId).toBeNull();

  const h3 = setup();
  await h3.controller.focus();
  h3.api.respondInvitation.mockResolvedValue({
    serviceOrder: { id: ORDER_ID },
  });
  h3.orders.getOrder.mockResolvedValue(
    makeOrder(ORDER_ID, 'different-technician'),
  );
  await h3.controller.respond(invitation.id, 'ACCEPT');
  expect(h3.state().acceptedOrderId).toBeNull();
});

it('ignores stale order reconciliation after account switch', async () => {
  const h = setup();
  const owner = h.auth.getUserId()!;
  await h.controller.focus();
  const page = deferred<TechnicianOrdersPage>();
  h.api.respondInvitation.mockRejectedValue(new Error('timeout'));
  h.orders.getMyOrdersPage.mockReturnValue(page.promise);

  const request = h.controller.respond(invitation.id, 'ACCEPT');
  h.auth.change('other-' + ++accountSequence);
  h.write.mockClear();
  h.notify.mockClear();

  page.resolve({ data: [makeOrder(ORDER_ID, owner)], total: 1 });
  await request;

  expect(h.write).not.toHaveBeenCalled();
  expect(h.notify).not.toHaveBeenCalled();
});

it('clears old-account previews when account changes while the controller is blurred', async () => {
  const h = setup();
  await h.controller.focus();
  h.controller.blur();
  h.auth.change(`other-${++accountSequence}`);
  const pending = deferred<InvitationItem[]>();
  h.api.getMyInvitations.mockReturnValue(pending.promise);
  const focus = h.controller.focus();
  expect(h.state()).toMatchObject({ invitations: [], actionInFlight: {}, loading: true });
  pending.resolve([]);
  await focus;
});

// #383 / #445(4): a successful accept must always end in the accepted notice with the order to open.
it('#383 a token renewal during the accept does not fence the inbox; a real sign-in change still does', async () => {
  const owner = `technician-${++accountSequence}`;
  let generation = 1;
  const listeners = new Set<() => void>();
  let id: string | null = owner;
  const auth = {
    getUserId: () => id,
    getSessionKey: () => (id ? `${id}:${generation}` : null),
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
  const h = setup(true, auth as unknown as ReturnType<typeof session>);
  await h.controller.focus();
  const readback = deferred<TechnicianOrderItem>();
  h.api.respondInvitation.mockResolvedValue({ serviceOrder: { id: ORDER_ID } });
  h.orders.getOrder.mockReturnValueOnce(readback.promise);
  const request = h.controller.respond(invitation.id, 'ACCEPT');
  await drain();
  listeners.forEach((listener) => listener()); // token renewed: same user, same generation
  readback.resolve(makeOrder(ORDER_ID, owner));
  await request;
  expect(h.state().acceptedOrderId).toBe(ORDER_ID);
  expect(h.notify).toHaveBeenCalledWith(expect.objectContaining({ orderId: ORDER_ID }), expect.any(Function));

  generation += 1; // logout-login of the same user is a new sign-in
  listeners.forEach((listener) => listener());
  expect(h.state().invitations).toEqual([]);
});

it('#383 a 2xx accept with an order id is announced even when the readback cannot finish, and never re-posted', async () => {
  const h = setup();
  await h.controller.focus();
  h.api.respondInvitation.mockResolvedValue({ serviceOrder: { id: ORDER_ID } });
  h.orders.getOrder.mockRejectedValue(new Error('offline'));
  await h.controller.respond(invitation.id, 'ACCEPT');
  expect(h.state().acceptedOrderId).toBe(ORDER_ID);
  expect(h.notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Đã nhận việc', orderId: ORDER_ID }), expect.any(Function));
  await h.controller.respond(invitation.id, 'ACCEPT');
  expect(h.api.respondInvitation).toHaveBeenCalledTimes(1);
});
