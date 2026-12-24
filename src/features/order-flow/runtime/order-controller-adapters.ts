import { ordersApi } from '../../../api/orders.api';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import type { OrderSessionKey } from '../domain/order-session.types';
import type { OrderCommandIntent, OrderCommandJournal } from './order-command-journal';
import type { OrderReadDependencies } from './order-read-coordinator';

/** GET-only dependency bridge. Existing controllers keep their explicit DTOs and preliminary guards. */
export const orderReadDependencies: OrderReadDependencies = {
  readOrder: key => key.role === 'technician' ? ordersApi.getTechnicianOrder(key.serviceOrderId) : ordersApi.getOrder(key.serviceOrderId),
  readResource: (key, kind) => {
    const id = key.serviceOrderId;
    switch (kind) {
      case 'evidence': return ordersApi.getEvidence(id);
      case 'quotations': return ordersApi.getQuotations(id);
      case 'extras': return ordersApi.getAdditionalCosts(id);
      case 'parts': return ordersApi.getPartDeclarations(id);
      case 'invoice': return ordersApi.getInvoice(id);
      case 'cash': return ordersApi.getCashSettlement(id);
      case 'history': return ordersApi.getStatusHistory(id);
    }
  },
};
export type CommandReadbackVerdict = 'resolved' | 'failed-known' | 'unresolved';
/** Small safety adapter, not a workflow engine: callers supply an existing command and exact readback proof. */
export function createOrderCommandAdapter(journal: OrderCommandJournal, deps: {
  isCurrent: (key: OrderSessionKey) => boolean;
  refresh: (key: OrderSessionKey) => Promise<void>;
}) {
  return {
    async dispatch(key: OrderSessionKey, intent: OrderCommandIntent, command: () => Promise<unknown>, readback: () => CommandReadbackVerdict | Promise<CommandReadbackVerdict>, options: { knownRejection?: boolean } = {}): Promise<string | null> {
      let rejected: string | null = null;
      if (!deps.isCurrent(key) || !await journal.begin(key, intent)) return null;
      // Storage can take time. If session changed before dispatch, no command was sent.
      if (!deps.isCurrent(key)) { await journal.mark(key.userId, intent.intentId, 'failed-known'); return null; }
      try {
        try { await command(); } catch (e) {
          // POST errors alone do not prove no effect (cash409, auth401), so only a caller whose command is a plain guarded state change opts in:
          // a 4xx there means the server refused it and nothing happened.
          const status = Number((e as { response?: { status?: number } })?.response?.status);
          if (options.knownRejection && [400, 403, 404, 409, 422].includes(status)) rejected = extractApiErrorMessage(e, 'Yêu cầu vừa thay đổi. Hãy tải lại rồi thử lại.');
        }
        if (rejected) {
          await journal.mark(key.userId, intent.intentId, 'failed-known');
          if (deps.isCurrent(key)) await deps.refresh(key).catch(() => undefined);
          return rejected;
        }
        await journal.mark(key.userId, intent.intentId, 'verifying');
        if (!deps.isCurrent(key)) { await journal.mark(key.userId, intent.intentId, 'unknown'); return null; }
        await deps.refresh(key);
        if (!deps.isCurrent(key)) { await journal.mark(key.userId, intent.intentId, 'unknown'); return null; }
        const verdict = await readback();
        if (!deps.isCurrent(key)) { await journal.mark(key.userId, intent.intentId, 'unknown'); return null; }
        await journal.mark(key.userId, intent.intentId, verdict === 'unresolved' ? 'unknown' : verdict);
      } catch {
        // A successful POST followed by a failed GET is still an unresolved intent.
        await journal.mark(key.userId, intent.intentId, 'unknown');
      }
      return null;
    },
    async verify(key: OrderSessionKey, intentId: string, readback: () => CommandReadbackVerdict | Promise<CommandReadbackVerdict>): Promise<void> {
      if (!deps.isCurrent(key)) return;
      await deps.refresh(key);
      if (!deps.isCurrent(key)) return;
      const verdict = await readback();
      if (!deps.isCurrent(key)) return;
      if (verdict !== 'unresolved') await journal.mark(key.userId, intentId, verdict);
    },
  };
}
