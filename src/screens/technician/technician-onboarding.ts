// src/screens/technician/technician-onboarding.ts
//
// Logic thuần của luồng đăng ký kỹ thuật viên (5 bước), tách khỏi màn hình để
// test được. Luật nghiệp vụ cuối cùng vẫn do backend quyết định.
import {
  technicianOnboardingApi,
  type OnboardingStatusResponse,
  type ServiceAreaItem,
} from '../../api/technician-onboarding.api';
import type { Province, District } from '../../api/geo.api';
import { vnParts } from '../../utils/vn-time';

export const ONBOARDING_STEPS = [
  { id: 1, title: 'Thông tin cá nhân' },
  { id: 2, title: 'Xác minh danh tính' },
  { id: 3, title: 'Kỹ năng' },
  { id: 4, title: 'Địa chỉ & khu vực' },
  { id: 5, title: 'Gửi duyệt' },
] as const;

export interface OnboardingStepProgress {
  id: (typeof ONBOARDING_STEPS)[number]['id'];
  title: string;
  completed: boolean;
  current: boolean;
  reachable: boolean;
  statusLabel: string;
}

/** Progress labels come from persisted onboarding fields; the selected screen step is not proof of completion. */
export function getOnboardingStepProgress(
  status: OnboardingStatusResponse,
  selectedStep: number,
): OnboardingStepProgress[] {
  const clampStep = (value: number) =>
    Number.isFinite(value) ? Math.min(5, Math.max(1, Math.trunc(value))) : 1;
  const persistedStep = clampStep(status.currentStep);
  const currentStep = clampStep(selectedStep);
  const verificationStatus = status.verificationStatus?.toLowerCase();
  const completedByStep = [
    status.personalInfoCompleted,
    status.kycSubmitted && verificationStatus !== 'rejected',
    status.skillsSelected,
    status.addressSet,
    status.onboardingStatus === 'submitted' ||
      status.onboardingStatus === 'approved',
  ];
  const reachableThrough = Math.max(persistedStep, currentStep);

  return ONBOARDING_STEPS.map(({ id, title }) => {
    const completed = completedByStep[id - 1];
    const current = id === currentStep;
    const statusLabel = current
      ? completed
        ? 'Đang xem · đã hoàn tất'
        : 'Đang thực hiện'
      : completed
        ? 'Đã hoàn tất'
        : id < persistedStep
          ? 'Cần hoàn tất'
          : 'Chưa bắt đầu';

    return {
      id,
      title,
      completed,
      current,
      reachable: id <= reachableThrough,
      statusLabel,
    };
  });
}

/** Describes KYC from the submitted flag first; backend's default pending status alone is not a submission. */
export function getKycSummaryLabel(
  status: Pick<OnboardingStatusResponse, 'kycSubmitted' | 'verificationStatus'> | null | undefined,
): string {
  if (!status?.kycSubmitted) return 'Chưa nộp hồ sơ';

  switch (status.verificationStatus?.toLowerCase()) {
    case 'rejected':
      return 'Cần cập nhật';
    case 'verified':
      return 'Đã xác minh danh tính';
    case 'pending':
      return 'Đang chờ duyệt';
    default:
      return 'Đã nộp hồ sơ';
  }
}

export const SERVICE_RADIUS_OPTIONS_KM = [5, 10, 15, 20, 30, 40];

// ── Trạng thái hồ sơ ────────────────────────────────────────────────────
//
// Chỉ nhìn `onboardingStatus`: `verificationStatus` của hồ sơ mặc định là
// 'pending' ngay khi vừa đăng ký, nên coi nó là "đã nộp" sẽ nhốt kỹ thuật viên
// mới ở màn chờ duyệt. Riêng 'verified' là dấu hiệu duyệt thật (backend cũng tự
// đồng bộ về approved).

export type OnboardingView = 'approved' | 'submitted' | 'rejected' | 'wizard';

export function resolveOnboardingView(status: OnboardingStatusResponse): OnboardingView {
  // Chỉ duyệt hồ sơ cuối mới là approved; danh tính đã xác nhận (`verificationStatus` verified của KYC) chưa đủ.
  if (status.onboardingStatus === 'approved') {
    return 'approved';
  }
  if (status.onboardingStatus === 'rejected') return 'rejected';
  if (status.onboardingStatus === 'submitted') return 'submitted';
  return 'wizard';
}

export type BackAction = 'prev-step' | 'close-scan' | 'home' | 'stay';

/**
 * Nút quay lại ở header. Chỉ lùi bước khi đang hiện form; mọi trường hợp khác (bước đầu, đã nộp, đã duyệt,
 * bị từ chối, đang tải, lỗi) giữ ở quy trình đăng ký. Chỉ hồ sơ được duyệt cuối mới về trang chủ.
 */
