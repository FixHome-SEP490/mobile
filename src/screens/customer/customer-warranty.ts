import type {
  RepairHistoryItem,
  ServiceOrderItem,
  WarrantyClaimView,
  WarrantyCoverageItem,
} from '../../api/orders.api';
import { isCustomerCancelledClaim } from '../../features/order-flow/shared/warranty-customer-cancel';
import type { ThemeColors, Tone } from '../../constants/theme';
import { vnDateTimeString } from '../../utils/vn-time';
import { formatVnd } from '../../utils/format';

const FALLBACK_TONES: Record<WarrantyClaimTone, Tone> = {
  success: { bg: '#E7F6F0', fg: '#0E8A5F', text: '#08734F' },
  warning: { bg: '#FEF6E0', fg: '#B07D00', text: '#805B00' },
  info: { bg: '#EAF1FE', fg: '#175CD3', text: '#175CD3' },
  repair: { bg: '#EFF6FF', fg: '#2563EB', text: '#1D4ED8' },
  neutral: { bg: '#EFECE7', fg: '#7D7468', text: '#5C554C' },
};

export type WarrantyCoverageUiStatus = 'ACTIVE' | 'EXPIRED' | 'VOIDED' | 'UNKNOWN';
export type WarrantyClaimTone = 'info' | 'warning' | 'repair' | 'success' | 'neutral';

export interface CustomerWarrantyGroup {
  orderId: string;
  orderCode: string;
  serviceName: string;
  technicianName: string;
  completedAt?: string;
  coverages: WarrantyCoverageItem[];
  claims: WarrantyClaimView[];
}

const CLOSED_CLAIM_STATUSES = new Set(['resolved', 'rejected']);

export const WARRANTY_CLAIM_MIN_TEXT_LENGTH = 10;
export const WARRANTY_CLAIM_MAX_TEXT_LENGTH = 2000;

export function isOpenWarrantyClaim(status: string): boolean {
  return !CLOSED_CLAIM_STATUSES.has(String(status).toLowerCase());
}

/** One claim at a time per order: the technician names the faulty lines at the inspection, the customer names none. */
export function orderHasOpenWarrantyClaim(claims: WarrantyClaimView[]): boolean {
  return (claims ?? []).some((claim) => isOpenWarrantyClaim(claim.status));
}

/** The lines a claim covers, by name ("Công sửa · Thay tụ, Linh kiện · Block"); undefined while the technician has not named any. */
export function claimLineName(
  claim: Pick<WarrantyClaimView, 'warrantyCoverageId' | 'coveredCoverageIds'>,
  coverages: Pick<WarrantyCoverageItem, 'id' | 'itemDescription' | 'note' | 'itemType'>[],
): string | undefined {
  const names = claimLineIds(claim)
    .map((id) => coverages.find((c) => c.id === id))
    .filter((c): c is NonNullable<typeof c> => !!c)
    .map(warrantyCoverageShortName);
  return names.length ? names.join(', ') : undefined;
}

/** The ids of the lines a claim covers. */
export function claimLineIds(claim: Pick<WarrantyClaimView, 'warrantyCoverageId' | 'coveredCoverageIds'>): string[] {
  return claim.coveredCoverageIds?.length ? claim.coveredCoverageIds : claim.warrantyCoverageId ? [claim.warrantyCoverageId] : [];
}

export function warrantyCoverageUiStatus(
  coverage: WarrantyCoverageItem,
  nowMs = Date.now(),
): WarrantyCoverageUiStatus {
  const raw = String(coverage.status ?? '').toUpperCase();
  if (raw === 'VOIDED') return 'VOIDED';
  if (raw === 'EXPIRED') return 'EXPIRED';
  if (raw !== 'ACTIVE') return 'UNKNOWN';
  const expiry = new Date(coverage.expiresAt).getTime();
  if (!Number.isFinite(expiry)) return 'UNKNOWN';
  return expiry <= nowMs ? 'EXPIRED' : 'ACTIVE';
}

export function isWarrantyCoverageClaimable(
  coverage: WarrantyCoverageItem,
  claims: WarrantyClaimView[],
): boolean {
  const status = warrantyCoverageUiStatus(coverage);
  // Past the warranty term there is nothing to claim (PO 22/12/2026): the button stays off instead of promising a late review.
  if (status !== 'ACTIVE') return false;
  return !orderHasOpenWarrantyClaim(claims);
}

