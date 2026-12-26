import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Text } from 'react-native';
import TechnicianCooperationScreen from './TechnicianCooperationScreen';
import { technicianCooperationApi, type CooperationMine } from '../../api/technician-cooperation.api';

jest.mock('../../api/technician-cooperation.api', () => ({
  ...jest.requireActual('../../api/technician-cooperation.api'),
  technicianCooperationApi: { getMine: jest.fn(), preview: jest.fn(), confirm: jest.fn(), receipt: jest.fn(), requestReturn: jest.fn() },
}));
const mockWallet = jest.fn();
jest.mock('../../api/wallet.api', () => ({ walletApi: { getMyWallet: () => mockWallet() } }));
let mockSeq = 0;
jest.mock('../../utils/command-id', () => ({ newCommandId: () => `req-${++mockSeq}` }));
jest.mock('@react-navigation/native', () => {
  const ReactActual = jest.requireActual('react');
  return {
    useNavigation: () => ({ goBack: jest.fn(), canGoBack: () => true, navigate: jest.fn() }),
    useFocusEffect: (fn: () => void) => ReactActual.useEffect(fn, [fn]),
  };
});
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: (p: { children: React.ReactNode }) => p.children }));
jest.mock('../../components/BackButton', () => ({ __esModule: true, default: () => null }));
jest.mock('../../hooks/useKeyboardInset', () => ({ useKeyboardInset: () => 0 }));
// V5: the terms come from the server with the preview (same version as the preview).
const V = 'cooperation-exit-dev-v1';
const terms = { version: V, environmentLabel: 'Môi trường kiểm thử', title: 'Điều khoản dừng hợp tác với FixHome',
  sections: [{ title: 'Ngừng nhận đơn mới', body: 'Sau khi bạn xác nhận, FixHome sẽ dừng gửi đơn mới.' }, { title: 'Giữ các đơn đã nhận', body: 'Các đơn bạn đã nhận vẫn còn hiệu lực.' }],
  confirmStatement: 'Tôi đã đọc điều khoản và hiểu rằng tôi sẽ ngừng nhận đơn mới. Các đơn đã nhận vẫn cần hoàn thành.' };

const api = technicianCooperationApi as unknown as Record<'getMine' | 'preview' | 'confirm' | 'receipt' | 'requestReturn', jest.Mock>;
const EP = '11111111-1111-4111-8111-111111111111';
const active: CooperationMine = { state: 'ACTIVE', policyVersion: V, terms, exitEnabled: true, canStartExit: true, canRequestReturn: false,
  currentReceipt: null, currentObligations: null, returnRequest: null, pastReceipts: [], jobMinimumBalanceVnd: 200000, securityHold: null };
const receipt = { episodeId: EP, receiptNo: 'EXIT-2026-000123', confirmedAt: '2026-12-21T03:30:00.000Z', reasonCode: 'TEMPORARY_BREAK' as const,
  reasonText: null, policyVersion: V, obligationsAtConfirm: { activeOrders: 2, activeWarranties: 5, openClaims: 1, observedAt: null },
  obligationsClearedAt: null, endedAt: null, reserve: { state: 'NONE' as const, amountVnd: 0, live: false, quoteStatus: 'NOT_APPLIED' as const, heldAt: null, releasedAt: null, holdId: null, sandbox: false } };
const exited: CooperationMine = { ...active, state: 'EXITED', canStartExit: false, canRequestReturn: true, currentReceipt: receipt,
  currentObligations: { activeOrders: 1, activeWarranties: 5, openClaims: 0, observedAt: null } };
const preview = { previewId: '22222222-2222-4222-8222-222222222222', expiresAt: '2026-12-21T03:45:00.000Z', policyVersion: V, terms,
  reasonCode: 'TEMPORARY_BREAK' as const, reasonText: null, obligations: { activeOrders: 2, activeWarranties: 5, openClaims: 1, observedAt: null },
  reserve: { status: 'NOT_APPLIED' as const, amountVnd: 0, live: false, sufficient: null, sandbox: false } };

