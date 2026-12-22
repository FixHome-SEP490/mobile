import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Text } from 'react-native';
import SupportCaseProgressPanel from './SupportCaseProgressPanel';
import { DECISION_TEXT } from './useProposalDecision';
import { supportCasesApi, type MySupportCase, type MyRebookProposal } from '../../../api/support-cases.api';

const mockNavigate = jest.fn();
const mockDispatch = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: mockNavigate, dispatch: mockDispatch, getState: () => ({ routeNames: ['SupportCaseDetail'] }) }),
}));
jest.mock('../../../api/support-cases.api', () => ({
  ...jest.requireActual('../../../api/support-cases.api'),
  supportCasesApi: { acceptProposal: jest.fn(), declineProposal: jest.fn(), createFollowUp: jest.fn() },
}));
let mockSeq = 0;
jest.mock('../../../utils/command-id', () => ({ newCommandId: () => `cmd-${++mockSeq}` }));

const api = supportCasesApi as unknown as Record<'acceptProposal' | 'declineProposal' | 'createFollowUp', jest.Mock>;
const proposal = (over: Partial<MyRebookProposal> = {}): MyRebookProposal => ({
  id: 'p1', status: 'PENDING', version: 0, publicReason: 'Đổi kỹ thuật viên khác.', proposedAt: '2026-12-21T02:00:00.000Z', decidedAt: null,
  canAccept: true, canDecline: true, acceptUnavailableReason: null, ...over,
});
const kase = (over: Partial<MySupportCase> = {}) => ({
  id: 'case-1', status: 'in_review', nextStep: 'CONFIRM_PROPOSAL', rebookProposal: proposal(), rebookBookingId: null,
  rebookServiceOrderId: null, parentCaseId: null, canFollowUp: false, ...over,
}) as unknown as MySupportCase;

const reload = jest.fn();
async function render(item: MySupportCase, reader: 'customer' | 'technician' = 'customer', followUpTypes: string[] = []) {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<SupportCaseProgressPanel item={item} reader={reader} reload={reload} followUpTypes={followUpTypes as never} />); });
  return r;
}
/** A fresh GET hands the panel a new copy of the case. */
async function fresh(r: ReactTestRenderer, item: MySupportCase) {
  await act(async () => { r.update(<SupportCaseProgressPanel item={item} reader="customer" reload={reload} followUpTypes={[]} />); });
}
const has = (r: ReactTestRenderer, testID: string) => r.root.findAllByProps({ testID }).length > 0;
const press = async (r: ReactTestRenderer, testID: string) => { await act(async () => { r.root.findAllByProps({ testID })[0].props.onPress(); }); };
const texts = (r: ReactTestRenderer) => r.root.findAllByType(Text).map(t => [].concat(t.props.children).join('')).join(' | ');

beforeEach(() => { jest.clearAllMocks(); reload.mockReset(); mockSeq = 0; });

it('S10: accepts after a confirmation, with commandId and the proposal version, then reads the case again', async () => {
  api.acceptProposal.mockResolvedValue({ replayed: false, outcome: 'ACCEPTED', rebookBookingId: 'b2' });
  const r = await render(kase());
  await press(r, 'support-proposal-accept');
  expect(api.acceptProposal).not.toHaveBeenCalled();
  await press(r, 'support-proposal-confirm-accept');
  expect(api.acceptProposal).toHaveBeenCalledWith('case-1', 'p1', { commandId: 'cmd-1', expectedVersion: 0 });
  expect(texts(r)).toContain(DECISION_TEXT.accepted);
  expect(reload).toHaveBeenCalledTimes(1);
});

it('S10: a 409 reloads and is never sent again on its own', async () => {
  api.declineProposal.mockRejectedValue({ response: { status: 409 } });
  const r = await render(kase());
  await press(r, 'support-proposal-decline');
  await press(r, 'support-proposal-confirm-decline');
  expect(api.declineProposal).toHaveBeenCalledTimes(1);
  expect(texts(r)).toContain(DECISION_TEXT.conflict);
  expect(reload).toHaveBeenCalledTimes(1);
});

it('S10: an unclear result keeps the commandId; the manual retry comes only after a fresh read', async () => {
  api.acceptProposal.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce({ replayed: true, outcome: 'ACCEPTED', rebookBookingId: null });
  const r = await render(kase());
  await press(r, 'support-proposal-accept');
  await press(r, 'support-proposal-confirm-accept');
  expect(texts(r)).toContain(DECISION_TEXT.unknown);
  expect(has(r, 'support-proposal-accept')).toBe(false);
  await fresh(r, kase());
  await press(r, 'support-proposal-accept');
  await press(r, 'support-proposal-confirm-accept');
  expect(api.acceptProposal.mock.calls.map(c => c[2])).toEqual([
    { commandId: 'cmd-1', expectedVersion: 0 }, { commandId: 'cmd-1', expectedVersion: 0 }]);
});

