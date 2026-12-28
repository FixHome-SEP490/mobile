import type { OrderJournalStorage } from './order-command-journal';

export type EntryAttempt = {
  ownerUserId: string; intentId: string; createdAt: number; confirmedId?: string; resolved?: boolean;
} & ({ kind: 'booking-create'; baselineIds: string[] | null }
  | { kind: 'invitation'; invitationId: string; bookingId: string; action: 'ACCEPT' | 'DECLINE' }
  | { kind: 'support-create'; role: 'customer' | 'technician'; contextKind: 'booking' | 'order'; contextId: string }
  | { kind: 'booking-cancel'; bookingId: string }
  | { kind: 'warranty-command'; claimId: string; expectedVisitId?: string; operation: 'accept' | 'check-in' | 'propose' | 'complete' });
export interface JournalOptions {
  /** A marker older than this no longer locks anything and is dropped (PO 27/12: no lock lives forever). */
  ttlMs?: number;
  now?: () => number;
}
const STORE_KEY = 'fixhome.entry-command-intents.v1';
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v);
function sanitize(value: unknown): EntryAttempt {
  if (!value || typeof value !== 'object') throw Error('Invalid entry intent');
  const r = value as EntryAttempt;
  if (!id(r.ownerUserId) || !id(r.intentId) || !Number.isFinite(r.createdAt) || r.createdAt < 0
    || (r.confirmedId !== undefined && !id(r.confirmedId)) || (r.resolved !== undefined && typeof r.resolved !== 'boolean')) throw Error('Invalid entry intent');
  const common = { ownerUserId: r.ownerUserId, intentId: r.intentId, createdAt: r.createdAt,
    ...(r.confirmedId ? { confirmedId: r.confirmedId } : {}), ...(r.resolved ? { resolved: true } : {}) };
  if (r.kind === 'booking-create' && (r.baselineIds === null || (Array.isArray(r.baselineIds) && r.baselineIds.every(id))))
    return { ...common, kind: r.kind, baselineIds: r.baselineIds && [...r.baselineIds] };
  if (r.kind === 'invitation' && id(r.invitationId) && id(r.bookingId) && ['ACCEPT', 'DECLINE'].includes(r.action))
    return { ...common, kind: r.kind, invitationId: r.invitationId, bookingId: r.bookingId, action: r.action };
  if (r.kind === 'support-create' && id(r.contextId) && ['booking', 'order'].includes(r.contextKind) && ['customer', 'technician'].includes(r.role))
    return { ...common, kind: r.kind, contextKind: r.contextKind, contextId: r.contextId, role: r.role };
  if (r.kind === 'booking-cancel' && id(r.bookingId)) return { ...common, kind: r.kind, bookingId: r.bookingId };
  if (r.kind === 'warranty-command' && id(r.claimId) && ['accept', 'decline', 'check-in', 'propose', 'complete'].includes(r.operation)
    && (r.expectedVisitId === undefined || id(r.expectedVisitId))) return { ...common, kind: r.kind, claimId: r.claimId, operation: r.operation,
      ...(r.expectedVisitId === undefined ? {} : { expectedVisitId: r.expectedVisitId }) };
  throw Error('Invalid entry intent');
}
/** Valid rows of a stored journal; unreadable data or rows are dropped instead of locking the app for good. */
function parseStored(raw: string | null): { rows: EntryAttempt[]; dropped: boolean } {
  if (raw === null) return { rows: [], dropped: false };
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return { rows: [], dropped: true }; }
  if (!Array.isArray(parsed)) return { rows: [], dropped: true };
  const rows: EntryAttempt[] = [];
  const seen = new Set<string>();
  for (const value of parsed) {
    try {
      const row = sanitize(value);
      const key = `${row.ownerUserId}:${row.intentId}`;
      if (!seen.has(key)) { seen.add(key); rows.push(row); }
    } catch { /* dropped below */ }
  }
  return { rows, dropped: rows.length !== parsed.length };
}
function scope(row: EntryAttempt): string {
  switch (row.kind) {
    case 'booking-create': return row.kind;
    case 'invitation': return `${row.kind}:${row.invitationId}`;
    case 'support-create': return `${row.kind}:${row.role}:${row.contextKind}:${row.contextId}`;
    case 'booking-cancel': return `${row.kind}:${row.bookingId}`;
    case 'warranty-command': return `${row.kind}:${row.claimId}`;
  }
}
/** Locks only; never an offline queue or stored Booking/camera snapshot. */
export function createEntryAttemptJournal(storage: OrderJournalStorage, options: JournalOptions = {}) {
  let rows: EntryAttempt[] = [], loaded = false, damaged = false;
  let restoring: Promise<void> | undefined;
  let writes: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  const now = options.now ?? Date.now;
  const emit = () => listeners.forEach(fn => fn());
  const ready = () => { if (!loaded || damaged) throw Error('Entry journal unavailable'); };
  const expired = (r: EntryAttempt) => options.ttlMs !== undefined && now() - r.createdAt >= options.ttlMs;
  const live = () => { const kept = rows.filter(r => !expired(r)); if (kept.length !== rows.length) rows = kept; return rows; };
  const persist = (strict = true) => {
    const raw = JSON.stringify(live());
    // One failed write marks the journal damaged until it is read again; it must not poison every later write.
    const op = writes.then(() => storage.setItem(STORE_KEY, raw));
    writes = op.catch(() => undefined);
    return op.catch(error => { if (strict) { damaged = true; emit(); } throw error; });
  };
  return {
    restore(): Promise<void> {
      if (loaded && !damaged) return Promise.resolve();
      return restoring ??= (async () => {
        try {
          await writes;
          const { rows: stored, dropped } = parseStored(await storage.getItem(STORE_KEY));
          rows = stored; loaded = true; damaged = false;
          const before = rows.length;
          if (dropped || live().length !== before) await persist(false).catch(() => undefined);
          emit();
        } catch (error) { damaged = true; throw error; } finally { restoring = undefined; }
      })();
    },
    blocked(owner: string, kind: EntryAttempt['kind'], entityId?: string, role?: 'customer' | 'technician'): boolean {
      return !loaded || damaged || live().some(r => r.ownerUserId === owner && r.kind === kind && !r.resolved
        && (entityId === undefined || (r.kind === 'invitation' ? r.invitationId === entityId : r.kind === 'support-create' ? r.contextId === entityId && (role === undefined || r.role === role) : r.kind === 'booking-cancel' ? r.bookingId === entityId : r.kind === 'warranty-command' ? r.claimId === entityId : true)));
    },
    list(owner: string): EntryAttempt[] { ready(); return live().filter(r => r.ownerUserId === owner).map(sanitize); },
    async begin(input: EntryAttempt): Promise<boolean> {
      ready(); const row = sanitize(input);
      if (live().some(r => r.ownerUserId === row.ownerUserId && (r.intentId === row.intentId
        || (!r.resolved && scope(r) === scope(row))))) return false;
      rows = [...rows, row]; emit(); await persist(); return true;
    },
    async recordId(owner: string, intentId: string, confirmedId: string) {
      ready(); const row = rows.find(r => r.ownerUserId === owner && r.intentId === intentId);
      if (!row || !id(confirmedId) || (row.confirmedId && row.confirmedId !== confirmedId)) throw Error('Conflicting entry ID');
      rows = rows.map(r => r === row ? { ...r, confirmedId } : r); emit(); await persist();
    },
    async resolve(owner: string, intentId: string) {
      ready(); if (!rows.some(r => r.ownerUserId === owner && r.intentId === intentId)) throw Error('Missing entry intent');
      rows = rows.map(r => r.ownerUserId === owner && r.intentId === intentId ? { ...r, resolved: true } : r); emit();
      // Releasing a lock must not fail on a storage hiccup: memory is released now, storage follows the next write.
      await persist(false).catch(() => undefined);
    },
    /** Sign-out or another account: every lock of the previous session goes (PO 27/12). */
    async clear(): Promise<void> {
      if (restoring) await restoring.catch(() => undefined);
      rows = []; emit();
      loaded = true; damaged = false;
      await persist(false).catch(() => undefined);
    },
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}
export type EntryAttemptJournal = ReturnType<typeof createEntryAttemptJournal>;
