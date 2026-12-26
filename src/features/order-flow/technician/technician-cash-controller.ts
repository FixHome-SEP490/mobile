import { financialRecord, wholeVnd } from '../../../api/customer-wallet.api';
import { sameOrderSession, type OrderSessionKey } from '../domain/order-session.types';
import type { OrderCommandJournal, OrderCommandMarker } from '../runtime/order-command-journal';
import { createOrderCommandAdapter, type CommandReadbackVerdict } from '../runtime/order-controller-adapters';
import type { OrderReadCoordinator } from '../runtime/order-read-coordinator';
import { NoFundedCashReservationError, type FundedCashReservation } from '../../../api/funded-checkout.api';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { formatVnd } from '../../../utils/format';
import { isClearRejection, STALE_SUBMIT_MS } from './command-errors';
import { cashFact, financialResult, hasCompletionRequest, invoiceFact, isUnresolvedMarker, m6Order, validateCashDeclaration,
  FINANCIAL_UNKNOWN, type CashDeclarationDto, type FinancialResult, type M6Phase } from '../customer/payment-facts';
export interface TechnicianCashDependencies {
  coordinator: OrderReadCoordinator; journal: OrderCommandJournal; getKey: () => OrderSessionKey | null; isActive: () => boolean; newIntentId: () => string;
  transport: {
    declareCash: (id: string, dto: CashDeclarationDto) => Promise<unknown>;
    /** Funded cash (backend T2.1): the held voucher of this order, or throws NoFundedCashReservationError when the server says there is none. */
    cashReservation?: (orderId: string) => Promise<FundedCashReservation>;
    declareFundedCash?: (orderId: string, reservationId: string, dto: CashDeclarationDto) => Promise<unknown>;
  };
}
export interface CashDeclarationConfirmation { key: OrderSessionKey; invoiceId: string; invoiceAmount: number; dto: CashDeclarationDto; voucher?: { reservationId: string; dueVnd: number } }
/** What the server says about a voucher on this order. Only `none` lets the full invoice amount be collected; `error` collects nothing. */
export type CashVoucherLookup = { status: 'unchecked' | 'checking' | 'none' | 'error' } | { status: 'held'; reservationId: string; dueVnd: number };
export interface TechnicianCashState { phase: M6Phase; confirmation: CashDeclarationConfirmation | null; result: FinancialResult; message: string | null; voucher: CashVoucherLookup }
export const CASH_VOUCHER_UNCHECKED = 'Chưa kiểm tra được voucher của khách. Chưa thể khai báo tiền mặt; hãy thử lại.';
export const CASH_NOT_RECORDED = 'Chưa gửi được khai báo tiền mặt. Hệ thống chưa ghi nhận; hãy kiểm tra rồi gửi lại.';
const cashDueMessage = (due: number) => `Khách đang dùng voucher. Số tiền mặt cần thu là ${formatVnd(due)}; hãy khai báo đúng số này.`;
/** First declaration only; existing declarations are read/support, never silently overwritten. */
export function createTechnicianCashController(deps: TechnicianCashDependencies) {
  let state: TechnicianCashState = { phase: 'idle', confirmation: null, result: 'unverified', message: null, voucher: { status: 'unchecked' } }, busy = false, epoch = 0;
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<TechnicianCashState>) => { state = { ...state, ...patch }; listeners.forEach(f => f()); };
  const same = (key: OrderSessionKey) => key.role === 'technician' && deps.isActive() && sameOrderSession(deps.getKey(), key)
    && sameOrderSession(deps.coordinator.getSnapshot()?.key ?? null, key);
  const order = (key: OrderSessionKey) => same(key) ? m6Order(deps.coordinator.getSnapshot(), key) : null;
  const pending = (key: OrderSessionKey) => deps.journal.list(key.userId).filter(m => m.role === key.role && m.serviceOrderId === key.serviceOrderId && m.operation === 'cash-declare' && isUnresolvedMarker(m));
  async function refresh(key: OrderSessionKey) {
    await deps.coordinator.refreshOrderSession(key, 'cash-declaration-readback'); if (!order(key)) return;
    await Promise.all((['invoice', 'cash'] as const).filter(k => deps.coordinator.getSnapshot()?.resources[k].status === 'unloaded').map(k => deps.coordinator.loadResource(key, k)));
  }
  function eligible(key: OrderSessionKey) {
    const current = order(key), s = deps.coordinator.getSnapshot(), invoice = invoiceFact(s, key);
    return current && hasCompletionRequest(current) && ['UNDER_REPAIR', 'COMPLETED'].includes(current.status)
      && invoice?.status === 'unpaid' && cashFact(s, key) === null ? invoice : null;
  }
  const matches = (t: CashDeclarationConfirmation) => { const invoice = eligible(t.key); return !!invoice && invoice.id === t.invoiceId && invoice.amount === t.invoiceAmount; };
  /** One server read of the voucher on this order; any answer but an explicit "none" is not a licence to collect the full amount. */
  async function lookupVoucher(key: OrderSessionKey): Promise<CashVoucherLookup> {
    const read = deps.transport.cashReservation;
    if (!read) return { status: 'none' };
    try {
      const held = await read(key.serviceOrderId);
      return { status: 'held', reservationId: held.voucherReservationId, dueVnd: held.customerDueVnd };
    } catch (error) {
      return error instanceof NoFundedCashReservationError ? { status: 'none' } : { status: 'error' };
    }
  }
  function verdict(key: OrderSessionKey, m: OrderCommandMarker, fresh = false): CommandReadbackVerdict {
    if (!order(key)) return 'unresolved';
    const s = deps.coordinator.getSnapshot(), cash = cashFact(s, key), invoice = invoiceFact(s, key);
    // The returned ID, or (when the answer was lost) the one declaration this technician holds on that invoice.
    const ours = !!cash && invoice?.id === m.entityId && (m.resultEntityId ? cash.id === m.resultEntityId : cash.declaredByTechnicianId === key.userId);
    if (ours && cash && invoice && (cash.status === 'pending_confirmation' || cash.status === 'disputed' || (cash.status === 'confirmed' && invoice.status === 'paid'))) return 'resolved';
    // A fresh read with no declaration at all on the still-unpaid invoice: it never applied (one declaration per invoice, so a resend cannot double it).
    return fresh && cash === null && invoice?.id === m.entityId && invoice.status === 'unpaid' ? 'failed-known' : 'unresolved';
  }
  async function settle(key: OrderSessionKey) {
    const markers = pending(key).filter(m => m.status !== 'submitting' || Date.now() - m.dispatchedAt > STALE_SUBMIT_MS);
    if (!markers.length) return;
    await refresh(key);
    const adapter = createOrderCommandAdapter(deps.journal, { isCurrent: k => !!order(k), refresh: async () => {} });
    for (const m of markers) await adapter.verify(key, m.intentId, () => verdict(key, m, true));
  }
  function finish(key: OrderSessionKey, m?: OrderCommandMarker) {
    if (!same(key)) return;
    const phase = m?.status === 'resolved' ? 'resolved' : m?.status === 'failed-known' ? 'failed-known' : 'unknown';
    publish({ phase, confirmation: null, result: financialResult(deps.coordinator.getSnapshot(), key), message: phase === 'unknown' ? FINANCIAL_UNKNOWN : null });
  }
  return {
    getState: () => state, subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    /** Reads the voucher for the screen to show the amount to collect; the declaration reads it again just before it is sent. */
    async checkVoucher() {
      const key = deps.getKey(); if (!key || !same(key)) return;
      publish({ voucher: { status: 'checking' } });
      const found = await lookupVoucher(key);
      if (same(key)) publish({ voucher: found });
    },
    async requestDeclaration(input: CashDeclarationDto) {
      const key = deps.getKey(); if (!key || !same(key) || busy) return;
      let dto: CashDeclarationDto;
      try { dto = Object.freeze(validateCashDeclaration(input)); }
      catch { publish({ phase: 'denied', confirmation: null, message: 'Hãy nhập số tiền thực nhận và ghi chú hợp lệ.' }); return; }
      busy = true; const generation = ++epoch; publish({ phase: 'verifying', confirmation: null });
      try {
        await deps.journal.restore(); if (!same(key) || generation !== epoch) return;
        if (deps.journal.hasUnresolved(key)) { await settle(key); if (!same(key) || generation !== epoch) return; }
        if (deps.journal.hasUnresolved(key)) { finish(key, pending(key)[0]); return; }
        await refresh(key); if (!same(key) || generation !== epoch) return;
        const invoice = eligible(key);
        if (!invoice) { publish({ phase: 'denied', message: 'Hóa đơn hoặc đối soát tiền mặt chưa cho phép khai báo.' }); return; }
        const found = await lookupVoucher(key); if (!same(key) || generation !== epoch) return;
        publish({ voucher: found });
        if (found.status === 'error') { publish({ phase: 'denied', message: CASH_VOUCHER_UNCHECKED }); return; }
        if (found.status === 'held' && dto.declaredAmount !== found.dueVnd) { publish({ phase: 'denied', message: cashDueMessage(found.dueVnd) }); return; }
        publish({ phase: 'confirming', message: null, confirmation: Object.freeze({ key: Object.freeze({ ...key }), invoiceId: invoice.id, invoiceAmount: invoice.amount, dto,
          ...(found.status === 'held' ? { voucher: Object.freeze({ reservationId: found.reservationId, dueVnd: found.dueVnd }) } : {}) }) });
      } catch { if (same(key)) publish({ phase: 'unknown', message: FINANCIAL_UNKNOWN }); }
      finally { busy = false; }
    },
    cancelConfirmation() { epoch++; publish({ confirmation: null, ...(busy ? {} : { phase: 'idle' as const }) }); },
    revalidateConfirmation() { if (state.confirmation && !matches(state.confirmation)) { epoch++; publish({ confirmation: null, ...(busy ? {} : { phase: 'idle' as const }) }); } },
    invalidatePresentation() { epoch++; publish({ phase: 'idle', confirmation: null, result: 'unverified', message: null, voucher: { status: 'unchecked' } }); },
    async submitConfirmation() {
      const target = state.confirmation; if (!target || busy || state.phase !== 'confirming' || !matches(target)) return;
      busy = true; let sent = false, lastError: unknown; const key = target.key, intentId = deps.newIntentId(); publish({ phase: 'submitting' });
      try {
        const adapter = createOrderCommandAdapter(deps.journal, { isCurrent: k => !!order(k), refresh });
        await adapter.dispatch(key, { operation: 'cash-declare', intentId, entityId: target.invoiceId }, async () => {
          if (state.confirmation !== target || !matches(target)) return;
          sent = true; publish({ confirmation: null });
          let answer: unknown;
          try {
            answer = target.voucher
              ? await deps.transport.declareFundedCash!(key.serviceOrderId, target.voucher.reservationId, target.dto)
              : await deps.transport.declareCash(key.serviceOrderId, target.dto);
          } catch (error) { lastError = error; throw error; }
          const row = financialRecord(answer);
          if (typeof row?.id === 'string' && row.serviceOrderId === key.serviceOrderId && row.declaredByTechnicianId === key.userId
            && wholeVnd(row.declaredAmount) === target.dto.declaredAmount) await deps.journal.recordEntity(key.userId, intentId, row.id);
        }, () => sent ? verdict(key, deps.journal.list(key.userId).find(m => m.intentId === intentId)!, true) : 'failed-known');
        const own = () => deps.journal.list(key.userId).find(m => m.intentId === intentId);
        if (!sent) { if (own()) await deps.journal.mark(key.userId, intentId, 'failed-known'); }
        // A clear 4xx is the server's "no": nothing was recorded, unless the read-back already found the declaration (e.g. a 409 for one sent before).
        else if (isClearRejection(lastError) && own() && own()!.status !== 'resolved') await deps.journal.mark(key.userId, intentId, 'failed-known');
        finish(key, own());
        if (sent && own()?.status === 'failed-known' && same(key)) {
          publish({ message: isClearRejection(lastError) ? extractApiErrorMessage(lastError, CASH_NOT_RECORDED) : CASH_NOT_RECORDED });
        }
      } catch { if (same(key)) publish({ phase: 'unknown', confirmation: null, message: FINANCIAL_UNKNOWN }); }
      finally { busy = false; }
    },
    async restoredMarkers() { const key = deps.getKey(); if (!key || !same(key)) return []; await deps.journal.restore(); return same(key) ? pending(key) : []; },
    async verify() {
      const key = deps.getKey(); if (!key || !same(key) || busy) return;
      busy = true; publish({ phase: 'verifying', confirmation: null });
      try {
        await deps.journal.restore(); if (!same(key)) return; const markers = pending(key);
        if (!markers.length) { publish({ phase: deps.journal.hasUnresolved(key) ? 'unknown' : 'idle' }); return; }
        await refresh(key);
        const adapter = createOrderCommandAdapter(deps.journal, { isCurrent: k => !!order(k), refresh: async () => {} });
        for (const m of markers) await adapter.verify(key, m.intentId, () => verdict(key, m, true));
        const settled = markers.map(m => deps.journal.list(key.userId).find(x => x.intentId === m.intentId));
        const open = settled.find(m => m && isUnresolvedMarker(m));
        finish(key, open ?? settled[0]);
        if (!open && settled.some(m => m?.status === 'failed-known') && same(key)) publish({ message: CASH_NOT_RECORDED });
      } catch { if (same(key)) publish({ phase: 'unknown', message: FINANCIAL_UNKNOWN }); }
      finally { busy = false; }
    },
  };
}
export type TechnicianCashController = ReturnType<typeof createTechnicianCashController>;