describe('V4b M1: idle → sending → reconciling → ready only after a fresh read', () => {
  it('keeps the receipt and hides the old buttons until the new copy of the case arrives', async () => {
    api.acceptProposal.mockResolvedValue({ replayed: false, outcome: 'ACCEPTED', rebookBookingId: 'b2' });
    const r = await render(kase());
    await press(r, 'support-proposal-accept');
    await press(r, 'support-proposal-confirm-accept');
    expect(texts(r)).toContain(DECISION_TEXT.accepted);
    expect(has(r, 'support-proposal-checking')).toBe(true);
    expect(has(r, 'support-proposal-accept')).toBe(false);
    expect(has(r, 'support-proposal-decline')).toBe(false);
    await fresh(r, kase({ nextStep: 'CONFIRM_REBOOK', rebookBookingId: 'b2',
      rebookProposal: proposal({ status: 'ACCEPTED', canAccept: false, canDecline: false }) }));
    expect(has(r, 'support-proposal-checking')).toBe(false);
    expect(has(r, 'support-rebook-choose')).toBe(true);
  });

  it('POST recorded but the read fails: the receipt stays, no old button, only "Kiểm tra trạng thái"', async () => {
    api.acceptProposal.mockResolvedValue({ replayed: false, outcome: 'ACCEPTED', rebookBookingId: null });
    reload.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const r = await render(kase());
    await press(r, 'support-proposal-accept');
    await press(r, 'support-proposal-confirm-accept');
    expect(has(r, 'support-proposal-stale')).toBe(true);
    expect(texts(r)).toContain(DECISION_TEXT.accepted);
    expect(has(r, 'support-proposal-accept')).toBe(false);
    await press(r, 'support-proposal-check');
    expect(reload).toHaveBeenCalledTimes(2);
    expect(api.acceptProposal).toHaveBeenCalledTimes(1);
    await fresh(r, kase({ rebookProposal: proposal({ status: 'ACCEPTED', canAccept: false, canDecline: false }), nextStep: 'BEING_HANDLED' } as never));
    expect(has(r, 'support-proposal-stale')).toBe(false);
  });

  it('a 409 while the case still shows PENDING keeps the buttons hidden until a new read, then uses the new version', async () => {
    api.acceptProposal.mockRejectedValueOnce({ response: { status: 409 } }).mockResolvedValueOnce({ replayed: false });
    const r = await render(kase());
    await press(r, 'support-proposal-accept');
    await press(r, 'support-proposal-confirm-accept');
    expect(texts(r)).toContain(DECISION_TEXT.conflict);
    expect(has(r, 'support-proposal-accept')).toBe(false);
    await fresh(r, kase({ rebookProposal: proposal({ version: 3 }) }));
    await press(r, 'support-proposal-accept');
    await press(r, 'support-proposal-confirm-accept');
    // Never the old instruction: a new command and the version just read.
    expect(api.acceptProposal.mock.calls.map(c => c[2])).toEqual([
      { commandId: 'cmd-1', expectedVersion: 0 }, { commandId: 'cmd-2', expectedVersion: 3 }]);
  });

  it('a 409 whose read fails shows no button', async () => {
    api.declineProposal.mockRejectedValue({ response: { status: 409 } });
    reload.mockRejectedValueOnce(new Error('offline'));
    const r = await render(kase());
    await press(r, 'support-proposal-decline');
    await press(r, 'support-proposal-confirm-decline');
    expect(has(r, 'support-proposal-stale')).toBe(true);
    expect(has(r, 'support-proposal-accept') || has(r, 'support-proposal-decline')).toBe(false);
  });

  it('a double tap on the confirmation sends one command', async () => {
    let settle!: (value: unknown) => void;
    api.acceptProposal.mockReturnValue(new Promise((resolve) => { settle = resolve; }));
    const r = await render(kase());
    await press(r, 'support-proposal-accept');
    const confirm = r.root.findAllByProps({ testID: 'support-proposal-confirm-accept' })[0].props.onPress;
    await act(async () => { confirm(); confirm(); });
    expect(api.acceptProposal).toHaveBeenCalledTimes(1);
    await act(async () => { settle({ replayed: false }); });
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a late answer for a replaced proposal is dropped and its buttons come from the new one', async () => {
    let settle!: (value: unknown) => void;
    api.acceptProposal.mockReturnValue(new Promise((resolve) => { settle = resolve; }));
    const r = await render(kase());
    await press(r, 'support-proposal-accept');
    await press(r, 'support-proposal-confirm-accept');
    await fresh(r, kase({ rebookProposal: proposal({ id: 'p2', version: 0 }) }));
    await act(async () => { settle({ replayed: false }); });
    expect(texts(r)).not.toContain(DECISION_TEXT.accepted);
    expect(reload).not.toHaveBeenCalled();
    expect(has(r, 'support-proposal-checking')).toBe(false);
    expect(has(r, 'support-proposal-accept')).toBe(true);
  });

  it('version 0 is sent as 0', async () => {
    api.declineProposal.mockResolvedValue({ replayed: false });
    const r = await render(kase());
    await press(r, 'support-proposal-decline');
    await press(r, 'support-proposal-confirm-decline');
    expect(api.declineProposal.mock.calls[0][2]).toMatchObject({ expectedVersion: 0 });
  });
});