export function resolveBackAction(input: {
  loading: boolean;
  hasStatus: boolean;
  view: OnboardingView;
  step: number;
  entryMode: 'choose' | 'scan' | 'form';
}): BackAction {
  if (!input.loading && input.hasStatus && input.view === 'wizard') {
    if (input.step > 1) return 'prev-step';
    if (input.entryMode === 'scan') return 'close-scan';
  }
  return !input.loading && input.hasStatus && input.view === 'approved' ? 'home' : 'stay';
}

/** `yyyy-MM-dd` (backend) sang `dd/MM/yyyy` (ô nhập); sai định dạng thì để trống. */
export function isoToDob(iso: string | undefined): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  const text = match ? `${match[3]}/${match[2]}/${match[1]}` : '';
  return parseDob(text) ? text : '';
}

/** Sau đăng nhập: kỹ thuật viên chưa được duyệt thì vào thẳng luồng đăng ký. */
export async function technicianLandingRoute(): Promise<
  'TechnicianMain' | 'TechnicianOnboarding'
> {
  try {
    const status = await technicianOnboardingApi.getStatus();
    return resolveOnboardingView(status) === 'approved'
      ? 'TechnicianMain'
      : 'TechnicianOnboarding';
  } catch {
    // Keep the existing onboarding error/retry screen; never assume approval.
    return 'TechnicianOnboarding';
  }
}

// ── Bước 1: thông tin cá nhân ───────────────────────────────────────────

/** Gõ số thì tự chèn dấu `/` thành dd/MM/yyyy. */
export function formatDobInput(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/** Không dùng `new Date(string)` để ngày không bị lệch theo múi giờ. */
export function parseDob(text: string): { year: number; month: number; day: number; iso: string } | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text.trim());
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1900 ||
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return { year, month, day, iso: `${pad(year, 4)}-${pad(month)}-${pad(day)}` };
}

export function validateDob(text: string, today: Date = new Date()): string {
  if (!text.trim()) return 'Vui lòng nhập ngày sinh';
  const dob = parseDob(text);
  if (!dob) return 'Ngày sinh không hợp lệ (dd/MM/yyyy)';
  const vnToday = vnParts(today);
  let age = vnToday.year - dob.year;
  const passedBirthday =
    vnToday.month > dob.month ||
    (vnToday.month === dob.month && vnToday.day >= dob.day);
  if (!passedBirthday) age -= 1;
  if (age < 18) return 'Bạn phải đủ 18 tuổi trở lên';
  return '';
}

export function validateCitizenId(value: string): string {
  return /^\d{12}$/.test(value.trim()) ? '' : 'Số CCCD phải gồm đúng 12 chữ số';
}

export type CccdInfo = { citizenId: string; fullName: string; dob: string; gender: 'male' | 'female' | 'other' };

/** Chữ số thứ 4 của số CCCD mã hoá thế kỷ sinh và giới tính: chẵn là nam, lẻ là nữ (0/1: TK20, 2/3: TK21). */
function genderFromCitizenId(id: string): CccdInfo['gender'] {
  return Number(id[3]) % 2 === 0 ? 'male' : 'female';
}

/**
 * QR trên thẻ, chỉ cần số CCCD ở đầu chuỗi `|`; trường nào thiếu thì để trống, người dùng tự nhập:
 * - CCCD gắn chip: `số CCCD|số CMND cũ|họ tên|ddMMyyyy|giới tính|địa chỉ|ngày cấp`.
 * - Thẻ căn cước từ 07/2024 (QR mặt sau): số định danh, họ tên, ngày cấp, không có ngày sinh và giới tính;
 *   họ tên là đoạn đầu tiên không chứa chữ số, giới tính suy từ số CCCD. Bố cục này CHƯA KIỂM CHỨNG trên thẻ thật.
 * QR chỉ là dữ liệu tự khai (ai cũng tạo được), không chứng minh thẻ thật.
 */
export function parseCccdQr(raw: string): CccdInfo | null {
  const parts = raw.trim().split('|').map((part) => part.trim());
  const citizenId = parts[0];
  if (parts.length < 2 || validateCitizenId(citizenId)) return null;
  const chip = parts.length >= 5;
  const fullName = chip ? parts[2] : (parts.slice(1).find((part) => part && !/\d/.test(part)) ?? '');
  const d = chip ? parts[3] : '';
  const dob = /^\d{8}$/.test(d) ? `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}` : '';
  const g = chip ? parts[4].toLowerCase() : '';
  return {
    citizenId,
    fullName,
    dob: parseDob(dob) ? dob : '',
    gender: g === 'nam' ? 'male' : g === 'nữ' || g === 'nu' ? 'female' : genderFromCitizenId(citizenId),
  };
}

// ── Bước 4: khu vực phục vụ ─────────────────────────────────────────────

export const toAreaKey = (provinceCode: string | number, districtCode: string | number) =>
  `${provinceCode}:${districtCode}`;

