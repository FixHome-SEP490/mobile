import { normalizeMySupportCase, type CreateSupportCasePayload, type MySupportCase, type SupportCasePage, type MySupportCaseQuery } from '../../../api/support-cases.api';
import type { EntryAttempt, EntryAttemptJournal } from '../runtime/entry-attempt-journal';
import type { OrderRole, Resource } from '../domain/order-session.types';
import { FINANCIAL_UNKNOWN, type M6Phase } from '../customer/payment-facts';
import { allowedSupportTypes, deniedRead, record, supportPayload, uuid4, validTimestamp } from './aftercare-contracts';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { isServerRefusal } from '../../../screens/customer/customer-request-outcome';
/** The server may still be writing just after a timeout; an empty read-back proves nothing before this. */
export const SUPPORT_CREATE_SETTLE_MS = 45 * 1000;
/** An unanswered create older than this, still not found, is treated as never sent (also after a restart). */
export const SUPPORT_CREATE_MARKER_TTL_MS = 30 * 60 * 1000;
export const SUPPORT_NOT_SENT_MESSAGE = 'Yêu cầu hỗ trợ chưa được gửi tới hệ thống. Bạn có thể gửi lại.';
/** The case list could not be read to check the conditions (network): nothing was refused, try again. */
export const SUPPORT_READ_FAILED = 'Chưa tải được dữ liệu để kiểm tra. Kiểm tra kết nối rồi thử lại.';
export const SUPPORT_REFUSED_FALLBACK = 'Chưa gửi được yêu cầu hỗ trợ. Kiểm tra lại nội dung rồi thử lại.';
export interface AftercareOwner { userId: string; role: OrderRole; sessionGeneration: number }
export interface SupportContext { kind: 'order' | 'booking'; id: string; phase: string; completedAt?: string | null; arrivalVerified?: boolean; authorizedRefs: readonly string[]; linkedOrderId?: string }
export type SupportDraft = Pick<CreateSupportCasePayload, 'caseType' | 'reason' | 'description' | 'evidenceRefs' | 'isUrgent'>;
export interface SupportDependencies {
  journal: EntryAttemptJournal; getOwner: () => AftercareOwner | null; isActive: () => boolean;
  getContext: () => SupportContext | null; refreshContext: () => Promise<SupportContext | null>; newIntentId: () => string; now?: () => number; onAccessDenied: () => void;
  isContextRevoked?: () => boolean;
  transport: { listMine: (query: MySupportCaseQuery) => Promise<SupportCasePage>; getMine: (id: string) => Promise<unknown>; create: (dto: CreateSupportCasePayload) => Promise<unknown> };
}
export interface SupportConfirmation { owner: AftercareOwner; context: SupportContext; signature: string; dto: CreateSupportCasePayload }
export interface SupportState { phase: M6Phase; confirmation: SupportConfirmation | null; list: Resource<MySupportCase[]>; detail: Resource<MySupportCase>; message: string | null; knownActorOpenCount: number | null; openCountSemantics: 'known-actor-created-lower-bound';
  /** V4b M3: the server's total for this order or booking, the last page read and the state of "Tải thêm". */
  listTotal: number | null; listPage: number; listMore: 'idle' | 'loading' | 'error' }
