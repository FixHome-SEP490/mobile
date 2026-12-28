import {
  createCustomerQuotationDecisionController,
  parseSafeIntegerMoney,
  REJECT_WHOLE_ORDER_WARNING,
  APPROVE_NOT_PAYMENT_NOTE,
  type CustomerQuotationDecisionDependencies,
  type CustomerQuotationDecisionTransport,
} from './customer-quotation-controller';
import { createOrderCommandJournal } from '../runtime/order-command-journal';
import type { OrderSessionKey, OrderSessionSnapshot } from '../domain/order-session.types';
import { createOrderSessionSnapshot, readyResource } from '../domain/order-session.types';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    async getItem(k: string) {
      return store.get(k) ?? null;
    },
    async setItem(k: string, v: string) {
      store.set(k, v);
    },
  };
}

describe('Decision copy', () => {
  it('exact warnings and notes match required strings', () => {
    expect(REJECT_WHOLE_ORDER_WARNING).toBe('Từ chối báo giá sẽ hủy toàn bộ đơn dịch vụ, không chỉ báo giá');
    expect(APPROVE_NOT_PAYMENT_NOTE).toBe('Duyệt báo giá chưa phải thanh toán.');
  });
});

describe('createCustomerQuotationDecisionController', () => {
  let key: OrderSessionKey;
  let snapshot: OrderSessionSnapshot;
  let journal: ReturnType<typeof createOrderCommandJournal>;
  let transport: CustomerQuotationDecisionTransport;
  let coordinator: any;
  let deps: CustomerQuotationDecisionDependencies;

  const quoteId = '11111111-2222-4333-8444-555555555555';
  const laborItemId = '66666666-7777-4888-8999-000000000000';

  beforeEach(async () => {
    key = { userId: 'cust-1', role: 'customer', sessionGeneration: 1, serviceOrderId: 'order-1' };
    snapshot = createOrderSessionSnapshot(key);
    snapshot.access = 'current';
    snapshot.order = readyResource(
      {
        id: 'order-1',
        code: 'SO-01',
        bookingId: 'booking-1',
        serviceName: 'Sửa điều hòa',
        status: 'EN_ROUTE',
        pricingMode: 'INSPECTION_REQUIRED',
        customerName: 'Khách hàng',
        customerPhone: '0900000000',
        technician: { id: 'tech-1', fullName: 'Thợ' },
        laborTotal: 150000,
        partsTotal: 100000,
        grandTotal: 250000,
        paymentStatus: 'UNPAID',
        createdAt: '2026-10-13T00:00:00Z',
      } as any,
      1,
      1,
    );
    snapshot.resources.quotations = readyResource(
      [
        {
          id: quoteId,
          serviceOrderId: 'order-1',
          technicianId: 'tech-1',
          status: 'SENT',
          version: 1,
          laborTotal: 150000,
          partsTotal: 0,
          items: [
            { id: laborItemId, type: 'labor', description: 'Công thợ', quantity: 1, unitPrice: 150000 },
          ],
        },
      ] as any,
      1,
      1,
    );

    journal = createOrderCommandJournal(createMemoryStorage());
    await journal.restore();

    transport = {
      approveQuotation: jest.fn(async () => ({ success: true })),
      rejectQuotation: jest.fn(async () => ({ success: true })),
    };

    coordinator = {
      getSnapshot: () => snapshot,
      refreshOrderSession: jest.fn(async () => {}),
      loadResource: jest.fn(async () => {}),
    };

    deps = {
      coordinator,
      journal,
      transport,
      getKey: () => key,
      isActive: () => true,
      newIntentId: () => 'intent-qd-1',
    };
  });

  it('approve EN_ROUTE: submits approved decision and resolves when quote is APPROVED', async () => {
    const ctrl = createCustomerQuotationDecisionController(deps);
    expect(ctrl.confirm('APPROVE')).toBe(true);
    expect(ctrl.getState().confirmDraft?.action).toBe('APPROVE');

    let postCalled = false;
    transport.approveQuotation = jest.fn(async () => {
      postCalled = true;
      return { success: true };
    });

    coordinator.refreshOrderSession.mockImplementation(async () => {
      if (postCalled) {
        ((snapshot.resources.quotations as any).data[0]).status = 'APPROVED';
      }
    });

    await ctrl.submit();
    expect(transport.approveQuotation).toHaveBeenCalledTimes(1);
    expect(transport.approveQuotation).toHaveBeenCalledWith(quoteId);
    expect(ctrl.getState().phase).toBe('resolved');
    expect(ctrl.getState().decidedAction).toBe('APPROVE');
  });

  it('reject sends the inspection fee acknowledgement only when ticked', async () => {
    const ctrl = createCustomerQuotationDecisionController(deps);
    expect(ctrl.confirm('REJECT')).toBe(true);
    await ctrl.submit(true);
    expect(transport.rejectQuotation).toHaveBeenCalledWith(quoteId, true);
  });

  it('a 422 INSPECTION_FEE_ACK_REQUIRED is a known refusal: keeps the draft, exposes the amount, no unknown lock', async () => {
    const ctrl = createCustomerQuotationDecisionController(deps);
    expect(ctrl.confirm('REJECT')).toBe(true);
    transport.rejectQuotation = jest.fn(async () => {
      throw { response: { status: 422, data: { error: { code: 'INSPECTION_FEE_ACK_REQUIRED', message: 'x', details: { amountVnd: 50000, policyVersion: 'IF1-50000' } } } } };
    });
    await ctrl.submit();
    expect(transport.rejectQuotation).toHaveBeenCalledWith(quoteId, false);
    expect(ctrl.getState().phase).toBe('idle');
    expect(ctrl.getState().inspectionFeeAck).toEqual({ amountVnd: 50000 });
    expect(ctrl.getState().confirmDraft?.action).toBe('REJECT');
    expect(journal.hasUnresolved(key)).toBe(false);

    // The retry with the tick goes through.
    let postCalled = false;
    transport.rejectQuotation = jest.fn(async () => { postCalled = true; return { success: true }; });
    coordinator.refreshOrderSession.mockImplementation(async () => {
      if (postCalled) {
        ((snapshot.resources.quotations as any).data[0]).status = 'REJECTED';
        ((snapshot.order as any).data).status = 'CANCELLED';
      }
    });
    let n = 0;
    deps.newIntentId = () => `intent-qd-${++n + 1}`;
    const again = createCustomerQuotationDecisionController(deps);
    expect(again.confirm('REJECT')).toBe(true);
    await again.submit(true);
    expect(transport.rejectQuotation).toHaveBeenCalledWith(quoteId, true);
    expect(again.getState().phase).toBe('resolved');
  });

  it('sends the optional reason with a refusal', async () => {
    const ctrl = createCustomerQuotationDecisionController(deps);
    expect(ctrl.confirm('REJECT')).toBe(true);
    await ctrl.submit(false, ' Giá cao ');
    expect(transport.rejectQuotation).toHaveBeenCalledWith(quoteId, false, 'Giá cao');
  });

  it.each([['OPEN', false], ['REVISION_REQUESTED', false], ['REASONABLE', true]])('report %s: decision allowed = %s', (status, allowed) => {
    (snapshot.resources.quotations as any).data[0].dispute = { supportCaseId: 'c', caseCode: 'HS-1', status, conclusionText: null, decidedAt: null };
    const ctrl = createCustomerQuotationDecisionController(deps);
    expect(ctrl.confirm('APPROVE')).toBe(allowed);
  });

  it.each(['APPROVE', 'REJECT'] as const)('409 QUOTATION_UNDER_REVIEW on %s is a known refusal, not an unknown result', async (action) => {
    const refuse = jest.fn(async () => { throw { response: { status: 409, data: { error: { code: 'QUOTATION_UNDER_REVIEW' } } } }; });
    transport.approveQuotation = refuse; transport.rejectQuotation = refuse;
    const ctrl = createCustomerQuotationDecisionController(deps);
    expect(ctrl.confirm(action)).toBe(true);
    await ctrl.submit();
    expect(ctrl.getState().phase).toBe('denied');
    expect(ctrl.getState().message).toContain('FixHome đang xem xét');
    expect(journal.hasUnresolved(key)).toBe(false);
  });

  it('any other reject error still ends unknown (no fee box invented)', async () => {
    const ctrl = createCustomerQuotationDecisionController(deps);
    expect(ctrl.confirm('REJECT')).toBe(true);
    transport.rejectQuotation = jest.fn(async () => { throw { response: { status: 500, data: {} } }; });
    await ctrl.submit();
    expect(ctrl.getState().inspectionFeeAck).toBeUndefined();
    expect(ctrl.getState().phase).toBe('unknown');
  });

  it('reject terminal: resolves ONLY when quote is REJECTED AND order is CANCELLED', async () => {
    const ctrl = createCustomerQuotationDecisionController(deps);
    expect(ctrl.confirm('REJECT')).toBe(true);

    let postCalled = false;
    transport.rejectQuotation = jest.fn(async () => {
      postCalled = true;
      return { success: true };
    });

    coordinator.refreshOrderSession.mockImplementation(async () => {
      if (postCalled) {
        // Quote rejected but order still EN_ROUTE -> must remain UNRESOLVED
        ((snapshot.resources.quotations as any).data[0]).status = 'REJECTED';
      }
    });

    await ctrl.submit();
    expect(transport.rejectQuotation).toHaveBeenCalledTimes(1);
    expect(ctrl.getState().phase).toBe('unknown');

    // When canonical order cancellation is reflected in readback, verify resolves it
    ((snapshot.order as any).data).status = 'CANCELLED';
    await ctrl.verify();
    expect(ctrl.getState().phase).toBe('resolved');
  });

  it('GET still SENT does not unlock and stays unknown', async () => {
    const ctrl = createCustomerQuotationDecisionController(deps);
    ctrl.confirm('APPROVE');

    // Server returns SENT still after POST
    await ctrl.submit();
    expect(ctrl.getState().phase).toBe('unknown');
    expect(ctrl.getState().message).toMatch(/chưa xác định/);
  });

  it('a check cut short before the screen is in front never stays on "Đang xử lý…" (emulator 07/12, cold start)', async () => {
    let active = true;
    const ctrl = createCustomerQuotationDecisionController({ ...deps, isActive: () => active });
    ctrl.confirm('APPROVE');
    await ctrl.submit();
    expect(ctrl.getState().phase).toBe('unknown');

    const run = ctrl.verify();
    expect(ctrl.getState().phase).toBe('verifying');
    active = false;
    await run;
    expect(ctrl.getState().phase).toBe('unknown');
    expect(ctrl.getState().message).toMatch(/chưa xác định/);

    // Once in front, the manual check works again and resolves from the server.
    active = true;
    ((snapshot.resources.quotations as any).data[0]).status = 'APPROVED';
    await ctrl.verify();
    expect(ctrl.getState().phase).toBe('resolved');
  });

  it('target change (quote version / status / technician) between confirm and submit blocks POST', async () => {
    const ctrl = createCustomerQuotationDecisionController(deps);
    ctrl.confirm('APPROVE');

    // Version bumped on server before submit
    ((snapshot.resources.quotations as any).data[0]).version = 2;

    await ctrl.submit();
    expect(transport.approveQuotation).not.toHaveBeenCalled();
    expect(ctrl.getState().phase).toBe('denied');
    expect(ctrl.getState().message).toMatch(/đã được cập nhật hoặc thay đổi/);
  });

  it('superseded or approved quotes cannot be confirmed', async () => {
    ((snapshot.resources.quotations as any).data[0]).status = 'APPROVED';
    const ctrl = createCustomerQuotationDecisionController(deps);
    expect(ctrl.confirm('APPROVE')).toBe(false);
    expect(ctrl.getState().phase).toBe('denied');

    ((snapshot.resources.quotations as any).data[0]).status = 'SUPERSEDED';
    expect(ctrl.confirm('APPROVE')).toBe(false);
  });

  it('cancelConfirm clears draft with zero writes', async () => {
    const ctrl = createCustomerQuotationDecisionController(deps);
    ctrl.confirm('APPROVE');
    ctrl.cancelConfirm();
    expect(ctrl.getState().confirmDraft).toBeNull();
    expect(transport.approveQuotation).not.toHaveBeenCalled();
  });

  it('double tap is prevented and inactive session aborts submit', async () => {
    let resolvePost: (val: any) => void;
    const postPromise = new Promise(res => {
      resolvePost = res;
    });
    transport.approveQuotation = jest.fn(() => postPromise);

    const ctrl = createCustomerQuotationDecisionController(deps);
    ctrl.confirm('APPROVE');

    const p1 = ctrl.submit();
    const p2 = ctrl.submit(); // second tap while busy

    resolvePost!({ success: true });
    await Promise.all([p1, p2]);

    expect(transport.approveQuotation).toHaveBeenCalledTimes(1);

    // Inactive test
    deps.isActive = () => false;
    ctrl.confirm('APPROVE');
    await ctrl.submit();
    expect(transport.approveQuotation).toHaveBeenCalledTimes(1);
  });

  it('parseSafeIntegerMoney strictly parses safe integers and rejects decimals/unsafe/negative', () => {
    expect(parseSafeIntegerMoney(150000)).toBe(150000);
    expect(parseSafeIntegerMoney('150000')).toBe(150000);
    expect(parseSafeIntegerMoney(0)).toBe(0);
    expect(parseSafeIntegerMoney('0')).toBe(0);

    expect(parseSafeIntegerMoney(150.5)).toBeNull();
    expect(parseSafeIntegerMoney('150.5')).toBeNull();
    expect(parseSafeIntegerMoney(-1)).toBeNull();
    expect(parseSafeIntegerMoney(Number.MAX_SAFE_INTEGER + 100)).toBeNull();
    expect(parseSafeIntegerMoney('abc')).toBeNull();
  });

  it('foreign holder quote or fixed-price order cannot be confirmed', async () => {
    // Fixed price order
    ((snapshot.order as any).data).pricingMode = 'FIXED_PRICE';
    const ctrlFixed = createCustomerQuotationDecisionController(deps);
    expect(ctrlFixed.confirm('APPROVE')).toBe(false);
    expect(ctrlFixed.getState().phase).toBe('denied');

    // Foreign quote technicianId
    ((snapshot.order as any).data).pricingMode = 'INSPECTION_REQUIRED';
    ((snapshot.resources.quotations as any).data[0]).technicianId = 'tech-foreign';
    const ctrlForeign = createCustomerQuotationDecisionController(deps);
    expect(ctrlForeign.confirm('APPROVE')).toBe(false);
    expect(ctrlForeign.getState().phase).toBe('denied');
  });

  it('failed preflight GET before POST publishes denied and allows successful retry without lock', async () => {
    const ctrl = createCustomerQuotationDecisionController(deps);
    ctrl.confirm('APPROVE');

    // Preflight refresh throws network error
    coordinator.refreshOrderSession.mockRejectedValueOnce(new Error('Network offline'));

    await ctrl.submit();
    expect(transport.approveQuotation).not.toHaveBeenCalled();
    expect(ctrl.getState().phase).toBe('denied');
    expect(ctrl.getState().message).toMatch(/Không thể kết nối/);
    expect(journal.hasUnresolved(key)).toBe(false); // No lock!

    // Network recovers -> submit again succeeds!
    let postCalled = false;
    transport.approveQuotation = jest.fn(async () => {
      postCalled = true;
      return { success: true };
    });
    coordinator.refreshOrderSession.mockImplementation(async () => {
      if (postCalled) {
        ((snapshot.resources.quotations as any).data[0]).status = 'APPROVED';
      }
    });
    await ctrl.submit();
    expect(transport.approveQuotation).toHaveBeenCalledTimes(1);
    expect(ctrl.getState().phase).toBe('resolved');
  });

  it('target change during deferred journal storage aborts with ZERO POST and failed-known', async () => {
    // Custom storage that mutates snapshot version during setItem (deferred storage)
    let setItemCalled = false;
    const slowStorage = {
      async getItem() { return null; },
      async setItem(_k: string, _v: string) {
        if (!setItemCalled) {
          setItemCalled = true;
          // While journal is awaiting durable write, order technician changes
          ((snapshot.order as any).data).technician = { id: 'tech-changed', fullName: 'Thợ mới' };
        }
      },
    };
    const deferredJournal = createOrderCommandJournal(slowStorage);
    const deferredDeps = { ...deps, journal: deferredJournal };
    const ctrl = createCustomerQuotationDecisionController(deferredDeps);

    ctrl.confirm('APPROVE');
    await ctrl.submit();

    // ZERO POST sent!
    expect(transport.approveQuotation).not.toHaveBeenCalled();
    expect(ctrl.getState().phase).toBe('denied');
    expect(ctrl.getState().message).toMatch(/dữ liệu đã thay đổi/);
  });

  it('exact readback via transport.getQuotation verifies target and exposes resolvedQuotation with actual scope', async () => {
    transport.getQuotation = jest.fn(async (id: string) => ({
      data: {
        id,
        serviceOrderId: 'order-1',
        technicianId: 'tech-1',
        status: 'APPROVED',
        version: 1,
        laborTotal: 150000,
        partsTotal: 0,
        items: [
          { id: laborItemId, type: 'labor', description: 'Công thợ', quantity: 1, unitPrice: 150000 },
        ],
      },
    }));

    const ctrl = createCustomerQuotationDecisionController(deps);
    ctrl.confirm('APPROVE');

    await ctrl.submit();
    expect(transport.getQuotation).toHaveBeenCalledWith(quoteId);
    expect(ctrl.getState().phase).toBe('resolved');
    expect(ctrl.getState().resolvedQuotation).toBeDefined();
    expect(ctrl.getState().resolvedQuotation?.id).toBe(quoteId);
    expect(ctrl.getState().resolvedQuotation?.status).toBe('APPROVED');
  });

  it('malformed exact readback (APPROVED but missing scope) stays unresolved with no fabricated scope', async () => {
    // APPROVED status but empty items and missing subtotals: strict projection
    // must reject, never expose items [] or zero totals as resolved scope.
    transport.getQuotation = jest.fn(async (id: string) => ({
      data: {
        id,
        serviceOrderId: 'order-1',
        technicianId: 'tech-1',
        status: 'APPROVED',
        version: 1,
        items: [],
      },
    }));

    const ctrl = createCustomerQuotationDecisionController(deps);
    ctrl.confirm('APPROVE');

    await ctrl.submit();
    expect(transport.getQuotation).toHaveBeenCalledWith(quoteId);
    expect(transport.approveQuotation).toHaveBeenCalledTimes(1);
    expect(ctrl.getState().phase).toBe('unknown');
    expect(ctrl.getState().resolvedQuotation).toBeNull();
  });

  it('submit restore hasUnresolved releases busy so pending can GET verify, with NO marker deletion/replay', async () => {
    await journal.begin(key, { intentId: 'intent-pending-1', entityId: quoteId, operation: 'quote-decision' });
    const ctrl = createCustomerQuotationDecisionController(deps);
    expect(ctrl.confirm('APPROVE')).toBe(true);

    const refreshBefore = (coordinator.refreshOrderSession as jest.Mock).mock.calls.length;
    await ctrl.submit();
    expect(transport.approveQuotation).not.toHaveBeenCalled();
    expect(ctrl.getState().phase).toBe('unknown');
    expect(journal.hasUnresolved(key)).toBe(true);
    expect(journal.list(key.userId)).toHaveLength(1);
    expect(coordinator.refreshOrderSession).toHaveBeenCalledTimes(refreshBefore);

    await ctrl.verify();
    expect(coordinator.refreshOrderSession.mock.calls.length).toBeGreaterThan(refreshBefore);
    expect(journal.hasUnresolved(key)).toBe(true);
    expect(journal.list(key.userId)).toHaveLength(1);
    expect(transport.approveQuotation).not.toHaveBeenCalled();
  });

  it('submit restore session-change releases busy without marker replay', async () => {
    const mutatingStorage = {
      async getItem() {
        snapshot.key.sessionGeneration = 999;
        return null;
      },
      async setItem() {},
    };
    const freshJournal = createOrderCommandJournal(mutatingStorage);
    const freshDeps = { ...deps, journal: freshJournal };
    const ctrl = createCustomerQuotationDecisionController(freshDeps);
    expect(ctrl.confirm('APPROVE')).toBe(true);

    await ctrl.submit();
    expect(transport.approveQuotation).not.toHaveBeenCalled();
    expect(freshJournal.list(key.userId)).toHaveLength(0);

    snapshot.key.sessionGeneration = 1;
    await ctrl.submit();
    expect(transport.approveQuotation).toHaveBeenCalledTimes(1);
  });
});
