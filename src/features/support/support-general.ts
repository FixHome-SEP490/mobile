import type { MySupportCase, MySupportThread, SupportCaseStatus, SupportGeneralCategory } from '../../api/support-cases.api';
import { caseKindLabel, caseStatusLabel } from '../order-flow/aftercare/support-case-copy';
import { containsUnsafeText, extractApiErrorMessage, textLength } from '../../utils/input-validation';

const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** N01 + L03: wording and rules for general support cases and historical appeals (backend contract "N01 + L03"). */

export const SUPPORT_MESSAGE_MIN = 10;
export const SUPPORT_MESSAGE_MAX = 2000;

export const generalCategoryLabel: Record<SupportGeneralCategory, string> = {
  account_login: 'Tài khoản / đăng nhập',
  profile_kyc: 'Hồ sơ / xác minh danh tính',
  app_issue: 'Ứng dụng',
  wallet_payment: 'Tiền nạp / rút',
  booking_help: 'Đặt dịch vụ',
  other: 'Khác',
};

/** "Đặt dịch vụ" is for customers only (PO default 24/12/2026); the server checks again. */
export function generalCategoriesFor(role: 'customer' | 'technician'): SupportGeneralCategory[] {
  const all: SupportGeneralCategory[] = ['account_login', 'profile_kyc', 'app_issue', 'wallet_payment', 'booking_help', 'other'];
  return role === 'customer' ? all : all.filter((c) => c !== 'booking_help');
}

/** Characters the way the server counts them (one emoji is one character), after trimming. */
export function supportMessageLength(text: string): number {
  return textLength(text.trim());
}

/** The local check before sending; the server's 10–2000 after trim, with a letter or digit, is the rule. */
export function supportMessageError(text: string): string | null {
  const trimmed = text.trim();
  const length = supportMessageLength(text);
  if (length > 0 && !HAS_LETTER_OR_DIGIT.test(trimmed)) return 'Mô tả cần có chữ hoặc số, không chỉ emoji hay ký hiệu.';
  if (containsUnsafeText(trimmed)) return 'Mô tả không được chứa ký tự điều khiển hay ký tự vô hình.';
  if (length < SUPPORT_MESSAGE_MIN) return `Mô tả ít nhất ${SUPPORT_MESSAGE_MIN} ký tự.`;
  if (length > SUPPORT_MESSAGE_MAX) return `Mô tả tối đa ${SUPPORT_MESSAGE_MAX} ký tự.`;
  return null;
}

/** The first line of a support row: what the case is about. An appeal never shows the order the manager sees (E7). */
export function supportThreadTitle(row: Pick<MySupportThread, 'scope' | 'category' | 'caseType' | 'orderCode' | 'serviceOrderId' | 'target'>): string {
  if (row.scope === 'GENERAL') return row.category ? `Hỗ trợ chung · ${generalCategoryLabel[row.category]}` : 'Hỗ trợ chung';
  if (row.scope === 'HISTORICAL_APPEAL') return 'Khiếu nại sau hủy';
  const code = row.orderCode || (row.serviceOrderId ? row.serviceOrderId.slice(0, 8).toUpperCase() : null);
  const type = row.caseType ? caseKindLabel({ caseType: row.caseType, target: row.target }) : null;
  return [code ? `Đơn #${code}` : 'Yêu cầu hỗ trợ', type].filter(Boolean).join(' · ');
}

/** A general case has nothing to refuse, so a closed one reads "Đã đóng" (wireframe N01 2.1); order cases keep their label. */
export function supportStatusLabel(status: SupportCaseStatus | null, scope: MySupportCase['scope'] | null | undefined): string {
  if (!status) return 'Trạng thái chưa xác định';
  if (status === 'rejected' && scope && scope !== 'ORDER') return 'Đã đóng';
  return caseStatusLabel[status] ?? 'Trạng thái chưa xác định';
}

export const isClosedStatus = (status: SupportCaseStatus | null) => status === 'resolved' || status === 'rejected';

type ErrorLike = { response?: { status?: number; data?: unknown } };

function errorCode(error: unknown): { status: number; code: string | null } {
  const response = (error as ErrorLike)?.response;
  const status = Number(response?.status) || 0;
  const data = response?.data as Record<string, unknown> | undefined;
  const nested = data && typeof data.error === 'object' && data.error ? (data.error as Record<string, unknown>) : null;
  const raw = data?.code ?? data?.errorCode ?? nested?.code;
  return { status, code: typeof raw === 'string' ? raw : null };
}

export type CreateFailure = {
  message: string;
  /** The same requestId must not be sent again with this content: the form has to change first. */
  blockContent?: boolean;
  /** Unknown result (network, 5xx): sending again with the same requestId is safe and never creates a duplicate. */
  safeRetry?: boolean;
};

/** Wording for a failed create (general case or appeal). Nothing is ever retried automatically. */
export function createFailure(error: unknown, kind: 'general' | 'appeal'): CreateFailure {
  const { status, code } = errorCode(error);
  if (code === 'SUPPORT_OPEN_CASE_LIMIT') {
    return { message: 'Bạn đang có 3 yêu cầu hỗ trợ chung chưa xong. Hãy nhắn tiếp trong một yêu cầu đang mở, hoặc chờ FixHome đóng bớt.' };
  }
  if (code === 'SUPPORT_COMMAND_REUSED') {
    return { message: 'Yêu cầu này đã được gửi với nội dung khác. Hãy sửa lại nội dung rồi gửi lại.', blockContent: true };
  }
  if (status === 429) return { message: 'Bạn gửi hơi nhanh. Đợi một chút rồi thử lại.', safeRetry: true };
  if (kind === 'appeal' && (code === 'OWNERSHIP_DENIED' || status === 404)) {
    return { message: 'Không tìm thấy đơn này trong các đơn bạn từng nhận.' };
  }
  if (kind === 'appeal' && code === 'SUPPORT_ACTION_UNAVAILABLE') {
    return { message: 'Đơn này chưa thể khiếu nại: đơn chưa hủy hoặc bạn vẫn đang phụ trách đơn.' };
  }
  if (status === 403) return { message: 'Tài khoản của bạn hiện không gửi được yêu cầu hỗ trợ.' };
  if (status === 400 || status === 422) return { message: extractApiErrorMessage(error, 'Thông tin chưa hợp lệ. Vui lòng kiểm tra lại nội dung.') };
  if (status === 401) return { message: 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' };
  return { message: 'Chưa chắc yêu cầu đã được gửi. Bấm Gửi lại, hệ thống sẽ không tạo trùng.', safeRetry: true };
}

/** Wording for a failed list read. */
export function threadsLoadError(error: unknown): string {
  const { status } = errorCode(error);
  if (status === 429) return 'Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.';
  if (status === 403) return 'Tài khoản của bạn hiện không xem được mục hỗ trợ.';
  return 'Chưa tải được danh sách hỗ trợ.';
}