type SupportMarker = Extract<EntryAttempt, { kind: 'support-create' }>;
/** The official "no longer allowed" answer (403/404): screens drop what they kept of the case and its chat entry. */
export const SUPPORT_ACCESS_DENIED_MESSAGE = 'Bạn không còn quyền xem nội dung hỗ trợ này.';
export function createSupportController(deps: SupportDependencies) {
  let busy = false, epoch = 0, seq = 0, presentation: { owner: AftercareOwner; context: SupportContext } | null = null;
  /** Case ids shown before each send, in memory only: the read-back compares against them. */
  const baselines = new Map<string, string[]>();
  const clock = () => (deps.now ?? Date.now)();
  const empty = (): SupportState => ({ phase: 'idle', confirmation: null, list: { status: 'unloaded', requestSeq: seq }, detail: { status: 'unloaded', requestSeq: seq }, message: null, knownActorOpenCount: null, openCountSemantics: 'known-actor-created-lower-bound', listTotal: null, listPage: 0, listMore: 'idle' });
  let state = empty(); const listeners = new Set<() => void>();
  const publish = (p: Partial<SupportState>) => { state = { ...state, ...p }; listeners.forEach(f => f()); };
  const sameOwner = (o: AftercareOwner) => { const current = deps.getOwner(); return deps.isActive() && !!current && current.userId === o.userId && current.role === o.role && current.sessionGeneration === o.sessionGeneration; };
  const same = (o: AftercareOwner, c: SupportContext) => { const current = deps.getContext(); return sameOwner(o) && current?.kind === c.kind && current.id === c.id; };
  const DENIED_MESSAGE = SUPPORT_ACCESS_DENIED_MESSAGE;
  // Only a refused read (or a context the server revoked while something was on screen) says access is lost. Leaving the
  // screen, the app going to the background or an order not read yet just clears what was shown, quietly: a case opened
  // from a notification mounts before its order is read, and a loud purge then left "không còn quyền" for good (28/12).
  function purge(notify = true) { epoch++; seq++; presentation = null; state = empty(); publish(notify ? { phase: 'denied', message: DENIED_MESSAGE } : {}); }
  const pending = (o: AftercareOwner, c: SupportContext) => deps.journal.list(o.userId).filter((m): m is SupportMarker => m.kind === 'support-create' && m.role === o.role && m.contextKind === c.kind && m.contextId === c.id && !m.resolved);
  const matchesCase = (r: MySupportCase, c: SupportContext) => c.kind === 'order' ? r.serviceOrderId === c.id : r.bookingId === c.id;
  function mine(value: unknown, c: SupportContext, exactId?: string): MySupportCase {
    const raw = record(value), r = normalizeMySupportCase(raw);
    if (!uuid4(r.id) || (exactId && r.id !== exactId) || !matchesCase(r, c) || typeof raw.isUrgent !== 'boolean'
      || (r.bookingId !== null && !uuid4(r.bookingId)) || (r.serviceOrderId !== null && !uuid4(r.serviceOrderId))
      || !validTimestamp(r.createdAt) || !validTimestamp(r.updatedAt)
      || (r.respondBy !== null && !validTimestamp(r.respondBy)) || (r.resolvedAt !== null && !validTimestamp(r.resolvedAt))) throw Error('Nội dung hỗ trợ chưa xác định.');
    return r;
  }
  const contextSignature = (c: SupportContext) => JSON.stringify({ kind: c.kind, id: c.id, phase: c.phase, completedAt: c.completedAt, arrivalVerified: c.arrivalVerified, linkedOrderId: c.linkedOrderId });
  const refs = (c: SupportContext) => [...c.authorizedRefs, ...(state.list.status === 'ready' ? state.list.data.flatMap(r => r.evidenceRefs ?? []) : [])];
  function eligible(o: AftercareOwner, c: SupportContext, type: SupportDraft['caseType']) {
    if (!same(o, c) || !uuid4(c.id) || c.linkedOrderId || !allowedSupportTypes(o.role, c.phase).includes(type) || (type === 'technician_replacement' && c.arrivalVerified !== true)) return false;
    if (c.phase === 'COMPLETED' && c.completedAt) {
      if (!validTimestamp(c.completedAt) || (deps.now ?? Date.now)() - Date.parse(c.completedAt) > 7 * 86400000) return false;
    }
    return state.list.status === 'ready' && (state.knownActorOpenCount ?? 0) < 3;
  }
  function matches(t: SupportConfirmation) { const c = deps.getContext(); return !!c && eligible(t.owner, c, t.dto.caseType) && contextSignature(c) === t.signature && !t.dto.evidenceRefs?.some(r => !refs(c).includes(r)); }
  async function readList(o: AftercareOwner, c: SupportContext, page = 1) {
    // Page 1 replaces the list; a later page ("Tải thêm") is merged by id into the rows already shown.
    const more = page > 1 && state.list.status === 'ready';
    const generation = epoch, requestSeq = ++seq;
    if (more) publish({ listMore: 'loading' }); else publish({ list: { status: 'loading', requestSeq }, listMore: 'idle' });
    try {
      const result = await deps.transport.listMine({ page, limit: 100, ...(c.kind === 'order' ? { serviceOrderId: c.id } : {}) });
      if (!same(o, c) || generation !== epoch) return;
      if (!Array.isArray(result.data) || !Number.isSafeInteger(result.total) || result.total < 0 || result.page !== page || result.limit !== 100) throw Error('Danh sách hỗ trợ chưa xác định.');
      const fetched = result.data.filter(r => matchesCase(r, c)).map(r => mine(r, c));
      const shown = more && state.list.status === 'ready' ? state.list.data : [];
      const byId = new Map(shown.map(r => [r.id, r] as const));
      fetched.forEach(r => byId.set(r.id, r));
      const rows = more ? [...byId.values()] : fetched;
      const createdIds = new Set(deps.journal.list(o.userId).filter((m): m is SupportMarker => m.kind === 'support-create' && m.role === o.role && m.contextKind === c.kind && m.contextId === c.id && !!m.confirmedId).map(m => m.confirmedId));
      presentation = { owner: { ...o }, context: { ...c } };
      // Leaving the screen purges the presentation too; once the list reads fine again that notice is stale.
      const stale = state.message === DENIED_MESSAGE;
      publish({ ...(stale ? { message: null, ...(state.phase === 'denied' ? { phase: 'idle' as const } : {}) } : {}), list: { status: 'ready', data: rows, fetchedAt: Date.now(), requestSeq: more && state.list.status === 'ready' ? state.list.requestSeq : requestSeq }, knownActorOpenCount: rows.filter(r => createdIds.has(r.id) && ['open', 'in_review'].includes(r.status)).length,
        listTotal: result.total, listPage: page, listMore: 'idle' });
    } catch (e) {
      if (!sameOwner(o) || generation !== epoch) return;
      if (deniedRead(e)) { deps.onAccessDenied(); purge(); }
      // A failed extra page keeps the rows already shown; only "Tải thêm" reports the error.
      else if (more) publish({ listMore: 'error' });
      else publish({ list: { status: 'error', requestSeq, error: 'unavailable' }, knownActorOpenCount: null, listTotal: null, listPage: 0 });
    }
  }

  async function readDetail(o: AftercareOwner, c: SupportContext, id: string) {
    const generation = epoch, requestSeq = ++seq; publish({ detail: { status: 'loading', requestSeq } });
    try {
      const data = mine(await deps.transport.getMine(id), c, id); if (!same(o, c) || generation !== epoch) return;
      presentation = { owner: { ...o }, context: { ...c } }; publish({ detail: { status: 'ready', data, requestSeq, fetchedAt: Date.now() } });
    } catch (e) {
      if (!sameOwner(o) || generation !== epoch) return;
      if (deniedRead(e)) { deps.onAccessDenied(); purge(); } else publish({ detail: { status: 'error', requestSeq, error: 'unavailable' } });
    }
  }
  /**
   * Read-back for a send that got no case id: the context's cases against the ids shown before the send.
   * Exactly one new case is adopted; none after the settle delay (or none by the time limit when the
   * baseline was lost to a restart) proves nothing landed and releases the marker. Returns true when released unsent.
   */
  async function settleWithoutId(o: AftercareOwner, c: SupportContext, m: SupportMarker): Promise<boolean> {
    const baseline = baselines.get(m.intentId);
    const age = clock() - m.createdAt;
    if (!baseline) {
      if (age < SUPPORT_CREATE_MARKER_TTL_MS) return false;
      await deps.journal.resolve(o.userId, m.intentId); return true;
    }
    const result = await deps.transport.listMine({ page: 1, limit: 100, ...(c.kind === 'order' ? { serviceOrderId: c.id } : {}) });
    if (!same(o, c) || !Array.isArray(result.data)) return false;
    const fresh = result.data.filter(r => matchesCase(r, c) && uuid4(r.id) && !baseline.includes(r.id));
    if (fresh.length === 1) { await deps.journal.recordId(o.userId, m.intentId, fresh[0].id); await deps.journal.resolve(o.userId, m.intentId); baselines.delete(m.intentId); return false; }
    if (fresh.length === 0 && age >= SUPPORT_CREATE_SETTLE_MS) { await deps.journal.resolve(o.userId, m.intentId); baselines.delete(m.intentId); return true; }
    return false;
  }
  async function reconcile(o: AftercareOwner, c: SupportContext, m: SupportMarker) {
    let unsent = false;
    if (m.confirmedId) {
      await readDetail(o, c, m.confirmedId);
      if (same(o, c) && state.detail.status === 'ready' && state.detail.data.id === m.confirmedId) await deps.journal.resolve(o.userId, m.intentId);
    } else {
      try { unsent = await settleWithoutId(o, c, m); } catch (e) { if (sameOwner(o) && deniedRead(e)) { deps.onAccessDenied(); purge(); return; } }
    }
    if (same(o, c)) { const resolved = deps.journal.list(o.userId).find(r => r.intentId === m.intentId)?.resolved;
      if (unsent) { publish({ phase: 'failed-known', confirmation: null, message: SUPPORT_NOT_SENT_MESSAGE }); return; }
      publish({ phase: resolved ? 'resolved' : 'unknown', confirmation: null, message: resolved ? null : FINANCIAL_UNKNOWN });
      if (resolved) void readList(o, c).catch(() => undefined); }
  }
  return {
    getState: () => state, subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    async prepare(input: SupportDraft) {
      const o = deps.getOwner(), c = deps.getContext(); if (!o || !c || !same(o, c) || busy) return;
      busy = true; const generation = ++epoch; publish({ phase: 'verifying', confirmation: null });
      try {
        record(input, ['caseType', 'reason', 'description', 'evidenceRefs', 'isUrgent']); await deps.journal.restore(); if (!same(o, c) || generation !== epoch) return;
        if (pending(o, c).length) { publish({ phase: 'unknown', message: FINANCIAL_UNKNOWN }); return; }
        await deps.refreshContext(); if (!same(o, c) || generation !== epoch) return;
        const current = deps.getContext()!; await readList(o, current); if (!same(o, c) || generation !== epoch) return;
        if (state.list.status === 'error') { publish({ phase: 'failed-known', message: SUPPORT_READ_FAILED }); return; }
        if (!eligible(o, current, input.caseType)) { publish({ phase: 'denied', message: 'Loại hỗ trợ hoặc điều kiện hiện tại chưa cho phép gửi. Hãy làm mới hoặc liên hệ quản lý dịch vụ.' }); return; }
        const dto = supportPayload({ ...input, [current.kind === 'order' ? 'serviceOrderId' : 'bookingId']: current.id }, refs(current)); if (dto.evidenceRefs) Object.freeze(dto.evidenceRefs);
        publish({ phase: 'confirming', message: null, confirmation: Object.freeze({ owner: Object.freeze({ ...o }), context: Object.freeze({ ...current, authorizedRefs: Object.freeze([...current.authorizedRefs]) }), signature: contextSignature(current), dto: Object.freeze(dto) }) });
      } catch { if (sameOwner(o)) publish({ phase: 'denied', message: 'Hãy kiểm tra nội dung hỗ trợ và ảnh có sẵn được phép dùng.' }); }
      finally { busy = false; }
    },
    cancelConfirmation() { epoch++; publish({ confirmation: null, ...(busy ? {} : { phase: 'idle' as const }) }); },
    invalidatePresentation: () => purge(false),
    revalidateConfirmation() {
      const c = deps.getContext();
      if (deps.isContextRevoked?.() || (presentation && (!sameOwner(presentation.owner) || (c && (c.id !== presentation.context.id || c.kind !== presentation.context.kind))))) { purge(!!presentation || !!state.confirmation); return; }
      if (state.confirmation && !matches(state.confirmation)) { epoch++; publish({ confirmation: null, ...(busy ? {} : { phase: 'idle' as const }) }); }
    },
    async submitConfirmation() {
      const t = state.confirmation; if (!t || busy || state.phase !== 'confirming' || !matches(t)) return;
      busy = true; let intentId: string | null = null; publish({ phase: 'submitting' });
      try {
        intentId = deps.newIntentId();
        if (!await deps.journal.begin({ kind: 'support-create', role: t.owner.role, contextKind: t.context.kind, contextId: t.context.id, ownerUserId: t.owner.userId, intentId, createdAt: (deps.now ?? Date.now)() })) { publish({ phase: 'unknown', confirmation: null, message: FINANCIAL_UNKNOWN }); return; }
        if (state.confirmation !== t || !matches(t)) { await deps.journal.resolve(t.owner.userId, intentId); if (same(t.owner, t.context)) publish({ phase: 'failed-known', confirmation: null, message: null }); return; }
        publish({ confirmation: null });
        baselines.set(intentId, state.list.status === 'ready' ? state.list.data.map(r => r.id) : []);
        let sent: unknown;
        try { sent = await deps.transport.create(t.dto); } catch (error) {
          // A clear refusal (4xx other than 408/429) saved nothing: close the marker, show the server's reason.
          if (isServerRefusal(error)) {
            await deps.journal.resolve(t.owner.userId, intentId); baselines.delete(intentId);
            if (same(t.owner, t.context)) publish({ phase: 'failed-known', confirmation: null, message: extractApiErrorMessage(error, SUPPORT_REFUSED_FALLBACK) });
            return;
          }
          sent = undefined;
        }
        try { const row = sent === undefined ? null : record(sent); if (row && uuid4(row.id)) await deps.journal.recordId(t.owner.userId, intentId, row.id as string); } catch { /* A malformed answer is settled by the read-back. */ }
        if (same(t.owner, t.context)) await reconcile(t.owner, t.context, deps.journal.list(t.owner.userId).find(m => m.intentId === intentId) as SupportMarker);
      } catch { if (same(t.owner, t.context)) publish({ phase: intentId ? 'unknown' : 'failed-known', confirmation: null, message: intentId ? FINANCIAL_UNKNOWN : 'Chưa gửi được nội dung. Hãy xác nhận lại để tiếp tục.' }); }
      finally { busy = false; }
    },
    async restoredMarkers() { const o = deps.getOwner(), c = deps.getContext(); if (!o || !c || !same(o, c)) return []; await deps.journal.restore(); return same(o, c) ? pending(o, c) : []; },
    async verify() {
      const o = deps.getOwner(), c = deps.getContext(); if (!o || !c || !same(o, c) || busy) return;
      busy = true; publish({ phase: 'verifying', confirmation: null });
      try { await deps.journal.restore(); if (!same(o, c)) return; const markers = pending(o, c);
        if (!markers.length) { publish({ phase: 'idle' }); return; }
        for (const m of markers) { if (!same(o, c)) break; await reconcile(o, c, m); }
      } catch { if (same(o, c)) publish({ phase: 'unknown', message: FINANCIAL_UNKNOWN }); }
      finally { busy = false; }
    },
    async loadDetail(id: string) { const o = deps.getOwner(), c = deps.getContext(); if (!o || !c || !uuid4(id) || !same(o, c) || busy) return; busy = true; try { await readDetail(o, c, id); } finally { busy = false; } },
    async loadList(page = 1) { const o = deps.getOwner(), c = deps.getContext(); if (!o || !c || !same(o, c) || busy || !Number.isSafeInteger(page) || page < 1) return;
      busy = true; try { await deps.journal.restore(); if (same(o, c)) await readList(o, c, page); } catch { if (same(o, c)) purge(); } finally { busy = false; } },
    /** The next page of this order's or booking's cases, merged by id; nothing when every page is shown. */
    async loadMore() { const o = deps.getOwner(), c = deps.getContext(); if (!o || !c || !same(o, c) || busy || state.list.status !== 'ready' || state.listTotal === null || state.listPage * 100 >= state.listTotal) return;
      busy = true; try { await readList(o, c, state.listPage + 1); } finally { busy = false; } },
    allowedTypes: () => { const o = deps.getOwner(), c = deps.getContext(); return o && c && same(o, c) ? allowedSupportTypes(o.role, c.phase).filter(t => t !== 'technician_replacement' || c.arrivalVerified === true) : []; },
  };
}
export type SupportController = ReturnType<typeof createSupportController>;