async function render() {
  let r!: ReactTestRenderer;
  await act(async () => { r = create(<TechnicianCooperationScreen />); });
  await act(async () => { await Promise.resolve(); });
  return r;
}
const has = (r: ReactTestRenderer, testID: string) => r.root.findAllByProps({ testID }).length > 0;
const press = async (r: ReactTestRenderer, testID: string) => { await act(async () => { r.root.findAllByProps({ testID })[0].props.onPress(); }); };
const texts = (r: ReactTestRenderer) => r.root.findAllByType(Text).map((t) => [].concat(t.props.children).join('')).join(' | ');

async function toConfirmStep(r: ReactTestRenderer) {
  await press(r, 'cooperation-start-exit');
  await press(r, 'cooperation-reason-TEMPORARY_BREAK');
  await press(r, 'cooperation-preview');
  await press(r, 'cooperation-next');
  await press(r, 'cooperation-accept-policy');
}

beforeEach(() => {
  jest.clearAllMocks(); mockSeq = 0;
  api.getMine.mockResolvedValue(active);
  api.preview.mockResolvedValue(preview);
});

it('hides "Dừng hợp tác" when the server does not allow it (flag off)', async () => {
  api.getMine.mockResolvedValue({ ...active, exitEnabled: false, canStartExit: false });
  const r = await render();
  expect(texts(r)).toContain('Đang hợp tác');
  expect(has(r, 'cooperation-start-exit')).toBe(false);
});

it('stops in two steps: preview shows the consequences, confirm sends the preview, policy and one request id', async () => {
  const r = await render();
  await press(r, 'cooperation-start-exit');
  await press(r, 'cooperation-reason-TEMPORARY_BREAK');
  await press(r, 'cooperation-preview');
  expect(api.preview).toHaveBeenCalledWith('TEMPORARY_BREAK', undefined);
  expect(texts(r)).toContain('Việc đang làm: 2 đơn');
  // PO 26/12/2026: no reserve any more; only the job minimum stays in the wallet until old work ends.
  expect(texts(r)).not.toContain('Khoản bảo đảm');
  expect(texts(r)).toContain('Số dư tối thiểu để nhận việc ở lại trong ví tới khi các việc trên kết thúc, phần trên mức vẫn rút được.');
  await press(r, 'cooperation-next');
  expect(r.root.findByProps({ testID: 'cooperation-confirm' }).props.disabled).toBe(true);
  await press(r, 'cooperation-accept-policy');
  api.confirm.mockResolvedValue({ receipt, replayed: false });
  api.getMine.mockResolvedValue(exited);
  await press(r, 'cooperation-confirm');
  expect(api.confirm).toHaveBeenCalledWith(preview.previewId, V, 'req-1');
  expect(has(r, 'cooperation-receipt')).toBe(true);
  expect(texts(r)).toContain('EXIT-2026-000123');
});

it('an unclear result reads the state first, and a second press reuses the same request id', async () => {
  const r = await render();
  await toConfirmStep(r);
  api.confirm.mockRejectedValueOnce(new Error('Network Error')).mockResolvedValueOnce({ receipt, replayed: true });
  await press(r, 'cooperation-confirm');
  expect(api.getMine).toHaveBeenCalledTimes(2);
  expect(texts(r)).toContain('Chưa xác nhận được kết quả');
  api.getMine.mockResolvedValue(exited);
  await press(r, 'cooperation-confirm');
  expect(api.confirm.mock.calls.map((c) => c[2])).toEqual(['req-1', 'req-1']);
});

it('a stale preview goes back to step 1 for a new preview, never sent again on its own', async () => {
  const r = await render();
  await toConfirmStep(r);
  api.confirm.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'COOPERATION_PREVIEW_STALE' } } } });
  await press(r, 'cooperation-confirm');
  expect(api.confirm).toHaveBeenCalledTimes(1);
  expect(has(r, 'cooperation-step-1')).toBe(true);
  expect(has(r, 'cooperation-preview')).toBe(true);
  expect(texts(r)).toContain('Thông tin đã thay đổi so với bản xem trước');
});

