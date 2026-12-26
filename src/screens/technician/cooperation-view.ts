// Câu chữ màn "Hợp tác với FixHome" (V3 C). Tách khỏi màn để test được và dùng lại.
import { formatVnd } from '../../utils/format';
import type { CooperationTerms, ExitPreview, ExitReasonCode, ExitReceipt, HoldPendingReason, Obligations, ReturnRequest, SecurityHold } from '../../api/technician-cooperation.api';

export const EXIT_REASON_LABEL: Record<ExitReasonCode, string> = {
  TEMPORARY_BREAK: 'Nghỉ tạm',
  CHANGE_JOB: 'Chuyển việc',
  OTHER: 'Lý do khác',
};

const vnd = (n: number) => formatVnd(n);
const TZ = 'Asia/Ho_Chi_Minh';
export const formatCooperationTime = (iso: string) => new Intl.DateTimeFormat('vi-VN', {
  timeZone: TZ, hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric', hour12: false,
}).format(new Date(iso));

/** Ba dòng nghĩa vụ; null nghĩa là chưa đọc được, không bao giờ hiện như "đã xong". */
export function obligationLines(o: Obligations | null): string[] {
  if (!o) return ['Chưa đọc được việc còn lại. Vui lòng tải lại sau.'];
  return [
    o.activeOrders ? `Việc đang làm: ${o.activeOrders} đơn. Bạn vẫn hoàn thành như bình thường.` : 'Không có đơn đang làm.',
    `Bảo hành còn hiệu lực: ${o.activeWarranties} · Yêu cầu bảo hành đang mở: ${o.openClaims}`,
  ];
}

export const obligationsDone = (o: Obligations | null) => !!o && !o.activeOrders && !o.activeWarranties && !o.openClaims;

/** PO 26/12/2026: khoản bảo đảm đã bỏ; chỉ số dư tối thiểu ở lại trong ví tới khi việc cũ kết thúc. */
export const MINIMUM_KEPT_LINE = 'Số dư tối thiểu để nhận việc ở lại trong ví tới khi các việc trên kết thúc, phần trên mức vẫn rút được';
export const MINIMUM_NOTE = 'Số dư cần có để nhận đơn mới. Khi còn hợp tác bạn không rút phần này, phần trên mức vẫn rút được. Dừng hợp tác có hiệu lực thì rút được cả số dư.';

/** Chỉ hiện dòng khoản bảo đảm khi máy chủ còn báo một khoản cũ (số tiền > 0 hoặc khoản dùng lại). */
export const hasPreviewReserve = (r: ExitPreview['reserve']) => !!r && (r.amountVnd > 0 || !!r.sharedHold);

/** Biên nhận cũ có khoản bảo đảm thật thì mới hiện dòng đó. */
export const hasReserveRecord = (reserve: ExitReceipt['reserve']) => !!reserve && (reserve.state === 'HELD' || reserve.state === 'RELEASED' || reserve.state === 'OWNER_REVIEW');

/** Khoản bảo đảm ở bước xem trước. */
export function previewReserveText(r: ExitPreview['reserve']): string {
  if (r.status === 'NOT_APPLIED') return r.amountVnd > 0 ? `Khoản bảo đảm: ${vnd(r.amountVnd)} · Chưa áp dụng` : 'Khoản bảo đảm: Chưa áp dụng';
  if (r.status === 'UNKNOWN') return `Khoản bảo đảm: ${vnd(r.amountVnd)} · Chưa xác minh`;
  // L06: an existing hold is reused for this exit; its own amount is shown, not the configured level.
  if (r.sharedHold) {
    return `Khoản bảo đảm: dùng lại khoản đang giữ ${vnd(r.sharedHold.amountVnd)}${(r.sharedHold.ledger ? r.sharedHold.ledger === 'SANDBOX' : r.sandbox) ? ' (sổ thử nghiệm, ví của bạn không bị trừ)' : ''}, giữ tới khi các việc trên kết thúc. Không giữ thêm.`;
  }
  if (r.sufficient && r.sandbox) {
    return `Khoản bảo đảm: ${vnd(r.amountVnd)} (mức hiện hành), ghi giữ trên sổ thử nghiệm tới khi các việc trên kết thúc. Ví của bạn không bị trừ.`;
  }
  return r.sufficient
    ? `Khoản bảo đảm: ${vnd(r.amountVnd)} (mức hiện hành), giữ trong ví tới khi các việc trên kết thúc.`
    : `Khoản bảo đảm: ${vnd(r.amountVnd)}. Số dư chưa đủ; FixHome sẽ xem xét, bạn không bị trừ hay ghi nợ.`;
}

