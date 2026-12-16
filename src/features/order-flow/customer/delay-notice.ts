import type { DelayDecision, DelayReasonCode, ServiceOrderItem } from '../../../api/orders.api';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { isSameVnDay, vnDateTimeString, vnTimeString } from '../../../utils/vn-time';

/** PO 31/10/2026: the technician still on another job told the customer this order will start late. */
const REASON_TEXT: Record<DelayReasonCode, string> = {
  new_fault_found: 'phát sinh lỗi thêm',
  waiting_parts: 'chờ linh kiện',
  repair_longer: 'sửa lâu hơn dự kiến',
  other: 'lý do khác',
};

export function delayReasonText(code: DelayReasonCode | null | undefined): string {
  return (code && REASON_TEXT[code]) || REASON_TEXT.other;
}

export type DelayNoticeState =
  | { kind: 'ask'; minutes: number; reason: string }
  | { kind: 'waiting'; minutes: number; waitUntil: string | null }
  | null;

/**
 * What the customer sees for an order the technician reported late. Only an order still waiting for the
 * technician can be answered; once the customer answered "wait" it shows as a reminder, and any other
 * answer already changed the order itself.
 */
export function delayNoticeState(order: Pick<ServiceOrderItem, 'status' | 'delayNotice' | 'arrivalVerified'>): DelayNoticeState {
  const notice = order.delayNotice;
  // Once the technician has checked in there is nothing left to answer, and the Backend refuses an answer.
  if (!notice || order.arrivalVerified || !['ACCEPTED', 'EN_ROUTE'].includes(String(order.status))) return null;
  if (notice.decision === null) return { kind: 'ask', minutes: notice.minutes, reason: delayReasonText(notice.reasonCode) };
  return notice.decision === 'wait' ? { kind: 'waiting', minutes: notice.minutes, waitUntil: notice.waitUntil ?? null } : null;
}

/** Nobody answered yet: the order is still cancelled on the original appointment time. Same sentence on the web. */
export const DELAY_UNANSWERED_NOTE = 'Nếu bạn chưa chọn, đơn có thể bị hủy tự động theo giờ hẹn ban đầu.';
export const VISIT_SWITCH_NOTE = 'Muốn đổi kỹ thuật viên cho cả lượt, hãy liên hệ hỗ trợ.';

/** What the customer reads after choosing to wait: the agreed time, and once it has passed, that it has. */
export function delayWaitingText(state: { minutes: number; waitUntil: string | null }, now: number = Date.now()): { text: string; overdue: boolean } {
  const until = state.waitUntil ? Date.parse(state.waitUntil) : NaN;
  if (!Number.isFinite(until)) return { text: `Bạn đã chọn đợi thêm. Kỹ thuật viên có thể tới trễ khoảng ${state.minutes} phút.`, overdue: false };
  const at = isSameVnDay(until, now) ? vnTimeString(until, { hour: '2-digit', minute: '2-digit' }) : vnDateTimeString(until);
  return until > now
    ? { text: `Bạn đã đồng ý đợi đến ${at}.`, overdue: false }
    : { text: `Đã quá giờ kỹ thuật viên báo (${at}). Nếu kỹ thuật viên chưa tới, hãy liên hệ hỗ trợ.`, overdue: true };
}

export interface DelayChoice { decision: DelayDecision; label: string; confirmTitle: string; confirmText: string | null }

export const DELAY_CHOICES: DelayChoice[] = [
  { decision: 'wait', label: 'Đợi thêm', confirmTitle: '', confirmText: null },
  {
    decision: 'switch',
    label: 'Chọn kỹ thuật viên khác',
    confirmTitle: 'Chọn kỹ thuật viên khác?',
    confirmText: 'Kỹ thuật viên hiện tại sẽ rời đơn này. Dịch vụ, giá và lịch hẹn giữ nguyên, bạn chọn người khác ngay sau đó.',
  },
  {
    decision: 'cancel',
    label: 'Hủy đơn, không mất phí',
    confirmTitle: 'Hủy đơn này?',
    confirmText: 'Đơn bị hủy, bạn không mất phí và không bị trừ điểm uy tín.',
  },
];

/** A visit of several devices is waited for or cancelled as a whole; the Backend refuses another technician for one device. */
export const VISIT_DELAY_CHOICES: DelayChoice[] = [
  DELAY_CHOICES[0],
  {
    decision: 'cancel',
    label: 'Hủy cả lượt, không mất phí',
    confirmTitle: 'Hủy cả lượt sửa?',
    confirmText: 'Tất cả thiết bị trong lượt bị hủy, bạn không mất phí và không bị trừ điểm uy tín.',
  },
];

export const delayDecisionError = (err: unknown): string => extractApiErrorMessage(err, 'Chưa gửi được lựa chọn. Vui lòng thử lại.');