it('after stopping: shows the receipt, what is left now, and sends a return request', async () => {
  api.getMine.mockResolvedValue(exited);
  const r = await render();
  expect(texts(r)).toContain('Đã dừng hợp tác');
  expect(texts(r)).toContain('Việc đang làm: 1 đơn');
  const input = r.root.findByProps({ accessibilityLabel: 'Lý do muốn quay lại' });
  await act(async () => { input.props.onChangeText('ngắn'); });
  expect(r.root.findByProps({ testID: 'cooperation-return-submit' }).props.disabled).toBe(true);
  await act(async () => { input.props.onChangeText('Tôi đã sắp xếp được thời gian'); });
  api.requestReturn.mockResolvedValue({ request: {}, replayed: false });
  api.getMine.mockResolvedValue({ ...exited, canRequestReturn: false,
    returnRequest: { id: 'r', episodeId: EP, status: 'REQUESTED', reason: 'x', publicNote: null, createdAt: '2026-12-22T00:00:00.000Z', decidedAt: null, version: 0 } });
  await press(r, 'cooperation-return-submit');
  // L06: the first request of an exit sends only the episode it answers.
  expect(api.requestReturn).toHaveBeenCalledWith('Tôi đã sắp xếp được thời gian', 'req-1', { episodeId: EP, returnRequestId: null, expectedVersion: null });
  expect(texts(r)).toContain('Đã gửi, đang chờ FixHome xem xét');
  expect(has(r, 'cooperation-return-submit')).toBe(false);
});

it('V4 C2: shows the receipt from the confirmation at once and never offers a second exit when the reload fails', async () => {
  const r = await render();
  await toConfirmStep(r);
  api.confirm.mockResolvedValueOnce({ receipt, replayed: false });
  api.getMine.mockRejectedValueOnce(new Error('offline'));
  await press(r, 'cooperation-confirm');
  expect(api.confirm).toHaveBeenCalledTimes(1);
  expect(has(r, 'cooperation-receipt')).toBe(true);
  expect(texts(r)).toContain('EXIT-2026-000123');
  expect(texts(r)).toContain('Đã ghi nhận yêu cầu. Chưa tải lại được tình trạng.');
  expect(texts(r)).toContain('Đã dừng hợp tác');
  expect(has(r, 'cooperation-start-exit')).toBe(false);
  expect(has(r, 'cooperation-confirm')).toBe(false);
  expect(has(r, 'cooperation-return-submit')).toBe(false);
  // Retry reads the state only; the confirmation is never sent again.
  api.getMine.mockResolvedValueOnce(exited);
  await press(r, 'cooperation-reload');
  expect(api.confirm).toHaveBeenCalledTimes(1);
  expect(has(r, 'cooperation-reload')).toBe(false);
  expect(texts(r)).toContain('Việc còn lại hiện tại');
});