/** "Công sửa · Thay tụ", "Linh kiện · Block máy lạnh"; falls back to the note, then "Bảo hành dịch vụ". */
export function warrantyCoverageLabel(coverage: WarrantyCoverageItem): string {
  const name = coverage.itemDescription?.trim();
  if (name) {
    const kind = coverage.itemType === 'labor' ? 'Công sửa' : coverage.itemType === 'parts_equipment' ? 'Linh kiện' : '';
    return kind ? `${kind} · ${name}` : name;
  }
  return coverage.note?.trim() || 'Bảo hành dịch vụ';
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Bảo hành 30 ngày · đến 15/11/2026 · còn 29 ngày", or "Hết hạn 15/11/2026" once it ended. */
export function warrantyCoverageTerm(coverage: WarrantyCoverageItem, nowMs = Date.now()): string {
  const until = formatWarrantyDate(coverage.expiresAt);
  if (warrantyCoverageUiStatus(coverage, nowMs) !== 'ACTIVE') return `Hết hạn ${until}`;
  const days = coverage.warrantyDaysSnapshot ? `Bảo hành ${coverage.warrantyDaysSnapshot} ngày · ` : '';
  const left = Math.max(0, Math.ceil((new Date(coverage.expiresAt).getTime() - nowMs) / DAY_MS));
  return `${days}đến ${until} · còn ${left} ngày`;
}

export function warrantyClaimDisplayMeta(claim: WarrantyClaimView): {
  label: string;
  tone: WarrantyClaimTone;
} {
  if (claim.status === 'awaiting_customer' && claim.customerResponse === 'agreed') {
    return { label: 'Đã đồng ý, chờ quản lý dịch vụ đóng', tone: 'info' };
  }
  if (claim.status === 'submitted' && claim.customerSlotRequired) return { label: 'Cần bạn chọn buổi hẹn mới', tone: 'warning' };
  if (isCustomerCancelledClaim(claim)) return { label: 'Bạn đã hủy yêu cầu', tone: 'neutral' };
  const table: Record<string, { label: string; tone: WarrantyClaimTone }> = {
    submitted: { label: 'Đã gửi yêu cầu', tone: 'info' },
    accepted: { label: 'Kỹ thuật viên đã nhận', tone: 'info' },
    inspected: { label: 'Chờ quản lý dịch vụ duyệt', tone: 'warning' },
    in_progress: { label: 'Đang bảo hành', tone: 'repair' },
    awaiting_customer: { label: 'Chờ bạn phản hồi', tone: 'warning' },
    disputed: { label: 'Đang xem xét phản đối', tone: 'info' },
    resolved: { label: 'Đã hoàn tất bảo hành', tone: 'success' },
    rejected: { label: 'Không được bảo hành', tone: 'neutral' },
  };
  return table[String(claim.status).toLowerCase()] ?? {
    label: 'Trạng thái chưa xác định',
    tone: 'neutral',
  };
}

export function warrantyCustomerPromptCopy(claim: WarrantyClaimView): {
  question: string;
  agree: string;
  dispute: string;
  reason: string;
  agreed: string;
} {
  if (claim.awaitingPrompt === 'completion') {
    return {
      question: 'Kỹ thuật viên báo đã xử lý xong. Lỗi đã được khắc phục chưa?',
      agree: 'Đã khắc phục',
      dispute: 'Vẫn còn lỗi',
      reason: 'Mô tả lỗi vẫn còn',
      agreed: 'Bạn đã xác nhận đã khắc phục. Quản lý dịch vụ sẽ xác nhận và đóng yêu cầu.',
    };
  }
  return {
    question: 'Bạn có đồng ý với kết luận bảo hành không?',
    agree: 'Đồng ý',
    dispute: 'Không đồng ý',
    reason: 'Lý do bạn không đồng ý',
    agreed: 'Bạn đã đồng ý với kết luận. Quản lý dịch vụ sẽ xác nhận và đóng yêu cầu.',
  };
}

export function validateWarrantyText(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed.length < WARRANTY_CLAIM_MIN_TEXT_LENGTH) {
    return `Vui lòng nhập ít nhất ${WARRANTY_CLAIM_MIN_TEXT_LENGTH} ký tự.`;
  }
  if (trimmed.length > WARRANTY_CLAIM_MAX_TEXT_LENGTH) {
    return `Nội dung tối đa ${WARRANTY_CLAIM_MAX_TEXT_LENGTH} ký tự.`;
  }
  return null;
}

