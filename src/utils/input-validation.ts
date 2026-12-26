import { looksUntranslated, translateApiMessage } from './api-error-messages';
import { formatVnd } from './format';

/** Ký tự điều khiển C0/C1. */
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;

/** Ký tự vô hình và ký tự đảo chiều viết. */
const INVISIBLE_CHARS =
  /[­​-‏‪-‮⁠-⁤⁦-⁩﻿]/;

/** Chữ cái mọi hệ chữ, dấu phụ, khoảng trắng, nháy đơn, gạch nối, dấu chấm. */
const PERSON_NAME_ALLOWED = /^[\p{L}\p{M}][\p{L}\p{M} '’.-]*$/u;

/** Tên người (họ tên, chủ tài khoản ngân hàng): giống `IsPersonName` ở backend. */
export function isPersonName(value: string): boolean {
  return !containsUnsafeText(value) && PERSON_NAME_ALLOWED.test(value);
}

/** Địa chỉ: giống `IsAddressText` ở backend (chữ, số, khoảng trắng và dấu câu thường gặp trong địa chỉ). */
const ADDRESS_ALLOWED = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ,./'’()#&:;-]*$/u;

export function isAddressText(value: string): boolean {
  return !containsUnsafeText(value) && ADDRESS_ALLOWED.test(value);
}

export function containsUnsafeText(value: string): boolean {
  return CONTROL_CHARS.test(value) || INVISIBLE_CHARS.test(value);
}

/** Trả về thông báo lỗi tiếng Việt, hoặc chuỗi rỗng nếu hợp lệ. */
export function validateFullName(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return 'Họ tên không được bỏ trống';
  if (trimmed.length < 2) return 'Họ tên tối thiểu 2 ký tự';
  if (trimmed.length > 200) return 'Họ tên tối đa 200 ký tự';
  if (containsUnsafeText(trimmed))
    return 'Họ tên chứa ký tự ẩn không hợp lệ, vui lòng gõ lại';
  if (!PERSON_NAME_ALLOWED.test(trimmed))
    return 'Họ tên chỉ gồm chữ cái, khoảng trắng, dấu nháy, gạch nối và dấu chấm';
  return '';
}

/**
 * Bản sao luật `IsEmail()` mặc định ở backend (thư viện validator): phần trước @
 * tối đa 64 ký tự, không mở đầu/kết thúc bằng dấu chấm, không có hai dấu chấm
 * liền nhau; tên miền gồm các nhãn không rỗng, không mở đầu/kết thúc bằng gạch
 * nối, đuôi cuối có ít nhất 2 chữ cái. Nên `a@b.c` hay `abc@gmail..com` bị chặn
 * ngay trên app thay vì bị máy chủ từ chối với câu chung chung.
 */
const EMAIL_LOCAL_PART = /^[a-z\d!#$%&'*+\-/=?^_`{|}~\u00A0-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF]+$/i;
const EMAIL_DOMAIN_LABEL = /^[a-z\u00A1-\uFFFF0-9-]+$/i;
const EMAIL_TLD = /^([a-z\u00A1-\u00A8\u00AA-\uD7FF\uF900-\uFDCF\uFDF0-\uFFEF]{2,}|xn[a-z0-9-]{2,})$/i;

export function isEmailAddress(value: string): boolean {
  const at = value.lastIndexOf('@');
  if (at <= 0 || at === value.length - 1) return false;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (local.length > 64 || domain.length > 253) return false;
  if (!local.split('.').every((part) => EMAIL_LOCAL_PART.test(part))) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  const tld = labels[labels.length - 1];
  if (!EMAIL_TLD.test(tld) || /\s/.test(tld)) return false;
  return labels.every(
    (label) => label.length > 0 && label.length <= 63 && EMAIL_DOMAIN_LABEL.test(label) && !label.startsWith('-') && !label.endsWith('-'),
  );
}

export function validateEmail(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return 'Email không được bỏ trống';
  if (trimmed.length > 254) return 'Email tối đa 254 ký tự';
  if (containsUnsafeText(trimmed))
    return 'Email chứa ký tự ẩn không hợp lệ, vui lòng gõ lại';
  if (!isEmailAddress(trimmed)) return 'Email sai định dạng';
  return '';
}

/**
 * Đếm tay thay vì dùng TextEncoder, vì runtime Hermes của React Native không
 * chắc có sẵn API đó.
 */
export function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (const char of value) {
    const codePoint = char.codePointAt(0) ?? 0;
    if (codePoint < 0x80) bytes += 1;
    else if (codePoint < 0x800) bytes += 2;
    else if (codePoint < 0x10000) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

/**
 * bcrypt chỉ đọc 72 byte đầu của mật khẩu, nên phần vượt quá không có tác dụng
 * bảo vệ gì. Đếm theo byte UTF-8 chứ không theo ký tự.
 */
export function validatePassword(value: string): string {
  if (!value) return 'Mật khẩu không được bỏ trống';
  if (value.length < 8) return 'Mật khẩu tối thiểu 8 ký tự';
  if (utf8ByteLength(value) > 72) return 'Mật khẩu quá dài, tối đa 72 byte';
  if (containsUnsafeText(value))
    return 'Mật khẩu chứa ký tự điều khiển không hợp lệ';
  return '';
}

const PHONE_SHAPE = /^0[35789][0-9]{8}$/;

/** Giống `normalizePhone` ở backend: bỏ khoảng trắng hai đầu, đổi đầu số +84 thành 0. */
export function normalizePhoneNumber(value: string): string {
  return value.trim().replace(/^\+84/, '0');
}

/** Nhận cả dạng 0901234567 lẫn +84901234567 như máy chủ; gửi lên bằng `normalizePhoneNumber`. */
export function validatePhoneNumber(value: string): string {
  const normalized = normalizePhoneNumber(value);
  if (!normalized) return '';
  if (!PHONE_SHAPE.test(normalized)) return 'SĐT không hợp lệ (VD: 0901234567)';
  return '';
}

/**
 * Máy chủ chặn yêu cầu gửi mã mới trong 60 giây bằng câu "Vui lòng đợi N giây…".
 * Trả về số giây còn phải chờ, hoặc null nếu lỗi không phải loại này.
 */
export function otpCooldownSeconds(err: unknown): number | null {
  const data = (err as { response?: { status?: unknown; data?: { error?: { message?: unknown }; message?: unknown } } } | null)?.response;
  if (data?.status !== 400 && data?.status !== 429) return null;
  const message = data?.data?.error?.message ?? data?.data?.message;
  if (typeof message !== 'string') return null;
  const match = /Vui lòng đợi\s+(\d+)\s+giây/i.exec(message);
  return match ? Math.max(1, Number(match[1])) : null;
}

/**
 * Lấy thông báo lỗi dễ đọc từ phản hồi của backend.
 *
 * Backend bọc lỗi trong `{ error: { code, message, details } }`. Trước đây màn
 * hình đăng ký đọc `data.message` — khoá đó không tồn tại trong phong bì lỗi,
 * nên mọi lỗi validation đều rơi về câu chung chung và người dùng không biết
 * mình sai chỗ nào.
 */
/** PO 22/11/2026: a system or unknown failure only ever reads this sentence. */
export const GENERIC_ERROR = 'Có lỗi xảy ra, vui lòng thử lại sau.';
export const NETWORK_ERROR = 'Không có kết nối mạng. Kiểm tra kết nối rồi thử lại.';

/** Codes, HTTP statuses, stack frames and markup never reach the screen, even inside Vietnamese text. */
const TECHNICAL = [
  /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/,
  /\bHTTP\s*\d{3}\b/i,
  /status code/i,
  /\bat \S+ \(/,
  /[{}[\]<>]/,
  /\b(TypeError|SyntaxError|ReferenceError|QueryFailedError)\b/,
  /\b(backend|endpoint|token|jwt|payload|uuid|sql|undefined|null|NaN)\b/i,
];
/** 503s that are a known business state with a Vietnamese reason worth showing (gateway not switched on). */
const KNOWN_UNAVAILABLE = new Set(['PAYMENT_PROVIDER_UNAVAILABLE']);
const readable = (text: string, fallback: string) => (TECHNICAL.some((p) => p.test(text)) ? fallback : text);

/**
 * The message a person sees for any failed request: a Vietnamese sentence they can act on,
 * or GENERIC_ERROR / NETWORK_ERROR. The API client stores it as `error.message`.
 */
export function userFacingRequestError(err: unknown): string {
  const e = err as { response?: { status?: unknown }; request?: unknown; isAxiosError?: boolean } | null;
  if (!e || typeof e !== 'object') return GENERIC_ERROR;
  const status = typeof e.response?.status === 'number' ? e.response.status : undefined;
  if (status === undefined) return e.isAxiosError || e.request !== undefined ? NETWORK_ERROR : GENERIC_ERROR;
  return extractApiErrorMessage(err, GENERIC_ERROR);
}

/**
 * The server answered and refused (4xx other than a timeout): nothing was saved, so the person can read the
 * reason and edit. A missing answer, a timeout or a 5xx is an unknown outcome instead.
 */
export function isDefinitiveRefusal(err: unknown): boolean {
  const status = (err as { response?: { status?: unknown } } | null)?.response?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408;
}

export function extractApiErrorMessage(err: unknown, fallback: string): string {
  const status = (err as { response?: { status?: unknown } } | null)?.response?.status;
  const errorObj = (err as { response?: { data?: { error?: { code?: unknown; details?: unknown } } } } | null)?.response?.data?.error;
  const code = errorObj?.code;
  if (typeof status === 'number' && status >= 500 && !(typeof code === 'string' && KNOWN_UNAVAILABLE.has(code))) return fallback || GENERIC_ERROR;
  if (code === 'LABOR_BELOW_SERVICE_MINIMUM') {
    const min = (errorObj?.details as { minimumVnd?: unknown } | undefined)?.minimumVnd;
    if (typeof min === 'number' && Number.isFinite(min)) {
      return `Tiền công tối thiểu cho dịch vụ này là ${formatVnd(min)}`;
    }
    return 'Tiền công thấp hơn mức tối thiểu của dịch vụ này.';
  }
  if (code === 'VOUCHER_NOT_APPLICABLE_INSPECTION_FEE') return 'Không áp dụng ưu đãi cho phí kiểm tra.';
  if (code === 'PART_RECORD_INCOMPLETE') return 'Còn linh kiện chưa hoàn tất hồ sơ';
  if (code === 'PART_DECLARATION_LOCKED') return 'Hồ sơ linh kiện đã khóa';
  return readable(extractRawApiErrorMessage(err, fallback), fallback);
}

function extractRawApiErrorMessage(err: unknown, fallback: string): string {
  const response = (
    err as {
      response?: {
        data?: {
          error?: { message?: string; details?: unknown };
          message?: string | string[];
        };
      };
    }
  )?.response?.data;

  // ValidationPipe details are English developer sentences ("phoneNumber must be
  // a valid Vietnamese phone number"); like the web, only a known or Vietnamese
  // sentence reaches the person, otherwise the screen's own fallback does.
  const details = response?.error?.details;
  if (Array.isArray(details) && details.length > 0 && details.every((d) => typeof d === 'string')) {
    const joined = details.join('. ');
    const readable = translateApiMessage(joined) ?? (looksUntranslated(joined) ? null : joined);
    if (readable) return readable;
  }

  const message = response?.error?.message ?? response?.message;
  if (Array.isArray(message)) return message.join('. ');
  if (typeof message === 'string' && message) {
    // Known English backend sentences become Vietnamese; other English text is a
    // developer message, so the screen's own fallback is clearer.
    return translateApiMessage(message) ?? (looksUntranslated(message) ? fallback : message);
  }

  return fallback;
}

/** Bản sao `HasLetterOrDigit` + `NoUnsafeText` ở backend cho mô tả tự do. */
const TEXT_HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

export function validateDescriptionText(value: string): string {
  if (containsUnsafeText(value)) return 'Mô tả không được chứa ký tự điều khiển hay ký tự vô hình.';
  if (!TEXT_HAS_LETTER_OR_DIGIT.test(value)) return 'Mô tả cần có chữ hoặc số, không chỉ emoji hay ký hiệu.';
  return '';
}

/**
 * Length the way the server counts it (class-validator Length: one emoji is one character), not UTF-16 units where an
 * emoji counts twice and slips past an app-side minimum (#417, #447).
 */
export function textLength(value: string): number {
  return [...value].length;
}
