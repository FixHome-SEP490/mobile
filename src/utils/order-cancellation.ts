export type CancelledBy = 'customer' | 'technician' | 'service_manager' | 'system' | 'admin';
export type QuoteDecision = 'REASONABLE' | 'UNREASONABLE' | 'NEW_QUOTE_REQUIRED';
/** Who ended the order, a standard reason safe for this reader, and what the manager concluded about the quote. */
export interface OrderCancellation {
  by: CancelledBy | null;
  reason: string | null;
  at: string | null;
  /** `caseId` only when the reader may open that case. */
  quoteDispute: { decision: QuoteDecision; decidedAt: string | null; caseId: string | null; /** The manager's words, as both sides were told. */ conclusionText?: string } | null;
}
const CANCELLED_BY: readonly string[] = ['customer', 'technician', 'service_manager', 'system', 'admin'];
/** The server sends REVISION_REQUESTED for the third one; the contract and the command name it differently. */
const QUOTE_DECISIONS: Record<string, QuoteDecision> = {
  REASONABLE: 'REASONABLE', UNREASONABLE: 'UNREASONABLE', NEW_QUOTE_REQUIRED: 'NEW_QUOTE_REQUIRED', REVISION_REQUESTED: 'NEW_QUOTE_REQUIRED', REQUEST_REVISION: 'NEW_QUOTE_REQUIRED',
};
/** Null when the server says nothing (older version) or nothing usable. */
export function readCancellation(value: unknown): OrderCancellation | null {
  if (!value || typeof value !== 'object') return null;
  const c = value as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const iso = (v: unknown) => { const s = str(v); return s && Number.isFinite(Date.parse(s)) ? s : null; };
  const by = String(c.by ?? '').toLowerCase();
  const reason = str(c.reason);
  const d = c.quoteDispute && typeof c.quoteDispute === 'object' ? c.quoteDispute as Record<string, unknown> : null;
  const decision = QUOTE_DECISIONS[String(d?.decision ?? '').toUpperCase()];
  const result: OrderCancellation = {
    by: CANCELLED_BY.includes(by) ? by as CancelledBy : null,
    // A bare code is not a sentence for a person.
    reason: reason && !/^[A-Z0-9_]+$/.test(reason) ? reason : null,
    at: iso(c.at),
    quoteDispute: d && decision ? { decision, decidedAt: iso(d.decidedAt), caseId: str(d.caseId), ...(str(d.conclusionText) ? { conclusionText: str(d.conclusionText)! } : {}) } : null,
  };
  return result.by || result.reason || result.at || result.quoteDispute ? result : null;
}

const DECISION_TEXT: Record<QuoteDecision, string> = {
  REASONABLE: 'Quản lý dịch vụ kết luận báo giá hợp lý.',
  UNREASONABLE: 'Quản lý dịch vụ kết luận báo giá không hợp lý.',
  NEW_QUOTE_REQUIRED: 'Quản lý dịch vụ yêu cầu báo giá mới.',
};
const plain = (text: string) => text.trim().replace(/[.\s]+$/, '').toLocaleLowerCase('vi');

/** Who ended the order and why, then the manager's conclusion on the quote. Never blames anyone the server did not name. */
export function cancellationLines(c: OrderCancellation | null, reader: 'customer' | 'technician'): string[] {
  if (!c) return [];
  const decision = c.quoteDispute ? DECISION_TEXT[c.quoteDispute.decision] : null;
  const who = ({
    customer: reader === 'customer' ? 'Bạn đã hủy đơn.' : 'Khách hàng đã hủy đơn.',
    // The server names a technician to a technician only when it is the reader.
    technician: reader === 'technician' ? 'Bạn đã rút khỏi đơn.' : 'Kỹ thuật viên đã rút khỏi đơn.',
    service_manager: 'Quản lý dịch vụ đã hủy đơn.',
    system: 'Hệ thống đã hủy đơn.',
    admin: 'Quản trị viên đã hủy đơn.',
  } as Record<string, string>)[c.by ?? ''] ?? null;
  // The standard reason of an unreasonable quote is the conclusion itself: said once.
  const reason = c.reason && (!decision || plain(c.reason) !== plain(decision)) ? `Lý do: ${c.reason.replace(/[.\s]+$/, '')}.` : null;
  const conclusion = c.quoteDispute?.conclusionText ? `Lý do kết luận: ${c.quoteDispute.conclusionText}` : null;
  return [who, reason, decision, conclusion].filter((line): line is string => !!line);
}
