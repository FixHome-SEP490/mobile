import { wholeVnd } from '../../../api/customer-wallet.api';
import { isHistoricalOrder } from '../../../api/orders.api';
import { sameOrderSession, type OrderSessionKey, type OrderSessionSnapshot } from '../domain/order-session.types';
import type { OrderCommandMarker } from '../runtime/order-command-journal';

export type PaymentMethod = 'wallet' | 'vnpay' | 'cash' | 'no_charge' | 'voucher_zero';
export type FinancialResult = 'unverified' | 'unpaid' | 'refunded' | 'paid-awaiting-order' | 'completed' | 'cash-pending' | 'cash-disputed';
export type M6Phase = 'idle' | 'confirming' | 'submitting' | 'verifying' | 'pending' | 'unknown' | 'failed-known' | 'resolved' | 'denied';
export const FINANCIAL_UNKNOWN = 'Chưa xác nhận được kết quả. Vui lòng kiểm tra trạng thái hoặc liên hệ hỗ trợ.';
/** Shown instead of any payment step: the server closes such an invoice by itself, nobody confirms 0 đ. Same first words as the web. */
export const GUARANTEE_COVERS_INVOICE = 'Khoản đảm bảo đã đủ trả hóa đơn, bạn không cần trả thêm. Hệ thống đang ghi nhận, đơn sẽ tự chuyển sang đã thanh toán.';
export function hasCompletionRequest(order: { completionRequestedAt?: unknown } | null) {
  return typeof order?.completionRequestedAt === 'string' && !!order.completionRequestedAt && Number.isFinite(Date.parse(order.completionRequestedAt));
}
/** The inspection fee invoice of a refused quote (kind INSPECTION), the one invoice payable on a CANCELLED order. */
export function isInspectionInvoice(invoice: { kind?: unknown } | null | undefined): boolean {
  return invoice?.kind === 'INSPECTION';
}
/**
 * A single (non-visit) CANCELLED order whose invoice is the inspection fee: the narrow exception that may
 * still be paid. REPAIR on CANCELLED stays hidden; a visit pays its fee through the visit checkout.
 */
