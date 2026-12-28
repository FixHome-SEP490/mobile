import { extractApiErrorMessage } from '../../../utils/input-validation';
import { isHistoricalOrder, ordersApi, type CreateAdditionalCostPayload, type CostRequest } from '../../../api/orders.api';
import {
  sameOrderSession,
  type OrderSessionKey,
  type OrderResourceKind,
} from '../domain/order-session.types';
import { createOrderCommandAdapter, type CommandReadbackVerdict } from '../runtime/order-controller-adapters';
import type { OrderCommandJournal, OrderCommandOperation } from '../runtime/order-command-journal';
import type { OrderReadCoordinator } from '../runtime/order-read-coordinator';
import { canReviseCost, isCostClosedByReview, isCostUnderReview } from '../domain/extra-cost-dispute';
import { createdProposalIdOf } from '../../../screens/technician/technician-additional-cost-create';
import { isClearRejection } from './command-errors';

export interface TechnicianExtraCostTransport {
  createProposal: (orderId: string, payload: CreateAdditionalCostPayload) => Promise<unknown>;
  reviseProposal?: (costId: string, payload: CreateAdditionalCostPayload) => Promise<unknown>;
  getAdditionalCosts: (orderId: string) => Promise<CostRequest[]>;
}

export interface TechnicianExtraCostControllerDeps {
  journal: OrderCommandJournal;
  readCoordinator: OrderReadCoordinator;
  isCurrent: (key: OrderSessionKey) => boolean;
  notify?: (title: string, message: string) => void;
  transport?: TechnicianExtraCostTransport;
}

export interface TechnicianExtraCostState {
  phase: 'idle' | 'submitting' | 'verifying' | 'resolved' | 'denied' | 'unknown';
  operation: 'extra-create' | 'extra-revise' | null;
  targetId: string | null;
  revisingId: string | null;
  error: string | null;
  actionSuccess: string | null;
  resolvedEntityId: string | null;
}

const defaultTransport: TechnicianExtraCostTransport = {
  createProposal: (orderId, payload) => ordersApi.createAdditionalCostProposal(orderId, payload),
  reviseProposal: (costId, payload) => ordersApi.reviseAdditionalCost(costId, payload),
  getAdditionalCosts: (orderId) => ordersApi.getAdditionalCosts(orderId),
};

function currentOrder(coordinator: OrderReadCoordinator, key: OrderSessionKey) {
  const s = coordinator.getSnapshot();
  if (!s || !sameOrderSession(s.key, key) || s.access !== 'current') return null;
  return s.order.status === 'ready' && !isHistoricalOrder(s.order.data) ? s.order.data : null;
}

function currentExtras(coordinator: OrderReadCoordinator, key: OrderSessionKey): CostRequest[] | null {
  const s = coordinator.getSnapshot();
  if (!s || !sameOrderSession(s.key, key) || s.access !== 'current') return null;
  const extras = s.resources.extras;
  return extras.status === 'ready' && Array.isArray(extras.data) ? (extras.data as unknown as CostRequest[]) : null;
}

/** A clear 4xx answer is the server refusing the request: nothing was written. 401, 408 and 429 are not answers about the proposal. */
const isClientRefusal = isClearRejection;
/** begin() refused: another command of this order is still unconfirmed, so this one was never sent. */
/** The order or the extras could not be read (offline, timeout): nothing was sent and nothing is said about ownership. */
export const EXTRA_NETWORK_UNREAD = 'Mạng chập chờn nên chưa kiểm tra được đơn. Nội dung bạn nhập vẫn được giữ; hãy gửi lại khi có mạng.';
/** A read that did not answer, as opposed to an answer that says the order moved on. */
function unreadable(coordinator: OrderReadCoordinator, key: OrderSessionKey): boolean {
  const s = coordinator.getSnapshot();
  if (!s || !sameOrderSession(s.key, key) || s.access !== 'current') return false;
  return s.order.status !== 'ready' || s.resources.extras.status === 'error' || s.resources.extras.status === 'loading';
}
export const EXTRA_BLOCKED_BY_PENDING = 'Đơn còn một thao tác trước chưa rõ kết quả. Hãy làm mới rồi thử lại.';

