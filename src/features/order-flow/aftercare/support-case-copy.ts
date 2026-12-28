import type { MySupportCase, SupportCaseNextStep } from '../../../api/support-cases.api';

/** Shared wording for support cases on the order screens (list, detail, the order's support card). */
export const caseTypeLabel: Record<string, string> = { matching_exhausted: 'Chưa tìm được kỹ thuật viên', arrival_abnormal: 'Vấn đề khi kỹ thuật viên đến', cash_non_response: 'Chưa xác nhận tiền mặt', cash_mismatch: 'Sai lệch tiền mặt', cancellation_review: 'Xem xét hủy đơn', parts_dispute: 'Tranh chấp linh kiện', warranty_dispute: 'Vấn đề bảo hành', mid_job_interruption: 'Gián đoạn công việc', property_damage: 'Tài sản bị ảnh hưởng', quality: 'Chất lượng sửa chữa', pricing_dispute: 'Tranh chấp chi phí', conduct: 'Ứng xử', other: 'Nội dung khác', technician_replacement: 'Đổi kỹ thuật viên', quote_dispute: 'Tranh chấp báo giá' };
/** The type a case is shown with: a disputed additional cost is not a disputed quotation (SM-03). */
export const caseKindLabel = (item: Pick<MySupportCase, 'caseType' | 'target'>): string =>
  (item.target?.type === 'ADDITIONAL_COST' ? 'Chi phí phát sinh' : caseTypeLabel[item.caseType] || 'Yêu cầu hỗ trợ');
export const caseStatusLabel: Record<string, string> = { open: 'Đang mở', in_review: 'Đang được xem xét', resolved: 'Đã xử lý', rejected: 'Không được chấp nhận' };

const NEXT_STEP_TEXT: Record<SupportCaseNextStep, string> = {
  WAIT_FOR_REVIEW: 'FixHome đang xem yêu cầu của bạn',
  BEING_HANDLED: 'FixHome đang xử lý',
  CONFIRM_PROPOSAL: 'Cần bạn trả lời phương án của FixHome',
  CONFIRM_REBOOK: 'Cần bạn đặt lịch mới để tiếp tục',
  WAIT_FOR_TECHNICIAN: 'Đang chờ kỹ thuật viên nhận lịch mới',
  VIEW_NEW_ORDER: 'Đã có đơn sửa chữa mới',
  VIEW_RESULT: 'Đã có kết quả',
};

/** "Đang chờ ai": from the server's nextStep; an older server without it falls back to the status. */
export function supportCaseWaitingText(item: Pick<MySupportCase, 'status' | 'nextStep'>): string {
  if (item.nextStep) return NEXT_STEP_TEXT[item.nextStep];
  if (item.status === 'open') return NEXT_STEP_TEXT.WAIT_FOR_REVIEW;
  if (item.status === 'in_review') return NEXT_STEP_TEXT.BEING_HANDLED;
  return NEXT_STEP_TEXT.VIEW_RESULT;
}

const isOpen = (item: Pick<MySupportCase, 'status'>) => item.status === 'open' || item.status === 'in_review';

/** The case the order's card shows: the newest still-open case, otherwise the newest case. */
export function pickCardCase<T extends Pick<MySupportCase, 'status' | 'createdAt'>>(rows: readonly T[]): T | null {
  const newest = (list: readonly T[]) => [...list].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null;
  return newest(rows.filter(isOpen)) ?? newest(rows);
}
