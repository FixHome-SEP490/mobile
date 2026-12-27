import { isHistoricalOrder, ordersApi, type CostRequest } from '../../../api/orders.api';
import {
  sameOrderSession,
  type OrderSessionKey,
  type OrderResourceKind,
} from '../domain/order-session.types';
import { createOrderCommandAdapter, type CommandReadbackVerdict } from '../runtime/order-controller-adapters';
import type { OrderCommandJournal, OrderCommandOperation } from '../runtime/order-command-journal';
import type { OrderReadCoordinator } from '../runtime/order-read-coordinator';
import { isCostExpired, isCostUnderReview } from '../domain/extra-cost-dispute';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { isClearRejection } from '../technician/command-errors';

export interface CustomerExtraCostDecisionTransport {
  approveCost: (costId: string) => Promise<unknown>;
  rejectCost: (costId: string, reason?: string) => Promise<unknown>;
  getAdditionalCosts: (orderId: string) => Promise<CostRequest[]>;
}

export interface CustomerExtraCostDecisionControllerDeps {
  journal: OrderCommandJournal;
  readCoordinator: OrderReadCoordinator;
  isCurrent: (key: OrderSessionKey) => boolean;
  notify?: (title: string, message: string) => void;
  transport?: CustomerExtraCostDecisionTransport;
}

export interface CustomerExtraCostDecisionState {
  phase: 'idle' | 'confirming' | 'submitting' | 'verifying' | 'resolved' | 'denied' | 'unknown';
  operation: 'extra-decision' | null;
  targetCostId: string | null;
  action: 'approve' | 'reject' | null;
  error: string | null;
  actionSuccess: string | null;
  resolvedEntityId: string | null;
}

const defaultTransport: CustomerExtraCostDecisionTransport = {
  approveCost: (costId) => ordersApi.decideAdditionalCost(costId, 'APPROVE'),
  rejectCost: (costId) => ordersApi.decideAdditionalCost(costId, 'REJECT'),
  getAdditionalCosts: (orderId) => ordersApi.getAdditionalCosts(orderId),
};

function currentOrder(coordinator: OrderReadCoordinator, key: OrderSessionKey) {
  const s = coordinator.getSnapshot();
  if (!s || !sameOrderSession(s.key, key) || s.access !== 'current') return null;
  return s.order.status === 'ready' && !isHistoricalOrder(s.order.data) ? s.order.data : null;
}

