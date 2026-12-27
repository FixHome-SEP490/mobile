import type { QuotationDispute } from './order-session.types';

/** SM-03 (27/12/2026): an additional cost reported to the manager. These mirror the server rules for the screens only; the server decides. */
export interface ReviewableCost {
  id?: string;
  status?: unknown;
  expiresAt?: unknown;
  decidedAt?: string | null;
  createdAt?: string;
  supersedesId?: string | null;
  dispute?: QuotationDispute | null;
}

const REPORT_WINDOW_MS = 7 * 86_400_000;
const statusOf = (cost: ReviewableCost) => String(cost.status ?? '').toUpperCase();
const pastDeadline = (cost: ReviewableCost, now: number) => {
  const at = typeof cost.expiresAt === 'string' ? Date.parse(cost.expiresAt) : NaN;
  return !Number.isFinite(at) || at < now;
};

/** Nobody approves, refuses or replaces it until the manager concludes. A status this app does not know is read as still open. */
export function isCostUnderReview(cost: ReviewableCost | null | undefined): boolean {
  return !!cost?.dispute && (cost.dispute.status === 'OPEN' || cost.dispute.status === null);
}
/** Its approval time is over. Time does not run while the manager is looking at it: a "reasonable" conclusion gives a new deadline. */
export function isCostExpired(cost: ReviewableCost, now = Date.now()): boolean {
  return !isCostUnderReview(cost) && pastDeadline(cost, now);
}
/** `dispute` is absent on an older server, which takes no such report. */
export function canCustomerReportCost(cost: ReviewableCost, now = Date.now()): boolean {
  return cost.dispute === null && statusOf(cost) === 'PENDING_APPROVAL' && !pastDeadline(cost, now);
}
/** The technician's report: within 7 days of the customer's refusal, once per cost. */
export function canTechnicianReportCost(cost: ReviewableCost, now = Date.now()): boolean {
  const decided = cost.decidedAt ? Date.parse(cost.decidedAt) : NaN;
  return cost.dispute === null && statusOf(cost) === 'REJECTED' && Number.isFinite(decided) && now - decided <= REPORT_WINDOW_MS;
}
/** The technician may send a new version: it still waits for the customer, or the manager's conclusion closed it. Never twice for one cost. */
export function canReviseCost(cost: ReviewableCost, costs: readonly ReviewableCost[], now = Date.now()): boolean {
  if (isCostUnderReview(cost) || costs.some(other => !!cost.id && other.supersedesId === cost.id)) return false;
  if (statusOf(cost) === 'PENDING_APPROVAL') return !isCostExpired(cost, now);
  return isCostClosedByReview(cost);
}
export function isCostClosedByReview(cost: ReviewableCost): boolean {
  return statusOf(cost) === 'CANCELLED' && (cost.dispute?.status === 'UNREASONABLE' || cost.dispute?.status === 'REVISION_REQUESTED');
}
/** The newest cost when the manager's conclusion closed it and nothing was sent after it. */
export function latestCostClosedByReview<C extends ReviewableCost>(costs: readonly C[]): C | null {
  const latest = [...costs].sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))[0];
  return latest && isCostClosedByReview(latest) ? latest : null;
}

/** What to say about the case, for the customer and for the technician. */
export function costReviewText(cost: ReviewableCost, role: 'customer' | 'technician'): { title: string; detail: string } | null {
  if (!cost.dispute) return null;
  const customer = role === 'customer';
  const pending = statusOf(cost) === 'PENDING_APPROVAL';
  switch (cost.dispute.status) {
    case 'REASONABLE': return { title: 'FixHome đã kết luận: chi phí phát sinh hợp lý',
      detail: !pending ? '' : customer ? 'Bạn có thể đồng ý hoặc từ chối khoản này.' : 'Đang chờ khách quyết định.' };
    case 'UNREASONABLE': return { title: 'FixHome đã kết luận: chi phí phát sinh không hợp lý',
      detail: customer ? 'Bạn không phải trả khoản này. Phần đã duyệt không thay đổi.' : 'Khoản này không được tính. Phần đã duyệt không thay đổi.' };
    case 'REVISION_REQUESTED': return { title: 'FixHome yêu cầu gửi lại chi phí phát sinh',
      detail: customer ? 'Kỹ thuật viên sẽ gửi lại chi phí để bạn xem.' : 'Khoản cũ không còn hiệu lực. Vui lòng sửa và gửi lại.' };
    default: return { title: 'FixHome đang xem xét',
      detail: pending
        ? customer ? 'Bạn chưa cần quyết định khoản này. Phần đã duyệt vẫn tiếp tục.' : 'Khách chưa thể duyệt khoản này. Bạn tiếp tục phần việc đã duyệt.'
        : customer ? 'Kỹ thuật viên nhờ FixHome xem lại khoản đã từ chối. Bạn không cần làm gì thêm.' : 'FixHome sẽ xem khoản bị từ chối và phản hồi cho bạn.' };
  }
}
