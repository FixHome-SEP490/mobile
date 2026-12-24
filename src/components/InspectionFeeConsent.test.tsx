import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { InspectionFeeConsent, INSPECTION_FEE_CHANGED_MESSAGE, useInspectionFeeConsent, type InspectionFeeConsentState } from './InspectionFeeConsent';

const mockPolicy: jest.Mock = jest.fn();
jest.mock('../api/inspection-fee.api', () => ({ ...jest.requireActual('../api/inspection-fee.api'), inspectionFeeApi: { policy: () => mockPolicy() } }));

let latest: InspectionFeeConsentState;
// Kept outside the component: the hooks lint forbids reassigning an outer variable inside it.
const capture = (state: InspectionFeeConsentState) => { latest = state; };
function Harness({ required = true }: { required?: boolean }) {
  const state = useInspectionFeeConsent();
  capture(state);
  return <InspectionFeeConsent state={state} required={required} />;
}
const texts = (r: ReactTestRenderer) => r.root.findAllByType(Text).map((n) => [n.props.children].flat().join('')).join(' | ');
// The checkbox component carries the testID first; its own onToggle is what the inner Pressable presses.
const tick = (r: ReactTestRenderer) => r.root.findByProps({ testID: 'inspection-fee-accept' });

beforeEach(() => {
  mockPolicy.mockReset();
  mockPolicy.mockResolvedValue({ enabled: true, amountVnd: 50000, policyVersion: 'IF1-50000' });
});

it('shows the amount per visit and the short policy; confirm is blocked until ticked', async () => {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<Harness />); });
  expect(texts(r)).toMatch(/50\.000.*\/ lượt/);
  expect(texts(r)).toMatch(/từ chối báo giá sau khi kỹ thuật viên đã đến kiểm tra/);
  expect(texts(r)).toMatch(/thanh toán qua hóa đơn FixHome/);
  expect(texts(r)).not.toMatch(/Chỉ thu khi/);
  expect(texts(r)).toMatch(/phí đã nằm trong tiền công/);
  expect(texts(r)).toMatch(/Không áp dụng ưu đãi/);
  expect(texts(r)).not.toMatch(/Linh kiện trả riêng/);
  expect(texts(r)).not.toMatch(/thợ/);
  expect(latest.blocked(true)).toBe(true);
  expect(latest.consentFor(true)).toBeUndefined();
  await act(async () => { tick(r).props.onToggle(); });
  expect(latest.blocked(true)).toBe(false);
  expect(latest.consentFor(true)).toEqual({ policyVersion: 'IF1-50000' });
  // A device with a firm price needs no consent and sends none.
  expect(latest.consentFor(false)).toBeUndefined();
  expect(latest.blocked(false)).toBe(false);
  await act(async () => r.unmount());
});

it('a changed policy reloads, unticks and asks again', async () => {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<Harness />); });
  await act(async () => { tick(r).props.onToggle(); });
  expect(latest.accepted).toBe(true);
  mockPolicy.mockResolvedValue({ enabled: true, amountVnd: 70000, policyVersion: 'IF1-70000' });
  await act(async () => { await latest.onPolicyChanged(); });
  expect(latest.accepted).toBe(false);
  expect(latest.blocked(true)).toBe(true);
  expect(texts(r)).toContain(INSPECTION_FEE_CHANGED_MESSAGE);
  expect(texts(r)).toMatch(/70\.000/);
  await act(async () => { tick(r).props.onToggle(); });
  expect(latest.consentFor(true)).toEqual({ policyVersion: 'IF1-70000' });
  await act(async () => r.unmount());
});

