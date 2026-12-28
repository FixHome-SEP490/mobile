// The optional booking guarantee: the customer's own money held in the wallet for one booking or visit.
// Every field is optional on the wire: an older server sends nothing and the screens stay as they were.
import apiClient, { type FreshReadConfig } from './client';
import { formatVnd } from '../utils/format';

export interface BookingGuaranteePolicy {
  offered: boolean;
  amountVnd: number;
  policyVersion: string;
  availableBalanceVnd: number;
  shortfallVnd: number;
  minTopUpVnd: number;
}
/** Body field `guaranteeConsent` of a booking, a visit and an accepted booking draft. Absent = no guarantee. */
export interface GuaranteeConsent { policyVersion: string }

export type GuaranteeStatus = 'HELD' | 'REVIEW_PENDING' | 'APPLIED' | 'RELEASED' | 'RETAINED';
/** What the customer sees of the guarantee of a booking, an order or a visit. */
export interface GuaranteeView {
  id: string;
  /** Null when the server sends a status this app does not know: shown as "Chưa xác nhận khoản đảm bảo". */
  status: GuaranteeStatus | null;
  amountVnd: number;
  appliedVnd: number;
  releasedVnd: number;
  retainedVnd: number;
  heldAt: string | null;
  settledAt: string | null;
  reasonText: string | null;
  supportCaseId: string | null;
}

/** The guarantee behind a wallet entry, as it stands now. */
export interface WalletGuarantee extends GuaranteeView {
  orderId: string | null;
  orderCode: string | null;
  bookingId: string | null;
  visitGroupId: string | null;
}
/** What a technician reads about it on an order that ended: only what reached their wallet. */
export interface TechnicianGuaranteeOutcome {
  status: 'REVIEW_PENDING' | 'RETAINED' | 'RELEASED';
  creditedVnd: number;
  reasonText: string | null;
  supportCaseId: string | null;
  settledAt: string | null;
}

/** What the technician sees next to the risk label. Undefined = the server does not send it (older version). */
export type TechnicianGuaranteeStatus = 'NONE' | 'HELD' | 'UNKNOWN';
export interface TechnicianGuarantee { guaranteeStatus?: TechnicianGuaranteeStatus; guaranteeAmountVnd?: number }

const STATUSES: readonly string[] = ['HELD', 'REVIEW_PENDING', 'APPLIED', 'RELEASED', 'RETAINED'];
const rec = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
/** Whole, non-negative VND as a number or a digit string; anything else is unknown. */
export function vndOf(value: unknown): number | null {
  const amount = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
}
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

export function readGuaranteePolicy(value: unknown): BookingGuaranteePolicy | null {
  const p = rec(value);
  const amountVnd = vndOf(p?.amountVnd), availableBalanceVnd = vndOf(p?.availableBalanceVnd), policyVersion = text(p?.policyVersion);
  if (!p || p.offered !== true || !amountVnd || availableBalanceVnd === null || !policyVersion) return null;
  return {
    offered: true, amountVnd, policyVersion, availableBalanceVnd,
    shortfallVnd: vndOf(p.shortfallVnd) ?? Math.max(0, amountVnd - availableBalanceVnd),
    minTopUpVnd: vndOf(p.minTopUpVnd) ?? 0,
  };
}

export function readGuarantee(value: unknown): GuaranteeView | null {
  const g = rec(value);
  const id = text(g?.id), amountVnd = vndOf(g?.amountVnd);
  if (!g || !id || !amountVnd) return null;
  return {
    id, amountVnd,
    status: typeof g.status === 'string' && STATUSES.includes(g.status) ? g.status as GuaranteeStatus : null,
    appliedVnd: vndOf(g.appliedVnd) ?? 0, releasedVnd: vndOf(g.releasedVnd) ?? 0, retainedVnd: vndOf(g.retainedVnd) ?? 0,
    heldAt: text(g.heldAt), settledAt: text(g.settledAt), reasonText: text(g.reasonText), supportCaseId: text(g.supportCaseId),
  };
}