describe('V4b M4 / V5: terms and receipts', () => {
  it.each([['no terms', null], ['terms of another version', { ...terms, version: '2026-12' }]])('%s: the tick and the confirmation stay locked', async (_, sent) => {
    api.preview.mockResolvedValue({ ...preview, terms: sent });
    const r = await render();
    await press(r, 'cooperation-start-exit');
    await press(r, 'cooperation-reason-TEMPORARY_BREAK');
    await press(r, 'cooperation-preview');
    await press(r, 'cooperation-next');
    expect(has(r, 'cooperation-term-blocked')).toBe(true);
    expect(has(r, 'cooperation-terms')).toBe(false);
    await press(r, 'cooperation-accept-policy');
    expect(r.root.findAllByProps({ testID: 'cooperation-accept-policy' })[0].props.accessibilityState).toEqual({ checked: false, disabled: true });
    expect(r.root.findAllByProps({ testID: 'cooperation-confirm' })[0].props.disabled).toBe(true);
    await press(r, 'cooperation-confirm');
    expect(api.confirm).not.toHaveBeenCalled();
  });

  it('V5: step 1 shows the terms text in the app with its test label; step 2 uses the server wording and buttons', async () => {
    const r = await render();
    await press(r, 'cooperation-start-exit');
    await press(r, 'cooperation-reason-TEMPORARY_BREAK');
    await press(r, 'cooperation-preview');
    expect(has(r, 'cooperation-terms')).toBe(true);
    expect(texts(r)).toContain('Môi trường kiểm thử');
    expect(texts(r)).toContain('1. Ngừng nhận đơn mới');
    expect(texts(r)).toContain('Các đơn bạn đã nhận vẫn còn hiệu lực.');
    await press(r, 'cooperation-next');
    expect(texts(r)).toContain(terms.confirmStatement);
    expect(texts(r)).toContain('Xác nhận dừng hợp tác');
    await press(r, 'cooperation-accept-policy');
    expect(r.root.findAllByProps({ testID: 'cooperation-accept-policy' })[0].props.accessibilityState.checked).toBe(true);
    // "Quay lại" goes back to step 1 and drops the tick.
    await press(r, 'cooperation-back');
    expect(has(r, 'cooperation-step-1')).toBe(true);
    await press(r, 'cooperation-next');
    expect(r.root.findAllByProps({ testID: 'cooperation-accept-policy' })[0].props.accessibilityState.checked).toBe(false);
  });

  it('V5: the current receipt shows the intake status and a way to the old orders', async () => {
    api.getMine.mockResolvedValue(exited);
    const r = await render();
    expect(r.root.findByProps({ testID: 'cooperation-receipt-intake' })).toBeTruthy();
    expect(texts(r)).toContain('đã dừng từ lúc xác nhận');
    expect(has(r, 'cooperation-receipt-orders')).toBe(true);
    expect(texts(r)).toContain('Điều khoản: phiên bản cooperation-exit-dev-v1');
  });

  it('a past receipt opens by its episode id, fresh; another episode in the answer is not shown', async () => {
    const OTHER = '33333333-3333-4333-8333-333333333333';
    api.getMine.mockResolvedValue({ ...active, pastReceipts: [{ episodeId: EP, receiptNo: 'EXIT-2026-000123', confirmedAt: receipt.confirmedAt, endedAt: '2026-12-22T03:30:00.000Z' }] });
    api.receipt.mockResolvedValueOnce({ ...receipt, episodeId: OTHER }).mockResolvedValueOnce(receipt);
    const r = await render();
    await press(r, `cooperation-past-${EP}`);
    expect(api.receipt).toHaveBeenCalledWith(EP);
    expect(has(r, 'cooperation-receipt')).toBe(false);
    expect(has(r, 'cooperation-past-error')).toBe(true);
    await press(r, 'cooperation-past-retry');
    expect(has(r, 'cooperation-receipt')).toBe(true);
    expect(texts(r)).toContain('EXIT-2026-000123');
  });
});

