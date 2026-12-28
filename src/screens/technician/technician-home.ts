// Pure view logic for the technician Home tab (priority job + this-week stats).
import { isHistoricalOrder, type TechnicianOrderItem, type ServiceOrderItem } from '../../api/orders.api';
import { isSameVnDay, vnParts, vnWallClockToDate } from '../../utils/vn-time';


const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const ACTIVE_PRIORITY = ['EN_ROUTE', 'ACCEPTED', 'UNDER_REPAIR', 'IN_PROGRESS'];
const upper = (status: unknown) => String(status ?? '').toUpperCase();

/**
 * Technician Home GET guard. An older request cannot replace a newer list,
 * and an observed historical summary permanently revokes that full DTO in
 * this screen instance. No private data is stored by this guard.
 */
export function createHomeOrdersReadGuard() {
  let generation = 0;
  let active = true;
  const revokedIds = new Set<string>();
  return {
    begin: () => { active = true; return ++generation; },
    isCurrent: (request: number) => active && request === generation,
    invalidate: () => { active = false; generation += 1; },
    resolve(request: number, rows: TechnicianOrderItem[]): {
      orders: ServiceOrderItem[] | null; revokedIds: string[];
    } {
      // A stale successful GET still proves historical access was revoked.
      // Generation controls only which full rows may replace the visible list.
      if (!active) return { orders: null, revokedIds: [] };
      const confirmed: string[] = [];
      for (const row of rows) {
        if (isHistoricalOrder(row) && !revokedIds.has(row.id)) {
          revokedIds.add(row.id);
          confirmed.push(row.id);
        }
      }
      if (request !== generation) return { orders: null, revokedIds: confirmed };
      return {
        orders: rows.filter(
          (row): row is ServiceOrderItem => !isHistoricalOrder(row) && !revokedIds.has(row.id),
        ),
        revokedIds: confirmed,
      };
    },
  };
}

export const isActiveOrder = (o: Pick<ServiceOrderItem, 'status'>) => ACTIVE_PRIORITY.includes(upper(o.status));

/** Every open (active) job, the ones the home card counts. Sanitized historical orders are never counted. */
export function openJobs(orders: TechnicianOrderItem[]): ServiceOrderItem[] {
  return orders.filter((o): o is ServiceOrderItem => !isHistoricalOrder(o)).filter(isActiveOrder);
}

/**
 * The one job to surface first. #386: a job scheduled today (Vietnam day) comes before an older one left open, so a stuck order
 * from last week never hides today's trip. Then EN_ROUTE (waiting on check-in) > ACCEPTED > repairing; then the schedule nearest
 * to now: the next upcoming one first, else the most recent past one.
 */
export function pickPriorityJob(orders: TechnicianOrderItem[], now: number = Date.now()): ServiceOrderItem | null {
  const rank = (o: ServiceOrderItem) => {
    const s = upper(o.status);
    return s === 'IN_PROGRESS' ? ACTIVE_PRIORITY.indexOf('UNDER_REPAIR') : ACTIVE_PRIORITY.indexOf(s);
  };
  const time = (o: ServiceOrderItem) => Date.parse(o.scheduledAt);
  const today = (o: ServiceOrderItem) => (Number.isFinite(time(o)) && isSameVnDay(time(o), now) ? 0 : 1);
  // Upcoming jobs by how soon they start, then past jobs by how recently they were due; no schedule last.
  const nearness = (o: ServiceOrderItem) => {
    const t = time(o);
    if (!Number.isFinite(t)) return Number.MAX_SAFE_INTEGER;
    return t >= now ? t - now : Number.MAX_SAFE_INTEGER / 2 + (now - t);
  };
  const candidates = openJobs(orders);
  candidates.sort((a, b) => today(a) - today(b) || rank(a) - rank(b) || nearness(a) - nearness(b));
  return candidates[0] ?? null;
}

/** Monday 00:00 (Asia/Ho_Chi_Minh) of the week containing `now`, as epoch ms. */
export function startOfWeekVn(now: number): number {
  const p = vnParts(now);
  const sinceMonday = (p.weekday + 6) % 7;
  return vnWallClockToDate(p.year, p.month, p.day - sinceMonday).getTime();
}

export const completedAt = (o: ServiceOrderItem) => o.completionRequestedAt || o.scheduledAt;

export const orderIncome = (o: ServiceOrderItem) => o.grandTotal || o.laborTotal || 0;

/** Completed orders whose completion time falls in the current Mon–Sun week (VN time). */
export function weeklyStats(orders: TechnicianOrderItem[], now: number) {
  const start = startOfWeekVn(now);
  const done = orders.filter((o): o is ServiceOrderItem => !isHistoricalOrder(o)).filter((o) => {
    if (upper(o.status) !== 'COMPLETED') return false;
    const t = Date.parse(completedAt(o));
    return Number.isFinite(t) && t >= start && t < start + WEEK_MS;
  });
  return { completed: done.length, earnings: done.reduce((sum, o) => sum + orderIncome(o), 0) };
}