/** Khoản bảo đảm trên biên nhận. */
export function receiptReserveText(reserve: ExitReceipt['reserve']): string {
  if (!reserve) return 'Chưa xác minh';
  const amount = reserve.amountVnd > 0 ? `${vnd(reserve.amountVnd)} · ` : '';
  switch (reserve.state) {
    case 'HELD': return `${amount}Đang giữ`;
    case 'RELEASED': return `${amount}Đã trả lại`;
    case 'OWNER_REVIEW': return `${amount}FixHome đang xem xét`;
    default: return reserve.quoteStatus === 'UNKNOWN' ? `${amount}Chưa xác minh` : 'Chưa áp dụng';
  }
}

/** FINAL F11: số dư cần có để nhận việc mới. Không phải khoản bảo đảm, không bị giữ lại. */
export function jobThresholdText(n: number | null): string {
  return n === null ? 'Ngưỡng nhận việc: chưa đọc được' : `Ngưỡng nhận việc: ${vnd(n)} trong ví`;
}

const PENDING_TEXT: Record<HoldPendingReason, string> = {
  ACTIVE_ORDERS: 'còn đơn đang làm',
  ACTIVE_WARRANTIES: 'còn đơn trong thời hạn bảo hành',
  OPEN_CLAIMS: 'còn yêu cầu bảo hành đang mở trên đơn cũ',
  READ_FAILED: 'chưa kiểm tra được, FixHome sẽ kiểm tra lại',
};

/** FINAL F11: các dòng của khoản bảo đảm: số tiền và trạng thái, vì sao chưa trả, lần kiểm tra gần nhất. */
export function securityHoldLines(h: SecurityHold | null): string[] {
  if (!h) return ['Khoản bảo đảm: chưa giữ khoản nào'];
  const where = h.ledger === 'SANDBOX' ? ' (sổ thử nghiệm, ví không bị trừ)' : '';
  if (h.state === 'RELEASED') {
    return [`Khoản bảo đảm: ${vnd(h.amountVnd)} · Đã trả lại${h.releasedAt ? ` lúc ${formatCooperationTime(h.releasedAt)}` : ''}${where}`];
  }
  const lines = [`Khoản bảo đảm: ${vnd(h.amountVnd)} · Đang giữ${where}`];
  if (h.pendingReason) lines.push(`Chưa trả vì ${PENDING_TEXT[h.pendingReason]}.`);
  if (h.lastCheckedAt) lines.push(`Kiểm tra gần nhất: ${formatCooperationTime(h.lastCheckedAt)}`);
  if (h.reviewRequired) lines.push('FixHome đang xem lại mức bảo đảm. Bạn không bị thu thêm.');
  return lines;
}

export function returnStatusText(r: ReturnRequest): string {
  switch (r.status) {
    case 'REQUESTED': return 'Đã gửi, đang chờ FixHome xem xét';
    case 'NEEDS_INFO': return 'FixHome cần bạn bổ sung thông tin';
    case 'APPROVED': return 'Đã được duyệt quay lại';
    default: return 'Chưa được duyệt';
  }
}

/**
 * V5: the terms the technician may accept for this preview: sent by the server, complete, and of the same version the
 * preview carries. Anything else keeps the confirmation locked; status and receipts stay readable.
 */
export function termsFor(terms: CooperationTerms | null | undefined, policyVersion: string | null | undefined): CooperationTerms | null {
  return terms && policyVersion && terms.version === policyVersion ? terms : null;
}
