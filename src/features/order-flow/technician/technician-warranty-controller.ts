import { extractApiErrorMessage } from '../../../utils/input-validation';
import { canDepartNow } from '../../../utils/booking-session';
import { normalizeTechnicianWarrantyClaim, type TechnicianWarrantyClaim, type WarrantyMinePage, type WarrantyMineQuery } from '../../../api/technician-warranty.api';
import type { EntryAttempt, EntryAttemptJournal } from '../runtime/entry-attempt-journal';
import type { Resource } from '../domain/order-session.types';
import { FINANCIAL_UNKNOWN, type M6Phase } from '../customer/payment-facts';
import { deniedRead, uuid4, warrantyCommandPayload, type WarrantyCommand, type WarrantyCommandDto } from '../aftercare/aftercare-contracts';
import type { AftercareOwner } from '../aftercare/support-controller';
export interface TechnicianWarrantyDependencies {
  journal: EntryAttemptJournal; getOwner: () => AftercareOwner | null; isActive: () => boolean; newIntentId: () => string;
  transport: { findMine: (id: string, isCurrent: () => boolean) => Promise<TechnicianWarrantyClaim | null>;
    listMine: (query: WarrantyMineQuery) => Promise<WarrantyMinePage>;
    command: (id: string, op: WarrantyCommand, dto: WarrantyCommandDto, refs: readonly string[], options?: { proofRequired?: boolean }) => Promise<unknown>;
    depart?: (id: string) => Promise<unknown> };
}
export type WarrantyTask = 'TW01' | 'TW02' | 'TW02b' | 'TW03' | 'TW03b' | 'TW03c' | 'TW04' | 'TW05' | 'TW06';
export function technicianWarrantyTask(claim: TechnicianWarrantyClaim | null): WarrantyTask {
  if (!claim) return 'TW01'; if (claim.status === 'submitted') return 'TW02';
  if (claim.status === 'accepted') {
    const v = claim.visit, p = v?.proof;
    if (v?.status === 'checked_in') return p?.proofRequired && p.beforeCount < 1 ? 'TW03c' : 'TW04';
    if (p?.proofRequired) {
      if (!p.enRouteAt) return 'TW02b';
      if (!p.arrivalVerifiedAt) return 'TW03';
      return 'TW03b';
    }
    return 'TW03';
  }
  return claim.status === 'in_progress' ? 'TW05' : 'TW06';
}
export type WarrantyCommandOperation = Exclude<WarrantyCommand, 'en-route'>;
export interface WarrantyConfirmation { owner: AftercareOwner; claimId: string; visitId?: string; operation: WarrantyCommandOperation; signature: string; dto: WarrantyCommandDto }
export interface TechnicianWarrantyState { phase: M6Phase; access: 'unverified' | 'assigned' | 'not-assigned' | 'revoked'; task: WarrantyTask; selectedClaimId: string | null;
  claim: Resource<TechnicianWarrantyClaim | null>; inbox: Resource<WarrantyMinePage>; confirmation: WarrantyConfirmation | null; message: string | null }
