import { useCallback, useEffect, useRef, useState } from 'react';
import { supportCasesApi, type MyRebookProposal } from '../../../api/support-cases.api';
import { newCommandId } from '../../../utils/command-id';

export type ProposalDecisionKind = 'accept' | 'decline';
/**
 * idle (ready: the buttons come from a fresh read) → confirm-* → sending → reconciling (the case is read again; no
 * button) → idle, or unknown (fresh read done, the answer was unclear: a manual retry reuses the same command), or stale
 * (the read failed: only "Kiểm tra trạng thái").
 */
export type ProposalDecisionPhase = 'idle' | 'confirm-accept' | 'confirm-decline' | 'sending' | 'reconciling' | 'stale' | 'unknown';

export const DECISION_TEXT = {
  accepted: 'Đã ghi nhận bạn đồng ý. Hãy chọn lịch mới khi bước này hiện ra.',
  declined: 'Đã ghi nhận bạn không đồng ý. Đơn hiện tại giữ nguyên.',
  conflict: 'Phương án vừa thay đổi. Đã tải lại để bạn xem trạng thái mới nhất.',
  denied: 'Bạn không còn quyền thực hiện thao tác này. Đã tải lại hồ sơ.',
  unknown: 'Chưa xác nhận được kết quả. Vui lòng kiểm tra trạng thái trước khi thực hiện lại.',
  checking: 'Đang kiểm tra trạng thái mới…',
  stale: 'Chưa tải lại được trạng thái mới. Kiểm tra lại trước khi thao tác tiếp.',
} as const;

/** `reload` may say whether the fresh read worked: false means it failed; anything else waits for the new copy of the case. */
export type ProposalReload = () => void | Promise<boolean | void>;

const statusOf = (error: unknown) => Number((error as { response?: { status?: number } })?.response?.status) || 0;

/**
 * The customer's answer to one rebook proposal (V3 B01/B02, V4b M1). One user action keeps one commandId: a manual retry
 * after an unclear result (no response, timeout) sends the same command and payload, which the server answers with the
 * same receipt. A 409 or a success forgets it. Nothing is ever sent again automatically. Every outcome reads the case again
 * and the buttons come back only once a fresh copy of the case (`readToken` changes: a new object from a fresh GET) has
 * arrived; a failed read leaves only "Kiểm tra trạng thái". A synchronous lock drops a second tap before the first re-render.
 * The case and proposal the hook was built for are checked again before any result is shown, so a late answer for an old
 * case or proposal is dropped.
 */
export function useProposalDecision(caseId: string, proposal: MyRebookProposal | null | undefined, reload: ProposalReload,
  readToken?: unknown, current = true) {
  const [phase, setPhase] = useState<ProposalDecisionPhase>('idle');
  const [message, setMessage] = useState<string | null>(null);
  // The read the result waits for: the copy of the case seen when the command settled, and where to land after.
  const [waiting, setWaiting] = useState<{ token: unknown; then: 'idle' | 'unknown' } | null>(null);
  const commands = useRef(new Map<string, string>());
  const busy = useRef(false);
  // V5 P0: the copy on screen is not the latest (reloading, or the last read failed). The panel stays mounted so the phase
  // and the commandId of an action in flight survive, but nothing new is sent from that copy.
  const live = useRef(current);
  useEffect(() => { live.current = current; }, [current]);
  // The copy of the case on screen right now: a read that lands while the command is in flight must not count as fresh.
  const latestToken = useRef(readToken);
  useEffect(() => { latestToken.current = readToken; }, [readToken]);
  const target = useRef({ caseId, proposalId: proposal?.id ?? null });
  const proposalKey = proposal ? `${proposal.id}:${proposal.version}` : null;

  // A fresh copy of the case arrived while reconciling (or after a failed read): the buttons may follow it now.
  if (waiting && (phase === 'reconciling' || phase === 'stale') && readToken !== waiting.token) {
    setWaiting(null);
    setPhase(waiting.then);
  }

  // The copy went out of date while a confirmation was open: close it; the choice is made again on a fresh copy.
  if (!current && (phase === 'confirm-accept' || phase === 'confirm-decline')) setPhase('idle');

  // A new case or a new proposal version: drop the confirmation and any note from the previous one.
  useEffect(() => {
    target.current = { caseId, proposalId: proposal?.id ?? null };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset is tied to the server's proposal identity
    setPhase((current) => (current === 'sending' || current === 'reconciling' ? current : 'idle'));
  }, [caseId, proposalKey, proposal?.id]);

  const reconcile = useCallback((then: 'idle' | 'unknown', token: unknown) => {
    setWaiting({ token, then });
    setPhase('reconciling');
    const sentFor = target.current;
    void Promise.resolve(reload()).then((ok) => {
      if (ok === false && target.current === sentFor) setPhase((current) => (current === 'reconciling' ? 'stale' : current));
    }, () => {
      if (target.current === sentFor) setPhase((current) => (current === 'reconciling' ? 'stale' : current));
    });
  }, [reload]);

  const ask = useCallback((kind: ProposalDecisionKind) => {
    if (busy.current || !live.current) return;
    setMessage(null); setPhase(kind === 'accept' ? 'confirm-accept' : 'confirm-decline');
  }, []);
  const cancel = useCallback(() => setPhase('idle'), []);
  const check = useCallback(() => {
    if (busy.current) return;
    reconcile(waiting?.then ?? 'idle', latestToken.current);
  }, [reconcile, waiting]);

  const send = useCallback(async (kind: ProposalDecisionKind, note?: string) => {
    if (busy.current || !live.current) return;
    if (!proposal || proposal.status !== 'PENDING') return;
    if (kind === 'accept' ? !proposal.canAccept : !proposal.canDecline) return;
    busy.current = true;
    const key = `${caseId}:${proposal.id}:${proposal.version}:${kind}`;
    const commandId = commands.current.get(key) ?? newCommandId();
    commands.current.set(key, commandId);
    const sentFor = { caseId, proposalId: proposal.id };
    const current = () => target.current.caseId === sentFor.caseId && target.current.proposalId === sentFor.proposalId;
    setPhase('sending'); setMessage(null);
    let then: 'idle' | 'unknown' = 'idle';
    try {
      const body = { commandId, expectedVersion: proposal.version };
      if (kind === 'accept') await supportCasesApi.acceptProposal(caseId, proposal.id, body);
      else await supportCasesApi.declineProposal(caseId, proposal.id, { ...body, note });
      commands.current.delete(key);
      // The receipt shows at once; the buttons wait for the fresh read.
      if (current()) setMessage(kind === 'accept' ? DECISION_TEXT.accepted : DECISION_TEXT.declined);
    } catch (error) {
      const status = statusOf(error);
      if (status >= 400 && status < 500) commands.current.delete(key);
      if (current()) {
        if (status === 409) setMessage(DECISION_TEXT.conflict);
        else if (status === 403 || status === 404) setMessage(DECISION_TEXT.denied);
        else if (status >= 400 && status < 500) setMessage(DECISION_TEXT.conflict);
        // No answer, a timeout or a 5xx: the server may have recorded it. Read first; a manual retry reuses the commandId.
        else { then = 'unknown'; setMessage(DECISION_TEXT.unknown); }
      }
    } finally {
      busy.current = false;
    }
    // The proposal was replaced while this was in flight: the copy on screen is already newer; its own buttons apply.
    if (!current()) { setPhase((now) => (now === 'sending' ? 'idle' : now)); return; }
    reconcile(then, latestToken.current);
  }, [caseId, proposal, reconcile]);

  return { phase, message, ask, cancel, send, check };
}
