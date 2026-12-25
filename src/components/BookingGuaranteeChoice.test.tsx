import React from 'react';
import { Modal, Pressable, Text } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { BookingGuaranteeChoice, useBookingGuarantee, type BookingGuaranteeState } from './BookingGuaranteeChoice';

const mockPolicy = jest.fn();
jest.mock('../api/booking-guarantee.api', () => ({ ...jest.requireActual('../api/booking-guarantee.api'), bookingGuaranteeApi: { policy: () => mockPolicy() } }));

const policy = { offered: true, amountVnd: 50000, policyVersion: 'BG1-50000', availableBalanceVnd: 80000, shortfallVnd: 0, minTopUpVnd: 10000 };
const answer = (next: unknown, invitedContact = false) => ({ policy: next, invitedContact });
let state: BookingGuaranteeState;
function Host() {
  const guarantee = useBookingGuarantee();
  React.useEffect(() => { state = guarantee; });
  return <BookingGuaranteeChoice state={guarantee} onTopUp={() => undefined} />;
}
const words = (r: ReactTestRenderer) => r.root.findAllByType(Text).map((n) => [n.props.children].flat().join('')).join('\n');
async function open(first: unknown) {
  mockPolicy.mockResolvedValueOnce(first);
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<Host />); });
  return r;
}
const reloadWith = (next: unknown) => act(async () => { mockPolicy.mockResolvedValueOnce(next); await state.reload(); });
beforeEach(() => mockPolicy.mockReset());

it('read again with other terms: the choice is undone and the customer is told', async () => {
  const r = await open(answer(policy));
  await act(async () => { state.choose(true); });
  await reloadWith(answer({ ...policy, amountVnd: 70000, policyVersion: 'BG1-70000' }));
  expect(state.chosen).toBe(false);
  expect(words(r)).toContain('Khoản đảm bảo vừa thay đổi. Vui lòng xem và chọn lại.');
});

it('read again and no longer offered: the choice is undone and booking goes on without it', async () => {
  const r = await open(answer(policy));
  await act(async () => { state.choose(true); });
  await reloadWith(answer(null));
  expect(state.consent).toBeUndefined();
  expect(words(r)).toContain('Khoản đảm bảo hiện không áp dụng. Bạn vẫn đặt lịch bình thường.');
});

it('says nothing when there was no choice to undo or the terms are the same', async () => {
  const r = await open(answer(policy));
  await reloadWith(answer({ ...policy, policyVersion: 'BG2-50000' }));
  expect(state.notice).toBe('');
  await act(async () => { state.choose(true); });
  await reloadWith(answer({ ...policy, policyVersion: 'BG2-50000', availableBalanceVnd: 90000 }));
  expect(state.chosen).toBe(true);
  expect(r.root.findAllByProps({ testID: 'guarantee-notice' })).toHaveLength(0);
});

it('a refused send keeps its own words when the terms are read again after it', async () => {
  await open(answer(policy));
  await act(async () => { state.choose(true); });
  mockPolicy.mockResolvedValueOnce(answer({ ...policy, policyVersion: 'BG2-50000' }));
  await act(async () => { state.onRefused({ kind: 'changed', policy: undefined }); });
  expect(state.chosen).toBe(false);
  expect(state.notice).toContain('yêu cầu chưa được gửi');
});

it('refused for a short wallet with the amount missing: shows it without another read', async () => {
  const r = await open(answer(policy));
  await act(async () => { state.choose(true); });
  await act(async () => { state.onRefused({ kind: 'insufficient', availableVnd: 20000, shortfallVnd: 30000 }); });
  expect(mockPolicy).toHaveBeenCalledTimes(1);
  expect(state.policy).toMatchObject({ availableBalanceVnd: 20000, shortfallVnd: 30000 });
  expect(words(r)).toContain('yêu cầu chưa được gửi');
});

it('refused for a short wallet without the amount missing: reads the policy again instead of guessing', async () => {
  const r = await open(answer(policy));
  await act(async () => { state.choose(true); });
  mockPolicy.mockResolvedValueOnce(answer({ ...policy, availableBalanceVnd: 20000, shortfallVnd: 30000 }));
  await act(async () => { state.onRefused({ kind: 'insufficient', availableVnd: null, shortfallVnd: null }); });
  expect(mockPolicy).toHaveBeenCalledTimes(2);
  expect(state.policy).toMatchObject({ availableBalanceVnd: 20000, shortfallVnd: 30000 });
  expect(state.chosen).toBe(true);
  expect(state.blocked).toBe(true);
  expect(words(r)).toContain('yêu cầu chưa được gửi');
});

it('that read fails: says the balance is unknown and lets the customer check again', async () => {
  const r = await open(answer(policy));
  await act(async () => { state.choose(true); });
  mockPolicy.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { state.onRefused({ kind: 'insufficient', availableVnd: null, shortfallVnd: null }); });
  expect(state.policy?.shortfallVnd).toBe(0);
  expect(words(r)).toContain('Chưa đọc được số dư. Vui lòng thử lại.');
  mockPolicy.mockResolvedValueOnce(answer({ ...policy, availableBalanceVnd: 20000, shortfallVnd: 30000 }));
  await act(async () => { r.root.findByProps({ testID: 'guarantee-recheck' }).props.onPress(); });
  expect(state.policy?.shortfallVnd).toBe(30000);
  expect(words(r)).not.toContain('Chưa đọc được số dư');
});

it('the help sheet: its text and button are reachable, not wrapped in one big button', async () => {
  const r = await open(answer(policy));
  await act(async () => { r.root.findByProps({ testID: 'guarantee-help' }).props.onPress(); });
  const modal = r.root.findByType(Modal);
  expect(modal.props.visible).toBe(true);
  for (const node of [modal.findByProps({ testID: 'guarantee-help-close' }), ...modal.findAllByType(Text).filter((n) => String([n.props.children].flat().join('')).startsWith('•'))]) {
    const pressables: ReactTestInstance[] = [];
    for (let up = node.parent; up && up !== modal; up = up.parent) if (up.type === Pressable) pressables.push(up);
    expect(pressables).toHaveLength(0);
  }
  await act(async () => { modal.findByProps({ testID: 'guarantee-help-backdrop' }).props.onPress(); });
  expect(r.root.findByType(Modal).props.visible).toBe(false);
});

it('a policy that cannot be read says so with a retry and never blocks; the retry brings both choices back', async () => {
  mockPolicy.mockRejectedValueOnce(new Error('Network Error'));
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<Host />); });
  expect(words(r)).toContain('Chưa tải được lựa chọn đảm bảo. Bạn vẫn đặt lịch bình thường');
  expect(state.blocked).toBe(false);
  expect(state.consent).toBeUndefined();
  mockPolicy.mockResolvedValueOnce(answer(policy));
  await act(async () => { r.root.findAllByProps({ testID: 'guarantee-load-retry' })[0].props.onPress(); });
  expect(r.root.findAllByProps({ testID: 'guarantee-load-error' })).toHaveLength(0);
  expect(r.root.findAllByProps({ testID: 'guarantee-none' }).length).toBeGreaterThan(0);
  expect(r.root.findAllByProps({ testID: 'guarantee-hold' }).length).toBeGreaterThan(0);
});

it('a policy that is simply not offered shows nothing', async () => {
  const r = await open(answer(null));
  expect(r.toJSON()).toBeNull();
});
