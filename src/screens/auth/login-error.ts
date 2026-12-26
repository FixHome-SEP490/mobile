import axios from 'axios';
import { extractApiErrorMessage } from '../../utils/input-validation';
import { isNonMobileAccountError, NON_MOBILE_ACCOUNT_MESSAGE } from '../../utils/mobile-role';

export function loginErrorMessage(error: unknown): string {
  if (isNonMobileAccountError(error)) return NON_MOBILE_ACCOUNT_MESSAGE;
  if (axios.isAxiosError(error) && !error.response) {
    return 'Không thể kết nối với FixHome. Kiểm tra kết nối mạng rồi thử lại.';
  }
  return extractApiErrorMessage(error, 'Đăng nhập thất bại. Vui lòng thử lại.');
}

/**
 * Tài khoản đăng ký rồi nhưng chưa nhập mã OTP: máy chủ trả 403 kèm câu
 * "chưa được kích hoạt". Màn đăng nhập dùng cờ này để mở đường quay lại bước
 * nhập mã thay vì để người dùng kẹt.
 */
export function isPendingVerificationError(error: unknown): boolean {
  const response = (error as { response?: { status?: unknown; data?: { error?: { message?: unknown } } } } | null)?.response;
  const message = response?.data?.error?.message;
  return response?.status === 403 && typeof message === 'string' && /chưa được kích hoạt/i.test(message);
}
