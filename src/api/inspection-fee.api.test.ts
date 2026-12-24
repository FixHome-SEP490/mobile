import apiClient from './client';
import {
  cancelInspectionFeeNote, cancelPreviewInspectionNote, deviceNeedsInspectionFee, inspectionFeeAckRequired, inspectionFeePolicyFromError, inspectionFeeApi, isInspectionFeeConsentError, readInspectionFeeTerms, readInspectionPolicy,
} from './inspection-fee.api';
jest.mock('./client', () => ({ __esModule: true, default: { get: jest.fn() } }));
const api = apiClient as unknown as { get: jest.Mock };
const apiError = (status: number, code: string, details?: unknown) => ({ response: { status, data: { error: { code, message: 'x', details } } } });

describe('readInspectionPolicy', () => {
  it('reads enabled, amountVnd and policyVersion from the server', () => {
    expect(readInspectionPolicy({ enabled: true, amountVnd: 50000, policyVersion: 'IF1-50000' })).toEqual({ enabled: true, amountVnd: 50000, policyVersion: 'IF1-50000' });
    expect(readInspectionPolicy({ enabled: false, amountVnd: 0, policyVersion: 'IF1-0', extra: 1 })).toEqual({ enabled: false, amountVnd: 0, policyVersion: 'IF1-0' });
  });
  it.each([null, undefined, {}, { enabled: 'true', amountVnd: 1, policyVersion: 'v' }, { enabled: true, amountVnd: 1.5, policyVersion: 'v' },
    { enabled: true, amountVnd: -1, policyVersion: 'v' }, { enabled: true, amountVnd: 1, policyVersion: '' }, { enabled: true, amountVnd: 1, version: 'v' }])(
    'rejects a malformed policy %p', (value) => {
      expect(() => readInspectionPolicy(value)).toThrow();
    });
  it('GET /inspection-fee/policy unwraps data', async () => {
    api.get.mockResolvedValue({ data: { data: { enabled: true, amountVnd: 70000, policyVersion: 'IF1-70000' } } });
    await expect(inspectionFeeApi.policy()).resolves.toEqual({ enabled: true, amountVnd: 70000, policyVersion: 'IF1-70000' });
    expect(api.get).toHaveBeenCalledWith('/inspection-fee/policy');
  });
});

describe('server answers about the fee', () => {
  it('recognises the two consent refusals only', () => {
    expect(isInspectionFeeConsentError(apiError(422, 'INSPECTION_FEE_CONSENT_REQUIRED'))).toBe(true);
    expect(isInspectionFeeConsentError(apiError(409, 'INSPECTION_FEE_POLICY_CHANGED'))).toBe(true);
    expect(isInspectionFeeConsentError(apiError(409, 'PENDING_VISIT_LIMIT_REACHED'))).toBe(false);
    expect(isInspectionFeeConsentError(new Error('offline'))).toBe(false);
  });
  it('reads the acknowledgement refusal with the amount the booking agreed to', () => {
    expect(inspectionFeeAckRequired(apiError(422, 'INSPECTION_FEE_ACK_REQUIRED', { amountVnd: 50000, policyVersion: 'IF1-50000' })))
      .toEqual({ amountVnd: 50000, policyVersion: 'IF1-50000' });
    expect(inspectionFeeAckRequired(apiError(422, 'INSPECTION_FEE_ACK_REQUIRED', { amountVnd: 'x' }))).toBeNull();
    expect(inspectionFeeAckRequired(apiError(422, 'VALIDATION_FAILED', { amountVnd: 50000 }))).toBeNull();
  });
  it('reads frozen booking terms like the server; anything malformed is no fee', () => {
    expect(readInspectionFeeTerms({ enabled: true, amountVnd: 50000, policyVersion: 'IF1-50000', acceptedAt: '2026-12-01T00:00:00Z' }))
      .toEqual({ amountVnd: 50000, policyVersion: 'IF1-50000' });
    expect(readInspectionFeeTerms(null)).toBeNull();
    expect(readInspectionFeeTerms({ enabled: false, amountVnd: 50000, policyVersion: 'IF1-50000' })).toBeNull();
    expect(readInspectionFeeTerms({ enabled: true, amountVnd: 0, policyVersion: 'IF1-0' })).toBeNull();
  });
});

