import type { TechnicianWarrantyClaim } from '../../../api/technician-warranty.api';
import { canDepartNow } from '../../../utils/booking-session';
import { isCustomerCancelledClaim } from '../../../screens/technician/warranty/technician-warranty-groups';

export interface WarrantyStepperStep { n: number; label: string; state: 'done' | 'current' | 'todo' }

/** The steps of a warranty visit matching the technician web flow; rejected claims keep only occurred steps without marking skipped steps done. */
export function warrantyStepperSteps(claim: TechnicianWarrantyClaim, now: number = Date.now()): WarrantyStepperStep[] {
  const proof = claim.visit?.proof ?? null;
  const needsProof = !!proof?.proofRequired;
  if (claim.status === 'rejected') {
    const occurred: WarrantyStepperStep[] = [
      { n: 1, label: 'Đã nhận yêu cầu', state: 'done' },
    ];
    if (proof?.enRouteAt) occurred.push({ n: occurred.length + 1, label: 'Di chuyển', state: 'done' });
    if (claim.visit?.checkedInAt || proof?.arrivalVerifiedAt) {
      occurred.push({ n: occurred.length + 1, label: needsProof ? 'Đến nơi (GPS + khuôn mặt)' : 'Đến nơi', state: 'done' });
    }
    if (claim.visit?.proposedResult) {
      occurred.push({ n: occurred.length + 1, label: needsProof ? 'Ảnh trước và đề xuất kết luận' : 'Kiểm tra và đề xuất kết luận', state: 'done' });
    }
    // A customer's own cancel ends the claim here: no manager conclusion was made.
    if (isCustomerCancelledClaim(claim)) { occurred.push({ n: occurred.length + 1, label: 'Khách đã hủy', state: 'done' }); return occurred; }
    occurred.push({ n: occurred.length + 1, label: 'Quản lý dịch vụ kết luận', state: 'done' });
    if (claim.customerResponse) {
      occurred.push({ n: occurred.length + 1, label: 'Khách xác nhận', state: 'done' });
    }
    occurred.push({ n: occurred.length + 1, label: 'Không được bảo hành', state: 'done' });
    return occurred;
  }

  const stepLast = claim.status === 'resolved';
  const stepAfter = stepLast || ['awaiting_customer', 'disputed'].includes(claim.status);
  const stepWait = stepAfter || claim.status === 'in_progress';
  const stepInspect = stepWait || claim.status === 'inspected';
  const stepArrived = stepInspect || claim.visit?.status === 'checked_in';
  const stepEnRoute = stepArrived || !!proof?.enRouteAt;
  // Accepted, but the technician cannot set out yet (it opens an hour before the appointment): still "accepted", not "on the way".
  const stepAccepted = stepEnRoute || (claim.status !== 'submitted' && (!needsProof || canDepartNow(proof?.departAvailableAt, now)));
  const steps = [
    { n: 1, label: claim.status === 'submitted' ? 'Nhận yêu cầu và hẹn lịch' : 'Đã nhận lịch hẹn', ready: stepAccepted },
    { n: 2, label: 'Di chuyển', ready: stepEnRoute },
    { n: 3, label: needsProof ? 'Đến nơi (GPS + khuôn mặt)' : 'Đến nơi', ready: stepArrived },
    { n: 4, label: needsProof ? 'Ảnh trước và đề xuất kết luận' : 'Kiểm tra và đề xuất kết luận', ready: stepInspect },
    { n: 5, label: 'Chờ quản lý duyệt', ready: stepWait },
    { n: 6, label: 'Đang bảo hành và ảnh sau', ready: stepAfter },
    { n: 7, label: 'Khách xác nhận', ready: stepLast },
  ];
  let marked = false;
  return steps.map(({ n, label, ready }) => {
    if (ready) return { n, label, state: 'done' as const };
    if (!marked) { marked = true; return { n, label, state: 'current' as const }; }
    return { n, label, state: 'todo' as const };
  });
}