const DECIDED_STATUSES = ['APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'SUPERSEDED'];
export const DECISION_NOT_RECORDED = 'Quyết định chưa được ghi nhận. Bạn có thể thử lại.';
export const DECISION_ALREADY_CLOSED = 'Đề xuất này không còn chờ duyệt. Hãy xem lại trạng thái mới nhất.';
export const DECISION_NETWORK_UNREAD = 'Mạng chập chờn nên chưa kiểm tra được đơn. Hãy thử lại khi có mạng.';
export const COST_UNDER_REVIEW = 'FixHome đang xem xét khoản phát sinh này nên chưa thể duyệt hoặc từ chối.';
export const DECISION_EXPIRED = 'Đề xuất chi phí phát sinh đã hết hạn duyệt.';

/**
 * What a fresh read of the cost says about one decision. The expected status proves it applied; any other closed status
 * (expired, decided another way, replaced) proves it did not and never will. A cost still waiting proves nothing was
 * written only when the send itself failed: a send answered with success is left to a later check.
 */
function decisionVerdict(matched: CostRequest | undefined, action: 'approve' | 'reject', sendFailed: boolean): CommandReadbackVerdict {
  if (!matched) return 'unresolved';
  const status = String(matched.status).toUpperCase();
  if (status === (action === 'approve' ? 'APPROVED' : 'REJECTED')) return 'resolved';
  if (DECIDED_STATUSES.includes(status)) return 'failed-known';
  return status === 'PENDING_APPROVAL' && sendFailed ? 'failed-known' : 'unresolved';
}

function closedMessage(status: string | undefined): string {
  if (status === 'EXPIRED') return DECISION_EXPIRED;
  return status && DECIDED_STATUSES.includes(status) ? DECISION_ALREADY_CLOSED : DECISION_NOT_RECORDED;
}

function currentExtras(coordinator: OrderReadCoordinator, key: OrderSessionKey): CostRequest[] | null {
  const s = coordinator.getSnapshot();
  if (!s || !sameOrderSession(s.key, key) || s.access !== 'current') return null;
  const extras = s.resources.extras;
  return extras.status === 'ready' && Array.isArray(extras.data) ? (extras.data as unknown as CostRequest[]) : null;
}

export function createCustomerExtraCostDecisionController(deps: CustomerExtraCostDecisionControllerDeps) {
  const transport = deps.transport ?? defaultTransport;

  async function refresh(key: OrderSessionKey, resources: OrderResourceKind[] = ['extras']) {
    await deps.readCoordinator.refreshOrderSession(key, 'command-readback');
    if (!currentOrder(deps.readCoordinator, key)) return;
    await Promise.all(
      resources
        .filter((kind) => deps.readCoordinator.getSnapshot()?.resources[kind].status === 'unloaded')
        .map((kind) => deps.readCoordinator.loadResource(key, kind)),
    );
  }

  const adapter = createOrderCommandAdapter(deps.journal, {
    isCurrent: deps.isCurrent,
    refresh: async (key) => {
      await refresh(key, ['extras']);
    },
  });

  let state: CustomerExtraCostDecisionState = {
    phase: 'idle',
    operation: null,
    targetCostId: null,
    action: null,
    error: null,
    actionSuccess: null,
    resolvedEntityId: null,
  };

  const listeners = new Set<(s: CustomerExtraCostDecisionState) => void>();
  function publish(patch: Partial<CustomerExtraCostDecisionState>) {
    state = { ...state, ...patch };
    listeners.forEach((l) => l(state));
  }

  function reset() {
    publish({
      phase: 'idle',
      operation: null,
      targetCostId: null,
      action: null,
      error: null,
      actionSuccess: null,
      resolvedEntityId: null,
    });
  }

  function prepareDecision(key: OrderSessionKey, costId: string, action: 'approve' | 'reject'): void {
    if (!deps.isCurrent(key) || key.role !== 'customer') return;
    if (state.phase === 'submitting' || state.phase === 'verifying') return;

    const extras = currentExtras(deps.readCoordinator, key);
    const targetCost = extras?.find((c) => c.id === costId && c.serviceOrderId === key.serviceOrderId);
    if (!targetCost) {
      publish({
        phase: 'denied',
        operation: 'extra-decision',
        targetCostId: costId,
        action,
        error: 'Không tìm thấy thông tin chi phí phát sinh để quyết định.',
        actionSuccess: null,
      });
      return;
    }

    publish({
      phase: 'confirming',
      operation: 'extra-decision',
      targetCostId: costId,
      action,
      error: null,
      actionSuccess: null,
    });
  }

  // Set synchronously: a second tap during the preflight read never starts a second decision.
  let inFlight = false;

  async function submitDecision(
    key: OrderSessionKey,
    costId: string,
    action: 'approve' | 'reject',
    reason?: string,
  ): Promise<void> {
    if (!deps.isCurrent(key) || key.role !== 'customer') return;
    if (inFlight || state.phase === 'submitting' || state.phase === 'verifying') return;
    inFlight = true;
    try { await runDecision(key, costId, action, reason); } finally { inFlight = false; }
  }

  async function runDecision(
    key: OrderSessionKey,
    costId: string,
    action: 'approve' | 'reject',
    reason?: string,
  ): Promise<void> {

    // Preflight refresh extras
    try {
      await refresh(key, ['extras']);
    } catch {
      publish({
        phase: 'denied',
        operation: 'extra-decision',
        targetCostId: costId,
        action,
        error: 'Không thể kết nối đến máy chủ để tải thông tin chi phí phát sinh. Vui lòng thử lại.',
        actionSuccess: null,
      });
      return;
    }

    if (!deps.isCurrent(key)) return;

    // A read that did not answer (offline, timeout) says nothing about the order: say the network, not "invalid order".
    const read = deps.readCoordinator.getSnapshot();
    if (read && sameOrderSession(read.key, key) && read.access === 'current'
      && (read.order.status !== 'ready' || read.resources.extras.status === 'error' || read.resources.extras.status === 'loading')) {
      publish({ phase: 'denied', operation: 'extra-decision', targetCostId: costId, action, error: DECISION_NETWORK_UNREAD, actionSuccess: null });
      return;
    }

    // Gate verification
    const order = currentOrder(deps.readCoordinator, key);
    if (!order || isHistoricalOrder(order)) {
      publish({ phase: 'denied', operation: 'extra-decision', targetCostId: costId, action, error: 'Đơn hàng không hợp lệ.', actionSuccess: null });
      return;
    }
    if (String(order.status).toUpperCase() !== 'UNDER_REPAIR' || !!order.completionRequestedAt) {
      publish({ phase: 'denied', operation: 'extra-decision', targetCostId: costId, action, error: 'Chỉ có thể quyết định chi phí phát sinh khi đơn đang trong quá trình sửa chữa.', actionSuccess: null });
      return;
    }

    const extras = currentExtras(deps.readCoordinator, key);
    const targetCost = extras?.find((c) => c.id === costId && c.serviceOrderId === key.serviceOrderId);
    if (!targetCost) {
      publish({ phase: 'denied', operation: 'extra-decision', targetCostId: costId, action, error: 'Không tìm thấy đề xuất chi phí phát sinh.', actionSuccess: null });
      return;
    }
    if (String(targetCost.status).toUpperCase() !== 'PENDING_APPROVAL') {
      publish({ phase: 'denied', operation: 'extra-decision', targetCostId: costId, action, error: 'Đề xuất chi phí này không còn ở trạng thái chờ duyệt.', actionSuccess: null });
      return;
    }
    if (isCostUnderReview(targetCost)) {
      publish({ phase: 'denied', operation: 'extra-decision', targetCostId: costId, action, error: COST_UNDER_REVIEW, actionSuccess: null });
      return;
    }
    if (isCostExpired(targetCost)) {
      publish({ phase: 'denied', operation: 'extra-decision', targetCostId: costId, action, error: 'Đề xuất chi phí phát sinh đã hết hạn duyệt.', actionSuccess: null });
      return;
    }
    // Check if superseded
    const isSuperseded = extras?.some((c) => c.supersedesId === costId);
    if (isSuperseded) {
      publish({ phase: 'denied', operation: 'extra-decision', targetCostId: costId, action, error: 'Đề xuất chi phí đã bị thay thế bởi bản sửa đổi mới hơn.', actionSuccess: null });
      return;
    }

    const intentId = `extra-decision-${Date.now()}`;
    const stableKey = `decision:${action}:${costId}`;
    let sent = false;
    let postError: unknown = null;
    let readStatus: string | undefined;
    publish({ phase: 'submitting', operation: 'extra-decision', targetCostId: costId, action, error: null, actionSuccess: null });

    await adapter.dispatch(
      key,
      {
        intentId,
        entityId: costId,
        operation: 'extra-decision',
        stableKey,
      },
      async () => {
        // Deferred gate check
        const liveOrder = currentOrder(deps.readCoordinator, key);
        if (
          !deps.isCurrent(key) ||
          !liveOrder ||
          String(liveOrder.status).toUpperCase() !== 'UNDER_REPAIR' ||
          !!liveOrder.completionRequestedAt
        ) {
          throw new Error('Order status changed before extra-decision dispatch.');
        }

        const liveExtras = currentExtras(deps.readCoordinator, key);
        const liveCost = liveExtras?.find((c) => c.id === costId && c.serviceOrderId === key.serviceOrderId);
        if (
          !liveCost ||
          String(liveCost.status).toUpperCase() !== 'PENDING_APPROVAL' ||
          isCostUnderReview(liveCost) ||
          isCostExpired(liveCost)
        ) {
          throw new Error('Target proposal invalid, expired, or not pending approval before extra-decision dispatch.');
        }

        sent = true;
        try {
          if (action === 'approve') {
            await transport.approveCost(costId);
          } else {
            await transport.rejectCost(costId, reason);
          }
        } catch (error) { postError = error; throw error; }
      },
      async (): Promise<CommandReadbackVerdict> => {
        // Nothing left the device (the order or the cost changed first): nothing was decided.
        if (!sent) return 'failed-known';
        try {
          const list = await transport.getAdditionalCosts(key.serviceOrderId);
          const matched = list.find((c) => c.id === costId && c.serviceOrderId === key.serviceOrderId);
          readStatus = matched ? String(matched.status).toUpperCase() : undefined;
          const verdict = decisionVerdict(matched, action, postError !== null);
          // A clear refusal (4xx) with no decision on the server: nothing was written, whatever the read says.
          return verdict === 'unresolved' && isClearRejection(postError) ? 'failed-known' : verdict;
        } catch {
          return isClearRejection(postError) ? 'failed-known' : 'unresolved';
        }
      },
    );

    if (!deps.isCurrent(key)) return;
    const finalMarker = deps.journal.list(key.userId).find((m) => m.intentId === intentId);
    if (finalMarker?.status === 'resolved') {
      const successMsg = action === 'approve'
        ? 'Đã duyệt chi phí phát sinh thành công!'
        : 'Đã từ chối chi phí phát sinh.';
      publish({
        phase: 'resolved',
        operation: 'extra-decision',
        resolvedEntityId: costId,
        actionSuccess: successMsg,
        error: null,
      });
      deps.notify?.(
        'Quyết định chi phí',
        action === 'approve' ? 'Đã duyệt chi phí phát sinh thành công.' : 'Đã từ chối chi phí phát sinh.',
      );
    } else if (finalMarker?.status === 'failed-known' || !finalMarker) {
      // Refused, closed or never sent: the lock is gone and the customer sees why. No marker at all means another
      // command of this order was still unconfirmed, so this one was never sent.
      const message = !finalMarker
        ? 'Đơn còn một thao tác trước chưa rõ kết quả. Hãy làm mới rồi thử lại.'
        : isClearRejection(postError) && !(readStatus && DECIDED_STATUSES.includes(readStatus))
          ? extractApiErrorMessage(postError, DECISION_NOT_RECORDED)
          : closedMessage(readStatus);
      publish({ phase: 'denied', operation: 'extra-decision', targetCostId: costId, action, error: message, actionSuccess: null });
      if (finalMarker) await refresh(key, ['extras']).catch(() => undefined);
    } else {
      publish({
        phase: 'unknown',
        operation: 'extra-decision',
        error: 'Chưa xác nhận trạng thái quyết định chi phí. Hãy làm mới để kiểm tra trước khi thử lại.',
        actionSuccess: null,
      });
    }
  }

  async function verify(key: OrderSessionKey, intentId: string): Promise<void> {
    if (!deps.isCurrent(key)) return;
    const allowedOps: OrderCommandOperation[] = ['extra-decision'];
    const marker = deps.journal.list(key.userId).find(
      (m) =>
        m.intentId === intentId &&
        m.userId === key.userId &&
        m.role === key.role &&
        m.serviceOrderId === key.serviceOrderId &&
        allowedOps.includes(m.operation),
    );
    if (!marker) return;

    publish({ phase: 'verifying', operation: marker.operation as any, targetCostId: marker.entityId, error: null });
    let readStatus: string | undefined;

    await adapter.verify(key, intentId, async () => {
      try {
        const costId = marker.entityId;
        const stableParts = marker.stableKey?.split(':') ?? [];
        const desiredAction = stableParts[1] === 'approve' || stableParts[1] === 'reject' ? stableParts[1] : null;
        if (!desiredAction) return 'unresolved';

        const list = await transport.getAdditionalCosts(key.serviceOrderId);
        const matched = list.find((c) => c.id === costId && c.serviceOrderId === key.serviceOrderId);
        readStatus = matched ? String(matched.status).toUpperCase() : undefined;
        // A restored decision is no longer being sent: a cost still waiting proves it never applied.
        return decisionVerdict(matched, desiredAction, true);
      } catch {
        return 'unresolved';
      }
    });

    if (!deps.isCurrent(key)) return;
    const finalMarker = deps.journal.list(key.userId).find((m) => m.intentId === intentId);
    if (finalMarker?.status === 'resolved') {
      publish({ phase: 'resolved', operation: marker.operation as any, error: null, actionSuccess: 'Đã xác nhận thành công.' });
    } else if (finalMarker?.status === 'failed-known') {
      publish({ phase: 'denied', operation: marker.operation as any, error: closedMessage(readStatus), actionSuccess: null });
    } else {
      publish({ phase: 'unknown', operation: marker.operation as any, error: 'Chưa thể xác nhận. Vui lòng thử lại sau.' });
    }
  }

  return {
    getState: () => state,
    subscribe: (fn: (s: CustomerExtraCostDecisionState) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    prepareDecision,
    submitDecision,
    verify,
    reset,
  };
}