it('S10: shows why accepting is unavailable and keeps decline', async () => {
  const r = await render(kase({ rebookProposal: proposal({ canAccept: false, acceptUnavailableReason: 'FixHome đang kiểm tra lại đơn này.' }) }));
  expect(has(r, 'support-proposal-accept')).toBe(false);
  expect(has(r, 'support-proposal-decline')).toBe(true);
  expect(has(r, 'support-proposal-blocked')).toBe(true);
});

it('S11/S12: chooses the new schedule, waits, then opens the new order only with its id', async () => {
  let r = await render(kase({ nextStep: 'CONFIRM_REBOOK', rebookProposal: proposal({ status: 'ACCEPTED', canAccept: false, canDecline: false }), rebookBookingId: 'b2' }));
  await press(r, 'support-rebook-choose');
  expect(mockNavigate).toHaveBeenCalledWith('CustomerInterruptionRebook', { bookingId: 'b2' });
  r = await render(kase({ nextStep: 'WAIT_FOR_TECHNICIAN', rebookProposal: null }));
  expect(has(r, 'support-wait-technician')).toBe(true);
  r = await render(kase({ nextStep: 'VIEW_NEW_ORDER', rebookProposal: null, rebookServiceOrderId: null }));
  expect(has(r, 'support-open-new-order')).toBe(false);
  r = await render(kase({ nextStep: 'VIEW_NEW_ORDER', rebookProposal: null, rebookServiceOrderId: 'o2' }));
  await press(r, 'support-open-new-order');
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'PUSH', payload: { name: 'CustomerOrderDetail', params: { serviceOrderId: 'o2' } } }));
});

it('S13: a technician sees progress but no customer action', async () => {
  const r = await render(kase({ nextStep: 'CONFIRM_REBOOK', rebookBookingId: 'b2' }), 'technician');
  for (const id of ['support-proposal', 'support-proposal-accept', 'support-proposal-decline', 'support-rebook-choose']) expect(has(r, id)).toBe(false);
  const wait = await render(kase({ nextStep: 'WAIT_FOR_TECHNICIAN', rebookProposal: null }), 'technician');
  expect(has(wait, 'support-wait-technician')).toBe(true);
});

it('follow-up: only when the server allows it, reason ≥ 10, then opens the new case', async () => {
  expect(has(await render(kase({ canFollowUp: false, status: 'resolved' } as never), 'customer', ['other']), 'support-follow-up-open')).toBe(false);
  api.createFollowUp.mockResolvedValue({ id: 'case-2' });
  const r = await render(kase({ canFollowUp: true, rebookProposal: null, nextStep: null } as never), 'technician', ['other']);
  await press(r, 'support-follow-up-open');
  await act(async () => { r.root.findByProps({ accessibilityLabel: 'Nội dung yêu cầu tiếp nối' }).props.onChangeText('ngắn'); });
  expect(r.root.findByProps({ testID: 'support-follow-up-submit' }).props.disabled).toBe(true);
  await act(async () => { r.root.findByProps({ accessibilityLabel: 'Nội dung yêu cầu tiếp nối' }).props.onChangeText('Máy lại kêu sau khi sửa'); });
  await press(r, 'support-follow-up-submit');
  expect(api.createFollowUp).toHaveBeenCalledWith('case-1', { commandId: 'cmd-1', caseType: 'other', reason: 'Máy lại kêu sau khi sửa' });
  expect(mockDispatch).toHaveBeenCalledWith(expect.objectContaining({ payload: { name: 'SupportCaseDetail', params: { caseId: 'case-2' } } }));
});

