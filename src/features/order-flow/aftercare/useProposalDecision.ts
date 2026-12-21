import { useCallback, useEffect, useRef, useState } from 'react';
import { supportCasesApi, type MyRebookProposal } from '../../../api/support-cases.api';
import { newCommandId } from '../../../utils/command-id';

export type ProposalDecisionKind = 'accept' | 'decline';
export type ProposalDecisionPhase = 'idle' | 'confirm-accept' | 'confirm-decline' | 'sending' | 'unknown';

export const DECISION_TEXT = {
  accepted: 'Đã ghi nhận bạn đồng ý. Hãy chọn lịch mới khi bước này hiện ra.',
  declined: 'Đã ghi nhận bạn không đồng ý. Đơn hiện tại giữ nguyên.',
  conflict: 'Phương án vừa thay đổi. Đã tải lại để bạn xem trạng thái mới nhất.',
  denied: 'Bạn không còn quyền thực hiện thao tác này. Đã tải lại hồ sơ.',
  unknown: 'Chưa xác nhận được kết quả. Vui lòng kiểm tra trạng thái trước khi thực hiện lại.',
} as const;

const statusOf = (error: unknown) => Number((error as { response?: { status?: number } })?.response?.status) || 0;

/**
 * The customer's answer to one rebook proposal (V3 B01/B02). One user action keeps one commandId: a manual retry after an
 * unclear result (no response, timeout) sends the same command, which the server answers with the same receipt. A 409 or a
 * success forgets it. Nothing is ever sent again automatically; every outcome reads the case again (`reload`).
 * The case and proposal the hook was built for are checked again before any result is shown, so a late answer for an old
 * case or proposal is dropped.
 */
export function useProposalDecision(caseId: string, proposal: MyRebookProposal | null | undefined, reload: () => void) {
  const [phase, setPhase] = useState<ProposalDecisionPhase>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const commands = useRef(new Map<string, string>());
  const target = useRef({ caseId, proposalId: proposal?.id ?? null });
  const proposalKey = proposal ? `${proposal.id}:${proposal.version}` : null;

  // A new case or a new proposal version: drop the confirmation and any note from the previous one.
  useEffect(() => {
    target.current = { caseId, proposalId: proposal?.id ?? null };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset is tied to the server's proposal identity
    setPhase((current) => (current === 'sending' ? current : 'idle'));
  }, [caseId, proposalKey, proposal?.id]);

  const ask = useCallback((kind: ProposalDecisionKind) => { setMessage(null); setPhase(kind === 'accept' ? 'confirm-accept' : 'confirm-decline'); }, []);
  const cancel = useCallback(() => setPhase('idle'), []);

  const send = useCallback(async (kind: ProposalDecisionKind, note?: string) => {
    if (!proposal || proposal.status !== 'PENDING') return;
    if (kind === 'accept' ? !proposal.canAccept : !proposal.canDecline) return;
    const key = `${caseId}:${proposal.id}:${proposal.version}:${kind}`;
    const commandId = commands.current.get(key) ?? newCommandId();
    commands.current.set(key, commandId);
    const sentFor = { caseId, proposalId: proposal.id };
    const current = () => target.current.caseId === sentFor.caseId && target.current.proposalId === sentFor.proposalId;
    setPhase('sending'); setMessage(null);
    try {
      const body = { commandId, expectedVersion: proposal.version };
      if (kind === 'accept') await supportCasesApi.acceptProposal(caseId, proposal.id, body);
      else await supportCasesApi.declineProposal(caseId, proposal.id, { ...body, note });
      commands.current.delete(key);
      if (!current()) return;
      setPhase('idle'); setMessage(kind === 'accept' ? DECISION_TEXT.accepted : DECISION_TEXT.declined);
    } catch (error) {
      const status = statusOf(error);
      if (status >= 400 && status < 500) commands.current.delete(key);
      if (!current()) return;
      if (status === 409) { setPhase('idle'); setMessage(DECISION_TEXT.conflict); }
      else if (status === 403 || status === 404) { setPhase('idle'); setMessage(DECISION_TEXT.denied); }
      else if (status >= 400 && status < 500) { setPhase('idle'); setMessage(DECISION_TEXT.conflict); }
      // No answer, a timeout or a 5xx: the server may have recorded it. Read first; a manual retry reuses the commandId.
      else { setPhase('unknown'); setMessage(DECISION_TEXT.unknown); }
    }
    reload();
  }, [caseId, proposal, reload]);

  return { phase, message, ask, cancel, send };
}
