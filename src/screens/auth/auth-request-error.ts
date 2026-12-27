// src/screens/auth/auth-request-error.ts
//
// What the sign-up / sign-in screens say when a request fails (night 28/12). A refusal (4xx) shows the server's
// Vietnamese reason; no answer at all used to fall back to "Đăng ký thất bại, kiểm tra thông tin" or "Kiểm tra mã OTP",
// which sends a person offline hunting for a typo that is not there.
import { extractApiErrorMessage, NETWORK_ERROR } from '../../utils/input-validation';

type RequestFailure = { response?: { status?: unknown }; isAxiosError?: unknown; request?: unknown; code?: unknown } | null;

function statusOf(err: unknown): number | undefined {
  const status = (err as RequestFailure)?.response?.status;
  return typeof status === 'number' ? status : undefined;
}

/** The request left (or tried to leave) the phone but no answer came back: offline, host lookup, timeout. */
export function isNoAnswer(err: unknown): boolean {
  const e = err as RequestFailure;
  if (!e || typeof e !== 'object' || statusOf(err) !== undefined) return false;
  return Boolean(e.isAxiosError || e.request !== undefined || e.code === 'ECONNABORTED' || e.code === 'ERR_NETWORK');
}

/** No answer, a timeout or a server fault: the server may or may not have applied the request. */
export function isUncertainOutcome(err: unknown): boolean {
  if (isNoAnswer(err)) return true;
  const status = statusOf(err);
  return status !== undefined && (status >= 500 || status === 408);
}

/**
 * For a request that is safe to send again (send or resend a code, register a still-unverified email):
 * no answer reads as a connection problem, a refusal shows the server's reason, anything else the fallback.
 */
export function retryableAuthErrorMessage(err: unknown, fallback: string): string {
  if (isNoAnswer(err)) return NETWORK_ERROR;
  return extractApiErrorMessage(err, fallback);
}

/**
 * For a request whose effect the screen cannot read back (reset the password, confirm a sign-up code): when the
 * outcome is unknown say so, instead of claiming it failed and pointing at the code.
 */
export function uncertainAuthErrorMessage(err: unknown, fallback: string, uncertain: string): string {
  if (isUncertainOutcome(err)) return uncertain;
  return extractApiErrorMessage(err, fallback);
}

export const RESET_OUTCOME_UNKNOWN = 'Chưa xác nhận được kết quả đổi mật khẩu. Hãy thử đăng nhập bằng mật khẩu mới; nếu chưa được, gửi lại mã để đặt lại.';
export const VERIFY_OUTCOME_UNKNOWN = 'Chưa xác nhận được kết quả. Kiểm tra kết nối rồi bấm Xác nhận lại.';
export const SMS_SEND_FAILED = 'Chưa gửi được mã qua SMS. Hãy chọn nhận mã qua Email rồi thử lại.';
