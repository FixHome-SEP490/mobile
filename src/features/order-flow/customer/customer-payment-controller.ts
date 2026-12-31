import { financialRecord, normalizeCustomerWalletSummary, paymentHttpsUrl, wholeVnd, type CustomerWalletSummary } from '../../../api/customer-wallet.api';
import { sameOrderSession, type OrderResourceKind, type OrderSessionKey, type Resource } from '../domain/order-session.types';
import { createOrderCommandAdapter, type CommandReadbackVerdict } from '../runtime/order-controller-adapters';
import type { OrderCommandJournal, OrderCommandMarker } from '../runtime/order-command-journal';
import { OrderReadUnavailableError, type OrderReadCoordinator } from '../runtime/order-read-coordinator';
import type { fundedCheckoutApi } from '../../../api/funded-checkout.api';
import { cashFact, financialResult, hasCompletionRequest, inspectionFeeOrder, invoiceFact, isInspectionInvoice, isUnresolvedMarker, m6Order, validateCashConfirmation,
  FINANCIAL_UNKNOWN, GUARANTEE_COVERS_INVOICE, type CashConfirmationDto, type FinancialResult, type M6Phase, type PaymentMethod } from './payment-facts';
import { toApplied, VOUCHER_HOLD_EXPIRED, voucherUsable, type AppliedVoucher } from './voucher-checkout';
import { VOUCHER_UNCLEAR } from './voucher-attempts';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { isClearRejection } from '../technician/command-errors';
export { GUARANTEE_COVERS_INVOICE };
/** Choosing a method re-reads the order first; that read did not reach the server, so nothing was started. */
export const PAYMENT_OFFLINE = 'Chưa kết nối được máy chủ nên chưa mở thanh toán. Kiểm tra mạng rồi chọn lại cách thanh toán.';

export interface OrderPaymentTransport {
  payWallet: (invoiceId: string) => Promise<unknown>;
  createVnpayUrl: (invoiceId: string) => Promise<string>;
  confirmNoCharge: (invoiceId: string) => Promise<unknown>;
  confirmCash: (orderId: string, dto: CashConfirmationDto) => Promise<unknown>;
  readWallet: () => Promise<unknown>;
  openUrl: (url: string) => Promise<unknown>;
  /** The server-funded routes used while a voucher is held (backend T2.1). */
  funded?: Pick<typeof fundedCheckoutApi, 'wallet' | 'vnpay' | 'zero' | 'confirmCash' | 'getHold'>;
}
export interface OrderPaymentDependencies {
  coordinator: OrderReadCoordinator; journal: OrderCommandJournal; transport: OrderPaymentTransport;
  getKey: () => OrderSessionKey | null; isActive: () => boolean; newIntentId: () => string; now?: () => number;
  /** True while a voucher request of this order is not settled with the server: no method may start, 0 ₫ included. */
  voucherLocked?: (serviceOrderId: string, applied: AppliedVoucher | null) => boolean;
}
export interface PaymentConfirmation {
  key: OrderSessionKey; invoiceId: string; amount: number; method: PaymentMethod;
  settlementId?: string; declaredAmount?: number; declaredByTechnicianId?: string; declaredAt?: string; cashDto?: CashConfirmationDto;
  /** The held voucher this payment goes through; `amount` stays the invoice total, `voucher.customerDueVnd` is what is paid. */
  voucher?: AppliedVoucher;
}
export interface OrderPaymentState {
  phase: M6Phase; method: PaymentMethod | null; target: PaymentConfirmation | null;
  confirmation: PaymentConfirmation | null; result: FinancialResult; message: string | null;
  wallet: Resource<CustomerWalletSummary>; urlReady: boolean;
  /** The voucher held for this order, if any. Set by the voucher section, cleared on release, expiry or a resolved payment. */
  voucher: AppliedVoucher | null;
  /** When the VNPay link still in play stops taking payment; the screen reopens the methods after it. Null otherwise. */
  linkExpiresAt: number | null;
}
const paymentOperations = ['wallet-pay', 'vnpay-url', 'no-charge', 'cash-confirm'];
/** Answers that prove the no-charge call changed nothing: it validates and locks before any write. CONFLICT is a zero invoice that does not match the approved costs; the invoice is read back, so a locked screen is worse than a retry. */
const HOLD_ACTIVE_MESSAGE = 'Đơn này đang giữ một voucher nên chưa thanh toán không voucher được. Hãy dùng voucher đang giữ hoặc bỏ voucher rồi thử lại.';
/** The server refused before writing anything because the order still holds a voucher (HTTP 409, code VOUCHER_HOLD_ACTIVE). */
function isHoldActive(error: unknown): boolean {
  const response = financialRecord(financialRecord(error)?.response), body = financialRecord(response?.data);
  return response?.status === 409 && financialRecord(body?.error)?.code === 'VOUCHER_HOLD_ACTIVE';
}
const NO_CHARGE_REJECTED = ['OWNERSHIP_DENIED', 'NOT_FOUND', 'ORDER_INVALID_TRANSITION', 'EVIDENCE_REQUIRED_AFTER', 'VALIDATION_FAILED', 'CONFLICT'];
// Bug 442: wallet payment (plain or with a voucher) is one database transaction, so a business refusal
// with one of these codes proves nothing was written. Treat it like no_charge: say why and let the person choose again.
const WALLET_REJECTED = ['OWNERSHIP_DENIED', 'NOT_FOUND', 'VALIDATION_FAILED', 'CONFLICT'];
/** The server's reason, only when it reads as Vietnamese for people (English developer text such as "Invoice not found" is dropped). */
function serverRefusal(error: unknown): string | null {
  const message = extractApiErrorMessage(error, '').trim();
  return message ? (/[.!?]$/.test(message) ? message : `${message}.`) : null;
}
export const VNPAY_LINK_FAILED = 'Chưa tạo được liên kết VNPay. Bạn có thể thử lại hoặc chọn cách thanh toán khác.';
const VNPAY_LINK_TTL_MS = 15 * 60 * 1000;
/**
 * Signed VNPay links of this app run, by user/order/intent. Memory only (never written to disk), so a
 * customer who leaves the payment screen and comes back can reopen the SAME link instead of being
 * locked out until it expires. Reopening the same link is one VNPay transaction; no new attempt is created.
 */
