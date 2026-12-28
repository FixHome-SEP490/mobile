import type { MySupportCase } from '../../api/support-cases.api';
import { parsePushData, pushOpenTarget } from '../../services/push-routing';
import { resolveCustomerNotificationTarget } from './customer-notification-target';

const BOOKING_ID = '11111111-1111-4111-8111-111111111111';
const ORDER_ID = '22222222-2222-4222-8222-222222222222';
const CASE_ID = '33333333-3333-4333-8333-333333333333';

function supportCase(
  overrides: Partial<MySupportCase> = {},
): MySupportCase {
  return {
    id: CASE_ID,
    caseType: 'other',
    status: 'open',
    bookingId: null,
    serviceOrderId: null,
    reason: 'Need support',
    description: null,
    resolutionReason: null,
    evidenceRefs: null,
    isUrgent: false,
    respondBy: null,
    resolvedAt: null,
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('resolveCustomerNotificationTarget', () => {
  it('opens the order for a guarantee or quote notice', async () => {
    for (const type of ['GUARANTEE_RELEASED', 'QUOTE_DISPUTE_DECIDED']) {
      await expect(resolveCustomerNotificationTarget({ referenceId: ORDER_ID, referenceType: 'SERVICE_ORDER', type }, { getSupportCase: jest.fn() }))
        .resolves.toMatchObject({ name: 'CustomerOrderDetail', params: { serviceOrderId: ORDER_ID } });
    }
  });
  it('opens the warranty page for a warranty notice on a ServiceOrder', async () => {
    await expect(resolveCustomerNotificationTarget({ referenceId: ORDER_ID, referenceType: 'SERVICE_ORDER', type: 'WARRANTY_CUSTOMER_RESPONSE_NEEDED' }, { getSupportCase: jest.fn() })).resolves.toEqual({ name: 'CustomerWarranties', params: { orderId: ORDER_ID } });
  });
  it('marks a TECHNICIAN_RELEASED booking notification so the request page points to a new technician', async () => {
    const getSupportCase = jest.fn();
    await expect(resolveCustomerNotificationTarget(
      { type: 'TECHNICIAN_RELEASED', referenceType: 'BOOKING', referenceId: BOOKING_ID },
      { getSupportCase },
    )).resolves.toEqual({ name: 'CustomerBookingDetail', params: { bookingId: BOOKING_ID, released: true } });
  });

  it('opens the order of a departure warning and the booking when no technician accepted', async () => {
    const getSupportCase = jest.fn();

    // Shapes as the backend creates them on 07/10/2026.
    const departureWarning = {
      type: 'ORDER_DEPARTURE_WARNING',
      referenceType: 'SERVICE_ORDER',
      referenceId: ORDER_ID,
    };
    const matchingExhausted = {
      type: 'BOOKING_MATCHING_EXHAUSTED',
      referenceType: 'BOOKING',
      referenceId: BOOKING_ID,
    };

    await expect(resolveCustomerNotificationTarget(departureWarning, { getSupportCase })).resolves.toEqual({
      name: 'CustomerOrderDetail',
      params: { serviceOrderId: ORDER_ID },
    });
    await expect(resolveCustomerNotificationTarget(matchingExhausted, { getSupportCase })).resolves.toEqual({
      name: 'CustomerBookingDetail',
      params: { bookingId: BOOKING_ID },
    });

    expect(getSupportCase).not.toHaveBeenCalled();
  });

  it('routes only real Booking and ServiceOrder UUID references directly', async () => {
    const getSupportCase = jest.fn();

    await expect(resolveCustomerNotificationTarget({
      referenceType: 'BOOKING',
      referenceId: BOOKING_ID,
    }, { getSupportCase })).resolves.toEqual({
      name: 'CustomerBookingDetail',
      params: { bookingId: BOOKING_ID },
    });

    await expect(resolveCustomerNotificationTarget({
      referenceType: 'service_order',
      referenceId: ORDER_ID,
    }, { getSupportCase })).resolves.toEqual({
      name: 'CustomerOrderDetail',
      params: { serviceOrderId: ORDER_ID },
    });

    expect(getSupportCase).not.toHaveBeenCalled();
  });

  it('resolves a SupportCase through the actor-safe lookup and prefers its ServiceOrder', async () => {
    const getSupportCase = jest.fn().mockResolvedValue(
      supportCase({ serviceOrderId: ORDER_ID, bookingId: BOOKING_ID }),
    );

    await expect(resolveCustomerNotificationTarget({
      referenceType: 'SUPPORT_CASE',
      referenceId: CASE_ID,
    }, { getSupportCase })).resolves.toEqual({
      name: 'CustomerOrderDetail',
      params: { serviceOrderId: ORDER_ID, screen: 'SupportCaseDetail', params: { caseId: CASE_ID } },
    });
    expect(getSupportCase).toHaveBeenCalledWith(CASE_ID);
  });

  it('V4b M3: never opens a case other than the one the notice names', async () => {
    const getSupportCase = jest.fn().mockResolvedValue(
      supportCase({ id: '00000000-0000-4000-8000-000000000001', serviceOrderId: ORDER_ID, bookingId: BOOKING_ID }),
    );
    await expect(resolveCustomerNotificationTarget({ referenceType: 'SUPPORT_CASE', referenceId: CASE_ID }, { getSupportCase }))
      .resolves.toBeNull();
  });

  it('opens the case itself, not the booking page, when a SupportCase has no ServiceOrder yet (V3 S13)', async () => {
    const getSupportCase = jest.fn().mockResolvedValue(
      supportCase({ bookingId: BOOKING_ID }),
    );

    await expect(resolveCustomerNotificationTarget({
      referenceType: 'support_case',
      referenceId: CASE_ID,
    }, { getSupportCase })).resolves.toEqual({
      name: 'SupportCaseStandalone',
      params: { caseId: CASE_ID },
    });
  });

  it.each([
    { referenceType: null, referenceId: BOOKING_ID },
    { referenceType: 'BOOKING', referenceId: 'not-a-uuid' },
    { referenceType: 'review', referenceId: CASE_ID },
    { referenceType: 'part_request', referenceId: CASE_ID },
    { referenceType: 'WITHDRAWAL_REQUEST', referenceId: CASE_ID },
  ])('does not invent a Customer route for unsupported/malformed reference %#', async (item) => {
    const getSupportCase = jest.fn();

    await expect(resolveCustomerNotificationTarget(
      item,
      { getSupportCase },
    )).resolves.toBeNull();
    expect(getSupportCase).not.toHaveBeenCalled();
  });

  it('never guesses a route when an owned SupportCase has no valid order or booking id', async () => {
    const getSupportCase = jest.fn().mockResolvedValue(
      supportCase({ serviceOrderId: 'bad', bookingId: null }),
    );

    await expect(resolveCustomerNotificationTarget({
      referenceType: 'SUPPORT_CASE',
      referenceId: CASE_ID,
    }, { getSupportCase })).resolves.toBeNull();
  });

  it('N01: opens a general case (no order, no booking) by its id', async () => {
    const getSupportCase = jest.fn().mockResolvedValue(supportCase({ serviceOrderId: null, bookingId: null }));
    await expect(resolveCustomerNotificationTarget({ referenceType: 'SUPPORT_CASE', referenceId: CASE_ID }, { getSupportCase }))
      .resolves.toEqual({ name: 'SupportCaseStandalone', params: { caseId: CASE_ID } });
  });

  it('propagates actor-safe SupportCase lookup failure so the screen can stay put', async () => {
    const getSupportCase = jest.fn().mockRejectedValue(new Error('forbidden'));

    await expect(resolveCustomerNotificationTarget({
      referenceType: 'SUPPORT_CASE',
      referenceId: CASE_ID,
    }, { getSupportCase })).rejects.toThrow('forbidden');
  });

  it('INT-02: a missed call opens its chat, only with a real id', async () => {
    const open = (referenceId: string) => resolveCustomerNotificationTarget({ type: 'CALL_MISSED', referenceType: 'conversation', referenceId }, { getSupportCase: jest.fn() });
    await expect(open(CASE_ID)).resolves.toEqual({ name: 'ChatThread', params: { conversationId: CASE_ID, counterpartName: '' } });
    await expect(open('x')).resolves.toBeNull();
  });

  it('opens the parent visit for a VISIT_GROUP reference', async () => {
    await expect(resolveCustomerNotificationTarget(
      { type: 'VISIT_CASH_DECLARED', referenceType: 'VISIT_GROUP', referenceId: BOOKING_ID },
      { getSupportCase: jest.fn() },
    )).resolves.toEqual({ name: 'CustomerVisit', params: { visitGroupId: BOOKING_ID } });
  });
});

describe('night 3: wallet and identity notices', () => {
  const deps = { getSupportCase: jest.fn() };
  it('a refused identity check opens the identity check screen', async () => {
    await expect(resolveCustomerNotificationTarget({ referenceId: CASE_ID, referenceType: 'customer_verification', type: 'CUSTOMER_KYC_REJECTED' }, deps))
      .resolves.toEqual({ name: 'CustomerKyc' });
  });
  it('a wallet adjustment opens the wallet, a withdrawal notice the withdrawal screen', async () => {
    await expect(resolveCustomerNotificationTarget({ referenceId: CASE_ID, referenceType: 'CUSTOMER_WALLET_TRANSACTION', type: 'WALLET_ADJUSTED' }, deps))
      .resolves.toEqual({ name: 'CustomerWallet' });
    await expect(resolveCustomerNotificationTarget({ referenceId: CASE_ID, referenceType: 'CUSTOMER_WITHDRAWAL', type: 'withdrawal_paid' }, deps))
      .resolves.toEqual({ name: 'CustomerWithdraw' });
  });
  it('still opens nothing for a malformed id or an unknown type', async () => {
    await expect(resolveCustomerNotificationTarget({ referenceId: 'not-a-uuid', referenceType: 'CUSTOMER_WALLET_TRANSACTION' }, deps)).resolves.toBeNull();
    await expect(resolveCustomerNotificationTarget({ referenceId: CASE_ID, referenceType: 'TECHNICIAN_PROFILE' }, deps)).resolves.toBeNull();
    expect(deps.getSupportCase).not.toHaveBeenCalled();
  });
});

describe('FH-P07: cash received by the technician', () => {
  const deps = { getSupportCase: jest.fn() };
  it('opens the order of a single-order payment (SOLO) and the visit of a group one, from the list and from a push alike', async () => {
    for (const [referenceType, target] of [
      ['SOLO', { name: 'CustomerOrderDetail', params: { serviceOrderId: ORDER_ID } }],
      ['VISIT_GROUP', { name: 'CustomerVisit', params: { visitGroupId: ORDER_ID } }],
    ] as const) {
      const notice = { type: 'CASH_INTENT_RECEIVED', referenceType, referenceId: ORDER_ID };
      const push = pushOpenTarget(parsePushData({ kind: 'notification', notificationId: 'n1', ...notice })!, {});
      if (push.screen !== 'Notifications') throw new Error('not a notice');
      await expect(resolveCustomerNotificationTarget(notice, deps)).resolves.toEqual(target);
      await expect(resolveCustomerNotificationTarget(push.item, deps)).resolves.toEqual(target);
    }
  });
  it('opens nothing for a malformed id', async () => {
    await expect(resolveCustomerNotificationTarget({ type: 'CASH_INTENT_RECEIVED', referenceType: 'SOLO', referenceId: 'FH-1' }, deps)).resolves.toBeNull();
  });
});