describe('V5 P0: a copy that is not current keeps the panel, its phase and command, but offers nothing new', () => {
  const with_ = async (r: ReactTestRenderer, item: MySupportCase, current: boolean) => {
    await act(async () => { r.update(<SupportCaseProgressPanel item={item} reader="customer" reload={reload} followUpTypes={['other'] as never} current={current} />); });
  };

  it('no buttons, no confirmation and no follow-up from a kept copy; they come back with a fresh one', async () => {
    const item = kase({ canFollowUp: true });
    const r = await render(item, 'customer', ['other']);
    await press(r, 'support-proposal-accept');
    expect(has(r, 'support-proposal-confirm-accept')).toBe(true);
    await with_(r, item, false);
    expect(has(r, 'support-proposal-confirm-accept')).toBe(false);
    expect(has(r, 'support-proposal-accept')).toBe(false);
    expect(has(r, 'support-follow-up-open')).toBe(false);
    expect(has(r, 'support-case-progress')).toBe(true);
    expect(api.acceptProposal).not.toHaveBeenCalled();
    await with_(r, kase({ canFollowUp: true }), true);
    expect(has(r, 'support-proposal-accept')).toBe(true);
  });

  it('an unclear answer survives a failed reload of the same case; the manual retry reuses the same command', async () => {
    api.acceptProposal.mockRejectedValueOnce(new Error('timeout'));
    reload.mockResolvedValue(false);
    const item = kase();
    const r = await render(item);
    await press(r, 'support-proposal-accept');
    await press(r, 'support-proposal-confirm-accept');
    expect(api.acceptProposal).toHaveBeenLastCalledWith('case-1', 'p1', { commandId: 'cmd-1', expectedVersion: 0 });
    // The screen keeps the old copy, marked not current: the panel and its state stay.
    await with_(r, item, false);
    expect(has(r, 'support-proposal-stale')).toBe(true);
    expect(texts(r)).toContain(DECISION_TEXT.unknown);
    // A fresh copy arrives: the unclear result offers the buttons again, and a retry sends the same command.
    api.acceptProposal.mockResolvedValueOnce({ replayed: true, outcome: 'ACCEPTED', rebookBookingId: 'b2' });
    reload.mockResolvedValue(true);
    await with_(r, kase(), true);
    await press(r, 'support-proposal-accept');
    await press(r, 'support-proposal-confirm-accept');
    expect(api.acceptProposal).toHaveBeenCalledTimes(2);
    expect(api.acceptProposal).toHaveBeenLastCalledWith('case-1', 'p1', { commandId: 'cmd-1', expectedVersion: 0 });
  });
});

describe('V6 MOB-02: the follow-up draft survives a check', () => {
  it('locks sending while the copy is not current, keeps the text, and sends once it is current again', async () => {
    api.createFollowUp.mockResolvedValue({ id: 'case-2' });
    const item = kase({ canFollowUp: true, rebookProposal: null });
    let r!: ReactTestRenderer;
    await act(async () => { r = create(<SupportCaseProgressPanel item={item} reader="customer" reload={reload} followUpTypes={['other'] as never} />); });
    await press(r, 'support-follow-up-open');
    await act(async () => { r.root.findByProps({ accessibilityLabel: 'Nội dung yêu cầu tiếp nối' }).props.onChangeText('Máy vẫn còn kêu to sau khi sửa'); });
    await act(async () => { r.update(<SupportCaseProgressPanel item={item} reader="customer" reload={reload} followUpTypes={['other'] as never} current={false} />); });
    expect(has(r, 'support-follow-up-locked')).toBe(true);
    expect(r.root.findByProps({ testID: 'support-follow-up-submit' }).props.disabled).toBe(true);
    await press(r, 'support-follow-up-submit');
    expect(api.createFollowUp).not.toHaveBeenCalled();
    expect(r.root.findByProps({ accessibilityLabel: 'Nội dung yêu cầu tiếp nối' }).props.value).toBe('Máy vẫn còn kêu to sau khi sửa');
    await act(async () => { r.update(<SupportCaseProgressPanel item={kase({ canFollowUp: true, rebookProposal: null })} reader="customer" reload={reload} followUpTypes={['other'] as never} current />); });
    await press(r, 'support-follow-up-submit');
    expect(api.createFollowUp).toHaveBeenCalledTimes(1);
  });
});
