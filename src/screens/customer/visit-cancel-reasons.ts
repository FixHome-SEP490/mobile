import type { CustomerBookingInvitation } from '../../api/bookings.api';
import { validateDescriptionText } from '../../utils/input-validation';

/**
 * Bug 450: why the customer cancels the whole visit, saved with the cancellation (BR-032). The list is only a quick
 * choice for the customer; the server stores the text. Same cap as the server (2000).
 */
export const VISIT_CANCEL_REASONS = [
  'Tôi muốn đổi sang thời gian khác',
  'Thiết bị đã hoạt động lại hoặc đã được sửa',
  'Tôi không còn nhu cầu sửa',
  'Tôi đặt nhầm thông tin',
] as const;
export const VISIT_CANCEL_OTHER = 'Lý do khác';
export const VISIT_CANCEL_REASON_MAX = 2000;

export type VisitCancelChoice = (typeof VISIT_CANCEL_REASONS)[number] | typeof VISIT_CANCEL_OTHER;

export function resolveVisitCancelReason(choice: VisitCancelChoice | null, otherText: string): { reason: string } | { error: string } {
  if (!choice) return { error: 'Chọn lý do hủy lượt sửa.' };
  if (choice !== VISIT_CANCEL_OTHER) return { reason: choice };
  const text = otherText.trim();
  if ([...text].length < 5) return { error: 'Nhập lý do hủy, ít nhất 5 ký tự.' };
  if ([...text].length > VISIT_CANCEL_REASON_MAX) return { error: `Lý do hủy tối đa ${VISIT_CANCEL_REASON_MAX} ký tự.` };
  if (validateDescriptionText(text)) return { error: 'Lý do hủy cần có chữ hoặc số, không chỉ emoji hay ký hiệu.' };
  return { reason: text };
}

/** Bug 450: a cancelled visit still names the technician who had accepted it, from the lead booking's invitations. */
export function acceptedInvitationTechnician(invitations: readonly CustomerBookingInvitation[] | null | undefined): { fullName: string } | null {
  const accepted = (invitations ?? []).find((invitation) => invitation.status === 'ACCEPTED' && !!invitation.technician?.fullName?.trim());
  return accepted ? { fullName: accepted.technician!.fullName.trim() } : null;
}