type Marker = Extract<EntryAttempt, { kind: 'warranty-command' }>;
export function createTechnicianWarrantyController(deps: TechnicianWarrantyDependencies) {
  let busy = false, refreshQueued = false, epoch = 0, seq = 0;
  // Photos the technician uploaded in this session (PO 05/11/2026), allowed as evidence next to the order's own.
  let uploaded: string[] = [];
  const empty = (id: string | null = null): TechnicianWarrantyState => ({ phase: 'idle', access: 'unverified', task: 'TW01', selectedClaimId: id, claim: { status: 'unloaded', requestSeq: seq }, inbox: { status: 'unloaded', requestSeq: seq }, confirmation: null, message: null });
  let state = empty(); const listeners = new Set<() => void>();
  const publish = (patch: Partial<TechnicianWarrantyState>) => { state = { ...state, ...patch }; listeners.forEach(f => f()); };
  const sameOwner = (o: AftercareOwner) => { const current = deps.getOwner(); return deps.isActive() && o.role === 'technician' && current?.role === 'technician' && current.userId === o.userId && current.sessionGeneration === o.sessionGeneration; };
  const same = (o: AftercareOwner, id: string) => sameOwner(o) && state.selectedClaimId === id;
  const currentClaim = (o: AftercareOwner, id: string) => same(o, id) && state.claim.status === 'ready' && state.claim.data?.id === id && state.claim.data.technician?.id === o.userId ? state.claim.data : null;
  const refs = (c: TechnicianWarrantyClaim) => [...new Set([...(c.evidenceRefs ?? []), ...(c.visit?.evidenceRefs ?? []), ...(c.visit?.reServiceEvidenceRefs ?? []), ...uploaded])];
  const pending = (o: AftercareOwner, id: string) => deps.journal.list(o.userId).filter((m): m is Marker => m.kind === 'warranty-command' && m.claimId === id && !m.resolved);
  function purge(access: TechnicianWarrantyState['access'] = 'unverified') { epoch++; seq++; refreshQueued = false; uploaded = []; const id = state.selectedClaimId; state = empty(id); publish({ access }); }
  function allowed(c: TechnicianWarrantyClaim, op: WarrantyCommand) {
    if (op === 'accept') return c.status === 'submitted';
    const p = c.visit?.proof;
    if (op === 'en-route') return c.status === 'accepted' && !!c.visit && c.visit.status === 'scheduled' && !!p?.proofRequired && !p.enRouteAt && canDepartNow(p.departAvailableAt);
    if (op === 'check-in') {
      if (c.status !== 'accepted' || !c.visit) return false;
      if (p?.proofRequired) return c.visit.status === 'scheduled' && !!p.enRouteAt && !p.arrivalVerifiedAt;
      return ['scheduled', 'checked_in'].includes(c.visit.status);
    }
    if (op === 'propose') {
      if (c.status !== 'accepted' || c.visit?.status !== 'checked_in') return false;
      return !p?.proofRequired || p.beforeCount >= 1;
    }
    return c.status === 'in_progress' && c.visit?.status === 'inspected' && (!p?.proofRequired || p.afterCount >= 1);
  }
  const signature = (c: TechnicianWarrantyClaim) => JSON.stringify({ id: c.id, technicianId: c.technician?.id, status: c.status, visit: c.visit });
  function matches(t: WarrantyConfirmation) { const c = currentClaim(t.owner, t.claimId); return !!c && allowed(c, t.operation) && signature(c) === t.signature && !t.dto.evidenceRefs?.some(r => !refs(c).includes(r)); }
  // quiet: a re-read of a claim already on screen keeps it there instead of blanking the page while it loads.
  async function readClaim(o: AftercareOwner, id: string, quiet = false) {
    const generation = epoch, requestSeq = ++seq; if (!quiet || state.claim.status !== 'ready') publish({ claim: { status: 'loading', requestSeq }, confirmation: null });
    try {
      const raw = await deps.transport.findMine(id, () => same(o, id) && generation === epoch); if (!same(o, id) || generation !== epoch) return;
      const c = raw ? normalizeTechnicianWarrantyClaim(raw) : null;
      if (c && (c.id !== id || c.technician?.id !== o.userId)) { purge('revoked'); return; }
      const staleConfirmation = quiet && !!state.confirmation && (!c || !allowed(c, state.confirmation.operation) || signature(c) !== state.confirmation.signature);
      publish({
        access: c ? 'assigned' : 'not-assigned',
        task: technicianWarrantyTask(c),
        claim: { status: 'ready', data: c, requestSeq, fetchedAt: Date.now() },
        ...(staleConfirmation ? { confirmation: null, phase: 'idle' as const } : {}),
      });
    } catch (e) { if (!same(o, id) || generation !== epoch) return; if (deniedRead(e)) purge('revoked'); else publish({ access: 'unverified', claim: { status: 'error', requestSeq, error: 'unavailable' } }); }
  }
  function resolved(o: AftercareOwner, id: string, m: Marker) {
    if (!same(o, id) || state.claim.status !== 'ready') return false;
    const c = currentClaim(o, id); if (!c || !c.visit) return false;
    if (m.operation === 'accept') return ['accepted', 'inspected', 'in_progress', 'awaiting_customer', 'disputed', 'resolved', 'rejected'].includes(c.status)
      && (m.confirmedId ? c.visit.id === m.confirmedId : c.visit.id !== m.expectedVisitId);
    if (c.visit.id !== m.expectedVisitId) return false;
    if (m.operation === 'check-in') {
      if (c.visit.proof?.proofRequired) return !!c.visit.proof.arrivalVerifiedAt || ['checked_in', 'inspected', 'completed'].includes(c.visit.status);
      return ['checked_in', 'inspected', 'completed'].includes(c.visit.status) && !!c.visit.checkedInAt;
    }
    if (m.operation === 'propose') return ['inspected', 'completed'].includes(c.visit.status) && !!c.visit.proposedResult && ['inspected', 'in_progress', 'awaiting_customer', 'disputed', 'resolved', 'rejected'].includes(c.status);
    return c.visit.status === 'completed' && !!c.visit.completedAt && c.awaitingPrompt === 'completion' && ['awaiting_customer', 'disputed', 'resolved', 'rejected'].includes(c.status);
  }
  function notApplied(o: AftercareOwner, id: string, m: Marker) {
    const c = currentClaim(o, id); if (!c || !allowed(c, m.operation)) return false;
    // A request sent moments ago may still land, so only a marker that has waited a while is released.
    // Night 27/12: accept too. A claim still waiting to be accepted with the same (or no) visit means the accept never landed;
    // excluding it kept "Nhận" locked for the whole 15-minute marker life after a lost answer.
    return (c.visit?.id ?? null) === (m.expectedVisitId ?? null) && Date.now() - m.createdAt > 120_000;
  }
  async function reconcile(o: AftercareOwner, id: string, m: Marker) {
    await readClaim(o, id); if (!same(o, id)) return;
    if (resolved(o, id, m)) await deps.journal.resolve(o.userId, m.intentId);
    // Every command is a guarded state change on the server (a repeat answers 409), so a claim still waiting for the same step means the command never landed: release the lock so it can be sent again.
    else if (state.claim.status === 'ready' && notApplied(o, id, m)) await deps.journal.resolve(o.userId, m.intentId);
    if (!same(o, id)) return;
    const done = deps.journal.list(o.userId).find(r => r.intentId === m.intentId)?.resolved;
    publish({ phase: done ? 'resolved' : 'unknown', confirmation: null, message: done ? null : FINANCIAL_UNKNOWN });
  }
  return {
    getState: () => state, subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    selectClaim(id: string | null) { epoch++; seq++; state = empty(id && uuid4(id) ? id : null); publish({}); },
    invalidatePresentation: purge,
    registerUploadedPhotos(urls: readonly string[]) { uploaded = urls.filter(url => /^https:\/\//i.test(url)).slice(0, 50); },
    cancelConfirmation() { epoch++; publish({ confirmation: null, ...(busy ? {} : { phase: 'idle' as const }) }); },
    revalidateConfirmation() { if (state.confirmation && !matches(state.confirmation)) { epoch++; publish({ confirmation: null, ...(busy ? {} : { phase: 'idle' as const }) }); } },
    async refreshClaim() {
      const o = deps.getOwner(), id = state.selectedClaimId;
      if (!o || !id || !same(o, id)) return;
      if (busy) { refreshQueued = true; return; }
      busy = true;
      try {
        do {
          refreshQueued = false;
          await readClaim(o, id, true);
        } while (refreshQueued && same(o, id) && !state.confirmation);
      } finally {
        refreshQueued = false;
        busy = false;
        publish({});
      }
    },
    async loadInbox(query: WarrantyMineQuery = {}) {
      const o = deps.getOwner(); if (!o || !sameOwner(o) || busy) return; busy = true; const generation = epoch, requestSeq = ++seq; publish({ inbox: { status: 'loading', requestSeq } });
      try { const page = await deps.transport.listMine(query); if (!sameOwner(o) || generation !== epoch) return;
        if (page.data.some(c => c.technician?.id !== o.userId)) { purge('revoked'); return; }
        publish({ inbox: { status: 'ready', data: page, requestSeq, fetchedAt: Date.now() } });
      } catch (e) { if (sameOwner(o) && generation === epoch) { if (deniedRead(e)) purge('revoked'); else publish({ inbox: { status: 'error', requestSeq, error: 'unavailable' } }); } }
      finally { busy = false; publish({}); }
    },
    async prepare(operation: WarrantyCommand, input: unknown) {
      if (operation === 'en-route') { await this.depart(); return; }
      const o = deps.getOwner(), id = state.selectedClaimId; if (!o || !id || !same(o, id) || busy) return;
      busy = true; const generation = ++epoch; publish({ phase: 'verifying', confirmation: null });
      try {
        await deps.journal.restore(); if (!same(o, id) || generation !== epoch) return;
        if (deps.journal.blocked(o.userId, 'warranty-command', id)) { publish({ phase: 'unknown', message: FINANCIAL_UNKNOWN }); return; }
        await readClaim(o, id); if (!same(o, id) || generation !== epoch) return;
        const c = currentClaim(o, id); if (!c || !allowed(c, operation)) { publish({ phase: 'denied', message: 'Bước bảo hành hiện tại chưa cho phép thao tác này.' }); return; }
        const dto = warrantyCommandPayload(operation, input, refs(c), { proofRequired: !!c.visit?.proof?.proofRequired }); if (dto.evidenceRefs) Object.freeze(dto.evidenceRefs);
        publish({ phase: 'confirming', message: null, confirmation: Object.freeze({ owner: Object.freeze({ ...o }), claimId: id, ...(c.visit ? { visitId: c.visit.id } : {}), operation, signature: signature(c), dto: Object.freeze(dto) }) });
      } catch (e) { if (same(o, id)) publish({ phase: 'denied', confirmation: null, message: e instanceof Error && /[à-ỹ]/i.test(e.message) ? e.message : 'Hãy kiểm tra nội dung và bằng chứng có sẵn. Ảnh mới đang chờ hỗ trợ lưu trữ riêng tư.' }); }
      finally { busy = false; }
    },
    async submitConfirmation() {
      const t = state.confirmation;
      if (!t || busy || state.phase !== 'confirming') return;
      if (!matches(t)) {
        if (same(t.owner, t.claimId)) publish({ phase: 'failed-known', confirmation: null, message: 'Thông tin bảo hành vừa thay đổi. Vui lòng kiểm tra và xác nhận lại.' });
        return;
      }
      busy = true; let intentId: string | null = null; publish({ phase: 'submitting' });
      try {
        intentId = deps.newIntentId();
        if (!await deps.journal.begin({ kind: 'warranty-command', operation: t.operation, claimId: t.claimId, ...(t.visitId ? { expectedVisitId: t.visitId } : {}), ownerUserId: t.owner.userId, intentId, createdAt: Date.now() })) { publish({ phase: 'unknown', confirmation: null, message: FINANCIAL_UNKNOWN }); return; }
        if (state.confirmation !== t || !matches(t)) { await deps.journal.resolve(t.owner.userId, intentId); if (same(t.owner, t.claimId)) publish({ phase: 'failed-known', confirmation: null, message: null }); return; }
        const c = currentClaim(t.owner, t.claimId)!; const allowedRefs = refs(c); publish({ confirmation: null });
        let gpsRejectedMsg: string | null = null, rejectedMsg: string | null = null;
        try {
          const raw = c.visit?.proof?.proofRequired
            ? await deps.transport.command(t.claimId, t.operation, t.dto, allowedRefs, { proofRequired: true })
            : await deps.transport.command(t.claimId, t.operation, t.dto, allowedRefs);
          const result = normalizeTechnicianWarrantyClaim(raw);
          if (result.id === t.claimId && result.technician?.id === t.owner.userId) {
            if (t.operation === 'accept' && result.visit) await deps.journal.recordId(t.owner.userId, intentId, result.visit.id);
            else if (t.operation === 'check-in' && result.visit?.proof?.proofRequired && !result.visit.proof.arrivalVerifiedAt) {
              gpsRejectedMsg = result.visit.proof.arrivalResult === 'poor_accuracy'
                ? 'Tín hiệu GPS chưa đủ chính xác. Hãy ra chỗ thoáng rồi thử lại.'
                : 'Bạn chưa ở gần địa điểm bảo hành. Hãy đến gần hơn rồi thử lại.';
            }
          }
        } catch (e) {
          // The server refused the command (400/403/404/409/422): nothing happened, so say why and release the lock. 401, timeouts and 5xx stay unknown.
          const status = Number((e as { response?: { status?: number } })?.response?.status);
          if ([400, 403, 404, 409, 422].includes(status)) rejectedMsg = extractApiErrorMessage(e, 'Yêu cầu bảo hành vừa thay đổi. Hãy tải lại rồi thử lại.');
        }
        if (rejectedMsg && same(t.owner, t.claimId)) {
          await deps.journal.resolve(t.owner.userId, intentId);
          await readClaim(t.owner, t.claimId, true);
          if (same(t.owner, t.claimId)) publish({ phase: 'failed-known', confirmation: null, message: rejectedMsg });
        } else if (gpsRejectedMsg && same(t.owner, t.claimId)) {
          await deps.journal.resolve(t.owner.userId, intentId);
          await readClaim(t.owner, t.claimId, true);
          if (same(t.owner, t.claimId)) publish({ phase: 'idle', confirmation: null, message: gpsRejectedMsg });
        } else if (same(t.owner, t.claimId)) {
          await reconcile(t.owner, t.claimId, deps.journal.list(t.owner.userId).find(m => m.intentId === intentId) as Marker);
        }
      } catch { if (same(t.owner, t.claimId)) publish({ phase: intentId ? 'unknown' : 'failed-known', confirmation: null, message: intentId ? FINANCIAL_UNKNOWN : 'Chưa gửi được thao tác. Hãy xác nhận lại để tiếp tục.' }); }
      finally { busy = false; publish({}); }
    },
    async restoredMarkers() { const o = deps.getOwner(), id = state.selectedClaimId; if (!o || !id || !same(o, id)) return []; await deps.journal.restore(); return same(o, id) ? pending(o, id) : []; },
    async verify() {
      const o = deps.getOwner(), id = state.selectedClaimId; if (!o || !id || !same(o, id) || busy) return;
      busy = true; publish({ phase: 'verifying', confirmation: null });
      try { await deps.journal.restore(); if (!same(o, id)) return; const markers = pending(o, id);
        if (!markers.length) { publish({ phase: 'idle' }); return; }
        for (const m of markers) { if (!same(o, id)) break; await reconcile(o, id, m); }
      } catch { if (same(o, id)) publish({ phase: 'unknown', message: FINANCIAL_UNKNOWN }); }
      finally { busy = false; publish({}); }
    },
    async depart() {
      const o = deps.getOwner(), id = state.selectedClaimId, c = o && id ? currentClaim(o, id) : null;
      if (!o || !id || !c || !allowed(c, 'en-route') || busy) return;
      busy = true; publish({ phase: 'submitting', message: null });
      try {
        if (deps.transport.depart) await deps.transport.depart(id);
        else await deps.transport.command(id, 'en-route', {}, refs(c), { proofRequired: !!c.visit?.proof?.proofRequired });
        if (same(o, id)) { await readClaim(o, id, true); if (same(o, id)) publish({ phase: 'idle', message: null }); }
      } catch (e) {
        // Night 27/12: the server's reason sits in error.message and may be English; read it like every other command does.
        if (same(o, id)) publish({ phase: 'idle', message: extractApiErrorMessage(e, 'Chưa thể bắt đầu di chuyển lúc này. Vui lòng thử lại.') });
      } finally { busy = false; publish({}); }
    },
    authorizedEvidenceRefs: () => { const o = deps.getOwner(), id = state.selectedClaimId, c = o && id ? currentClaim(o, id) : null; return c ? refs(c) : []; },
    availableCommands(): WarrantyCommand[] { const o = deps.getOwner(), id = state.selectedClaimId, c = o && id ? currentClaim(o, id) : null;
      return c && o && !deps.journal.blocked(o.userId, 'warranty-command', c.id) && !busy ? (['accept', 'en-route', 'check-in', 'propose', 'complete'] as const).filter(op => allowed(c, op)) : []; },
  };
}
export type TechnicianWarrantyController = ReturnType<typeof createTechnicianWarrantyController>;