describe('V6 COOP-01: preview, reason and confirmation are one session', () => {
  it('changing the reason while the preview is pending drops the late answer; only the new preview can be confirmed', async () => {
    const r = await render();
    await press(r, 'cooperation-start-exit');
    await press(r, 'cooperation-reason-TEMPORARY_BREAK');
    let answerOld!: (v: unknown) => void;
    api.preview.mockImplementationOnce(() => new Promise((res) => { answerOld = res; }));
    await press(r, 'cooperation-preview');
    // The technician picks another reason before the answer arrives.
    await press(r, 'cooperation-reason-CHANGE_JOB');
    await act(async () => { answerOld(preview); });
    expect(has(r, 'cooperation-preview-result')).toBe(false);
    expect(r.root.findByProps({ testID: 'cooperation-next' }).props.disabled).toBe(true);
    const fresh = { ...preview, previewId: '33333333-3333-4333-8333-333333333333', reasonCode: 'CHANGE_JOB' as const };
    api.preview.mockResolvedValueOnce(fresh);
    await press(r, 'cooperation-preview');
    expect(api.preview).toHaveBeenLastCalledWith('CHANGE_JOB', undefined);
    await press(r, 'cooperation-next');
    expect(texts(r)).toContain('Lý do: ');
    await press(r, 'cooperation-accept-policy');
    api.confirm.mockResolvedValue({ receipt, replayed: false });
    api.getMine.mockResolvedValue(exited);
    await press(r, 'cooperation-confirm');
    expect(api.confirm).toHaveBeenCalledTimes(1);
    expect(api.confirm).toHaveBeenCalledWith(fresh.previewId, V, expect.any(String));
  });

  it('an answer for another reason than the one asked is not used', async () => {
    api.preview.mockResolvedValueOnce({ ...preview, reasonCode: 'OTHER' as const });
    const r = await render();
    await press(r, 'cooperation-start-exit');
    await press(r, 'cooperation-reason-TEMPORARY_BREAK');
    await press(r, 'cooperation-preview');
    expect(has(r, 'cooperation-preview-result')).toBe(false);
    expect(texts(r)).toContain('Bản xem trước không khớp lý do đã chọn');
  });

  it('editing "Lý do khác" after the preview ends that session', async () => {
    api.preview.mockResolvedValueOnce({ ...preview, reasonCode: 'OTHER' as const, reasonText: 'Về quê chăm con' });
    const r = await render();
    await press(r, 'cooperation-start-exit');
    await press(r, 'cooperation-reason-OTHER');
    await act(async () => { r.root.findByProps({ accessibilityLabel: 'Lý do khác' }).props.onChangeText('Về quê chăm con'); });
    await press(r, 'cooperation-preview');
    expect(r.root.findByProps({ testID: 'cooperation-next' }).props.disabled).toBe(false);
    await act(async () => { r.root.findByProps({ accessibilityLabel: 'Lý do khác' }).props.onChangeText('Về quê chăm mẹ'); });
    expect(has(r, 'cooperation-preview-result')).toBe(false);
    expect(r.root.findByProps({ testID: 'cooperation-next' }).props.disabled).toBe(true);
  });

  it('says why "Lý do khác" is refused when blank or emoji only (bug 434)', async () => {
    const r = await render();
    await press(r, 'cooperation-start-exit');
    await press(r, 'cooperation-reason-OTHER');
    expect(texts(r)).toContain('Nhập lý do ít nhất 5 ký tự.');
    expect(r.root.findByProps({ testID: 'cooperation-preview' }).props.disabled).toBe(true);
    await act(async () => { r.root.findByProps({ accessibilityLabel: 'Lý do khác' }).props.onChangeText('😀😀😀😀😀'); });
    expect(texts(r)).toContain('Lý do cần có chữ hoặc số');
    expect(r.root.findByProps({ testID: 'cooperation-preview' }).props.disabled).toBe(true);
    await act(async () => { r.root.findByProps({ accessibilityLabel: 'Lý do khác' }).props.onChangeText('Về quê chăm con'); });
    expect(r.root.findByProps({ testID: 'cooperation-preview' }).props.disabled).toBe(false);
  });
});

it('FINAL F11: shows the job threshold and the security hold apart, with why it is still held and when it was checked', async () => {
  api.getMine.mockResolvedValue({ ...exited, securityHold: { id: '33333333-3333-4333-8333-333333333333', ledger: 'SANDBOX', state: 'HELD',
    amountVnd: 300000, heldAt: '2026-12-21T03:30:00.000Z', releasedAt: null, pendingReason: 'OPEN_CLAIMS',
    lastCheckedAt: '2026-12-22T02:00:00.000Z', reviewRequired: true } });
  const r = await render();
  const threshold = [].concat(r.root.findByProps({ testID: 'cooperation-job-threshold' }).props.children).join('');
  expect(threshold).toBe('Ngưỡng nhận việc: 200.000\u00a0₫ trong ví');
  const hold = r.root.findByProps({ testID: 'cooperation-security-hold' }).findAllByType(Text).map((t) => [].concat(t.props.children).join(''));
  expect(hold[0]).toBe('Khoản bảo đảm: 300.000\u00a0₫ · Đang giữ (sổ thử nghiệm, ví không bị trừ)');
  expect(hold).toContain('Chưa trả vì còn yêu cầu bảo hành đang mở trên đơn cũ.');
  expect(hold.some((line) => line.startsWith('Kiểm tra gần nhất: '))).toBe(true);
  expect(hold).toContain('FixHome đang xem lại mức bảo đảm. Bạn không bị thu thêm.');
  expect(threshold).not.toContain('bảo đảm');
});

it('FINAL F11: no hold yet and an unread threshold are said plainly, never shown as zero', async () => {
  api.getMine.mockResolvedValue({ ...active, jobMinimumBalanceVnd: null, securityHold: null });
  const r = await render();
  expect(texts(r)).toContain('Ngưỡng nhận việc: chưa đọc được');
  expect(texts(r)).not.toContain('Khoản bảo đảm');
});

