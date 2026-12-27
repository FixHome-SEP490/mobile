import { actionableExtras, resolveCustomerTask, resolveTechnicianTask } from './order-task-resolver';
import { createOrderSessionSnapshot, readyResource, type OrderSessionKey } from './order-session.types';
import { normalizeOrderResource } from './order-view-models';
import { canCustomerReportCost, canReviseCost, canTechnicianReportCost, costReviewText, isCostExpired, isCostUnderReview, latestCostClosedByReview } from './extra-cost-dispute';

const PAST = '2020-01-01T00:00:00Z', FUTURE = '2099-01-01T00:00:00Z';
const dispute = (status: string | null) => ({ supportCaseId: 'case-1', caseCode: 'HS-1', status, conclusionText: null, decidedAt: null }) as any;
const cost = (over: object = {}) => ({ id: 'c1', serviceOrderId: 'o1', status: 'pending_approval', expiresAt: FUTURE, dispute: null, ...over }) as any;

describe('additional cost under review (SM-03)', () => {
  it('locks the cost and stops its deadline only while the case is open or its status is unknown', () => {
    for (const status of ['OPEN', null]) {
      expect(isCostUnderReview(cost({ dispute: dispute(status) }))).toBe(true);
      expect(isCostExpired(cost({ dispute: dispute(status), expiresAt: PAST }))).toBe(false);
      expect(canReviseCost(cost({ dispute: dispute(status) }), [])).toBe(false);
    }
    expect(isCostUnderReview(cost({ dispute: dispute('REASONABLE') }))).toBe(false);
    expect(isCostExpired(cost({ dispute: dispute('REASONABLE'), expiresAt: PAST }))).toBe(true);
    expect(isCostUnderReview(cost())).toBe(false);
  });

  it('customer reports once, only a waiting cost in time, and never on an older server', () => {
    expect(canCustomerReportCost(cost())).toBe(true);
    expect(canCustomerReportCost(cost({ expiresAt: PAST }))).toBe(false);
    expect(canCustomerReportCost(cost({ status: 'REJECTED' }))).toBe(false);
    expect(canCustomerReportCost(cost({ dispute: dispute('REASONABLE') }))).toBe(false);
    expect(canCustomerReportCost(cost({ dispute: undefined }))).toBe(false);
  });

  it('technician reports a refused cost within 7 days, once', () => {
    const now = Date.parse('2026-12-27T00:00:00Z');
    const refused = (over: object = {}) => cost({ status: 'rejected', decidedAt: '2026-12-21T00:00:00Z', ...over });
    expect(canTechnicianReportCost(refused(), now)).toBe(true);
    expect(canTechnicianReportCost(refused({ decidedAt: '2026-12-19T23:59:00Z' }), now)).toBe(false);
    expect(canTechnicianReportCost(refused({ decidedAt: null }), now)).toBe(false);
    expect(canTechnicianReportCost(refused({ dispute: dispute('OPEN') }), now)).toBe(false);
    expect(canTechnicianReportCost(refused({ dispute: undefined }), now)).toBe(false);
    expect(canTechnicianReportCost(refused({ status: 'expired' }), now)).toBe(false);
  });

  it('sends a new version of a waiting cost or one the conclusion closed, never twice', () => {
    expect(canReviseCost(cost(), [])).toBe(true);
    expect(canReviseCost(cost({ expiresAt: PAST }), [])).toBe(false);
    for (const status of ['UNREASONABLE', 'REVISION_REQUESTED']) {
      const closed = cost({ status: 'cancelled', dispute: dispute(status), expiresAt: PAST });
      expect(canReviseCost(closed, [closed])).toBe(true);
      expect(canReviseCost(closed, [closed, cost({ id: 'c2', supersedesId: 'c1' })])).toBe(false);
    }
    expect(canReviseCost(cost({ status: 'cancelled' }), [])).toBe(false);
    expect(canReviseCost(cost({ status: 'approved' }), [])).toBe(false);
  });

  it('asks to send again only while the closed cost is the newest one', () => {
    const closed = cost({ status: 'cancelled', dispute: dispute('REVISION_REQUESTED'), createdAt: '2026-12-01T00:00:00Z' });
    expect(latestCostClosedByReview([closed])?.id).toBe('c1');
    expect(latestCostClosedByReview([closed, cost({ id: 'c2', createdAt: '2026-12-02T00:00:00Z' })])).toBeNull();
    expect(latestCostClosedByReview([])).toBeNull();
  });

  it('says nothing without a case, and a technician report never asks the customer for anything', () => {
    expect(costReviewText(cost(), 'customer')).toBeNull();
    expect(costReviewText(cost({ status: 'rejected', dispute: dispute('OPEN') }), 'customer')?.detail).toContain('không cần làm gì thêm');
    expect(costReviewText(cost({ dispute: dispute('REASONABLE') }), 'customer')?.detail).toBe('Bạn có thể đồng ý hoặc từ chối khoản này.');
    expect(costReviewText(cost({ status: 'rejected', dispute: dispute('REASONABLE') }), 'customer')?.detail).toBe('');
  });

  it('an overdue cost under review stays the current task on both sides; without a case it no longer blocks', () => {
    const snap = (role: 'customer' | 'technician', row: object) => {
      const key: OrderSessionKey = { userId: 'u1', role, sessionGeneration: 1, serviceOrderId: 'o1' };
      const s = createOrderSessionSnapshot(key);
      s.access = 'current';
      s.order = readyResource({ id: 'o1', status: 'UNDER_REPAIR', technician: { id: 'u1' } } as any, 1, 1);
      s.resources.extras = readyResource([row] as any, 1, 1);
      return s;
    };
    const reviewed = cost({ expiresAt: PAST, dispute: dispute('OPEN') });
    expect(resolveCustomerTask(snap('customer', reviewed)).taskId).toBe('C07');
    expect(resolveTechnicianTask(snap('technician', reviewed)).taskId).toBe('T11');
    expect(actionableExtras(snap('customer', cost({ expiresAt: PAST })))).toEqual([]);
  });

  it('reads the case from the server: a valid one, none, or an older server', () => {
    const read = (row: object) => normalizeOrderResource('extras', [{ id: 'c1', serviceOrderId: 'o1', status: 'pending_approval', ...row }], 'o1', 'customer')[0] as any;
    expect(read({ dispute: { supportCaseId: 'case-1', caseCode: 'HS-1', status: 'OPEN' } }).dispute).toMatchObject({ supportCaseId: 'case-1', status: 'OPEN' });
    expect(read({ dispute: { supportCaseId: 'case-1', status: 'NEW_VALUE' } }).dispute.status).toBeNull();
    expect(read({ dispute: null }).dispute).toBeNull();
    expect('dispute' in read({})).toBe(false);
  });
});
