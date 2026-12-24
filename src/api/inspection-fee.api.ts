import apiClient from './client';
import { formatVnd } from '../utils/format';

/** Current policy from GET /inspection-fee/policy; the booking sends back policyVersion. */
export interface InspectionFeePolicy { enabled: boolean; amountVnd: number; policyVersion: string }
/** Body field `inspectionFeeConsent` of POST /bookings and POST /visit-groups. */
export interface InspectionFeeConsent { policyVersion: string }

export const INSPECTION_FEE_CONSENT_ERRORS = ['INSPECTION_FEE_CONSENT_REQUIRED', 'INSPECTION_FEE_POLICY_CHANGED'] as const;

export function readInspectionPolicy(value: unknown): InspectionFeePolicy {
  const p = value as Partial<InspectionFeePolicy> | null | undefined;
  if (!p || typeof p.enabled !== 'boolean' || !Number.isSafeInteger(p.amountVnd) || (p.amountVnd as number) < 0
    || typeof p.policyVersion !== 'string' || !p.policyVersion) throw Error('Chưa tải được chính sách phí kiểm tra.');
  return { enabled: p.enabled, amountVnd: p.amountVnd as number, policyVersion: p.policyVersion };
}

function apiErrorCode(err: unknown): string | undefined {
  const data = (err as { response?: { data?: { error?: { code?: unknown }; code?: unknown } } })?.response?.data;
  const code = data?.error?.code ?? data?.code;
  return typeof code === 'string' ? code : undefined;
}

/** 422 INSPECTION_FEE_CONSENT_REQUIRED or 409 INSPECTION_FEE_POLICY_CHANGED from a booking/visit create. */
export function isInspectionFeeConsentError(err: unknown): boolean {
  return (INSPECTION_FEE_CONSENT_ERRORS as readonly string[]).includes(apiErrorCode(err) ?? '');
}

/** The policy the server sent with 422 INSPECTION_FEE_CONSENT_REQUIRED / 409 INSPECTION_FEE_POLICY_CHANGED, or null. */
export function inspectionFeePolicyFromError(err: unknown): InspectionFeePolicy | null {
  if (!isInspectionFeeConsentError(err)) return null;
  const details = (err as { response?: { data?: { error?: { details?: { policy?: unknown } } } } }).response?.data?.error?.details;
  try { return readInspectionPolicy(details?.policy); } catch { return null; }
}

/** 422 INSPECTION_FEE_ACK_REQUIRED from a quotation REJECT: the amount the booking agreed to, or null for any other error. */
export function inspectionFeeAckRequired(err: unknown): { amountVnd: number; policyVersion: string } | null {
  if (apiErrorCode(err) !== 'INSPECTION_FEE_ACK_REQUIRED') return null;
  const details = (err as { response?: { data?: { error?: { details?: { amountVnd?: unknown; policyVersion?: unknown } } } } })
    .response?.data?.error?.details;
  const amountVnd = details?.amountVnd;
  if (typeof amountVnd !== 'number' || !Number.isSafeInteger(amountVnd) || amountVnd <= 0) return null;
  return { amountVnd, policyVersion: typeof details?.policyVersion === 'string' ? details.policyVersion : '' };
}

/**
 * L02: the line about the inspection fee in a cancel preview. Only when the preview carries `inspectionFee` (the booking
 * froze fee terms) with a positive agreed amount; anything else adds nothing, so the cancel screen stays as it is.
 */
export function cancelInspectionFeeNote(preview: unknown): string | null {
  const fee = (preview as { inspectionFee?: { agreedAmountVnd?: unknown } } | null | undefined)?.inspectionFee;
  const amount = fee?.agreedAmountVnd;
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) return null;
  return `Hủy lịch không mất phí kiểm tra. Phí ${formatVnd(amount)} chỉ áp dụng khi bạn từ chối báo giá sau khi kỹ thuật viên đã kiểm tra.`;
}

/** How long the cancel button waits for the preview before the confirmation opens as before (PO 24/12/2026). */
export const CANCEL_PREVIEW_TIMEOUT_MS = 3000;

/**
 * Reads the L02 cancel preview of an order or a visit (customer only) just for its inspection fee line. Never throws and
 * never waits longer than `timeoutMs`: an error, a slow answer or no fee field gives null, and the cancel goes on as before.
 * The preview token is not sent with the cancel.
 */
export async function cancelPreviewInspectionNote(kind: 'order' | 'visit', id: string, timeoutMs = CANCEL_PREVIEW_TIMEOUT_MS): Promise<string | null> {
  const path = kind === 'order' ? `/service-orders/${encodeURIComponent(id)}/cancel-preview` : `/visit-groups/${encodeURIComponent(id)}/cancel-preview`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
  const read = apiClient.get(path, { timeout: timeoutMs }).then(
    (response) => { const body = response?.data as { data?: unknown } | undefined; return cancelInspectionFeeNote(body && 'data' in body ? body.data : body); },
    () => null,
  );
  try { return await Promise.race([read, late]); } finally { if (timer) clearTimeout(timer); }
}

export const inspectionFeeApi = {
  async policy(): Promise<InspectionFeePolicy> {
    return readInspectionPolicy((await apiClient.get('/inspection-fee/policy')).data.data);
  },
};

/**
 * Whether the server will freeze fee terms for this device (backend bookings.service:
 * Catalog V2 without a firm variant, or a legacy service quoted on site). Erring
 * towards true only asks for a consent the server then ignores.
 */
export function deviceNeedsInspectionFee(device: {
  catalogV2: boolean;
  pricingMode?: string | null;
  preview?: { status?: string | null; selectedVariant?: unknown } | null;
}): boolean {
  if (device.catalogV2) return !(device.preview?.status === 'FIXED_PRICE' && device.preview.selectedVariant);
  return String(device.pricingMode ?? '').toLowerCase() !== 'fixed_price';
}

/** The booking's frozen fee terms (`inspectionFeeTerms`); anything malformed means no fee, as on the server. */
export function readInspectionFeeTerms(value: unknown): { amountVnd: number; policyVersion: string } | null {
  const t = value as { enabled?: unknown; amountVnd?: unknown; policyVersion?: unknown } | null | undefined;
  if (!t || t.enabled !== true || typeof t.amountVnd !== 'number' || !Number.isSafeInteger(t.amountVnd) || t.amountVnd <= 0
    || typeof t.policyVersion !== 'string' || !t.policyVersion) return null;
  return { amountVnd: t.amountVnd, policyVersion: t.policyVersion };
}