it('L06: answers a shown request with its id and version, keeps id and guards for a retry of the same text, and explains a version change', async () => {
  const shown = { id: 'rr-1', episodeId: EP, status: 'NEEDS_INFO' as const, reason: 'x', publicNote: 'Bổ sung giấy tờ', createdAt: '2026-12-22T00:00:00.000Z', decidedAt: null, version: 2 };
  api.getMine.mockResolvedValue({ ...exited, returnRequest: shown });
  const r = await render();
  const input = r.root.findByProps({ accessibilityLabel: 'Lý do muốn quay lại' });
  await act(async () => { input.props.onChangeText('Tôi đã bổ sung giấy tờ theo yêu cầu'); });
  api.requestReturn.mockRejectedValueOnce(new Error('Network Error'));
  // The reload after the unclear result shows a newer version: the retry still sends what was shown at the first press.
  api.getMine.mockResolvedValue({ ...exited, returnRequest: { ...shown, version: 3 } });
  await press(r, 'cooperation-return-submit');
  api.requestReturn.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'COOPERATION_VERSION_CHANGED' } } } });
  await press(r, 'cooperation-return-submit');
  const guards = { episodeId: EP, returnRequestId: 'rr-1', expectedVersion: 2 };
  expect(api.requestReturn.mock.calls[0]).toEqual(['Tôi đã bổ sung giấy tờ theo yêu cầu', 'req-1', guards]);
  expect(api.requestReturn.mock.calls[1]).toEqual(['Tôi đã bổ sung giấy tờ theo yêu cầu', 'req-1', guards]);
  expect(texts(r)).toContain('FixHome vừa cập nhật yêu cầu của bạn');
  // The text stays; the next press is a new request with the version on screen now.
  expect(r.root.findByProps({ accessibilityLabel: 'Lý do muốn quay lại' }).props.value).toBe('Tôi đã bổ sung giấy tờ theo yêu cầu');
  api.requestReturn.mockResolvedValueOnce({ request: {}, replayed: false });
  await press(r, 'cooperation-return-submit');
  expect(api.requestReturn.mock.calls[2]).toEqual(['Tôi đã bổ sung giấy tờ theo yêu cầu', 'req-2', { episodeId: EP, returnRequestId: 'rr-1', expectedVersion: 3 }]);
});

describe('FH-13: a real hold', () => {
  const hold = { id: '55555555-5555-4555-8555-555555555555', ledger: 'LIVE' as const, state: 'HELD' as const, amountVnd: 100000, heldAt: null, releasedAt: null,
    pendingReason: 'ACTIVE_WARRANTIES' as const, lastCheckedAt: null, reviewRequired: false };
  it('shows the amount, why it is still held and what can be withdrawn', async () => {
    api.getMine.mockResolvedValue({ ...exited, securityHold: hold });
    mockWallet.mockResolvedValue({ withdrawableBalance: 250000, securityHold: { heldVnd: 100000, withdrawableVnd: 250000 } });
    const text = texts(await render());
    expect(text).toMatch(/100[.,]000\s₫ · Đang giữ/);
    expect(text).toContain('Chưa trả vì còn đơn trong thời hạn bảo hành.');
    expect(text).toContain('Có thể rút: 250.000');
    expect(text).not.toContain('sổ thử nghiệm');
  });
  it('a wallet that cannot be read hides only that line; the test ledger never asks the wallet', async () => {
    api.getMine.mockResolvedValue({ ...exited, securityHold: hold });
    mockWallet.mockRejectedValue(new Error('offline'));
    const r = await render();
    expect(texts(r)).toContain('Đang giữ');
    expect(has(r, 'cooperation-withdrawable')).toBe(false);
    mockWallet.mockClear();
    api.getMine.mockResolvedValue({ ...exited, securityHold: { ...hold, ledger: 'SANDBOX' } });
    expect(texts(await render())).toContain('sổ thử nghiệm, ví không bị trừ');
    expect(mockWallet).not.toHaveBeenCalled();
  });
});
