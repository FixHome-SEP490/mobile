// Pure rules for the multi-device visit screens (web CustomerVisitPage / CustomerOrdersPage parity).
import type { ToneName } from '../../constants/theme';
import { isOrderWorkStopped } from '../../api/order-work-stopped';
import type { Visit, VisitCheckout, VisitDeviceCharge, VisitDeviceState, VisitGroupReadStatus, VisitInspectionFee } from '../../api/visit-groups.api';
import { formatVnd } from '../../utils/format';

/** Label and tone of a visit row in a list; same wording as the web. */
export const VISIT_STATUS: Record<VisitGroupReadStatus, { label: string; tone: ToneName }> = {
  submitted: { label: 'Đang chờ xử lý', tone: 'info' },
  matching: { label: 'Đang tìm thợ', tone: 'warning' },
  no_technician: { label: 'Chưa có thợ phù hợp', tone: 'neutral' },
  accepted: { label: 'Đã nhận lịch', tone: 'violet' },
  en_route: { label: 'Đang di chuyển', tone: 'warning' },
  under_repair: { label: 'Đang sửa chữa', tone: 'repair' },
  completed: { label: 'Hoàn thành', tone: 'success' },
  cancelled: { label: 'Đã hủy', tone: 'neutral' },
  failed: { label: 'Có thiết bị chưa sửa', tone: 'danger' },
  quote_declined: { label: 'Có báo giá chưa được nhận', tone: 'neutral' },
  mixed: { label: 'Kết quả nhiều trạng thái', tone: 'info' },
};

export const UNKNOWN_VISIT_STATUS = { label: 'Trạng thái chưa xác định', tone: 'neutral' } as const;

export function visitStatusView(status: string): { label: string; tone: ToneName } {
  return VISIT_STATUS[status as VisitGroupReadStatus] ?? UNKNOWN_VISIT_STATUS;
}

/**
 * What a visit row shows. Backend keeps a visit `under_repair` until it is paid, but once every device has been handed over
 * (`completionRequestedAt`) the work is done and only the payment is awaited, as for a single order.
 * `orders` must be every device's order that is still live; with none, or one not yet handed over, the server label stands.
 */
export function visitDisplayView(status: string, orders: readonly { completionRequestedAt?: string | null }[]): { label: string; tone: ToneName } {
  if (status === 'under_repair' && orders.length > 0 && orders.every((o) => !!o.completionRequestedAt)) return { label: 'Chờ thanh toán', tone: 'warning' };
  return visitStatusView(status);
}

export const VISIT_DEVICE_STATE_LABEL: Record<VisitDeviceState, string> = {
  succeeded: 'Đã sửa xong',
  failed: 'Không sửa được, không tính tiền sửa',
  quote_declined: 'Bạn không duyệt báo giá, không tính tiền',
  cancelled: 'Đã hủy',
  open: 'Đang xử lý',
  interrupted: 'Đã dừng sửa · Tiền cũ cần đối soát',
};

/**
 * State of one device. A refused quote says "không tính tiền" only while no inspection fee is due or paid
 * for the visit; otherwise the state alone, the fee being shown once in the visit summary.
 */
export function visitDeviceStateLabel(state: VisitDeviceState, charge?: VisitDeviceCharge, fee?: Pick<VisitInspectionFee, 'status'> | null): string {
  if (state === 'quote_declined' && (charge === 'inspection' || fee?.status === 'due' || fee?.status === 'paid')) return 'Bạn không duyệt báo giá';
  return VISIT_DEVICE_STATE_LABEL[state];
}

/** The one summary line of the visit's inspection fee, from the server only; null when there is none. */
export function visitInspectionFeeLine(fee: VisitInspectionFee | null | undefined): string | null {
  switch (fee?.status) {
    case 'due': return `Phí kiểm tra ${formatVnd(fee.amountVnd)}`;
    case 'paid': return 'Đã thanh toán phí kiểm tra';
    case 'included_in_labor': return 'Phí kiểm tra đã nằm trong tiền công';
    case 'pending': return 'Phí kiểm tra (nếu có) được xác định khi mọi thiết bị có kết quả';
    default: return null;
  }
}

/** Same gate as the order screen: the technician is on the way and an official quotation waits for the customer. */
export function needsQuoteDecision(order: { status?: string; quotation?: { status?: string } | null; workStopped?: boolean; operationalDisposition?: string | null } | null | undefined): boolean {
  return !!order && !isOrderWorkStopped(order) && String(order.status).toUpperCase() === 'EN_ROUTE' && String(order.quotation?.status).toUpperCase() === 'SENT';
}