it('a failed read shows nothing and never blocks until the server asks; then the retry appears', async () => {
  mockPolicy.mockRejectedValueOnce(new Error('offline'));
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<Harness />); });
  expect(r.toJSON()).toBeNull();
  expect(texts(r)).not.toMatch(/Chưa tải được phí kiểm tra/);
  expect(latest.blocked(true)).toBe(false);
  expect(latest.consentFor(true)).toBeUndefined();
  // The server refused without a readable policy and the read fails again: the block and its retry show.
  mockPolicy.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await latest.onPolicyChanged(); });
  expect(texts(r)).toMatch(/Chưa tải được phí kiểm tra/);
  await act(async () => { r.root.findByProps({ testID: 'inspection-fee-retry' }).props.onPress(); });
  expect(texts(r)).toMatch(/50\.000/);
  await act(async () => r.unmount());
});

it('409 POLICY_CHANGED uses the policy the server sent, without reading it again', async () => {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<Harness />); });
  await act(async () => { tick(r).props.onToggle(); });
  mockPolicy.mockClear();
  const error = { response: { status: 409, data: { error: { code: 'INSPECTION_FEE_POLICY_CHANGED', details: { policy: { enabled: true, amountVnd: 80000, policyVersion: 'IF1-80000' } } } } } };
  await act(async () => { await latest.onPolicyChanged(error); });
  expect(mockPolicy).not.toHaveBeenCalled();
  expect(latest.accepted).toBe(false);
  expect(texts(r)).toMatch(/80\.000/);
  expect(texts(r)).toContain(INSPECTION_FEE_CHANGED_MESSAGE);
  await act(async () => { tick(r).props.onToggle(); });
  expect(latest.consentFor(true)).toEqual({ policyVersion: 'IF1-80000' });
  // A refusal without a readable policy falls back to reading it.
  await act(async () => { await latest.onPolicyChanged({ response: { status: 422, data: { error: { code: 'INSPECTION_FEE_CONSENT_REQUIRED' } } } }); });
  expect(mockPolicy).toHaveBeenCalledTimes(1);
  await act(async () => r.unmount());
});

it('policy off or no quoted device: nothing shown, nothing blocked, no consent sent', async () => {
  mockPolicy.mockResolvedValue({ enabled: false, amountVnd: 0, policyVersion: 'IF1-0' });
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<Harness />); });
  expect(r.root.findAll((n) => n.props?.testID === 'inspection-fee-consent')).toHaveLength(0);
  expect(latest.blocked(true)).toBe(false);
  expect(latest.consentFor(true)).toBeUndefined();
  await act(async () => r.update(<Harness required={false} />));
  expect(r.root.findAll((n) => n.props?.testID === 'inspection-fee-consent')).toHaveLength(0);
  await act(async () => r.unmount());
});

it('a policy still loading never blocks the confirm', async () => {
  let resolve!: (v: unknown) => void;
  mockPolicy.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<Harness />); });
  expect(texts(r)).toMatch(/Đang tải phí kiểm tra/);
  expect(latest.blocked(true)).toBe(false);
  expect(latest.consentFor(true)).toBeUndefined();
  await act(async () => { resolve({ enabled: true, amountVnd: 50000, policyVersion: 'IF1-50000' }); });
  expect(latest.blocked(true)).toBe(true);
  await act(async () => r.unmount());
});

it('once the server asked (422/409), the box shows and the consent is sent even if no device looked quoted on site', async () => {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<Harness required={false} />); });
  expect(r.root.findAll((n) => n.props?.testID === 'inspection-fee-consent')).toHaveLength(0);
  expect(latest.blocked(false)).toBe(false);
  await act(async () => { await latest.onPolicyChanged(); });
  expect(latest.serverAsked).toBe(true);
  expect(texts(r)).toContain(INSPECTION_FEE_CHANGED_MESSAGE);
  expect(latest.blocked(false)).toBe(true);
  await act(async () => { tick(r).props.onToggle(); });
  expect(latest.blocked(false)).toBe(false);
  expect(latest.consentFor(false)).toEqual({ policyVersion: 'IF1-50000' });
  await act(async () => r.unmount());
});
