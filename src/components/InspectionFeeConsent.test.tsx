import React from 'react';
import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { InspectionFeeConsent, INSPECTION_FEE_CHANGED_MESSAGE, useInspectionFeeConsent, type InspectionFeeConsentState } from './InspectionFeeConsent';

const mockPolicy: jest.Mock = jest.fn();
jest.mock('../api/inspection-fee.api', () => ({ inspectionFeeApi: { policy: () => mockPolicy() } }));

let latest: InspectionFeeConsentState;
function Harness({ required = true }: { required?: boolean }) {
  const state = useInspectionFeeConsent();
  latest = state;
  return <InspectionFeeConsent state={state} required={required} />;
}
const texts = (r: ReactTestRenderer) => r.root.findAllByType(Text).map((n) => [n.props.children].flat().join('')).join(' | ');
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
  expect(texts(r)).toMatch(/phí đã nằm trong tiền công/);
  expect(texts(r)).toMatch(/Không áp dụng ưu đãi/);
  expect(texts(r)).not.toMatch(/Linh kiện trả riêng/);
  expect(texts(r)).not.toMatch(/thợ/);
  expect(latest.blocked(true)).toBe(true);
  expect(latest.consentFor(true)).toBeUndefined();
  await act(async () => { tick(r).props.onPress(); });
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
  await act(async () => { tick(r).props.onPress(); });
  expect(latest.accepted).toBe(true);
  mockPolicy.mockResolvedValue({ enabled: true, amountVnd: 70000, policyVersion: 'IF1-70000' });
  await act(async () => { await latest.onPolicyChanged(); });
  expect(latest.accepted).toBe(false);
  expect(latest.blocked(true)).toBe(true);
  expect(texts(r)).toContain(INSPECTION_FEE_CHANGED_MESSAGE);
  expect(texts(r)).toMatch(/70\.000/);
  await act(async () => { tick(r).props.onPress(); });
  expect(latest.consentFor(true)).toEqual({ policyVersion: 'IF1-70000' });
  await act(async () => r.unmount());
});

it('a failed read shows a retry and keeps confirm blocked for a quoted device', async () => {
  mockPolicy.mockRejectedValueOnce(new Error('offline'));
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<Harness />); });
  expect(texts(r)).toMatch(/Chưa tải được phí kiểm tra/);
  expect(latest.blocked(true)).toBe(true);
  await act(async () => { r.root.findByProps({ testID: 'inspection-fee-retry' }).props.onPress(); });
  expect(texts(r)).toMatch(/50\.000/);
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
