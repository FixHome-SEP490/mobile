// Pure status → display mapping (DS §8.2). Domain-specific: Service Order only.
import type { ToneName } from '../../constants/theme';
import { isOrderWorkStopped, STOPPED_WORK_TITLE } from '../../api/order-work-stopped';

export type StatusIcon =
  | 'ClipboardCheck'
  | 'Navigation'
  | 'Wrench'
  | 'CheckCircle2'
  | 'XCircle'
  | 'HelpCircle'
  | 'AlertTriangle'
  | 'ArrowDown'
  | 'Minus'
  | 'Clock';

export type StatusView = { label: string; tone: ToneName; icon: StatusIcon };

const UNKNOWN: StatusView = { label: 'Trạng thái chưa xác định', tone: 'neutral', icon: 'HelpCircle' };

// IN_PROGRESS is a legacy alias already treated as UNDER_REPAIR by the Jobs filter.
// PENDING_CONFIRMATION is not a ServiceOrderStatus, so it stays "unknown" (DS §8.2).
const SERVICE_ORDER: Record<string, StatusView> = {
  ACCEPTED: { label: 'Đã nhận đơn', tone: 'violet', icon: 'ClipboardCheck' },
  EN_ROUTE: { label: 'Đang di chuyển', tone: 'warning', icon: 'Navigation' },
  UNDER_REPAIR: { label: 'Đang sửa chữa', tone: 'repair', icon: 'Wrench' },
  IN_PROGRESS: { label: 'Đang sửa chữa', tone: 'repair', icon: 'Wrench' },
  COMPLETED: { label: 'Hoàn thành', tone: 'success', icon: 'CheckCircle2' },
  CANCELLED: { label: 'Đã hủy', tone: 'neutral', icon: 'XCircle' },
};

export function serviceOrderStatusView(status: unknown): StatusView {
  return SERVICE_ORDER[String(status ?? '').toUpperCase()] ?? UNKNOWN;
}

/**
 * What to show for an order: the server keeps UNDER_REPAIR until the visit is paid, but once the technician has handed over
 * (`completionRequestedAt`) the work is done and only the payment is awaited.
 */
export function serviceOrderDisplayView(order: { status?: unknown; completionRequestedAt?: string | null; handoverUpdateRequestedAt?: string | null; arrivalVerified?: boolean; workStopped?: boolean; operationalDisposition?: string | null }): StatusView {
  // Stopped on site: the server keeps EN_ROUTE / UNDER_REPAIR for history, so say what happened instead.
  if (isOrderWorkStopped(order)) return { label: STOPPED_WORK_TITLE, tone: 'neutral', icon: 'XCircle' };
  const status = String(order.status ?? '').toUpperCase();
  // One check-in covers the order: it stays EN_ROUTE until the photo and quote are done, but the technician is already there.
  if (status === 'EN_ROUTE' && order.arrivalVerified) return { label: 'Đã đến nơi', tone: 'warning', icon: 'Navigation' };
  // The customer asked for the declared parts to be updated: the handover is reopened, so it is neither "repairing" nor "awaiting payment".
  if (status === 'UNDER_REPAIR' && !order.completionRequestedAt && order.handoverUpdateRequestedAt) return { label: 'Chờ cập nhật linh kiện', tone: 'warning', icon: 'Clock' };
  return status === 'UNDER_REPAIR' && order.completionRequestedAt
    ? { label: 'Chờ thanh toán', tone: 'warning', icon: 'Clock' }
    : serviceOrderStatusView(order.status);
}

// Booking domain (DS §8.3). Labels kept as the customer list already shows them.
const BOOKING: Record<string, StatusView> = {
  SUBMITTED: { label: 'Đã gửi yêu cầu', tone: 'info', icon: 'ClipboardCheck' },
  MATCHING: { label: 'Đang tìm kỹ thuật viên', tone: 'warning', icon: 'Clock' },
  MATCHED: { label: 'Đã ghép kỹ thuật viên', tone: 'success', icon: 'CheckCircle2' },
  CONFIRMED: { label: 'Đã xác nhận', tone: 'info', icon: 'ClipboardCheck' },
  CLOSED: { label: 'Chưa có thợ nhận', tone: 'neutral', icon: 'Minus' },
  CANCELLED: { label: 'Đã hủy', tone: 'neutral', icon: 'XCircle' },
};

export function bookingStatusView(status: unknown): StatusView {
  return BOOKING[String(status ?? '').toUpperCase()] ?? UNKNOWN;
}

const URGENCY: Record<string, StatusView> = {
  EMERGENCY: { label: 'Khẩn cấp', tone: 'danger', icon: 'AlertTriangle' },
  CRITICAL: { label: 'Khẩn cấp', tone: 'danger', icon: 'AlertTriangle' },
  HIGH: { label: 'Cao', tone: 'warning', icon: 'AlertTriangle' },
  NORMAL: { label: 'Bình thường', tone: 'info', icon: 'Minus' },
  MEDIUM: { label: 'Bình thường', tone: 'info', icon: 'Minus' },
  LOW: { label: 'Thấp', tone: 'neutral', icon: 'ArrowDown' },
};

/** Unknown urgency keeps the server text (never a raw-enum-as-success guess). */
export function urgencyView(urgency: unknown): StatusView {
  const raw = String(urgency ?? '');
  return URGENCY[raw.toUpperCase()] ?? { label: raw || 'Chưa xác định', tone: 'neutral', icon: 'HelpCircle' };
}