/** Whether the visit's checkout is known: a failed read is not an empty checkout. */
export type VisitCheckoutStatus = 'loading' | 'error' | 'ready';

/**
 * The visit read alone proves that no technician has taken it: every device still waits for one, nobody accepted an
 * invitation and no order is known. Only then may the customer act without the checkout.
 */
export function visitBeforeAssignment(visit: Visit, checkout: VisitCheckout | null): boolean {
  return visit.items.length > 0
    && visit.items.every(({ booking }) => !!booking && ['SUBMITTED', 'MATCHING', 'CLOSED'].includes(String(booking.status).toUpperCase())
      && !booking.serviceOrderId && !(booking.invitations ?? []).some((invitation) => invitation.status === 'ACCEPTED'))
    && !(checkout?.devices ?? []).some((device) => device.serviceOrderId);
}

export interface VisitActionInput {
  visit: Visit;
  /** The last checkout read; it may be older than a failed refresh. */
  checkout: VisitCheckout | null;
  checkoutStatus: VisitCheckoutStatus;
  /** Status of each device's order, read one by one; null while they are still being read. */
  orderStatuses: Record<string, string> | null;
  /** True when at least one device order could not be read. */
  orderReadIncomplete: boolean;
}

export interface VisitActions {
  canChooseTechnician: boolean;
  canReschedule: boolean;
  canCancel: boolean;
  /** Some technician already holds the visit (an order exists for a device). */
  held: boolean;
}

/** Decides what the customer may try; the server repeats every check. Unknown order progress blocks reschedule and cancel. */
export function visitActions({ visit, checkout, checkoutStatus, orderStatuses, orderReadIncomplete }: VisitActionInput): VisitActions {
  const beforeAssignment = checkoutStatus !== 'ready' && visitBeforeAssignment(visit, checkout);
  const cancelled = visit.status === 'cancelled';
  const unknown = checkoutStatus !== 'ready' && !beforeAssignment;
  const held = (checkout?.devices ?? []).some((device) => device.serviceOrderId);
  const lead = visit.items.find((item) => item.booking?.id === visit.leadBookingId)?.booking ?? null;
  const matchingState = String(lead?.status ?? 'SUBMITTED').toUpperCase();
  const rescheduled = visit.items.some((item) => (item.booking?.rescheduleCount ?? 0) >= 1);
  const repairStarted = (checkout?.devices ?? []).some((device) => device.state !== 'open')
    || (!beforeAssignment && (orderStatuses === null || orderReadIncomplete))
    || Object.values(orderStatuses ?? {}).some((status) => String(status).toUpperCase() === 'UNDER_REPAIR');
  return {
    held,
    canChooseTechnician: !cancelled && !unknown && !held && ['SUBMITTED', 'CLOSED'].includes(matchingState),
    canReschedule: !cancelled && !unknown && !rescheduled && !repairStarted,
    canCancel: !cancelled && !unknown && !repairStarted,
  };
}

/** Label of one device on the visit screen. `quoteWaiting` = its quotation waits for the customer. */
export function visitDeviceStatusText(args: {
  visit: Visit;
  deviceState: VisitDeviceState | undefined;
  hasOrder: boolean;
  quoteWaiting: boolean;
  leadStatus: string | undefined;
  /** What the device's own order shows ("Đang sửa chữa", "Đã đến nơi"…), the same label as everywhere else. */
  orderLabel?: string;
  /** The device's charge and the visit's inspection fee, from the checkout. */
  charge?: VisitDeviceCharge;
  inspectionFee?: Pick<VisitInspectionFee, 'status'> | null;
}): string {
  const { visit, deviceState, hasOrder, quoteWaiting, leadStatus, orderLabel } = args;
  // The child outcome is more specific than the parent: a failed repair is not a customer cancellation.
  if (deviceState && deviceState !== 'open') return visitDeviceStateLabel(deviceState, args.charge, args.inspectionFee);
  if (deviceState === 'open' && quoteWaiting) return 'Chờ bạn duyệt báo giá';
  if (visit.status === 'cancelled') return 'Đã hủy';
  if (hasOrder) return orderLabel ?? VISIT_DEVICE_STATE_LABEL.open;
  const state = String(leadStatus ?? 'SUBMITTED').toUpperCase();
  if (state === 'MATCHING') return 'Đang chờ thợ nhận';
  if (state === 'MATCHED') return 'Đã ghép kỹ thuật viên cho lượt';
  if (state === 'CLOSED') return 'Chưa có thợ nhận';
  return 'Chưa chọn thợ';
}