const openVnpayLinks = new Map<string, { invoiceId: string; url: string }>();
const linkKey = (key: OrderSessionKey, intentId: string) => `${key.userId}/${key.role}/${key.serviceOrderId}/${intentId}`;
/** A wallet debit and the invoice's PAID flag are one database transaction: once this long has passed, an unpaid invoice proves no debit happened. */
const WALLET_PAY_SETTLE_MS = 2 * 60 * 1000;
/** Exclusive durable order/invoice lock. No amount or redirect data is persisted. */
export function createOrderPaymentController(deps: OrderPaymentDependencies) {
  let state: OrderPaymentState = { phase: 'idle', method: null, target: null, confirmation: null, result: 'unverified', message: null,
    wallet: { status: 'unloaded', requestSeq: 0 }, urlReady: false, voucher: null, linkExpiresAt: null };
  let busy = false, epoch = 0, walletSeq = 0;
  let redirect: { key: OrderSessionKey; intentId: string; invoiceId: string; url: string; opened: boolean; failed: boolean } | null = null;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<OrderPaymentState>) => { state = { ...state, ...patch }; listeners.forEach(fn => fn()); };
  const same = (key: OrderSessionKey) => deps.isActive() && key.role === 'customer' && sameOrderSession(deps.getKey(), key)
    && sameOrderSession(deps.coordinator.getSnapshot()?.key ?? null, key);
  const owned = (key: OrderSessionKey) => same(key) && !!m6Order(deps.coordinator.getSnapshot(), key);
  const snapshot = () => deps.coordinator.getSnapshot();
  function markers(key: OrderSessionKey) { return deps.journal.list(key.userId).filter(m => m.role === key.role && m.serviceOrderId === key.serviceOrderId && paymentOperations.includes(m.operation) && isUnresolvedMarker(m)); }
  async function refresh(key: OrderSessionKey, resources: OrderResourceKind[] = ['invoice', 'cash'], reason = 'payment-readback') {
    await deps.coordinator.refreshOrderSession(key, reason);
    if (!owned(key)) return;
    await Promise.all(resources.filter(k => snapshot()?.resources[k].status === 'unloaded').map(k => deps.coordinator.loadResource(key, k)));
  }
  function eligible(key: OrderSessionKey, method: PaymentMethod) {
    const order = m6Order(snapshot(), key), invoice = invoiceFact(snapshot(), key), cash = cashFact(snapshot(), key);
    // Repair invoices are paid after the handover; the one exception is the inspection fee of a refused quote (CANCELLED, kind INSPECTION).
    const repairPayable = !!order && hasCompletionRequest(order) && ['UNDER_REPAIR', 'COMPLETED'].includes(order.status) && !isInspectionInvoice(invoice);
    if (!owned(key) || !order || !(repairPayable || inspectionFeeOrder(order, invoice))
      || !invoice || invoice.status !== 'unpaid' || (method === 'no_charge' ? !invoice.free : method !== 'cash' && invoice.amount <= 0) || cash === undefined) return null;
    if (method !== 'cash' && cash !== null) return null;
    if (method === 'cash' && cash && cash.status !== 'pending_confirmation') return null;
    return { key: { ...key }, invoiceId: invoice.id, amount: invoice.amount, method,
      ...(cash ? { settlementId: cash.id, declaredAmount: cash.amount, declaredByTechnicianId: cash.declaredByTechnicianId, declaredAt: cash.declaredAt } : {}) } satisfies PaymentConfirmation;
  }
  function matches(target: PaymentConfirmation) {
    const current = eligible(target.key, target.method);
    if (!current || current.invoiceId !== target.invoiceId || current.amount !== target.amount
      || current.settlementId !== target.settlementId || current.declaredAmount !== target.declaredAmount
      || current.declaredByTechnicianId !== target.declaredByTechnicianId || current.declaredAt !== target.declaredAt) return false;
    // With a voucher the payable amount is the server-calculated due of the hold, and the hold must still be the one on screen.
    const held = target.voucher;
    // A cash declaration already made against the hold keeps it valid past the 15 minutes: the customer must still confirm through it.
    const cashPending = target.method === 'cash' && !!target.settlementId;
    if (held && (state.voucher?.reservationId !== held.reservationId || !(cashPending || voucherUsable(state.voucher, target.key.serviceOrderId)))) return false;
    if ((target.method === 'voucher_zero') !== (held?.customerDueVnd === 0)) return false;
    const payable = held ? held.customerDueVnd : target.amount;
    if (target.method === 'voucher_zero') return true;
    if (target.method === 'wallet') return state.wallet.status === 'ready' && wholeVnd(state.wallet.data.balance)! >= payable;
    return !target.cashDto?.agreed || target.declaredAmount === payable
      && (target.cashDto.confirmedAmount === undefined || target.cashDto.confirmedAmount === payable);
  }
  async function readWallet(key: OrderSessionKey) {
    const seq = ++walletSeq; publish({ wallet: { status: 'loading', requestSeq: seq } });
    try {
      const data = normalizeCustomerWalletSummary(await deps.transport.readWallet());
      if (same(key) && seq === walletSeq) publish({ wallet: { status: 'ready', requestSeq: seq, fetchedAt: (deps.now ?? Date.now)(), data } });
    } catch { if (same(key) && seq === walletSeq) publish({ wallet: { status: 'error', requestSeq: seq, error: 'unavailable' } }); }
  }
  async function prepare(method: PaymentMethod, cashDto?: CashConfirmationDto) {
    const key = deps.getKey(); if (!key || !same(key) || busy) return;
    if (deps.voucherLocked?.(key.serviceOrderId, state.voucher)) { publish({ phase: 'denied', method, confirmation: null, message: VOUCHER_UNCLEAR }); return; }
    busy = true; const generation = ++epoch;
    publish({ phase: 'verifying', method, confirmation: null, message: null });
    try {
      await deps.journal.restore(); if (!same(key) || generation !== epoch) return;
      if (deps.journal.hasUnresolved(key)) { finish(key, markers(key)[0]); return; }
      await refresh(key, undefined, 'payment-prepare'); if (!owned(key) || generation !== epoch) return;
      if (method === 'wallet') await readWallet(key);
      if (!owned(key) || generation !== epoch) return;
      const target = eligible(key, method);
      if (!target || (cashDto && !target.settlementId)) { publish({ phase: 'denied', result: financialResult(snapshot(), key), message: invoiceFact(snapshot(), key)?.coveredByGuarantee ? GUARANTEE_COVERS_INVOICE : 'Điều kiện thanh toán chưa sẵn sàng. Vui lòng kiểm tra hóa đơn và tiền mặt.' }); return; }
      const held = state.voucher;
      if (held && method !== 'no_charge' && !(method === 'cash' && target.settlementId) && !voucherUsable(held, key.serviceOrderId)) {
        publish({ voucher: null, phase: 'denied', message: VOUCHER_HOLD_EXPIRED }); return;
      }
      const captured = Object.freeze({ ...target, key: Object.freeze({ ...target.key }), ...(cashDto ? { cashDto: Object.freeze({ ...cashDto }) } : {}),
        ...(held && method !== 'no_charge' ? { voucher: Object.freeze({ ...held }) } : {}) });
      if (!matches(captured)) { publish({ phase: 'denied', message: method === 'wallet' ? 'Số dư ví chưa đủ hoặc chưa xác minh được. Vui lòng kiểm tra ví.' : 'Số tiền chưa khớp hóa đơn và khai báo. Vui lòng kiểm tra hoặc báo sai lệch.' }); return; }
      publish({ phase: method === 'cash' && !cashDto ? 'idle' : 'confirming', target: captured,
        confirmation: method === 'cash' && !cashDto ? null : captured, result: financialResult(snapshot(), key) });
    } catch (error) {
      if (!same(key)) return;
      publish({ phase: 'denied', message: error instanceof OrderReadUnavailableError ? PAYMENT_OFFLINE : 'Chưa tải được dữ liệu thanh toán. Vui lòng làm mới.' });
    }
    finally { busy = false; }
  }
  function verdict(key: OrderSessionKey, marker: OrderCommandMarker): CommandReadbackVerdict {
    if (!owned(key)) return 'unresolved';
    const invoice = invoiceFact(snapshot(), key), cash = cashFact(snapshot(), key);
    if (marker.operation === 'cash-confirm') {
      if (!cash || cash.id !== marker.entityId || !invoice || invoice.id !== marker.resultEntityId) return 'unresolved';
      if (cash.status === 'disputed') return 'resolved';
      return cash.status === 'confirmed' && invoice?.status === 'paid' ? 'resolved' : 'unresolved';
    }
    if (invoice?.id === marker.entityId && invoice.status === 'paid') return 'resolved';
    // An attempt older than the current handover (the customer reported missing parts after it) is dead: reopening needs no payment in flight and the server refuses payments meanwhile.
    const snap = snapshot(), handedOver = snap?.order.status === 'ready' ? Date.parse(String((snap.order.data as { completionRequestedAt?: string | null }).completionRequestedAt ?? '')) : NaN;
    if (invoice?.id === marker.entityId && invoice.status === 'unpaid' && Number.isFinite(handedOver) && marker.dispatchedAt < handedOver) return 'failed-known';
    // A VNPay link only starts a payment and expires; once it has, an unpaid invoice proves nothing is in flight.
    if (marker.operation === 'vnpay-url' && invoice?.id === marker.entityId && invoice.status === 'unpaid'
      && (deps.now ?? Date.now)() - marker.dispatchedAt > VNPAY_LINK_TTL_MS) return 'failed-known';
    if (marker.operation === 'wallet-pay' && invoice?.id === marker.entityId && invoice.status === 'unpaid'
      && (deps.now ?? Date.now)() - marker.dispatchedAt > WALLET_PAY_SETTLE_MS) return 'failed-known';
    return 'unresolved';
  }
  function finish(key: OrderSessionKey, marker: OrderCommandMarker | undefined) {
    if (!same(key)) return;
    const resolved = marker?.status === 'resolved', failed = marker?.status === 'failed-known';
    const vnpayInPlay = !!marker && marker.operation === 'vnpay-url' && !resolved && !failed;
    if (marker?.operation === 'vnpay-url' && !vnpayInPlay) openVnpayLinks.delete(linkKey(key, marker.intentId));
    // Back on the screen with a link this app run already signed: offer that same link again, never a new one.
    if (vnpayInPlay && redirect?.intentId !== marker.intentId) {
      const kept = openVnpayLinks.get(linkKey(key, marker.intentId)), invoice = invoiceFact(snapshot(), key);
      if (kept && invoice?.id === kept.invoiceId && invoice.status === 'unpaid' && kept.invoiceId === marker.entityId)
        redirect = { key: { ...key }, intentId: marker.intentId, invoiceId: kept.invoiceId, url: kept.url, opened: false, failed: false };
    }
    const pending = !resolved && !failed && redirect && redirect.intentId === marker?.intentId && !redirect.failed;
    if (resolved) redirect = null;
    publish({ ...(resolved ? { voucher: null } : {}), phase: resolved ? 'resolved' : failed ? 'failed-known' : pending ? 'pending' : 'unknown',
      linkExpiresAt: vnpayInPlay ? marker.dispatchedAt + VNPAY_LINK_TTL_MS : null,
      method: marker?.operation === 'wallet-pay' ? 'wallet' : marker?.operation === 'vnpay-url' ? 'vnpay' : marker?.operation === 'no-charge' ? 'no_charge' : marker?.operation === 'cash-confirm' ? 'cash' : null,
      confirmation: null, result: financialResult(snapshot(), key), urlReady: !!pending && !redirect?.opened,
      message: resolved ? null : failed ? 'Thanh toán chưa được thực hiện. Hãy kiểm tra dữ liệu trước khi xác nhận lại.' : FINANCIAL_UNKNOWN });
  }
  async function submitConfirmation() {
    const target = state.confirmation; if (!target || busy || state.phase !== 'confirming' || !matches(target)) return;
    if (deps.voucherLocked?.(target.key.serviceOrderId, state.voucher)) { publish({ phase: 'denied', confirmation: null, message: VOUCHER_UNCLEAR }); return; }
    const key = target.key; busy = true; let sent = false, precommit = false, holdBlocked = false, vnpayFailed = false, refusal: string | null = null;
    publish({ phase: 'submitting', target, message: null });
    // A fully funded voucher closes with the same "invoice is paid" readback as a free invoice, so it shares that operation.
    const operation = target.method === 'wallet' ? 'wallet-pay' : target.method === 'vnpay' ? 'vnpay-url' : target.method === 'no_charge' || target.method === 'voucher_zero' ? 'no-charge' : 'cash-confirm';
    const held = target.voucher, funded = deps.transport.funded;
    const scope = { kind: 'SOLO' as const, serviceOrderId: key.serviceOrderId, invoiceId: target.invoiceId };
    if (held && !funded) { busy = false; publish({ phase: 'denied', confirmation: null, message: 'Chưa thanh toán bằng voucher được. Vui lòng thử lại sau.' }); return; }
    const intentId = deps.newIntentId();
    const adapter = createOrderCommandAdapter(deps.journal, { isCurrent: owned, refresh: key => refresh(key) });
    try {
      await deps.journal.restore(); if (!same(key)) return;
      await adapter.dispatch(key, { intentId, operation, entityId: target.settlementId ?? target.invoiceId,
        ...(operation === 'cash-confirm' ? { resultEntityId: target.invoiceId } : {}) }, async () => {
        if (state.confirmation !== target || !matches(target)) return;
        sent = true; publish({ confirmation: null });
        try {
        if (target.method === 'wallet') {
          try { await (held ? funded!.wallet(scope, held.reservationId) : deps.transport.payWallet(target.invoiceId)); }
          catch (error) {
            // Pinned payInvoiceWithWallet rejects insufficient balance before writes (HTTP422 VALIDATION_FAILED) and the transaction rolls back.
            // Generic HTTP400/409, arbitrary 422, and other endpoints do not inherit this proof.
            const response = financialRecord(financialRecord(error)?.response), body = financialRecord(response?.data);
            const code = financialRecord(body?.error)?.code;
            precommit = typeof response?.status === 'number' && response.status >= 400 && response.status < 500 &&
              body?.success === false && typeof code === 'string' && WALLET_REJECTED.includes(code);
            if (precommit && code !== 'VALIDATION_FAILED') refusal = serverRefusal(error);
            throw error;
          }
        } else if (target.method === 'vnpay') {
          // A link this app never received cannot be paid: whatever the answer (4xx, 5xx, timeout, a bad link), nothing is in
          // flight, so the lock goes now instead of after the 15 minutes of a link (night 27/12). A clear refusal says why.
          let url: string | null;
          try { url = paymentHttpsUrl(held ? await funded!.vnpay(scope, held.reservationId) : await deps.transport.createVnpayUrl(target.invoiceId)); }
          catch (error) {
            if (!isHoldActive(error)) { precommit = true; vnpayFailed = true; if (isClearRejection(error)) refusal = serverRefusal(error); }
            throw error;
          }
          if (!url) { precommit = true; vnpayFailed = true; throw new Error('VNPay link missing'); }
          if (same(key)) {
            redirect = { key: { ...key }, intentId, invoiceId: target.invoiceId, url, opened: false, failed: false };
            openVnpayLinks.set(linkKey(key, intentId), { invoiceId: target.invoiceId, url });
          }
        } else if (target.method === 'voucher_zero') {
          // The server settles the zero due in one step; an unclear answer is read back from the invoice, never repeated.
          await funded!.zero(scope, held!.reservationId);
        } else if (target.method === 'no_charge') {
          try { await deps.transport.confirmNoCharge(target.invoiceId); }
          catch (error) {
            const response = financialRecord(financialRecord(error)?.response), body = financialRecord(response?.data);
            const code = financialRecord(body?.error)?.code;
            precommit = body?.success === false && typeof code === 'string' && NO_CHARGE_REJECTED.includes(code);
            throw error;
          }
        } else if (target.cashDto) {
          if (held) await funded!.confirmCash({ kind: 'SOLO', serviceOrderId: key.serviceOrderId }, held.reservationId,
            target.cashDto.agreed ? { agreed: true } : { agreed: false, disputeReason: target.cashDto.disputeReason ?? '' });
          else await deps.transport.confirmCash(key.serviceOrderId, target.cashDto);
        }
        } catch (error) { if (isHoldActive(error)) { precommit = true; holdBlocked = true; } throw error; }
      }, () => !sent ? 'failed-known' : verdict(key, deps.journal.list(key.userId).find(m => m.intentId === intentId)!));
      if (precommit || !sent) {
        const marker = deps.journal.list(key.userId).find(m => m.intentId === intentId);
        if (marker && marker.status !== 'resolved') await deps.journal.mark(key.userId, intentId, 'failed-known');
      }
      finish(key, deps.journal.list(key.userId).find(m => m.intentId === intentId));
      // Nothing was written: read the hold back from the server and say why, instead of "result unknown".
      if (holdBlocked) { await loadHold(); if (same(key)) publish({ phase: 'denied', message: HOLD_ACTIVE_MESSAGE }); }
      else if (refusal && same(key)) publish({ phase: 'failed-known', message: `Thanh toán chưa được thực hiện: ${refusal} Bạn có thể chọn cách thanh toán khác.` });
      else if (vnpayFailed && same(key) && deps.journal.list(key.userId).find(m => m.intentId === intentId)?.status === 'failed-known') publish({ phase: 'failed-known', message: VNPAY_LINK_FAILED });
    } catch { if (same(key)) publish({ phase: 'unknown', confirmation: null, message: FINANCIAL_UNKNOWN }); }
    finally { busy = false; }
  }
  /** The hold the server has on this order (null when none; one past its time is still live while a payment waits on it). The app never trusts its own copy over this. */
  async function loadHold() {
    const key = deps.getKey(); if (!key || !same(key) || !deps.transport.funded) return;
    const before = state.voucher?.reservationId;
    try {
      const found = await deps.transport.funded.getHold(key.serviceOrderId);
      // A voucher applied while this read was in flight is newer than the answer.
      if (!same(key) || state.voucher?.reservationId !== before) return;
      setVoucher(found ? toApplied(found.reservation, found.preview) : null);
    } catch { /* hold state unknown: keep what is shown, a payment re-checks on the server */ }
  }
  /** The voucher section reports a held voucher (or none, with the reason when the server ended it). A held voucher is never kept across a different scope. */
  function setVoucher(voucher: AppliedVoucher | null, reason?: string) {
    const key = deps.getKey();
    const next = voucher && key && voucher.scopeId === key.serviceOrderId ? voucher : null;
    if (state.voucher?.reservationId === next?.reservationId) { if (reason) publish({ message: reason }); return; }
    epoch++;
    publish({ voucher: next, confirmation: null, target: null, ...(busy ? {} : { phase: 'idle' as const }), message: reason ?? null });
  }
  async function verify() {
    const key = deps.getKey(); if (!key || !same(key) || busy) return;
    busy = true; publish({ phase: 'verifying', confirmation: null });
    try {
      await deps.journal.restore(); if (!same(key)) return;
      const pending = markers(key);
      if (!pending.length) { publish({ phase: deps.journal.hasUnresolved(key) ? 'unknown' : 'idle', message: deps.journal.hasUnresolved(key) ? FINANCIAL_UNKNOWN : null }); return; }
      await refresh(key); if (!owned(key)) { if (same(key)) publish({ phase: 'unknown', message: FINANCIAL_UNKNOWN }); return; }
      const adapter = createOrderCommandAdapter(deps.journal, { isCurrent: owned, refresh: async () => {} });
      for (const marker of pending) await adapter.verify(key, marker.intentId, () => verdict(key, marker));
      if (same(key)) finish(key, deps.journal.list(key.userId).find(m => m.intentId === pending[0].intentId));
    } catch { if (same(key)) publish({ phase: 'unknown', message: FINANCIAL_UNKNOWN }); }
    finally {
      busy = false;
      // A check cut short (screen not in front yet, or the order not loaded) never leaves the screen on "verifying":
      // an unresolved marker shows the manual check, nothing else goes back to idle.
      if (state.phase === 'verifying') {
        const open = deps.journal.hasUnresolved(key);
        publish({ phase: open ? 'unknown' : 'idle', message: open ? FINANCIAL_UNKNOWN : null });
      }
    }
  }
  return {
    getState: () => state,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    requestPayment: (method: PaymentMethod) => ['wallet', 'vnpay', 'cash', 'no_charge', 'voucher_zero'].includes(method) ? prepare(method) : Promise.resolve(),
    setVoucher, loadHold,
    async requestCashConfirmation(input: CashConfirmationDto) {
      let dto: CashConfirmationDto;
      try { dto = validateCashConfirmation(input); }
      catch { publish({ phase: 'denied', confirmation: null, message: 'Hãy kiểm tra số tiền và lý do xác nhận tiền mặt.' }); return; }
      await prepare('cash', dto);
    },
    /** Read-only: shows the balance as soon as the wallet screen opens. A payment still re-reads it. */
    async loadWallet() {
      const key = deps.getKey();
      if (key && same(key) && state.wallet.status === 'unloaded') await readWallet(key);
    },
    cancelConfirmation() { epoch++; publish({ confirmation: null, ...(busy ? {} : { phase: 'idle' as const }) }); },
    revalidateConfirmation() { if (state.confirmation && !matches(state.confirmation)) { epoch++; publish({ confirmation: null, ...(busy ? {} : { phase: 'idle' as const }) }); } },
    invalidatePresentation() {
      epoch++; walletSeq++; redirect = null;
      publish({ phase: 'idle', target: null, confirmation: null, wallet: { status: 'unloaded', requestSeq: walletSeq }, urlReady: false, result: 'unverified', method: null, message: null, voucher: null, linkExpiresAt: null });
    },
    submitConfirmation, verify,
    async restoredMarkers(): Promise<OrderCommandMarker[]> {
      const key = deps.getKey(); if (!key || !same(key)) return [];
      await deps.journal.restore(); return same(key) ? markers(key) : [];
    },
    async openPaymentUrl() {
      const link = redirect;
      if (!link || link.opened || busy || !owned(link.key) || invoiceFact(snapshot(), link.key)?.id !== link.invoiceId || invoiceFact(snapshot(), link.key)?.status !== 'unpaid') return;
      link.opened = true; publish({ urlReady: false });
      try { await deps.transport.openUrl(link.url); }
      catch { link.failed = true; if (same(link.key)) publish({ phase: 'unknown', message: FINANCIAL_UNKNOWN }); }
      finally { if (same(link.key)) await verify(); }
    },
  };
}
export type OrderPaymentController = ReturnType<typeof createOrderPaymentController>;
