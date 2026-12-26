// src/services/google-auth.service.ts
//
// Đăng nhập Google trên mobile, đi vòng qua backend.
//
// Vì sao không dùng SDK Google chạy thẳng trong app: SDK đó buộc phải khai báo
// vân tay SHA-1 của keystore lên Google Console, mà mỗi máy lập trình viên có
// một keystore debug riêng — nghĩa là mỗi người phải tự vào Console khai báo.
// Nó cũng đòi prebuild, thứ mà AGENTS.md của repo này cấm.
//
// Vì sao không mở thẳng Google từ app: Google không chấp nhận địa chỉ quay về
// kiểu `exp://192.168.1.8:8081` của Expo Go.
//
// Cách làm ở đây tránh được cả hai: app mở trình duyệt trỏ vào backend, backend
// mới là bên nói chuyện với Google bằng đúng một địa chỉ cố định đã khai báo
// một lần cho cả đội. Địa chỉ quay về app do app tự sinh lúc chạy và chỉ gửi
// cho backend, Google không bao giờ nhìn thấy nó.
import * as WebBrowser from 'expo-web-browser';
import * as Linking from 'expo-linking';
import { APP_CONFIG } from '../constants';
import { translateApiMessage, looksUntranslated } from '../utils/api-error-messages';
import { NETWORK_ERROR } from '../utils/input-validation';
import { isNonMobileAccountError, NON_MOBILE_ACCOUNT_MESSAGE } from '../utils/mobile-role';

/**
 * Cho phép trình duyệt đóng lại sạch sẽ sau khi xác thực xong. Gọi một lần ở
 * mức module là đủ cho cả vòng đời ứng dụng.
 */
WebBrowser.maybeCompleteAuthSession();

export class GoogleSignInCancelled extends Error {
  constructor() {
    super('Bạn đã huỷ đăng nhập bằng Google');
    this.name = 'GoogleSignInCancelled';
  }
}

/** Địa chỉ backend, bỏ phần `/api/v1` để ghép lại cho rõ ràng. */
function apiOrigin(): string {
  return APP_CONFIG.API_BASE_URL.replace(/\/api\/v\d+\/?$/, '');
}

/**
 * Địa chỉ app muốn được đưa về.
 *
 * Trong Expo Go giá trị này là `exp://<IP-LAN>:8081/--/auth/google` nên khác
 * nhau theo từng máy — đó chính là lý do nó được sinh lúc chạy thay vì khai báo
 * cứng ở đâu đó. Backend kiểm nó theo danh sách tiền tố cho phép.
 */
export function buildAppRedirectUrl(): string {
  return Linking.createURL('auth/google');
}

/**
 * Mở trình duyệt hệ thống cho người dùng chọn tài khoản Google.
 *
 * Trả về mã bàn giao sống 60 giây. Mã này đi qua thanh địa chỉ nên backend cố ý
 * không đặt token thật ở đó; bước đổi mã lấy phiên nằm ở `auth.api.ts`.
 */
export async function startGoogleSignIn(): Promise<string> {
  const redirectUrl = buildAppRedirectUrl();
  const startUrl = `${apiOrigin()}/api/v1/auth/google/start?redirect=${encodeURIComponent(redirectUrl)}`;

  const result = await WebBrowser.openAuthSessionAsync(startUrl, redirectUrl);

  // Người dùng bấm quay lại hoặc vuốt đóng trình duyệt.
  if (result.type !== 'success' || !result.url) {
    throw new GoogleSignInCancelled();
  }

  const { queryParams } = Linking.parse(result.url);
  const error = queryParams?.error;
  if (typeof error === 'string' && error) {
    // Người dùng bấm huỷ trên màn hình Google: không phải lỗi.
    if (error === 'access_denied' || error === 'missing_code') throw new GoogleSignInCancelled();
    // Backend đẩy lý do thật vào đây — tài khoản bị khoá chẳng hạn — để thông
    // báo hiện trong app chứ không phải trong tab trình duyệt sắp đóng. Lý do có
    // thể là câu tiếng Anh hay mã kỹ thuật, nên luôn đổi sang câu tiếng Việt.
    throw new Error(googleCallbackErrorMessage(error));
  }

  const code = queryParams?.code;
  if (typeof code !== 'string' || !code) {
    throw new Error('Không nhận được mã đăng nhập từ hệ thống');
  }
  return code;
}

export const GOOGLE_SIGN_IN_FAILED = 'Đăng nhập bằng Google không thành công. Vui lòng thử lại.';

/** Mã lỗi OAuth thường gặp mà Google hoặc backend gửi về địa chỉ quay lại app. */
const GOOGLE_ERROR_CODES: Record<string, string> = {
  temporarily_unavailable: 'Google đang tạm thời gián đoạn. Vui lòng thử lại sau ít phút.',
  server_error: 'Google đang tạm thời gián đoạn. Vui lòng thử lại sau ít phút.',
  interaction_required: 'Vui lòng chọn tài khoản Google để tiếp tục.',
  login_required: 'Vui lòng chọn tài khoản Google để tiếp tục.',
  consent_required: 'Bạn cần đồng ý cho FixHome dùng tài khoản Google để tiếp tục.',
};

const TECHNICAL_REASON = /^[a-z0-9_.-]+$|[{}[\]<>]|\b(token|jwt|oauth|undefined|null|status code|http)\b/i;

/** Câu tiếng Việt cho lý do lỗi mà backend gắn vào địa chỉ quay về app. */
export function googleCallbackErrorMessage(reason: string): string {
  const trimmed = reason.trim();
  const known = GOOGLE_ERROR_CODES[trimmed.toLowerCase()];
  if (known) return known;
  const translated = translateApiMessage(trimmed);
  if (translated) return translated;
  if (!trimmed || TECHNICAL_REASON.test(trimmed) || looksUntranslated(trimmed)) return GOOGLE_SIGN_IN_FAILED;
  return trimmed;
}

/**
 * Câu hiện cho người dùng khi đăng nhập/đăng ký bằng Google thất bại, ở bất kỳ
 * bước nào: mở trình duyệt, Google trả lỗi, hay đổi mã bàn giao với backend.
 * Không bao giờ để lộ câu tiếng Anh hay mã lỗi.
 */
export function googleSignInErrorMessage(err: unknown): string {
  if (isNonMobileAccountError(err)) return NON_MOBILE_ACCOUNT_MESSAGE;
  const e = err as { response?: { status?: unknown; data?: { error?: { message?: unknown } } }; isAxiosError?: boolean; request?: unknown } | null;
  if (e && typeof e === 'object' && (e.isAxiosError || e.response !== undefined || e.request !== undefined)) {
    const status = e.response?.status;
    if (typeof status !== 'number') return NETWORK_ERROR;
    if (status === 401) return 'Phiên đăng nhập Google đã hết hạn. Vui lòng thử lại.';
    if (status === 429) return 'Bạn thử đăng nhập quá nhiều lần. Vui lòng đợi một lát rồi thử lại.';
    if (status >= 500) return GOOGLE_SIGN_IN_FAILED;
    const message = e.response?.data?.error?.message;
    return typeof message === 'string' ? googleCallbackErrorMessage(message) : GOOGLE_SIGN_IN_FAILED;
  }
  if (err instanceof Error && err.message) return googleCallbackErrorMessage(err.message);
  return GOOGLE_SIGN_IN_FAILED;
}