describe('deviceNeedsInspectionFee', () => {
  it('follows the server: Catalog V2 without a firm variant, or a legacy service quoted on site', () => {
    expect(deviceNeedsInspectionFee({ catalogV2: true, preview: { status: 'FIXED_PRICE', selectedVariant: { variantCode: 'AC-01-02' } } })).toBe(false);
    expect(deviceNeedsInspectionFee({ catalogV2: true, preview: { status: 'INSPECTION_REQUIRED', selectedVariant: null } })).toBe(true);
    expect(deviceNeedsInspectionFee({ catalogV2: true, preview: null })).toBe(true);
    expect(deviceNeedsInspectionFee({ catalogV2: false, pricingMode: 'fixed_price' })).toBe(false);
    expect(deviceNeedsInspectionFee({ catalogV2: false, pricingMode: 'inspection_required' })).toBe(true);
  });
});

describe('L02 cancel preview and the policy sent with a refusal', () => {
  it('adds one line only when the preview carries inspectionFee with an agreed amount', () => {
    const note = cancelInspectionFeeNote({ inspectionFee: { label: 'x', agreedAmountVnd: 50000, policyVersion: 'IF1-50000', amountVnd: 0, appliesOnCancel: false, appliesWhen: 'QUOTATION_REFUSED_AFTER_CHECK_IN' } });
    expect(note).toMatch(/^Hủy lịch không mất phí kiểm tra\. Phí 50\.000.* chỉ áp dụng khi bạn từ chối báo giá sau khi kỹ thuật viên đã kiểm tra\.$/);
    expect(cancelInspectionFeeNote({ allowed: true })).toBeNull();
    expect(cancelInspectionFeeNote(null)).toBeNull();
    expect(cancelInspectionFeeNote({ inspectionFee: { agreedAmountVnd: 0 } })).toBeNull();
  });
  it('reads details.policy from 422/409 only', () => {
    const policy = { enabled: true, amountVnd: 60000, policyVersion: 'IF1-60000' };
    expect(inspectionFeePolicyFromError(apiError(409, 'INSPECTION_FEE_POLICY_CHANGED', { policy }))).toEqual(policy);
    expect(inspectionFeePolicyFromError(apiError(422, 'INSPECTION_FEE_CONSENT_REQUIRED', { policy }))).toEqual(policy);
    expect(inspectionFeePolicyFromError(apiError(422, 'INSPECTION_FEE_CONSENT_REQUIRED'))).toBeNull();
    expect(inspectionFeePolicyFromError(apiError(409, 'OTHER', { policy }))).toBeNull();
  });
});

describe('cancelPreviewInspectionNote', () => {
  afterEach(() => { jest.useRealTimers(); api.get.mockReset(); });
  it('reads the order or visit preview and returns the fee line', async () => {
    api.get.mockResolvedValueOnce({ data: { data: { allowed: true, inspectionFee: { agreedAmountVnd: 50000 } } } });
    await expect(cancelPreviewInspectionNote('order', 'o-1')).resolves.toMatch(/^Hủy lịch không mất phí kiểm tra/);
    expect(api.get).toHaveBeenCalledWith('/service-orders/o-1/cancel-preview', { timeout: 3000 });
    api.get.mockResolvedValueOnce({ data: { data: { allowed: true } } });
    await expect(cancelPreviewInspectionNote('visit', 'v-1')).resolves.toBeNull();
    expect(api.get).toHaveBeenLastCalledWith('/visit-groups/v-1/cancel-preview', { timeout: 3000 });
  });
  it('an error gives null, never throws', async () => {
    api.get.mockRejectedValueOnce(new Error('403'));
    await expect(cancelPreviewInspectionNote('order', 'o-1')).resolves.toBeNull();
  });
  it('a slow preview gives null after the timeout', async () => {
    jest.useFakeTimers();
    api.get.mockReturnValueOnce(new Promise(() => undefined));
    const pending = cancelPreviewInspectionNote('visit', 'v-1');
    jest.advanceTimersByTime(3000);
    await expect(pending).resolves.toBeNull();
  });
});
