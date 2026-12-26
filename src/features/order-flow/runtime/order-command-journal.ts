import type { OrderRole, OrderSessionKey } from '../domain/order-session.types';

export type OrderCommandOperation = 'en-route' | 'check-in' | 'face-upload' | 'before-upload' | 'after-upload' | 'repair-recovery' | 'evidence-delete'
  | 'quote-create' | 'quote-decision' | 'extra-create' | 'extra-revise' | 'extra-decision'
  | 'parts-create' | 'parts-receive' | 'parts-usage' | 'parts-cancel' | 'request-completion'
  | 'wallet-pay' | 'vnpay-url' | 'no-charge' | 'cash-declare' | 'cash-confirm' | 'support-create' | 'review-create' | 'warranty-create'
  | 'order-cancel' | 'warranty-respond-agree' | 'warranty-respond-dispute';
export type OrderCommandStatus = 'submitting' | 'verifying' | 'unknown' | 'resolved' | 'failed-known';
export interface OrderCommandIntent {
  intentId: string;
  entityId: string;
  operation: OrderCommandOperation;
  stableKey?: string;
  resultEntityId?: string;
}
export interface OrderCommandMarker extends OrderCommandIntent {
  userId: string;
  role: OrderRole;
  serviceOrderId: string;
  dispatchedAt: number;
  status: OrderCommandStatus;
}
export interface OrderJournalStorage {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
}
const STORE_KEY = 'fixhome.order-command-intents.v1';
const operations: OrderCommandOperation[] = ['en-route', 'check-in', 'face-upload', 'before-upload', 'after-upload', 'repair-recovery', 'evidence-delete', 'quote-create', 'quote-decision', 'extra-create', 'extra-revise', 'extra-decision', 'parts-create', 'parts-receive', 'parts-usage', 'parts-cancel', 'request-completion', 'wallet-pay', 'vnpay-url', 'no-charge', 'cash-declare', 'cash-confirm', 'support-create', 'review-create', 'warranty-create', 'order-cancel', 'warranty-respond-agree', 'warranty-respond-dispute'];
const statuses: OrderCommandStatus[] = ['submitting', 'verifying', 'unknown', 'resolved', 'failed-known'];
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const stableKeyValid = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{7,127}$/.test(value);
const unresolved = (m: OrderCommandMarker) => m.status !== 'resolved' && m.status !== 'failed-known';
function sanitize(value: unknown): OrderCommandMarker {
  if (!value || typeof value !== 'object') throw new Error('Invalid command journal');
  const r = value as OrderCommandMarker;
  if (![r.userId, r.intentId, r.entityId, r.serviceOrderId].every(identifier)
    || !['customer', 'technician'].includes(r.role) || !operations.includes(r.operation)
    || !statuses.includes(r.status) || !Number.isFinite(r.dispatchedAt) || r.dispatchedAt < 0
    || (r.stableKey !== undefined && !stableKeyValid(r.stableKey))
    || (r.resultEntityId !== undefined && !identifier(r.resultEntityId))) throw new Error('Invalid command journal');
  return { userId: r.userId, role: r.role, serviceOrderId: r.serviceOrderId, intentId: r.intentId,
    entityId: r.entityId, operation: r.operation, dispatchedAt: r.dispatchedAt, status: r.status,
    ...(r.stableKey === undefined ? {} : { stableKey: r.stableKey }),
    ...(r.resultEntityId === undefined ? {} : { resultEntityId: r.resultEntityId }) };
}
/** Valid markers of a stored journal; unreadable data or rows are dropped instead of locking every order for good. */
function parseStored(raw: string | null): { markers: OrderCommandMarker[]; dropped: boolean } {
  if (raw === null) return { markers: [], dropped: false };
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return { markers: [], dropped: true }; }
  if (!Array.isArray(parsed)) return { markers: [], dropped: true };
  const markers: OrderCommandMarker[] = [];
  for (const value of parsed) { try { markers.push(sanitize(value)); } catch { /* dropped below */ } }
  return { markers, dropped: markers.length !== parsed.length };
}
export interface OrderJournalOptions {
  /**
   * A marker older than this no longer locks anything and is dropped (PO 27/12: no lock lives forever).
   * A command still being sent in this run ('submitting'/'verifying') is never expired underneath it.
   */
  ttlMs?: number;
  now?: () => number;
}
/** No offline write queue: a marker is a durable lock, never a stored command body. */
export function createOrderCommandJournal(storage: OrderJournalStorage, options: OrderJournalOptions = {}) {
  let markers: OrderCommandMarker[] = [];
  let loaded = false;
  let damaged = false;
  let restoring: Promise<void> | null = null;
  let writes: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  const clock = options.now ?? Date.now;
  const emit = () => listeners.forEach(listener => listener());
  const requireReady = () => { if (!loaded || damaged) throw new Error('Command journal unavailable'); };
  const expired = (m: OrderCommandMarker) => options.ttlMs !== undefined && m.status !== 'submitting' && m.status !== 'verifying'
    && clock() - m.dispatchedAt >= options.ttlMs;
  function live(): OrderCommandMarker[] {
    const kept = markers.filter(m => !expired(m));
    if (kept.length !== markers.length) markers = kept;
    return markers;
  }
  function persist(strict = true) {
    const data = JSON.stringify(live());
    // A failed write must not poison every later write (the old chain stayed rejected for the whole run).
    const op = writes.then(() => storage.setItem(STORE_KEY, data));
    writes = op.catch(() => undefined);
    return op.catch(error => { if (strict) { damaged = true; emit(); } throw error; });
  }
  return {
    restore(): Promise<void> {
      if (loaded && !damaged) return Promise.resolve();
      if (restoring) return restoring;
      restoring = (async () => {
        try {
          await writes;
          const stored = parseStored(await storage.getItem(STORE_KEY));
          markers = stored.markers.map(marker => unresolved(marker) ? { ...marker, status: 'unknown' as const } : marker);
          loaded = true; damaged = false;
          const before = markers.length;
          if (stored.dropped || live().length !== before) await persist(false).catch(() => undefined);
          emit();
        } catch (error) { damaged = true; throw error; } finally { restoring = null; }
      })();
      return restoring;
    },
    async begin(key: OrderSessionKey, intent: OrderCommandIntent, now = clock()): Promise<boolean> {
      requireReady();
      if (live().some(m => m.userId === key.userId && unresolved(m)
        && (m.entityId === intent.entityId || m.serviceOrderId === key.serviceOrderId))) return false;
      const marker = sanitize({ ...intent, userId: key.userId, role: key.role, serviceOrderId: key.serviceOrderId, dispatchedAt: now, status: 'submitting' });
      // Reserve synchronously before storage await so two taps cannot pass.
      markers = [...markers.filter(m => !(m.userId === key.userId && m.intentId === intent.intentId)), marker];
      emit(); await persist(); return true;
    },
    async mark(userId: string, intentId: string, status: OrderCommandStatus): Promise<void> {
      requireReady();
      markers = markers.map(m => m.userId === userId && m.intentId === intentId ? { ...m, status } : m);
      emit();
      // Releasing a lock (resolved/failed-known) must not fail on a storage hiccup; memory is already released.
      if (status === 'resolved' || status === 'failed-known') await persist(false).catch(() => undefined);
      else await persist();
    },
    async recordEntity(userId: string, intentId: string, entityId: string): Promise<void> {
      requireReady();
      const marker = markers.find(m => m.userId === userId && m.intentId === intentId);
      if (!marker || !identifier(entityId) || (marker.resultEntityId !== undefined && marker.resultEntityId !== entityId)) throw new Error('Conflicting command entity');
      markers = markers.map(m => m === marker ? sanitize({ ...m, resultEntityId: entityId }) : m);
      emit(); await persist();
    },
    hasUnresolved(key: OrderSessionKey, entityId?: string): boolean {
      // An unread journal never grants a write (it is read again on the next restore). Auth token renewal cannot remove markers.
      if (!loaded || damaged) return true;
      return live().some(m => m.userId === key.userId && unresolved(m)
        && (m.serviceOrderId === key.serviceOrderId || (entityId !== undefined && m.entityId === entityId)));
    },
    list(userId: string): OrderCommandMarker[] { requireReady(); return live().filter(m => m.userId === userId).map(m => ({ ...m })); },
    /** Sign-out or another account: every lock of the previous session goes (PO 27/12). */
    async clear(): Promise<void> {
      if (restoring) await restoring.catch(() => undefined);
      markers = []; loaded = true; damaged = false; emit();
      await persist(false).catch(() => undefined);
    },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
export type OrderCommandJournal = ReturnType<typeof createOrderCommandJournal>;
