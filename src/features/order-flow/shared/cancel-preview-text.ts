import { cancelInspectionFeeNote } from '../../../api/inspection-fee.api';
import { formatVnd } from '../../../utils/format';
import type { CancelPreview } from '../../../api/cancel-preview.api';

const BLOCKED: Record<string, string> = {
  ALREADY_CANCELLED: 'Đơn đã được hủy trước đó.',
  VISIT_ALREADY_CANCELLED: 'Lượt sửa đã được hủy trước đó.',
  VISIT_GROUP_USE_VISIT_CANCEL: 'Đơn thuộc lượt nhiều thiết bị, cần hủy cả lượt.',
  STAFF_UNDER_REPAIR_USE_RESOLVE: 'Đơn đang sửa, cần xử lý qua Yêu cầu hỗ trợ.',
  CUSTOMER_UNDER_REPAIR: 'Thợ đang sửa nên chưa hủy được. Vui lòng liên hệ hỗ trợ.',
  TECHNICIAN_ARRIVED: 'Bạn đã đến nơi nên không rút khỏi đơn được.',
  ONSITE_INTERRUPTION: 'Đơn đang có sự cố tại nơi sửa, cần quản lý xử lý.',
  STATE_NOT_CANCELLABLE: 'Trạng thái đơn hiện không cho phép hủy.',
  MULTIPLE_ACTIVE_ASSIGNMENTS: 'Đơn đang có nhiều thợ cùng nhận, cần quản lý kiểm tra trước.',
  MANAGER_REVIEW_REQUIRED: 'Đơn cần quản lý xem xét trước khi hủy.',
};
const RULE: Record<string, string> = {
  CUSTOMER_CANCEL_HELD_ORDER: 'Thợ đã nhận đơn này.',
  CUSTOMER_CANCEL_WAITING_REPLACEMENT: 'Đơn đang chờ thợ thay thế.',
  TECHNICIAN_WITHDRAWAL: 'Bạn rút khỏi đơn đã nhận.',
  TECHNICIAN_REPLACEMENT_REPORTED: 'Bạn đã báo cần thợ khác nên không bị trừ điểm.',
  STAFF_CANCEL_NO_POINTS: 'Không trừ điểm uy tín.',
  NO_TECHNICIAN_YET: 'Chưa có thợ nhận nên không trừ điểm.',
  NO_POINTS: 'Không trừ điểm uy tín.',
};

export const CANCEL_STALE_TEXT = {
  changed: 'Thông tin vừa thay đổi, vui lòng xem lại và xác nhận lần nữa.',
  unchanged: 'Chưa hủy được. Vui lòng xác nhận lại.',
  reload_failed: 'Thông tin vừa thay đổi, chưa tải lại được. Vui lòng thử lại.',
} as const;

/** Why the server does not allow the cancel; empty when it does. */
export function cancelBlockedText(preview: CancelPreview | null): string {
  if (!preview || preview.allowed) return '';
  return BLOCKED[String(preview.blockedReason ?? '')] ?? 'Hiện chưa hủy được đơn này.';
}

/** What cancelling would do, one line each, in the words of the server's rule. Unknown points are said to be unknown, never 0. */
export function cancelPreviewLines(preview: CancelPreview | null, audience: 'customer' | 'technician'): string[] {
  if (!preview?.allowed) return [];
  const lines: string[] = [];
  if (audience === 'customer') {
    const visit = preview.scope === 'visit_group';
    lines.push(preview.technicianHolds ? `Đang có thợ giữ ${visit ? 'lượt' : 'đơn'} này.` : `Hiện chưa có thợ giữ ${visit ? 'lượt' : 'đơn'} này.`);
  }
  const penalty = preview.penalty;
  const rule = penalty?.rule ? RULE[penalty.rule] ?? '' : '';
  if (!penalty) lines.push('Hủy có thể bị trừ điểm uy tín của bạn.');
  else if (!penalty.applies) lines.push(rule || 'Không trừ điểm uy tín.');
  else if (!penalty.penaltyKnown || penalty.delta === null) lines.push('Chưa xác định được số điểm uy tín bị trừ.');
  else {
    lines.push(`Trừ ${-penalty.delta} điểm uy tín: ${penalty.pointsBefore} → ${penalty.pointsAfter}.`);
    const c = penalty.consequence;
    if (c?.kind === 'suspend') lines.push(`Tài khoản sẽ tạm khóa ${c.target === 'booking' ? 'đặt lịch' : 'nhận việc'} ${c.label}.`);
    if (c?.kind === 'lock') lines.push('Tài khoản sẽ bị khóa.');
  }
  if (audience === 'customer') {
    if (preview.waivers.some((w) => w.available)) lines.push('Thợ đã báo trễ hẹn: bạn có thể trả lời thông báo đó để hủy mà không bị trừ điểm.');
    if (preview.guarantee) {
      const amount = formatVnd(preview.guarantee.amountVnd);
      lines.push(preview.guarantee.outcome === 'RELEASE' ? `Khoản đảm bảo ${amount} được trả đủ về ví.` : `Khoản đảm bảo ${amount} sẽ chờ FixHome xem xét, chưa tự động bị thu.`);
    }
    const fee = cancelInspectionFeeNote(preview);
    if (fee) lines.push(fee);
  }
  return lines;
}