export function formatWarrantyDate(value?: string | null): string {
  if (!value) return 'Chưa xác định';
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return 'Chưa xác định';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(parsed);
}

export function historyToWarrantyGroupSeed(row: RepairHistoryItem): Omit<CustomerWarrantyGroup, 'coverages' | 'claims'> {
  return {
    orderId: row.orderId,
    orderCode: row.code,
    serviceName: row.serviceName || 'Dịch vụ sửa chữa',
    technicianName: row.technicianName || 'Kỹ thuật viên FixHome',
    completedAt: row.completedAt,
  };
}

export function orderToWarrantyGroupSeed(order: ServiceOrderItem): Omit<CustomerWarrantyGroup, 'coverages' | 'claims'> {
  return {
    orderId: order.id,
    orderCode: order.code,
    serviceName: order.serviceName || 'Dịch vụ sửa chữa',
    technicianName: order.technician?.fullName || 'Kỹ thuật viên FixHome',
    completedAt: undefined,
  };
}

/** The warranty page of ONE order: the order-flow screen while it runs (dev), the warranty list focused on that order otherwise. */
export function orderWarrantyRoute(orderId: string) {
  return __DEV__
    ? ({ name: 'OrderFlowDevPreview', params: { serviceOrderId: orderId, screen: 'CustomerWarranty' } } as const)
    : ({ name: 'CustomerWarranties', params: { orderId } } as const);
}

export const inspectionResultLabel: Record<string, string> = { covered_workmanship: 'Được bảo hành: lỗi do công sửa chữa', covered_part: 'Được xử lý miễn phí: lỗi do linh kiện', not_covered: 'Không được bảo hành' };
/** The inspection result in the customer's words (the labels above are the technician's and the manager's). */
export const customerInspectionLabel: Record<string, string> = { covered_workmanship: 'Được bảo hành miễn phí: lỗi do công sửa chữa', covered_part: 'Được xử lý miễn phí: lỗi do linh kiện', not_covered: 'Không thuộc phạm vi bảo hành' };
export const notCoveredReasonLabel: Record<string, string> = { customer_misuse: 'Khách sử dụng sai cách', normal_wear: 'Hao mòn thông thường', other_component: 'Lỗi ở bộ phận khác, không phải linh kiện đã thay', not_workmanship_related: 'Không liên quan phần việc đã làm', expired: 'Đã hết hạn bảo hành', cannot_reproduce: 'Không tái hiện được lỗi', customer_unavailable: 'Khách vắng mặt hoặc không cho kiểm tra', third_party_repair: 'Người khác đã sửa hoặc vệ sinh sau đó', force_majeure: 'Thiên tai, cháy nổ, sét đánh', transport_damage: 'Hỏng khi vận chuyển', part_defect: 'Linh kiện lỗi do nhà sản xuất', other: 'Lý do khác' };
export const outcomeLabel: Record<string, string> = { fixed: 'Đã khắc phục', unfixed: 'Không khắc phục được, đã hoàn tiền', rejected: 'Không được bảo hành' };

export type WarrantyNextStep = { title: string; text: string; tone: WarrantyClaimTone; urgent: boolean; done?: boolean };

export function claimNeedsCustomerResponse(claim: Pick<WarrantyClaimView, 'status' | 'customerResponse'>): boolean {
  return String(claim.status).toLowerCase() === 'awaiting_customer' && !claim.customerResponse;
}

/** Anything the customer has to do next: answer the conclusion, or pick a new session. */
export function claimNeedsCustomerAction(claim: Pick<WarrantyClaimView, 'status' | 'customerResponse' | 'customerSlotRequired'>): boolean {
  return claimNeedsCustomerResponse(claim) || (!!claim.customerSlotRequired && isOpenWarrantyClaim(claim.status));
}

