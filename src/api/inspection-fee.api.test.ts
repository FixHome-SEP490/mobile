import apiClient from './client';
import {
  deviceNeedsInspectionFee, inspectionFeeAckRequired, inspectionFeeApi, isInspectionFeeConsentError, readInspectionFeeTerms, readInspectionPolicy,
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