export function inspectionFeeOrder(order: { status?: unknown; visitGroupId?: unknown } | null | undefined, invoice: { kind?: unknown } | null | undefined): boolean {
  return order?.status === 'CANCELLED' && !order.visitGroupId && isInspectionInvoice(invoice);
}
/** inspectionFeeOrder read from the session: the invoice must be the server's, for this order. */
export function inspectionFeeSession(s: OrderSessionSnapshot | null): boolean {
  if (!s || s.order.status !== 'ready' || isHistoricalOrder(s.order.data)) return false;
  const invoice = s.resources.invoice;
  return invoice.status === 'ready' && !!invoice.data && invoice.data.serviceOrderId === s.order.data.id
    && inspectionFeeOrder(s.order.data, invoice.data);
}
/** The payment screens open after the handover request, or for the inspection fee of a refused quote. */
export function paymentStageOpen(order: { completionRequestedAt?: unknown } | null, s: OrderSessionSnapshot | null): boolean {
  return hasCompletionRequest(order) || inspectionFeeSession(s);
}
export function m6Order(s: OrderSessionSnapshot | null, key: OrderSessionKey) {
  if (!s || !sameOrderSession(s.key, key) || s.access !== 'current' || s.order.status !== 'ready'
    || isHistoricalOrder(s.order.data) || s.order.data.id !== key.serviceOrderId
    || (key.role === 'technician' && s.order.data.technician?.id !== key.userId)) return null;
  return s.order.data;
}
export function invoiceFact(s: OrderSessionSnapshot | null, key: OrderSessionKey) {
  const resource = s?.resources.invoice;
  if (!m6Order(s, key) || resource?.status !== 'ready' || !resource.data) return null;
  const invoice = resource.data, amount = wholeVnd(invoice.grandTotal), status = invoice.paymentStatus.toLowerCase();
  if (!invoice.id || invoice.serviceOrderId !== key.serviceOrderId || amount === null || !['unpaid', 'paid', 'refunded'].includes(status)
    || [invoice.laborTotal, invoice.partsTotal].some(v => v !== undefined && wholeVnd(v) === null)
    || invoice.items?.some(i => wholeVnd(i.lineTotal) === null)) return null;
  // With a guarantee taken off, what the customer still pays is the server's amount due, not the invoice total.
  const due = status === 'unpaid' && invoice.guaranteeAppliedVnd ? invoice.amountDueVnd ?? amount : amount;
  // Due 0 has two meanings: a free invoice (total 0, the customer confirms it) or a bill the guarantee covers (the server closes it).
  return { ...invoice, amount: due, status, free: amount === 0, coveredByGuarantee: status === 'unpaid' && amount > 0 && due === 0 };
}
export function cashFact(s: OrderSessionSnapshot | null, key: OrderSessionKey) {
  const resource = s?.resources.cash;
  if (!m6Order(s, key) || resource?.status !== 'ready') return undefined;
  if (resource.data === null) return null;
  const cash = resource.data, amount = wholeVnd(cash.declaredAmount);
  if (!cash.id || cash.serviceOrderId !== key.serviceOrderId || amount === null
    || !cash.declaredByTechnicianId || !cash.declaredAt || !Number.isFinite(Date.parse(cash.declaredAt))
    || !['pending_confirmation', 'confirmed', 'disputed'].includes(cash.status)
    || (cash.confirmedAmount != null && wholeVnd(cash.confirmedAmount) === null)) return undefined;
  return { ...cash, amount };
}
export function financialResult(s: OrderSessionSnapshot | null, key: OrderSessionKey): FinancialResult {
  const invoice = invoiceFact(s, key), order = m6Order(s, key);
  if (!invoice || !order) return 'unverified';
  // A paid inspection fee closes nothing more: the order stays CANCELLED.
  if (invoice.status === 'paid') return order.status === 'COMPLETED' || inspectionFeeOrder(order, invoice) ? 'completed' : 'paid-awaiting-order';
  if (invoice.status === 'refunded') return 'refunded';
  const cash = cashFact(s, key);
  if (cash === undefined) return 'unverified';
  return cash?.status === 'disputed' ? 'cash-disputed' : cash?.status === 'pending_confirmation' ? 'cash-pending' : 'unpaid';
}
export function isUnresolvedMarker(m: OrderCommandMarker) { return !['resolved', 'failed-known'].includes(m.status); }
export interface CashConfirmationDto { agreed: boolean; confirmedAmount?: number; disputeReason?: string }
export interface CashDeclarationDto { declaredAmount: number; technicianNotes?: string; receiptEvidenceUrl?: string }
function boundedAmount(amount: unknown): amount is number { return typeof amount === 'number' && Number.isSafeInteger(amount) && amount >= 0 && amount <= 999999999999; }
export function validateCashConfirmation(input: CashConfirmationDto): CashConfirmationDto {
  if (typeof input.agreed !== 'boolean' || (input.confirmedAmount !== undefined && !boundedAmount(input.confirmedAmount))
    || (input.disputeReason !== undefined && (typeof input.disputeReason !== 'string' || input.disputeReason.trim().length > 2000))
    || (!input.agreed && !input.disputeReason?.trim())) throw Error('Hãy kiểm tra số tiền và lý do xác nhận tiền mặt.');
  return { agreed: input.agreed, ...(input.confirmedAmount === undefined ? {} : { confirmedAmount: input.confirmedAmount }),
    ...(input.disputeReason?.trim() ? { disputeReason: input.disputeReason.trim() } : {}) };
}
export function validateCashDeclaration(input: CashDeclarationDto): CashDeclarationDto {
  if (!boundedAmount(input.declaredAmount)
    || (input.technicianNotes !== undefined && (typeof input.technicianNotes !== 'string' || input.technicianNotes.trim().length > 2000))
    || (input.receiptEvidenceUrl !== undefined && (typeof input.receiptEvidenceUrl !== 'string' || !input.receiptEvidenceUrl.trim() || input.receiptEvidenceUrl.length > 2048))) throw Error('Hãy nhập số tiền thực nhận và ghi chú hợp lệ.');
  return { declaredAmount: input.declaredAmount, ...(input.technicianNotes?.trim() ? { technicianNotes: input.technicianNotes.trim() } : {}),
    ...(input.receiptEvidenceUrl ? { receiptEvidenceUrl: input.receiptEvidenceUrl } : {}) };
}
