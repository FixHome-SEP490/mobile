import apiClient from './client';

/** One completed order in the earnings list. */
export interface EarningsPayout {
  orderId: string;
  orderCode: string;
  date: string;
  completedAt: string | null;
  customer: string | null;
  serviceName: string | null;
  /** Revenue before fees: labour plus declared parts (PO 26/12/2026). */
  gross: number;
  /** All fees: service fee plus parts fee. */
  platformFee: number;
  /** Net income after fees. */
  net: number;
  orderValue: number;
  /** Bug 429: the split of `gross` and `platformFee`; null when the server does not send it yet. */
  laborTotal?: number | null;
  partsTotal?: number | null;
  serviceFee?: number | null;
  partsFee?: number | null;
  paid: boolean;
  status: string;
}

/** `GET /technicians/me/earnings`: totals for the whole range, payouts for the requested page. */
export interface EarningsSummary {
  totalCompletedOrders: number;
  /** Revenue before fees (labour + parts). */
  totalGross: number;
  /** All fees (service fee + parts fee). */
  totalCommission: number;
  /** Net income after fees. */
  totalNet: number;
  /** Bug 429: optional split; null when the server does not send it (show one "Phí nền tảng" line instead). */
  totalLabor?: number | null;
  totalParts?: number | null;
  totalServiceFee?: number | null;
  totalPartsFee?: number | null;
  /** The technician's share of a parts delivery fee, taken from the payout. */
  totalShippingShare?: number | null;
  paidOrders: number;
  pendingDueCount: number;
  pendingDueAmount: number;
  /** Service-fee rate on labour only; it never applies to the parts fee. */
  commissionRatePercent: number | null;
  payouts: EarningsPayout[];
  /** Bug 469 (PO 30/12/2026), zero on an older server: money outside a completed order, shown on its own lines. */
  inspectionFees?: { count: number; serviceFee: number; net: number };
  guaranteeCompensation?: { count: number; amount: number };
  page: number;
  pageSize: number;
  total: number;
}

const money = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
/** A field the server may not send yet: absent, null or not a number stays null. */
const optionalMoney = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? v as Record<string, unknown> : {});

function normalizePayout(row: Record<string, unknown>): EarningsPayout {
  return {
    orderId: String(row.orderId ?? ''),
    orderCode: String(row.orderCode ?? ''),
    date: String(row.date ?? ''),
    completedAt: text(row.completedAt),
    customer: text(row.customer),
    serviceName: text(row.serviceName),
    gross: money(row.gross),
    platformFee: money(row.platformFee),
    net: money(row.net),
    orderValue: money(row.orderValue),
    laborTotal: optionalMoney(row.laborTotal),
    partsTotal: optionalMoney(row.partsTotal),
    serviceFee: optionalMoney(row.serviceFee),
    partsFee: optionalMoney(row.partsFee),
    paid: row.paid === true,
    status: String(row.status ?? ''),
  };
}

/** `from`/`to`: yyyy-MM-dd Vietnam days, inclusive; omitted means all time. */
export interface EarningsQuery {
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

export const technicianEarningsApi = {
  async getMyEarnings(q: EarningsQuery): Promise<EarningsSummary> {
    const res = await apiClient.get('/technicians/me/earnings', { params: q });
    const body = res.data as { data?: Record<string, unknown> } & Record<string, unknown>;
    const data = (body && typeof body === 'object' && body.data && typeof body.data === 'object' ? body.data : body) as Record<string, unknown>;
    const payouts = Array.isArray(data.payouts) ? (data.payouts as Record<string, unknown>[]).map(normalizePayout) : [];
    const totalCompletedOrders = money(data.totalCompletedOrders);
    const rate = Number(data.commissionRatePercent);
    return {
      totalCompletedOrders,
      totalGross: money(data.totalGross),
      totalCommission: money(data.totalCommission),
      totalNet: money(data.totalNet),
      totalLabor: optionalMoney(data.totalLabor),
      totalParts: optionalMoney(data.totalParts),
      totalServiceFee: optionalMoney(data.totalServiceFee),
      totalPartsFee: optionalMoney(data.totalPartsFee),
      totalShippingShare: optionalMoney(data.totalShippingShare),
      paidOrders: money(data.paidOrders),
      pendingDueCount: money(data.pendingDueCount),
      pendingDueAmount: money(data.pendingDueAmount),
      commissionRatePercent: data.commissionRatePercent == null || !Number.isFinite(rate) ? null : rate,
      payouts,
      inspectionFees: {
        count: money(record(data.inspectionFees).count),
        serviceFee: money(record(data.inspectionFees).serviceFee),
        net: money(record(data.inspectionFees).net),
      },
      guaranteeCompensation: { count: money(record(data.guaranteeCompensation).count), amount: money(record(data.guaranteeCompensation).amount) },
      page: money(data.page) || q.page,
      pageSize: money(data.pageSize) || q.pageSize,
      total: data.total == null ? totalCompletedOrders : money(data.total),
    };
  },
};
