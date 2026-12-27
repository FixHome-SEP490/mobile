import type { WarrantyClaimView } from '../../api/orders.api';
import { SLOT_LABELS } from '../../utils/booking-session';
import { vnDateTimeString } from '../../utils/vn-time';
import { isCustomerCancelledClaim } from '../../features/order-flow/shared/warranty-customer-cancel';

export interface WarrantyTimelineStep { key: string; label: string; note?: string; done: boolean; current: boolean }

const AFTER_CONCLUSION = new Set(['in_progress', 'awaiting_customer', 'disputed', 'resolved', 'rejected']);

/** "2026-12-01" → "01/12/2026" (a calendar day has no timezone). */
export function formatDayKey(key: string): string {
  const [year, month, day] = key.split('-');
  return year && month && day ? `${day}/${month}/${year}` : key;
}

/** "13:00 - 18:00, 01/12/2026" for the session the customer chose; empty on older claims. */
export function chosenSessionLabel(claim: Pick<WarrantyClaimView, 'preferredDate' | 'preferredSlot'>): string {
  return claim.preferredDate && claim.preferredSlot ? `${SLOT_LABELS[claim.preferredSlot]}, ${formatDayKey(claim.preferredDate)}` : '';
}

/** What the customer follows, in the order it happens (same chain the technician walks); the first open step is current. */
export function warrantyTimelineSteps(claim: WarrantyClaimView): WarrantyTimelineStep[] {
  const proof = claim.proof ?? null;
  const accepted = claim.status !== 'submitted';
  const session = chosenSessionLabel(claim);
  const rows: Omit<WarrantyTimelineStep, 'current'>[] = [
    { key: 'submitted', label: 'Đã gửi yêu cầu bảo hành', note: vnDateTimeString(claim.submittedAt), done: true },
    { key: 'accepted', label: accepted ? 'Kỹ thuật viên đã nhận lịch hẹn' : 'Chờ kỹ thuật viên nhận lịch hẹn', note: accepted && (session || claim.inspectionScheduledAt) ? `Hẹn ${session || vnDateTimeString(claim.inspectionScheduledAt!)}` : undefined, done: accepted },
    { key: 'en-route', label: 'Kỹ thuật viên đang trên đường đến', note: proof?.enRouteAt ? vnDateTimeString(proof.enRouteAt) : undefined, done: !!proof?.enRouteAt },
    { key: 'arrived', label: 'Kỹ thuật viên đã đến nơi', note: proof?.arrivedAt ? `${vnDateTimeString(proof.arrivedAt)}${proof.distanceMeters !== null ? ` · cách điểm hẹn khoảng ${Math.round(proof.distanceMeters / 10) * 10} m` : ''}` : undefined, done: !!proof?.arrivedAt },
    { key: 'before', label: 'Ảnh hiện trường trước khi xử lý', done: (proof?.beforePhotos.length ?? 0) > 0 },
    { key: 'conclusion', label: 'Kết luận kiểm tra', done: !!claim.inspection || AFTER_CONCLUSION.has(claim.status) },
    // The conclusion waits for the service manager (status "inspected"); only after approval does the technician work.
    { key: 'approval', label: 'Quản lý dịch vụ duyệt kết luận', done: AFTER_CONCLUSION.has(claim.status) },
    { key: 'after', label: 'Kỹ thuật viên xử lý lại', note: 'Kèm ảnh sau khi bảo hành', done: (proof?.afterPhotos.length ?? 0) > 0 },
    { key: 'done', label: 'Hoàn tất bảo hành', note: claim.resolvedAt ? vnDateTimeString(claim.resolvedAt) : undefined, done: claim.status === 'resolved' || claim.status === 'rejected' },
  ];
  // A visit without field proof has no on-the-way, photo or face steps; showing them would never complete.
  if (!proof) {
    const arrived = !!claim.visitCheckedInAt || AFTER_CONCLUSION.has(claim.status) || claim.status === 'inspected';
    const legacy = rows.filter(row => ['submitted', 'accepted', 'conclusion', 'approval', 'done'].includes(row.key));
    legacy.splice(2, 0, { key: 'arrived', label: 'Kỹ thuật viên đã đến nơi', note: claim.visitCheckedInAt ? vnDateTimeString(claim.visitCheckedInAt) : undefined, done: arrived });
    const open = legacy.findIndex(row => !row.done);
    return legacy.map((row, index) => ({ ...row, current: index === open }));
  }
  const firstOpen = rows.findIndex((row) => !row.done);
  // Accepted but not set out yet: the customer is waiting on an accepted visit, not on a technician already moving.
  const waiting = accepted && !proof.enRouteAt && claim.status === 'accepted';
  return rows.map((row, index) => ({ ...row, current: waiting ? row.key === 'accepted' : index === firstOpen }));
}

const CUSTOMER_STEPS = ['Chờ kỹ thuật viên nhận', 'Chờ đến lịch kiểm tra', 'Kỹ thuật viên kiểm tra', 'Chờ duyệt kết luận', 'Đang bảo hành', 'Xác nhận kết quả'] as const;

/** Where the claim stands for the customer: one name for the screen title and how many of the steps are reached (a closed claim fills the bar). */
export function customerWarrantyStepBar(claim: Pick<WarrantyClaimView, 'status' | 'proof' | 'visitCheckedInAt'> & { resolutionNotes?: string | null }): { label: string; total: number; reached: number } {
  const total = CUSTOMER_STEPS.length;
  switch (String(claim.status).toLowerCase()) {
    case 'submitted': return { label: CUSTOMER_STEPS[0], total, reached: 1 };
    case 'accepted': {
      const there = !!claim.proof?.enRouteAt || !!claim.visitCheckedInAt;
      return { label: CUSTOMER_STEPS[there ? 2 : 1], total, reached: there ? 3 : 2 };
    }
    case 'inspected': return { label: CUSTOMER_STEPS[3], total, reached: 4 };
    case 'in_progress': return { label: CUSTOMER_STEPS[4], total, reached: 5 };
    case 'disputed': return { label: 'Đang xem xét phản đối', total, reached: total - 1 };
    case 'resolved': return { label: 'Đã hoàn tất', total, reached: total };
    case 'rejected': return { label: isCustomerCancelledClaim(claim) ? 'Bạn đã hủy yêu cầu' : 'Không thuộc bảo hành', total, reached: total };
    default: return { label: CUSTOMER_STEPS[5], total, reached: total };
  }
}
