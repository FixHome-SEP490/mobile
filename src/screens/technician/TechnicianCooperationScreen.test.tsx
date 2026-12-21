import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Text } from 'react-native';
import TechnicianCooperationScreen from './TechnicianCooperationScreen';
import { technicianCooperationApi, type CooperationMine } from '../../api/technician-cooperation.api';

jest.mock('../../api/technician-cooperation.api', () => ({
  ...jest.requireActual('../../api/technician-cooperation.api'),
  technicianCooperationApi: { getMine: jest.fn(), preview: jest.fn(), confirm: jest.fn(), receipt: jest.fn(), requestReturn: jest.fn() },
}));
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
// No official term source exists in the app (BLOCKED_TERM_SOURCE). The confirm-flow tests stand in an approved one for
// the test version; the V4b M4 tests remove it.
let mockTermUrl: string | null = 'https://terms.example.invalid/2026-12';
jest.mock('./cooperation-view', () => ({
  ...jest.requireActual('./cooperation-view'),
  cooperationTermSource: (version: string | null | undefined) => (version === '2026-12' && mockTermUrl ? { url: mockTermUrl } : null),
}));

const api = technicianCooperationApi as unknown as Record<'getMine' | 'preview' | 'confirm' | 'receipt' | 'requestReturn', jest.Mock>;
const EP = '11111111-1111-4111-8111-111111111111';
const active: CooperationMine = { state: 'ACTIVE', policyVersion: '2026-12', exitEnabled: true, canStartExit: true, canRequestReturn: false,
  currentReceipt: null, currentObligations: null, returnRequest: null, pastReceipts: [] };
const receipt = { episodeId: EP, receiptNo: 'EXIT-2026-000123', confirmedAt: '2026-12-21T03:30:00.000Z', reasonCode: 'TEMPORARY_BREAK' as const,
  reasonText: null, policyVersion: '2026-12', obligationsAtConfirm: { activeOrders: 2, activeWarranties: 5, openClaims: 1, observedAt: null },
  obligationsClearedAt: null, endedAt: null, reserve: { state: 'NONE' as const, amountVnd: 0, live: false, quoteStatus: 'NOT_APPLIED' as const, heldAt: null, releasedAt: null } };
const exited: CooperationMine = { ...active, state: 'EXITED', canStartExit: false, canRequestReturn: true, currentReceipt: receipt,
  currentObligations: { activeOrders: 1, activeWarranties: 5, openClaims: 0, observedAt: null } };
const preview = { previewId: '22222222-2222-4222-8222-222222222222', expiresAt: '2026-12-21T03:45:00.000Z', policyVersion: '2026-12',
  reasonCode: 'TEMPORARY_BREAK' as const, reasonText: null, obligations: { activeOrders: 2, activeWarranties: 5, openClaims: 1, observedAt: null },
  reserve: { status: 'NOT_APPLIED' as const, amountVnd: 0, live: false, sufficient: null } };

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
  jest.clearAllMocks(); mockSeq = 0; mockTermUrl = 'https://terms.example.invalid/2026-12';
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
  expect(texts(r)).toContain('Khoản bảo đảm: Chưa áp dụng');
  await press(r, 'cooperation-next');
  expect(r.root.findByProps({ testID: 'cooperation-confirm' }).props.disabled).toBe(true);
  await press(r, 'cooperation-accept-policy');
  api.confirm.mockResolvedValue({ receipt, replayed: false });
  api.getMine.mockResolvedValue(exited);
  await press(r, 'cooperation-confirm');
  expect(api.confirm).toHaveBeenCalledWith(preview.previewId, '2026-12', 'req-1');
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
  expect(api.requestReturn).toHaveBeenCalledWith('Tôi đã sắp xếp được thời gian', 'req-1');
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

describe('V4b M4: terms and receipts', () => {
  it('BLOCKED_TERM_SOURCE: without the official text of this version the tick and the confirmation stay locked', async () => {
    mockTermUrl = null;
    const r = await render();
    await press(r, 'cooperation-start-exit');
    await press(r, 'cooperation-reason-TEMPORARY_BREAK');
    await press(r, 'cooperation-preview');
    await press(r, 'cooperation-next');
    expect(has(r, 'cooperation-term-blocked')).toBe(true);
    expect(has(r, 'cooperation-terms-link')).toBe(false);
    await press(r, 'cooperation-accept-policy');
    expect(r.root.findAllByProps({ testID: 'cooperation-accept-policy' })[0].props.accessibilityState).toEqual({ checked: false, disabled: true });
    expect(r.root.findAllByProps({ testID: 'cooperation-confirm' })[0].props.disabled).toBe(true);
    await press(r, 'cooperation-confirm');
    expect(api.confirm).not.toHaveBeenCalled();
  });

  it('with an approved source of this version the terms link is shown and the tick works', async () => {
    const r = await render();
    await toConfirmStep(r);
    expect(has(r, 'cooperation-terms-link')).toBe(true);
    expect(r.root.findAllByProps({ testID: 'cooperation-accept-policy' })[0].props.accessibilityState.checked).toBe(true);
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