export function sortWarrantyClaimsByPriority<T extends Pick<WarrantyClaimView, 'status' | 'customerResponse' | 'customerSlotRequired' | 'submittedAt'>>(claims: T[]): T[] {
  const rank = (c: T) => (claimNeedsCustomerAction(c) ? 0 : isOpenWarrantyClaim(c.status) ? 1 : 2);
  return [...claims].sort((a, b) => rank(a) - rank(b) || (Date.parse(b.submittedAt) || 0) - (Date.parse(a.submittedAt) || 0));
}

/** One warranty line's standing today: "Bảo hành đến 07/03/2027", "Đã hết hạn", "Đã hủy bảo hành". */
export function warrantyCoverageStanding(coverage: WarrantyCoverageItem, nowMs = Date.now()): { label: string; active: boolean } {
  const status = warrantyCoverageUiStatus(coverage, nowMs);
  const until = formatWarrantyDate(coverage.expiresAt);
  if (status === 'VOIDED') return { label: 'Đã hủy bảo hành', active: false };
  if (status !== 'ACTIVE') return { label: until ? `Đã hết hạn (${until})` : 'Đã hết hạn', active: false };
  return { label: `Bảo hành đến ${until}`, active: true };
}

/** The technician's own warranty on a part, tracked from the day it was installed (FixHome warrants labour only). */
export function partWarrantyStanding(part: { source: string; warrantyDays?: number | null; installedAt?: string | null }, nowMs = Date.now()): { label: string; active: boolean } {
  const days = part.warrantyDays;
  if (days == null) return { label: 'Thợ chưa ghi thời hạn bảo hành', active: false };
  if (days <= 0) return { label: 'Thợ không bảo hành linh kiện này', active: false };
  const from = part.installedAt ? Date.parse(part.installedAt) : NaN;
  if (!Number.isFinite(from)) return { label: `Thợ bảo hành ${days} ngày`, active: false };
  const end = from + days * 86_400_000;
  const until = formatWarrantyDate(new Date(end).toISOString());
  if (end <= nowMs) return { label: `Thợ đã hết hạn bảo hành (${until})`, active: false };
  return { label: `Thợ bảo hành đến ${until} (còn ${Math.max(1, Math.ceil((end - nowMs) / 86_400_000))} ngày)`, active: true };
}

export function warrantyCoverageKindLabel(itemType?: WarrantyCoverageItem['itemType']): string {
  return itemType === 'labor' ? 'Công sửa' : itemType === 'parts_equipment' ? 'Linh kiện' : '';
}

export function warrantyCoverageShortName(coverage: Pick<WarrantyCoverageItem, 'itemDescription' | 'note' | 'itemType'>): string {
  return coverage.itemDescription?.trim() || coverage.note?.trim() || (coverage.itemType === 'parts_equipment' ? 'Bảo hành linh kiện' : 'Bảo hành dịch vụ');
}

export function warrantyToneColors(colors: Partial<ThemeColors> | undefined, tone: WarrantyClaimTone): Tone {
  return colors?.tone?.[tone] ?? FALLBACK_TONES[tone];
}

