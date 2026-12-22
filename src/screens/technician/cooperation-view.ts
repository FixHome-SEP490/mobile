// Câu chữ màn "Hợp tác với FixHome" (V3 C). Tách khỏi màn để test được và dùng lại.
import type { ExitPreview, ExitReasonCode, ExitReceipt, Obligations, ReturnRequest } from '../../api/technician-cooperation.api';

export const EXIT_REASON_LABEL: Record<ExitReasonCode, string> = {
  TEMPORARY_BREAK: 'Nghỉ tạm',
  CHANGE_JOB: 'Chuyển việc',
  OTHER: 'Lý do khác',
};

const vnd = (n: number) => `${n.toLocaleString('vi-VN')} đ`;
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

/** Khoản bảo đảm ở bước xem trước. */
export function previewReserveText(r: ExitPreview['reserve']): string {
  if (r.status === 'NOT_APPLIED') return r.amountVnd > 0 ? `Khoản bảo đảm: ${vnd(r.amountVnd)} · Chưa áp dụng` : 'Khoản bảo đảm: Chưa áp dụng';
  if (r.status === 'UNKNOWN') return `Khoản bảo đảm: ${vnd(r.amountVnd)} · Chưa xác minh`;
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

export function returnStatusText(r: ReturnRequest): string {
  switch (r.status) {
    case 'REQUESTED': return 'Đã gửi, đang chờ FixHome xem xét';
    case 'NEEDS_INFO': return 'FixHome cần bạn bổ sung thông tin';
    case 'APPROVED': return 'Đã được duyệt quay lại';
    default: return 'Chưa được duyệt';
  }
}

/**
 * V4b M4: where the technician reads the official exit terms of one policy version, before ticking "Tôi đã đọc". Only a
 * source the owner approved for that exact version goes here; the app never writes terms of its own. While a version has
 * no entry, the confirmation stays locked (BLOCKED_TERM_SOURCE); status and receipts stay readable.
 */
export const COOPERATION_TERM_SOURCES: Readonly<Record<string, { url: string }>> = {};

export function cooperationTermSource(policyVersion: string | null | undefined): { url: string } | null {
  if (!policyVersion) return null;
  const source = COOPERATION_TERM_SOURCES[policyVersion];
  return source && /^https:\/\//.test(source.url) ? source : null;
}