/**
 * What the visit costs. The server's `total` is what is still due (a due inspection fee included), so it is 0 once
 * paid; then the repaired devices' amounts, plus the inspection fee the server reports paid, are the total.
 */
export const visitGrandTotal = (checkout: Pick<VisitCheckout, 'paid' | 'total' | 'devices' | 'inspectionFee'>): number =>
  checkout.paid
    ? checkout.devices.filter((d) => d.state === 'succeeded').reduce((sum, d) => sum + d.amount, 0)
      + (checkout.inspectionFee?.status === 'paid' ? checkout.inspectionFee.amountVnd : 0)
    : checkout.total;

export type VisitPayMethod = 'wallet' | 'vnpay' | 'cash';
export type VisitCheckoutState = 'waiting' | 'paid' | 'pending_cash' | 'zero_due' | 'wallet_short' | 'vnpay' | 'ready';

/** VNPay takes at least 5.000 ₫. */
export const VNPAY_MIN_VND = 5000;
/** What is still to pay for the visit: the server's amount due once a guarantee was taken off, else its `total`. */
export const visitDue = (checkout: Pick<VisitCheckout, 'total' | 'guaranteeAppliedVnd' | 'amountDueVnd'>): number =>
  checkout.guaranteeAppliedVnd && checkout.amountDueVnd !== undefined ? checkout.amountDueVnd : checkout.total;

/** The visit has a bill but the guarantee pays all of it: the server closes it by itself, nobody pays or confirms 0 đ. */
export const VISIT_GUARANTEE_COVERS_TEXT = 'Khoản đảm bảo đã đủ trả hóa đơn của cả lượt, bạn không cần trả thêm. Hệ thống đang ghi nhận.';

export const vnpayAllowed = (total: number): boolean => total >= VNPAY_MIN_VND;

/** `cash: false` when the server takes no cash for what is due (see inspectionCashOffered). */
export function visitPayMethods(total: number, cash = true): VisitPayMethod[] {
  return (['wallet', 'vnpay', 'cash'] as VisitPayMethod[]).filter((m) => (m !== 'vnpay' || vnpayAllowed(total)) && (m !== 'cash' || cash));
}
/**
 * Cash for the inspection fee of refused quotes. Cash requests are for repairs only: with cash-first on the server refuses one for
 * this fee, so cash is offered only once the server said cash-first is off (null = not read yet or unreadable).
 */
export const inspectionCashOffered = (cashFirstEnabled: boolean | null): boolean => cashFirstEnabled === false;
export const INSPECTION_NO_CASH_TEXT = 'Phí kiểm tra không nhận tiền mặt. Bạn thanh toán bằng ví FixHome hoặc VNPay.';

export function resolveVisitCheckoutState(checkout: VisitCheckout | null, method: VisitPayMethod, walletBalance: number | null): VisitCheckoutState {
  if (checkout?.paid) return 'paid';
  if (!checkout || checkout.waiting > 0 || !checkout.ready) return 'waiting';
  if (checkout.pendingCash) return 'pending_cash';
  if (checkout.total <= 0) return 'zero_due';
  if (method === 'wallet' && walletBalance !== null && walletBalance < checkout.total) return 'wallet_short';
  if (method === 'vnpay' && vnpayAllowed(checkout.total)) return 'vnpay';
  return 'ready';
}

/** Whole-visit payment can start only when every device has its result and nothing else is pending. */
export const canStartVisitPayment = (state: VisitCheckoutState): boolean => state === 'ready' || state === 'vnpay' || state === 'wallet_short';

/**
 * Where the whole visit is on the five steps shared with a single order: choosing the technician, waiting for them,
 * repairing, then paying once for every device.
 */
export function visitStep(input: { payState: string; orderStatuses: Record<string, string> | null }): 2 | 3 | 4 | 5 {
  if (['ready', 'vnpay', 'wallet_short', 'pending_cash', 'paid', 'zero_due'].includes(input.payState)) return 5;
  const statuses = Object.values(input.orderStatuses ?? {}).map((status) => String(status).toUpperCase());
  if (statuses.some((status) => status === 'UNDER_REPAIR')) return 4;
  return statuses.length > 0 ? 3 : 2;
}