/** Matches Web `customerNextStep`: clear customer-facing next action or expectation for a claim. */
export function customerNextStep(claim: {
  status: string;
  customerResponse?: 'agreed' | 'disputed' | null;
  awaitingPrompt?: 'conclusion' | 'completion' | null;
  inspectionScheduledAt?: string | null;
  visitCheckedInAt?: string | null;
  outcomeCode?: string | null;
  refundAmount?: number | null;
  customerSlotRequired?: boolean;
  unavailableReview?: boolean;
  unfixableReview?: boolean;
  customerResponseDeadline?: string | null;
  resolutionNotes?: string | null;
}): WarrantyNextStep {
  const step = (title: string, text: string, tone: WarrantyClaimTone, urgent = false): WarrantyNextStep => ({ title, text, tone, urgent });
  // A manager accepted the technician's reason: the customer chooses a session again, outside the reschedule limit.
  if (claim.customerSlotRequired) return step('Hãy chọn buổi hẹn mới', 'Buổi hẹn trước không còn phù hợp. Bạn chọn buổi mới theo lịch của kỹ thuật viên phụ trách, không tính vào lượt đổi lịch.', 'warning', true);
  if (claim.unavailableReview) return step('Đang xem xét lịch của kỹ thuật viên', 'Kỹ thuật viên báo chưa thể đến. Quản lý dịch vụ đang xem xét và sẽ báo bạn ngay khi có hướng xử lý.', 'warning');
  switch (String(claim.status).toLowerCase()) {
    case 'submitted':
      return step('Chờ kỹ thuật viên nhận', 'Kỹ thuật viên sẽ nhận yêu cầu và xác nhận lịch kiểm tra với bạn.', 'info');
    case 'accepted':
      if (claim.visitCheckedInAt) return step('Kỹ thuật viên đã đến nơi', 'Kỹ thuật viên đang kiểm tra. Bạn sẽ nhận kết luận ngay khi kiểm tra xong.', 'info');
      return step(
        'Chờ kỹ thuật viên đến kiểm tra',
        claim.inspectionScheduledAt ? `Lịch kiểm tra: ${vnDateTimeString(claim.inspectionScheduledAt)}.` : 'Hãy giữ liên lạc và có mặt theo buổi hẹn đã chọn.',
        'info',
      );
    case 'inspected':
      return step('Chờ quản lý dịch vụ duyệt kết luận', 'Bạn sẽ được thông báo ngay khi có kết luận.', 'warning');
    case 'in_progress':
      if (claim.unfixableReview) return step('Đang tìm kỹ thuật viên khác cho bạn', 'Kỹ thuật viên báo chưa khắc phục được. Quản lý dịch vụ sẽ giao cho kỹ thuật viên khác hoặc hoàn tiền, bạn không cần làm gì thêm.', 'warning');
      return step('Đã duyệt bảo hành, kỹ thuật viên đang xử lý lại', 'Bạn không phải trả thêm. Bạn sẽ được hỏi xác nhận khi kỹ thuật viên báo xử lý xong.', 'repair');
    case 'awaiting_customer':
      if (claim.customerResponse === 'agreed') {
        return step('Chờ quản lý dịch vụ đóng yêu cầu', 'Bạn đã xác nhận, không cần thực hiện thêm.', 'info');
      }
      {
        const by = claim.customerResponseDeadline ? ` Hạn phản hồi: ${vnDateTimeString(claim.customerResponseDeadline)}, quá hạn yêu cầu sẽ tự đóng.` : '';
        return claim.awaitingPrompt === 'completion'
          ? step('Cần bạn xác nhận lỗi đã khắc phục chưa', `Kỹ thuật viên báo đã xử lý xong. Hãy kiểm tra và phản hồi.${by}`, 'warning', true)
          : step('Cần bạn phản hồi kết luận', `Hãy xem kết luận kiểm tra bên dưới rồi đồng ý hoặc phản đối.${by}`, 'warning', true);
      }
    case 'disputed':
      return step('Đang xem xét phản đối của bạn', 'Quản lý dịch vụ sẽ liên hệ khi có hướng xử lý.', 'info');
    // A closed claim says how it ended, once: this banner is the result (there is no second "outcome" line).
    case 'resolved':
      return claim.outcomeCode === 'unfixed'
        ? { ...step('Chưa khắc phục được', claim.refundAmount ? `Đã hoàn ${formatVnd(claim.refundAmount)} vào ví FixHome của bạn.` : 'Quản lý dịch vụ đã hoàn tiền cho bạn.', 'warning'), done: true }
        : { ...step('Đã khắc phục xong', 'Yêu cầu bảo hành đã hoàn tất.', 'success'), done: true };
    case 'rejected':
      if (isCustomerCancelledClaim(claim)) return { ...step('Bạn đã hủy yêu cầu', 'Yêu cầu đã đóng theo ý bạn. Bạn vẫn có thể gửi yêu cầu mới khi hạng mục còn hạn.', 'neutral'), done: true };
      return { ...step('Không thuộc phạm vi bảo hành', 'Yêu cầu đã được đóng, xem lý do ở phần kết luận bên dưới.', 'neutral'), done: true };
    default:
      return step('Trạng thái chưa xác định', '', 'neutral');
  }
}