/** Null for an entry that is not about a guarantee, or from an older server. */
export function readWalletGuarantee(value: unknown): WalletGuarantee | null {
  const g = rec(value);
  const view = g ? readGuarantee({ ...g, id: g.guaranteeId }) : null;
  return g && view ? { ...view, orderId: text(g.orderId), orderCode: text(g.orderCode), bookingId: text(g.bookingId), visitGroupId: text(g.visitGroupId) } : null;
}

export function readTechnicianOutcome(value: unknown): TechnicianGuaranteeOutcome | null {
  const o = rec(value);
  const status = (['REVIEW_PENDING', 'RETAINED', 'RELEASED'] as const).find(known => known === o?.status);
  const creditedVnd = vndOf(o?.creditedVnd);
  // A kept guarantee without its amount says nothing rather than "0đ".
  if (!o || !status || creditedVnd === null) return null;
  return { status, creditedVnd, reasonText: text(o.reasonText), supportCaseId: text(o.supportCaseId), settledAt: text(o.settledAt) };
}

export function technicianOutcomeText(outcome: TechnicianGuaranteeOutcome): string {
  if (outcome.status === 'REVIEW_PENDING') return 'Khoản đảm bảo của khách đang chờ quản lý kết luận.';
  if (outcome.status === 'RELEASED') return 'Khoản đảm bảo đã trả lại khách, ví của bạn không đổi.';
  return outcome.creditedVnd > 0 ? `Ví của bạn được cộng ${formatVnd(outcome.creditedVnd)} từ khoản đảm bảo.` : 'Khoản đảm bảo đã được kết luận, ví của bạn không đổi.';
}

/** The first object that carries `guaranteeStatus` decides; HELD without a valid amount, or any new value, is UNKNOWN. */
export function readTechnicianGuarantee(...sources: unknown[]): TechnicianGuarantee {
  const row = sources.map(rec).find(r => r?.guaranteeStatus !== undefined && r.guaranteeStatus !== null);
  if (!row) return {};
  const amount = vndOf(row.guaranteeAmountVnd);
  if (row.guaranteeStatus === 'NONE') return { guaranteeStatus: 'NONE' };
  if (row.guaranteeStatus === 'HELD' && amount) return { guaranteeStatus: 'HELD', guaranteeAmountVnd: amount };
  return { guaranteeStatus: 'UNKNOWN' };
}

export type GuaranteeRefusal =
  | { kind: 'insufficient'; availableVnd: number | null; shortfallVnd: number | null }
  | { kind: 'changed'; policy: unknown }
  | { kind: 'not_offered' };

/** Why the server refused the guarantee; nothing was created and no money moved. Null for any other error. */
export function guaranteeRefusal(error: unknown): GuaranteeRefusal | null {
  const data = rec(rec(rec(error)?.response)?.data);
  const err = rec(data?.error) ?? data;
  const details = rec(err?.details);
  if (err?.code === 'GUARANTEE_INSUFFICIENT_BALANCE') return { kind: 'insufficient', availableVnd: vndOf(details?.availableVnd), shortfallVnd: vndOf(details?.shortfallVnd) };
  if (err?.code === 'GUARANTEE_POLICY_CHANGED') return { kind: 'changed', policy: details?.policy };
  if (err?.code === 'GUARANTEE_NOT_OFFERED') return { kind: 'not_offered' };
  return null;
}

export interface BookingGuaranteeRead {
  /** Null = not offered (or not usable): show nothing. */
  policy: BookingGuaranteePolicy | null;
  /** The server lets an invited technician contact the customer before accepting. Only an explicit true counts. */
  invitedContact: boolean;
}

export const bookingGuaranteeApi = {
  /** Read fresh: the balance in it must be the one of now. */
  async policy(): Promise<BookingGuaranteeRead> {
    const config: FreshReadConfig = { skipCache: true };
    const data = rec((await apiClient.get('/booking-guarantee/policy', config)).data)?.data;
    return { policy: readGuaranteePolicy(data), invitedContact: rec(data)?.invitedContact === true };
  },
};