export function createTechnicianExtraCostController(deps: TechnicianExtraCostControllerDeps) {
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

  let state: TechnicianExtraCostState = {
    phase: 'idle',
    operation: null,
    targetId: null,
    revisingId: null,
    error: null,
    actionSuccess: null,
    resolvedEntityId: null,
  };

  const listeners = new Set<(s: TechnicianExtraCostState) => void>();
  function publish(patch: Partial<TechnicianExtraCostState>) {
    state = { ...state, ...patch };
    listeners.forEach((l) => l(state));
  }

  function reset() {
    publish({
      phase: 'idle',
      operation: null,
      targetId: null,
      revisingId: null,
      error: null,
      actionSuccess: null,
      resolvedEntityId: null,
    });
  }

  // Set synchronously: a second tap while the first send is still in its preflight read never starts a second proposal.
  let inFlight = false;
  async function locked(run: () => Promise<void>): Promise<void> {
    if (inFlight) return;
    inFlight = true;
    try { await run(); } finally { inFlight = false; }
  }

  async function createProposal(key: OrderSessionKey, payload: CreateAdditionalCostPayload): Promise<void> {
    if (!deps.isCurrent(key) || key.role !== 'technician') return;
    if (inFlight || state.phase === 'submitting' || state.phase === 'verifying') return;
    await locked(() => runCreate(key, payload));
  }

  async function runCreate(key: OrderSessionKey, payload: CreateAdditionalCostPayload): Promise<void> {

    // Preflight refresh extras resource with error catch (phase: 'denied')
    try {
      await refresh(key, ['extras']);
    } catch {
      publish({
        phase: 'denied',
        operation: 'extra-create',
        targetId: key.serviceOrderId,
        error: 'Không thể kết nối đến máy chủ để kiểm tra chi phí phát sinh. Vui lòng thử lại.',
        actionSuccess: null,
      });
      return;
    }

    if (!deps.isCurrent(key)) return;
    if (unreadable(deps.readCoordinator, key)) {
      publish({ phase: 'denied', operation: 'extra-create', targetId: key.serviceOrderId, error: EXTRA_NETWORK_UNREAD, actionSuccess: null });
      return;
    }

    // Gate verification
    const order = currentOrder(deps.readCoordinator, key);
    if (!order || isHistoricalOrder(order) || order.technician?.id !== key.userId) {
      publish({ phase: 'denied', operation: 'extra-create', error: 'Chỉ kỹ thuật viên phụ trách mới có quyền đề xuất chi phí phát sinh.', actionSuccess: null });
      return;
    }
    if (String(order.status).toUpperCase() !== 'UNDER_REPAIR' || !!order.completionRequestedAt) {
      publish({ phase: 'denied', operation: 'extra-create', error: 'Đề xuất chi phí chỉ gửi được khi đơn đang sửa chữa và chưa gửi bàn giao.', actionSuccess: null });
      return;
    }

    const extras = currentExtras(deps.readCoordinator, key);
    if (!extras) {
      publish({
        phase: 'denied',
        operation: 'extra-create',
        targetId: key.serviceOrderId,
        error: 'Dữ liệu chi phí phát sinh chưa sẵn sàng. Vui lòng tải lại.',
        actionSuccess: null,
      });
      return;
    }

    const intentId = `extra-create-${Date.now()}`;
    let createdId: string | null = null;
    let postError: unknown = null;
    let sent = false;
    publish({ phase: 'submitting', operation: 'extra-create', targetId: key.serviceOrderId, revisingId: null, error: null, actionSuccess: null });

    await adapter.dispatch(
      key,
      {
        intentId,
        entityId: key.serviceOrderId,
        operation: 'extra-create',
      },
      async () => {
        // Deferred gate check immediately before wire POST
        const liveOrder = currentOrder(deps.readCoordinator, key);
        if (
          !deps.isCurrent(key) ||
          !liveOrder ||
          String(liveOrder.status).toUpperCase() !== 'UNDER_REPAIR' ||
          !!liveOrder.completionRequestedAt ||
          liveOrder.technician?.id !== key.userId
        ) {
          throw new Error('Order status or technician changed before extra-create dispatch.');
        }

        const liveExtras = currentExtras(deps.readCoordinator, key);
        if (!liveExtras) {
          throw new Error('Extras resource unavailable before extra-create dispatch.');
        }

        let res: unknown;
        sent = true;
        try { res = await transport.createProposal(key.serviceOrderId, payload); } catch (error) { postError = error; throw error; }
        const captured = createdProposalIdOf(res);
        if (captured) {
          createdId = captured;
          await deps.journal.recordEntity(key.userId, intentId, createdId);
        }
      },
      async (): Promise<CommandReadbackVerdict> => {
        const marker = deps.journal.list(key.userId).find((m) => m.intentId === intentId);
        const targetId = createdId ?? marker?.resultEntityId;
        if (!targetId) {
          // Nothing left the device, or the server answered with a 4xx refusal: nothing was created, so the technician may fix it and send again.
          if (!sent || isClientRefusal(postError)) return 'failed-known';
          // Lost ID protection: stays unknown
          return 'unresolved';
        }
        try {
          const list = await transport.getAdditionalCosts(key.serviceOrderId);
          const matched = list.find((c) => c.id === targetId && c.serviceOrderId === key.serviceOrderId);
          // Found in any state (the customer may already have decided it): the send went through.
          return matched ? 'resolved' : 'unresolved';
        } catch {
          return 'unresolved';
        }
      },
    );

    if (!deps.isCurrent(key)) return;
    const finalMarker = deps.journal.list(key.userId).find((m) => m.intentId === intentId);
    if (finalMarker?.status === 'resolved') {
      publish({
        phase: 'resolved',
        operation: 'extra-create',
        resolvedEntityId: createdId ?? finalMarker.resultEntityId ?? null,
        actionSuccess: 'Đã gửi đề xuất chi phí phát sinh thành công!',
        error: null,
      });
      deps.notify?.('Đề xuất chi phí', 'Đã gửi đề xuất chi phí phát sinh thành công.');
    } else if (finalMarker?.status === 'failed-known') {
      publish({
        phase: 'denied',
        operation: 'extra-create',
        error: extractApiErrorMessage(postError, 'Máy chủ không nhận đề xuất này. Kiểm tra lại nội dung rồi gửi lại.'),
        actionSuccess: null,
      });
    } else if (!finalMarker) {
      publish({ phase: 'denied', operation: 'extra-create', error: EXTRA_BLOCKED_BY_PENDING, actionSuccess: null });
    } else {
      publish({
        phase: 'unknown',
        operation: 'extra-create',
        error: 'Chưa xác nhận đề xuất chi phí phát sinh đã được tạo. Hãy tải lại để kiểm tra trước khi thử lại.',
        actionSuccess: null,
      });
    }
  }

  async function reviseProposal(
    key: OrderSessionKey,
    costId: string,
    payload: CreateAdditionalCostPayload,
  ): Promise<void> {
    if (!deps.isCurrent(key) || key.role !== 'technician') return;
    if (inFlight || state.phase === 'submitting' || state.phase === 'verifying') return;
    await locked(() => runRevise(key, costId, payload));
  }

  async function runRevise(key: OrderSessionKey, costId: string, payload: CreateAdditionalCostPayload): Promise<void> {
    if (!transport.reviseProposal) {
      publish({ phase: 'denied', operation: 'extra-revise', targetId: costId, error: 'Sửa đề xuất chưa được hỗ trợ trên môi trường hiện tại.', actionSuccess: null });
      return;
    }

    try {
      await refresh(key, ['extras']);
    } catch {
      publish({
        phase: 'denied',
        operation: 'extra-revise',
        targetId: costId,
        error: 'Không thể tải chi phí phát sinh để kiểm tra điều kiện sửa. Vui lòng thử lại.',
        actionSuccess: null,
      });
      return;
    }

    if (!deps.isCurrent(key)) return;
    if (unreadable(deps.readCoordinator, key)) {
      publish({ phase: 'denied', operation: 'extra-revise', targetId: costId, error: EXTRA_NETWORK_UNREAD, actionSuccess: null });
      return;
    }

    // Gate verification
    const order = currentOrder(deps.readCoordinator, key);
    if (!order || isHistoricalOrder(order) || order.technician?.id !== key.userId) {
      publish({ phase: 'denied', operation: 'extra-revise', targetId: costId, error: 'Chỉ kỹ thuật viên phụ trách mới có quyền sửa đề xuất.', actionSuccess: null });
      return;
    }
    if (String(order.status).toUpperCase() !== 'UNDER_REPAIR' || !!order.completionRequestedAt) {
      publish({ phase: 'denied', operation: 'extra-revise', targetId: costId, error: 'Sửa đề xuất chỉ hợp lệ khi đơn đang sửa chữa và chưa yêu cầu hoàn tất.', actionSuccess: null });
      return;
    }

    const extras = currentExtras(deps.readCoordinator, key);
    if (!extras) {
      publish({ phase: 'denied', operation: 'extra-revise', targetId: costId, error: 'Dữ liệu chi phí phát sinh chưa sẵn sàng.', actionSuccess: null });
      return;
    }
    const targetCost = extras.find((c) => c.id === costId && c.serviceOrderId === key.serviceOrderId);
    if (!targetCost) {
      publish({ phase: 'denied', operation: 'extra-revise', targetId: costId, error: 'Không tìm thấy đề xuất cần sửa.', actionSuccess: null });
      return;
    }
    if (isCostUnderReview(targetCost)) {
      publish({ phase: 'denied', operation: 'extra-revise', targetId: costId, error: 'FixHome đang xem xét khoản này nên chưa thể sửa.', actionSuccess: null });
      return;
    }
    if (String(targetCost.status).toUpperCase() !== 'PENDING_APPROVAL' && !isCostClosedByReview(targetCost)) {
      publish({ phase: 'denied', operation: 'extra-revise', targetId: costId, error: 'Chỉ đề xuất đang chờ duyệt mới có thể sửa.', actionSuccess: null });
      return;
    }
    if (extras.some((c) => c.supersedesId === costId)) {
      publish({ phase: 'denied', operation: 'extra-revise', targetId: costId, error: 'Đề xuất này đã có bản mới thay thế.', actionSuccess: null });
      return;
    }
    if (!canReviseCost(targetCost, extras)) {
      publish({ phase: 'denied', operation: 'extra-revise', targetId: costId, error: 'Đề xuất đã hết hạn, không thể sửa.', actionSuccess: null });
      return;
    }

    const intentId = `extra-revise-${Date.now()}`;
    let createdId: string | null = null;
    let postError: unknown = null;
    let sent = false;
    publish({ phase: 'submitting', operation: 'extra-revise', targetId: costId, revisingId: costId, error: null, actionSuccess: null });

    await adapter.dispatch(
      key,
      {
        intentId,
        entityId: costId,
        operation: 'extra-revise',
      },
      async () => {
        // Deferred gate check
        const liveOrder = currentOrder(deps.readCoordinator, key);
        if (
          !deps.isCurrent(key) ||
          !liveOrder ||
          String(liveOrder.status).toUpperCase() !== 'UNDER_REPAIR' ||
          !!liveOrder.completionRequestedAt ||
          liveOrder.technician?.id !== key.userId
        ) {
          throw new Error('Order status or technician changed before extra-revise dispatch.');
        }

        const liveExtras = currentExtras(deps.readCoordinator, key);
        const liveCost = liveExtras?.find((c) => c.id === costId && c.serviceOrderId === key.serviceOrderId);
        if (
          !liveCost ||
          !canReviseCost(liveCost, liveExtras ?? [])
        ) {
          throw new Error('Target proposal invalid, expired, or not pending approval before extra-revise dispatch.');
        }

        let res: unknown;
        sent = true;
        try { res = await transport.reviseProposal!(costId, payload); } catch (error) { postError = error; throw error; }
        const captured = createdProposalIdOf(res);
        if (captured) {
          createdId = captured;
          await deps.journal.recordEntity(key.userId, intentId, createdId);
        }
      },
      async (): Promise<CommandReadbackVerdict> => {
        const marker = deps.journal.list(key.userId).find((m) => m.intentId === intentId);
        const targetId = createdId ?? marker?.resultEntityId;
        if (!targetId) return !sent || isClientRefusal(postError) ? 'failed-known' : 'unresolved';
        try {
          const list = await transport.getAdditionalCosts(key.serviceOrderId);
          const matched = list.find((c) => c.id === targetId && c.serviceOrderId === key.serviceOrderId);
          return matched && (matched.supersedesId === costId || matched.id === costId) ? 'resolved' : 'unresolved';
        } catch {
          return 'unresolved';
        }
      },
    );

    if (!deps.isCurrent(key)) return;
    const finalMarker = deps.journal.list(key.userId).find((m) => m.intentId === intentId);
    if (finalMarker?.status === 'resolved') {
      publish({
        phase: 'resolved',
        operation: 'extra-revise',
        resolvedEntityId: createdId ?? finalMarker.resultEntityId ?? null,
        actionSuccess: 'Đã cập nhật bản sửa đề xuất thành công!',
        error: null,
      });
      deps.notify?.('Sửa đề xuất chi phí', 'Đã cập nhật bản sửa đề xuất thành công.');
    } else if (finalMarker?.status === 'failed-known') {
      publish({ phase: 'denied', operation: 'extra-revise', error: extractApiErrorMessage(postError, 'Máy chủ không nhận bản sửa này. Kiểm tra lại rồi gửi lại.'), actionSuccess: null });
    } else if (!finalMarker) {
      publish({ phase: 'denied', operation: 'extra-revise', error: EXTRA_BLOCKED_BY_PENDING, actionSuccess: null });
    } else {
      publish({
        phase: 'unknown',
        operation: 'extra-revise',
        error: 'Chưa xác nhận bản sửa đề xuất đã được tạo. Hãy tải lại để kiểm tra trước khi thử lại.',
        actionSuccess: null,
      });
    }
  }

  async function verify(key: OrderSessionKey, intentId: string): Promise<void> {
    if (!deps.isCurrent(key)) return;
    const allowedOps: OrderCommandOperation[] = ['extra-create', 'extra-revise'];
    const marker = deps.journal.list(key.userId).find(
      (m) =>
        m.intentId === intentId &&
        m.userId === key.userId &&
        m.role === key.role &&
        m.serviceOrderId === key.serviceOrderId &&
        allowedOps.includes(m.operation),
    );
    if (!marker) return;

    publish({ phase: 'verifying', operation: marker.operation as any, targetId: marker.entityId, error: null });

    await adapter.verify(key, intentId, async () => {
      try {
        const targetId = marker.resultEntityId;
        if (!targetId) {
          // No id was kept: any proposal of this technician made since the send proves it went through; none proves it did not.
          const made = (await transport.getAdditionalCosts(key.serviceOrderId)).some((c) => c.serviceOrderId === key.serviceOrderId && c.technicianId === key.userId && Date.parse(String(c.createdAt)) >= marker.dispatchedAt - 2000);
          return made ? 'resolved' : 'failed-known';
        }
        const list = await transport.getAdditionalCosts(key.serviceOrderId);
        const matched = list.find((c) => c.id === targetId && c.serviceOrderId === key.serviceOrderId);
        return matched ? 'resolved' : 'unresolved';
      } catch {
        return 'unresolved';
      }
    });

    if (!deps.isCurrent(key)) return;
    const finalMarker = deps.journal.list(key.userId).find((m) => m.intentId === intentId);
    if (finalMarker?.status === 'resolved') {
      publish({ phase: 'resolved', operation: marker.operation as any, error: null, actionSuccess: 'Đã xác nhận thành công.' });
    } else if (finalMarker?.status === 'failed-known') {
      publish({ phase: 'denied', operation: marker.operation as any, error: 'Lần gửi trước chưa được tạo trên máy chủ. Bạn có thể gửi lại.', actionSuccess: null });
    } else {
      publish({ phase: 'unknown', operation: marker.operation as any, error: 'Chưa thể xác nhận. Vui lòng thử lại sau.' });
    }
  }

  return {
    getState: () => state,
    subscribe: (fn: (s: TechnicianExtraCostState) => void) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    createProposal,
    reviseProposal,
    verify,
    reset,
  };
}