/**
 * The inspection fee of a refused quote, collected in cash by the technician who quoted (single order only;
 * a visit collects through its own cash panel). The order is CANCELLED and no longer held, so the session
 * has only a summary: the invoice is read directly. The server allows that read only while the INSPECTION
 * invoice is unpaid (403 otherwise = nothing to collect). The declared amount is the server's grand total.
 */
export type InspectionFeeCashState =
  | { phase: 'loading' }
  | { phase: 'none' }
  | { phase: 'error'; message: string }
  | { phase: 'due'; invoiceId: string; amount: number; sending: boolean; message: string | null }
  | { phase: 'declared'; amount: number }
  /** The server refused the cash declaration (409, e.g. cash-first without legacy cash) and the fee is still due: the customer pays the invoice. */
  | { phase: 'invoice-only'; amount: number };
export const INSPECTION_FEE_INVOICE_ONLY = 'Khách thanh toán qua hóa đơn FixHome.';
export interface InspectionFeeCashDependencies {
  orderId: string;
  getInvoice: (orderId: string) => Promise<unknown>;
  getCash: (orderId: string) => Promise<unknown>;
  /** True when the order is a device of a visit (its fee is collected for the whole visit). */
  isVisitDevice: (orderId: string) => Promise<boolean>;
  declareCash: (orderId: string, dto: CashDeclarationDto) => Promise<unknown>;
}
const statusOfError = (error: unknown) => financialRecord(financialRecord(error)?.response)?.status;
export const INSPECTION_FEE_CASH_LOAD_ERROR = 'Chưa tải được phí kiểm tra. Vui lòng thử lại.';
export const INSPECTION_FEE_CASH_SEND_ERROR = 'Chưa báo nhận tiền mặt được. Vui lòng thử lại.';
export function createInspectionFeeCashController(deps: InspectionFeeCashDependencies) {
  let state: InspectionFeeCashState = { phase: 'loading' };
  let busy = false, seq = 0;
  // Set once the server refused a declaration with 409 while the fee stayed due: no button is offered again.
  let cashRefused = false;
  const listeners = new Set<() => void>();
  const publish = (next: InspectionFeeCashState) => { state = next; listeners.forEach(fn => fn()); };
  async function load() {
    const mine = ++seq;
    publish({ phase: 'loading' });
    try {
      let raw: unknown;
      try { raw = await deps.getInvoice(deps.orderId); }
      catch (error) {
        const status = statusOfError(error);
        if (mine === seq) publish(status === 403 || status === 404 ? { phase: 'none' } : { phase: 'error', message: INSPECTION_FEE_CASH_LOAD_ERROR });
        return;
      }
      const invoice = financialRecord(raw), amount = wholeVnd(invoice?.grandTotal);
      if (!invoice || invoice.kind !== 'INSPECTION' || invoice.serviceOrderId !== deps.orderId || typeof invoice.id !== 'string'
        || String(invoice.paymentStatus).toUpperCase() !== 'UNPAID' || amount === null || amount <= 0) { if (mine === seq) publish({ phase: 'none' }); return; }
      if (await deps.isVisitDevice(deps.orderId)) { if (mine === seq) publish({ phase: 'none' }); return; }
      // A declaration already made waits for the customer; its read may be refused to a former holder, which proves nothing.
      let cash: Record<string, unknown> | null = null;
      try { cash = financialRecord(await deps.getCash(deps.orderId)); } catch { cash = null; }
      if (mine !== seq) return;
      const cashStatus = String(cash?.status ?? '').toUpperCase();
      if (cash && cash.serviceOrderId === deps.orderId && cashStatus === 'PENDING_CONFIRMATION') publish({ phase: 'declared', amount });
      else if (cashRefused) publish({ phase: 'invoice-only', amount });
      else publish({ phase: 'due', invoiceId: invoice.id, amount, sending: false, message: null });
    } catch {
      if (mine === seq) publish({ phase: 'error', message: INSPECTION_FEE_CASH_LOAD_ERROR });
    }
  }
  return {
    getState: () => state,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    load,
    /** One declaration of exactly the server's total; a second tap while sending, or after, sends nothing. */
    async declare() {
      const current = state;
      if (busy || current.phase !== 'due' || current.sending) return;
      busy = true;
      publish({ ...current, sending: true, message: null });
      try {
        await deps.declareCash(deps.orderId, { declaredAmount: current.amount });
        publish({ phase: 'declared', amount: current.amount });
      } catch (error) {
        // Already declared or no longer payable: read the server again instead of guessing. A 409 that leaves the
        // fee due means the server takes no declaration here (cash-first): say the invoice is paid, no second try.
        const status = statusOfError(error);
        if (status === 409) cashRefused = true;
        if (status === 409 || status === 403) { busy = false; await load(); return; }
        publish({ ...current, sending: false, message: INSPECTION_FEE_CASH_SEND_ERROR });
      } finally { busy = false; }
    },
  };
}
export type InspectionFeeCashController = ReturnType<typeof createInspectionFeeCashController>;