export function keysToServiceAreas(keys: string[]): ServiceAreaItem[] {
  return keys.map((key) => {
    const [provinceCode, districtCode] = key.split(':');
    return { provinceCode, districtCode };
  });
}

export function serviceAreasToKeys(areas: ServiceAreaItem[] = []): string[] {
  return areas.map((a) => toAreaKey(a.provinceCode, a.districtCode));
}

const PREFIX = /^(thanh pho|tp\.?|tinh|quan|huyen|thi xa|tx\.?)\s+/;

function fold(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Bỏ tiền tố hành chính, trừ "quận 1" / "quận 10" để hai quận này không lẫn nhau. */
function nameKey(value: string): string {
  const folded = fold(value);
  const stripped = folded.replace(PREFIX, '');
  return /^\d+$/.test(stripped) ? folded : stripped;
}

const hasPhrase = (haystack: string, phrase: string) =>
  phrase.length > 1 && ` ${haystack} `.includes(` ${phrase} `);

/**
 * Đoán tỉnh và quận/huyện từ gợi ý địa chỉ (ưu tiên) rồi tới chính chuỗi địa
 * chỉ. Chỉ để chọn sẵn cho người dùng, họ vẫn chỉnh được.
 */
export function detectArea(
  provinces: Province[],
  addressText: string,
  hint: { province?: string; district?: string } = {},
): { province?: Province; district?: District } {
  const text = fold(addressText);
  const byLengthDesc = <T extends { name: string }>(list: T[]) =>
    [...list].sort((a, b) => b.name.length - a.name.length);

  const hintedProvince = hint.province ? nameKey(hint.province) : '';
  const province =
    provinces.find((p) => hintedProvince && nameKey(p.name) === hintedProvince) ??
    byLengthDesc(provinces).find((p) => hasPhrase(text, nameKey(p.name)));
  if (!province) return {};

  const districts = province.districts ?? [];
  const hintedDistrict = hint.district ? nameKey(hint.district) : '';
  const district =
    districts.find((d) => hintedDistrict && nameKey(d.name) === hintedDistrict) ??
    byLengthDesc(districts).find((d) => hasPhrase(text, nameKey(d.name)));

  return { province, district };
}

// ── Bước 3: chọn dịch vụ theo nhóm gập mở ─────────────────────────────────────────────────────────────

type ServiceGroup = readonly [string, readonly { id: string }[]];

/** Số dịch vụ đã chọn và số nhóm có ít nhất một dịch vụ được chọn (id không còn trong danh sách không tính). */
export function summarizeSkillSelection(groups: readonly ServiceGroup[], selectedIds: readonly string[]): { services: number; groups: number } {
  let services = 0;
  let touched = 0;
  for (const [, list] of groups) {
    const picked = list.filter((s) => selectedIds.includes(s.id)).length;
    services += picked;
    if (picked > 0) touched += 1;
  }
  return { services, groups: touched };
}

/** Nhóm mở sẵn khi vào bước 3: những nhóm đã có dịch vụ chọn (từ hồ sơ đã lưu), còn lại gập. */
export function initialExpandedGroups(groups: readonly ServiceGroup[], selectedIds: readonly string[]): string[] {
  return groups.filter(([, list]) => list.some((s) => selectedIds.includes(s.id))).map(([name]) => name);
}

/** #417: the server keeps at most 500 characters of the technician's address. */
export const TECHNICIAN_ADDRESS_MAX = 500;

/**
 * #409/#417: what stops step 4 (address) from being saved, or null. Typing over the address clears its coordinates, and an
 * address without coordinates is not sent: matching would keep using the old location.
 */
export function addressStepError(address: string, coords: { lat: number; lng: number } | null): { title: string; message: string } | null {
  const text = address.trim();
  if (text.length < 5) return { title: 'Thiếu địa chỉ', message: 'Vui lòng nhập địa chỉ cụ thể của bạn.' };
  if (text.length > TECHNICIAN_ADDRESS_MAX) return { title: 'Địa chỉ quá dài', message: `Địa chỉ tối đa ${TECHNICIAN_ADDRESS_MAX} ký tự.` };
  if (!coords || !Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) {
    return { title: 'Chưa xác định vị trí', message: 'Bạn vừa sửa địa chỉ. Hãy chọn một gợi ý hoặc chạm vào bản đồ để xác định lại vị trí của bạn.' };
  }
  return null;
}

/**
 * #417: the service radius as it will be stored: 1 to 40 km, rounded to one decimal the same way every time ("2,55" is 2,6 km),
 * so the confirmation can say exactly what was saved.
 */
export function readRadiusKm(text: string): { value: number; label: string } | { error: string } {
  const raw = text.trim().replace(',', '.');
  const parsed = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) : Number.NaN;
  const value = Math.round(parsed * 10) / 10;
  if (!Number.isFinite(value) || value < 1 || value > 40) return { error: 'Bán kính hoạt động từ 1 đến 40 km.' };
  return { value, label: `${String(value).replace('.', ',')} km` };
}
