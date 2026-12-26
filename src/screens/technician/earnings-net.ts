// Net income per week / month for the earnings chart (bug 435) and the fee split (bugs 426/429).
// Display-only: every amount is a server number from `GET /technicians/me/earnings`; nothing is
// derived by subtraction here.
import type { EarningsPayout, EarningsSummary } from '../../api/technician-earnings.api';
import { startOfWeekVn } from './technician-home';
import { dayKeyVn } from './technician-schedule';

const DAY_MS = 24 * 60 * 60 * 1000;
export const NET_PAGE_SIZE = 100;
export const NET_MAX_PAGES = 10;

export interface NetBucket {
  key: string;
  label: string;
  /** Net income (after fees) of the orders completed in the bucket. */
  amount: number;
  /** Revenue before fees (labour + parts). */
  gross: number;
  count: number;
}

const addDays = (key: string, n: number) => new Date(Date.parse(`${key}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

function monthKeys(now: number, monthCount: number): string[] {
  const [ny, nm] = dayKeyVn(now)!.split('-').map(Number);
  return Array.from({ length: monthCount }, (_, i) => {
    const idx = ny * 12 + (nm - 1) - (monthCount - 1 - i);
    return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
  });
}

function weekKeys(now: number, weekCount: number): string[] {
  const thisWeek = dayKeyVn(startOfWeekVn(now))!;
  return Array.from({ length: weekCount }, (_, i) => addDays(thisWeek, -7 * (weekCount - 1 - i)));
}

/** Vietnam days (inclusive) that cover both the last `weekCount` weeks and the last `monthCount` months. */
export function netChartRange(now: number, weekCount = 8, monthCount = 6): { from: string; to: string } {
  const oldestWeek = weekKeys(now, weekCount)[0];
  const oldestMonth = `${monthKeys(now, monthCount)[0]}-01`;
  return { from: oldestWeek < oldestMonth ? oldestWeek : oldestMonth, to: dayKeyVn(now)! };
}

/** The Vietnam day a payout was completed on: the ISO time, else the server's dd/MM/yyyy date. */
export function payoutDayKey(p: Pick<EarningsPayout, 'completedAt' | 'date'>): string | null {
  const fromIso = dayKeyVn(p.completedAt);
  if (fromIso) return fromIso;
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(p.date ?? '').trim());
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** Load every payout of the range, page by page. `complete` is false when the page cap cut the list short. */
export async function fetchPayoutsInRange(
  getPage: (q: { from: string; to: string; page: number; pageSize: number }) => Promise<EarningsSummary>,
  range: { from: string; to: string },
  maxPages = NET_MAX_PAGES,
): Promise<{ payouts: EarningsPayout[]; complete: boolean }> {
  const byId = new Map<string, EarningsPayout>();
  for (let page = 1; page <= maxPages; page += 1) {
    const res = await getPage({ ...range, page, pageSize: NET_PAGE_SIZE });
    for (const p of res.payouts) byId.set(p.orderId || `${page}-${byId.size}`, p);
    if (res.payouts.length < NET_PAGE_SIZE || byId.size >= res.total) {
      return { payouts: [...byId.values()], complete: true };
    }
  }
  return { payouts: [...byId.values()], complete: false };
}

/** Net income per Mon–Sun week (oldest first) and per calendar month, Vietnam time. */
export function netBuckets(payouts: EarningsPayout[], now: number, weekCount = 8, monthCount = 6): { weeks: NetBucket[]; months: NetBucket[] } {
  const dated = payouts
    .map((p) => ({ p, day: payoutDayKey(p) }))
    .filter((x): x is { p: EarningsPayout; day: string } => x.day !== null);
  const sum = (rows: typeof dated) => ({
    amount: rows.reduce((s, x) => s + x.p.net, 0),
    gross: rows.reduce((s, x) => s + x.p.gross, 0),
    count: rows.length,
  });
  const weeks = weekKeys(now, weekCount).map((start) => {
    const end = addDays(start, 6);
    return { key: start, label: `${start.slice(8, 10)}/${start.slice(5, 7)}`, ...sum(dated.filter((x) => x.day >= start && x.day <= end)) };
  });
  const months = monthKeys(now, monthCount).map((key) => ({
    key,
    label: `T${Number(key.slice(5, 7))}`,
    ...sum(dated.filter((x) => x.day.slice(0, 7) === key)),
  }));
  return { weeks, months };
}

export interface FeeSplit {
  /** Revenue before fees (labour + parts). */
  revenue: number;
  /** Both null when the server does not send the split: show `platformFee` as one line. */
  serviceFee: number | null;
  partsFee: number | null;
  platformFee: number;
  shippingShare: number;
  net: number;
}

/** The fee lines of an earnings summary, from server numbers only. */
export function feeSplit(s: Pick<EarningsSummary, 'totalGross' | 'totalCommission' | 'totalNet' | 'totalServiceFee' | 'totalPartsFee' | 'totalShippingShare'>): FeeSplit {
  const split = s.totalServiceFee != null && s.totalPartsFee != null;
  return {
    revenue: s.totalGross,
    serviceFee: split ? s.totalServiceFee! : null,
    partsFee: split ? s.totalPartsFee! : null,
    platformFee: s.totalCommission,
    shippingShare: s.totalShippingShare != null && s.totalShippingShare > 0 ? s.totalShippingShare : 0,
    net: s.totalNet,
  };
}

/** "Phí dịch vụ (10%)": the rate is the service fee's, on labour only. */
export const serviceFeeLabel = (ratePercent: number | null | undefined) =>
  `Phí dịch vụ${ratePercent != null && Number.isFinite(ratePercent) ? ` (${String(ratePercent).replace('.', ',')}% tiền công)` : ''}`;
