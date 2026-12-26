import { extractApiErrorMessage } from '../../utils/input-validation';
import { orderDetailTarget } from './customer-order-detail';

/**
 * P3B7 bounded CUSTOMER quotation APPROVE/REJECT (labor only).
 * Runs only for the signed-in customer on the same focused real ServiceOrder
 * in EN_ROUTE with the latest quotation SENT. Approval is NOT payment, and
 * REJECT closes the whole order — the exact warning below must precede any
 * REJECT POST.
 */

/** Exact owner-approved whole-order-close warning; screen renders this verbatim. */
export const REJECT_WHOLE_ORDER_WARNING =
  'Từ chối báo giá sẽ hủy toàn bộ đơn dịch vụ, không chỉ báo giá';

/** Approval confirmation must carry this: approval itself is not payment. */
export const APPROVE_NOT_PAYMENT_NOTE = 'Duyệt báo giá chưa phải thanh toán.';

export interface DecisionContext {
  orderId: string;
  orderStatus: unknown;
  quoteId: unknown;
  quoteStatus: unknown;
  items: unknown;
}

export type DecisionKind = 'approve' | 'reject';

export interface DecisionState {
  confirming: DecisionKind | null;
  busy: boolean;
  error: string | null;
  /** Ambiguous POST lock: reload the detail before any retry. */
  needsVerify: boolean;
  decided: 'APPROVED' | 'REJECTED' | null;
}

export const initialDecisionState: DecisionState = {
  confirming: null,
  busy: false,
  error: null,
  needsVerify: false,
  decided: null,
};

export interface QuotationDecisionDeps {
  getContext: () => DecisionContext | null;
  getCustomerId: () => string | null;
  isFocused: () => boolean;
  approveQuotation: (quoteId: string) => Promise<unknown>;
  rejectQuotation: (quoteId: string) => Promise<unknown>;
  /** GET-only reconciliation: reload the authorized detail (incl. quote). */
  refreshDetail: () => Promise<void>;
  onAccessDenied: () => void;
  notify: (title: string, message: string) => void;
}

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

/** Decision gate: same customer, focus, real order, EN_ROUTE, latest quote SENT by UUID. */
export function decisionTarget(
  ctx: DecisionContext | null,
): { orderId: string; quoteId: string } | null {
  if (!ctx) return null;
  const orderId = orderDetailTarget(ctx.orderId);
  if (!orderId) return null;
  if (String(ctx.orderStatus).toUpperCase() !== 'EN_ROUTE') return null;
  if (typeof ctx.quoteId !== 'string' || !orderDetailTarget(ctx.quoteId)) return null;
  if (String(ctx.quoteStatus ?? '').toUpperCase() !== 'SENT') return null;
  return { orderId, quoteId: ctx.quoteId };
}

export function createQuotationDecisionController(
  deps: QuotationDecisionDeps,
  write: (state: DecisionState) => void,
) {
  let state: DecisionState = { ...initialDecisionState };
  let busy = false;

  const publish = (patch: Partial<DecisionState>) => {
    state = { ...state, ...patch };
    write(state);
  };

  function reset() {
    busy = false;
    state = { ...initialDecisionState };
    write(state);
  }

  function requestConfirm(kind: DecisionKind): void {
    if (busy || state.needsVerify) return;
    if (!deps.getCustomerId() || !deps.isFocused()) return;
    if (!decisionTarget(deps.getContext())) {
      deps.notify('Báo giá đã thay đổi', 'Báo giá không còn ở trạng thái chờ duyệt. Vui lòng tải lại chi tiết đơn.');
      return;
    }
    publish({ confirming: kind, error: null });
  }

  function cancelConfirm(): void {
    if (busy) return;
    publish({ confirming: null });
  }

  async function submit(): Promise<void> {
    const kind = state.confirming;
    if (busy || !kind || state.needsVerify) return;
    const customerId = deps.getCustomerId();
    if (!customerId || !deps.isFocused()) {
      reset();
      return;
    }
    const target = decisionTarget(deps.getContext());
    if (!target || deps.getContext()?.orderId !== target.orderId) {
      reset();
      deps.notify('Báo giá đã thay đổi', 'Báo giá không còn ở trạng thái chờ duyệt. Vui lòng tải lại chi tiết đơn.');
      return;
    }
    busy = true;
    publish({ busy: true, error: null });
    const sameSession = () =>
      deps.getCustomerId() === customerId &&
      deps.isFocused() &&
      deps.getContext()?.orderId === target.orderId &&
      decisionTarget(deps.getContext())?.quoteId === target.quoteId;
    try {
      if (kind === 'approve') {
        await deps.approveQuotation(target.quoteId);
      } else {
        await deps.rejectQuotation(target.quoteId);
      }
      if (!sameSession()) {
        reset();
        return;
      }
      state = { ...initialDecisionState, decided: kind === 'approve' ? 'APPROVED' : 'REJECTED' };
      write(state);
      if (kind === 'approve') {
        deps.notify('Đã duyệt báo giá', 'Đã ghi nhận duyệt báo giá. Đây chưa phải thanh toán.');
      } else {
        deps.notify('Đã từ chối báo giá', 'Đơn sửa chữa đã bị hủy theo quyết định từ chối báo giá.');
      }
      await deps.refreshDetail();
    } catch (error) {
      if (!sameSession()) {
        reset();
        return;
      }
      const status = statusOf(error);
      if (status === 401 || status === 403) {
        reset();
        deps.onAccessDenied();
        deps.notify('Phiên đăng nhập đã hết', 'Vui lòng đăng nhập lại để tiếp tục.');
        return;
      }
      if (status === 409 || status === 422) {
        publish({
          busy: false,
          confirming: null,
          error: extractApiErrorMessage(error, 'Hệ thống từ chối quyết định. Vui lòng tải lại chi tiết đơn và kiểm tra trạng thái báo giá.'),
        });
        await deps.refreshDetail();
        return;
      }
      // Ambiguous POST (timeout/offline/5xx/lost response): the decision may
      // exist server-side — never auto-repost. Lock until the detail reloads.
      publish({
        busy: false,
        confirming: null,
        needsVerify: true,
        error: 'Chưa xác nhận quyết định đã được ghi nhận hay chưa. Hãy tải lại chi tiết đơn để kiểm tra trước khi thử lại.',
      });
      await deps.refreshDetail();
    } finally {
      busy = false;
      if (state.busy) publish({ busy: false });
    }
  }

  return {
    requestConfirm,
    cancelConfirm,
    submit,
    reset,
    /** Called by the screen after its own detail reload clears the lock. */
    markReverified: () => {
      if (!state.needsVerify) return;
      publish({ needsVerify: false, error: null });
    },
  };
}
