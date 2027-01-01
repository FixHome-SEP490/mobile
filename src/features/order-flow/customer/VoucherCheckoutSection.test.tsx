import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import VoucherCheckoutSection from './VoucherCheckoutSection';
import { secondsLeft, type AppliedVoucher } from './voucher-checkout';
import { checkVoucherHold, reserveVoucher, resetVoucherAttempts, restoreVoucherAttempts, useVoucherAttempt, voucherAttemptOf, voucherLocked } from './voucher-attempts';
import { useAuthStore } from '../../../store/auth.store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { VoucherHoldEndedError } from '../../../api/funded-checkout.api';

const mockFunded = { preview: jest.fn(), reserve: jest.fn(), release: jest.fn(), getHold: jest.fn() };
const mockWallet = jest.fn();
jest.mock('../../../api/client', () => ({ __esModule: true, default: {} }));
jest.mock('../../../api/funded-checkout.api', () => ({
  ...jest.requireActual('../../../api/funded-checkout.api'),
  fundedCheckoutApi: new Proxy({}, { get: (_t, name: string) => (...args: unknown[]) => (mockFunded as Record<string, (...a: unknown[]) => unknown>)[name](...args) }),
}));
jest.mock('../../../api/vouchers.api', () => ({ vouchersApi: { wallet: (...args: unknown[]) => mockWallet(...args), general: () => Promise.resolve([]), claim: jest.fn() } }));

const CLAIM = 'c1';
const claim = {
  id: CLAIM, campaignId: 'k', status: 'CLAIMED', redeemedAt: null, policy: { discount: 'PERCENT', value: 10, capVnd: null, minimumVnd: 0 },
  campaign: { code: 'A', name: 'Chào bạn mới', kind: 'GENERAL', startsAt: '2020-01-01T00:00:00Z', endsAt: '2099-01-01T00:00:00Z', active: true },
};
const preview = (over: Record<string, unknown> = {}) => ({
  scopeId: 'order', claimId: CLAIM, previewOnly: true, paymentAvailable: true, reason: null, originalGrossVnd: 120000,
  eligibleBaseVnd: 120000, fixHomeDiscountSubsidyVnd: 50000, customerDueVnd: 70000, reasonCodes: [], ...over,
});
const reservation = { id: 'hold', claimId: CLAIM, scopeId: 'order', attemptId: 'a', state: 'RESERVED', reservedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600_000).toISOString() };

const find = (tree: ReactTestRenderer, testID: string) => tree.root.findAll((n) => n.props.testID === testID && typeof n.props.onPress === 'function')[0];
async function mount(props: Partial<React.ComponentProps<typeof VoucherCheckoutSection>> = {}) {
  const onApplied = jest.fn();
  const onReleased = jest.fn();
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(<VoucherCheckoutSection scopeId="order" applied={null} onApplied={onApplied} onReleased={onReleased} {...props} />); });
  mounted.push(tree);
  return { tree, onApplied, onReleased };
}
const text = (tree: ReactTestRenderer) => JSON.stringify(tree.toJSON());

const stored = new Map<string, string>();
const mounted: ReactTestRenderer[] = [];
afterEach(async () => { await act(async () => { mounted.splice(0).forEach((tree) => tree.unmount()); }); });
beforeEach(async () => {
  jest.resetAllMocks();
  stored.clear();
  (AsyncStorage.getItem as jest.Mock).mockImplementation(async (key: string) => stored.get(key) ?? null);
  (AsyncStorage.setItem as jest.Mock).mockImplementation(async (key: string, value: string) => { stored.set(key, value); });
  await resetVoucherAttempts();
  mockWallet.mockResolvedValue([claim]);
  mockFunded.getHold.mockResolvedValue(null);
});

it('lists the saved vouchers, reads the server price and holds the voucher', async () => {
  mockFunded.preview.mockResolvedValue(preview());
  mockFunded.reserve.mockResolvedValue(reservation);
  const { tree, onApplied } = await mount();
  await act(async () => { find(tree, 'voucher-checkout-toggle').props.onPress(); });
  await act(async () => { find(tree, `voucher-option-${CLAIM}`).props.onPress(); });
  expect(mockFunded.preview).toHaveBeenCalledWith(CLAIM, 'order');
  expect(text(tree)).toContain('Bạn trả');
  await act(async () => { find(tree, 'voucher-hold').props.onPress(); });
  expect(mockFunded.reserve).toHaveBeenCalledWith(CLAIM, 'order', expect.stringMatching(/^[0-9a-f-]{36}$/));
  expect(onApplied).toHaveBeenCalledWith(expect.objectContaining({ reservationId: 'hold', customerDueVnd: 70000, discountVnd: 50000, scopeId: 'order' }));
});

it('the preview shows the voucher\'s own discount when a guarantee is taken off the same bill', async () => {
  mockFunded.preview.mockResolvedValue(preview({ fixHomeDiscountSubsidyVnd: 30000, customerDueVnd: 40000 }));
  const { tree } = await mount();
  await act(async () => { find(tree, 'voucher-checkout-toggle').props.onPress(); });
  await act(async () => { find(tree, `voucher-option-${CLAIM}`).props.onPress(); });
  expect(text(tree)).toContain('- 30.000');
  expect(text(tree)).not.toContain('80.000');
});

it('does not hold when the server does not allow it', async () => {
  mockFunded.preview.mockResolvedValue(preview({ paymentAvailable: false, reason: 'VOUCHER_FUNDING_NOT_READY' }));
  const { tree, onApplied } = await mount();
  await act(async () => { find(tree, 'voucher-checkout-toggle').props.onPress(); });
  await act(async () => { find(tree, `voucher-option-${CLAIM}`).props.onPress(); });
  expect(text(tree)).toContain('chưa sẵn sàng');
  await act(async () => { find(tree, 'voucher-hold').props.onPress(); });
  expect(mockFunded.reserve).not.toHaveBeenCalled();
  expect(onApplied).not.toHaveBeenCalled();
});

it('offers nothing when there is no saved voucher open now', async () => {
  mockWallet.mockResolvedValue([{ ...claim, status: 'REDEEMED', redeemedAt: '2026-10-20T00:00:00Z' }]);
  const { tree } = await mount();
  await act(async () => { find(tree, 'voucher-checkout-toggle').props.onPress(); });
  expect(tree.root.findAll((n) => n.props.testID === 'voucher-checkout-empty').length).toBeGreaterThan(0);
});

it('shows the held amounts and releases the hold', async () => {
  mockFunded.release.mockResolvedValue(undefined);
  const applied: AppliedVoucher = { reservationId: 'hold', claimId: CLAIM, scopeId: 'order', expiresAt: new Date(Date.now() + 600_000).toISOString(), originalGrossVnd: 120000, discountVnd: 50000, customerDueVnd: 70000 };
  const { tree, onReleased } = await mount({ applied });
  expect(text(tree)).toContain('Voucher đang được giữ');
  await act(async () => { find(tree, 'voucher-release').props.onPress(); });
  expect(mockFunded.release).toHaveBeenCalledWith('hold');
  expect(onReleased).toHaveBeenCalled();
});

it('lets go of an expired hold, unless a cash declaration still waits on it', async () => {
  const expired: AppliedVoucher = { reservationId: 'hold', claimId: CLAIM, scopeId: 'order', expiresAt: new Date(Date.now() - 1000).toISOString(), originalGrossVnd: 120000, discountVnd: 50000, customerDueVnd: 70000 };
  jest.useFakeTimers();
  const dropped = await mount({ applied: expired });
  // The phone's clock alone ends nothing: the server is asked first.
  expect(dropped.onReleased).not.toHaveBeenCalled();
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  expect(mockFunded.getHold).toHaveBeenCalledWith('order');
  expect(dropped.onReleased).toHaveBeenCalledWith(expect.stringContaining('Thời gian giữ voucher đã hết'));
  await act(async () => { dropped.tree.unmount(); });
  const kept = await mount({ applied: expired, keepWhenExpired: true });
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  expect(kept.onReleased).not.toHaveBeenCalled();
  await act(async () => { kept.tree.unmount(); });
  jest.useRealTimers();
});

it('C21: a saved code stays saved and is previewed even when the wallet refresh fails', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { vouchersApi } = require('../../../api/vouchers.api') as { vouchersApi: { claim: jest.Mock } };
  const saved = { ...claim, id: 'c2', campaign: { ...claim.campaign, code: 'NEW10' } };
  vouchersApi.claim.mockResolvedValueOnce(saved);
  mockFunded.preview.mockResolvedValue(preview({ claimId: 'c2' }));
  const { tree } = await mount();
  await act(async () => { find(tree, 'voucher-checkout-toggle').props.onPress(); });
  mockWallet.mockRejectedValueOnce({ isAxiosError: true, request: {} });
  await act(async () => { tree.root.findAll((n) => n.props.testID === 'voucher-code-input' && n.props.onChangeText)[0].props.onChangeText('NEW10'); });
  await act(async () => { find(tree, 'voucher-code-submit').props.onPress(); });
  expect(vouchersApi.claim).toHaveBeenCalledWith('NEW10');
  expect(mockFunded.preview).toHaveBeenCalledWith('c2', 'order');
  expect(text(tree)).not.toContain('Chưa lưu được mã ưu đãi');
});

it('C21: a refused code shows the server reason', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { vouchersApi } = require('../../../api/vouchers.api') as { vouchersApi: { claim: jest.Mock } };
  vouchersApi.claim.mockRejectedValueOnce({ response: { status: 404, data: { error: { message: 'Mã ưu đãi không tồn tại.' } } } });
  const { tree } = await mount();
  await act(async () => { find(tree, 'voucher-checkout-toggle').props.onPress(); });
  await act(async () => { tree.root.findAll((n) => n.props.testID === 'voucher-code-input' && n.props.onChangeText)[0].props.onChangeText('BAD10'); });
  await act(async () => { find(tree, 'voucher-code-submit').props.onPress(); });
  expect(text(tree)).toContain('Mã ưu đãi không tồn tại.');
  expect(mockFunded.preview).not.toHaveBeenCalled();
});

describe('P1-C4: a hold request without an answer', () => {
  const timeout = () => Object.assign(new Error('timeout'), { isAxiosError: true, code: 'ECONNABORTED', request: {} });
  const refusal = (code: string) => ({ response: { status: 409, data: { success: false, error: { code, message: 'Ưu đãi đã hết lượt áp dụng.' } } } });
  const server = () => ({ reservation, preview: preview() });
  const applied: AppliedVoucher = { reservationId: 'hold', claimId: CLAIM, scopeId: 'order', expiresAt: reservation.expiresAt, originalGrossVnd: 120000, discountVnd: 50000, customerDueVnd: 70000 };
  /** The section inside a payment screen: what the parent shows and whether it may take a payment. */
  let seen: { applied: AppliedVoucher | null; locked: boolean; reason?: string };
  function Parent({ start = null }: { start?: AppliedVoucher | null }) {
    const [kept, setHeld] = React.useState<AppliedVoucher | null>(start);
    // As both payment screens do: a hold past its time is not a price to pay.
    const held = kept && secondsLeft(kept) > 0 ? kept : null;
    const { locked } = useVoucherAttempt('order', held);
    React.useEffect(() => { seen = { ...seen, applied: held, locked }; });
    return <VoucherCheckoutSection scopeId="order" applied={held} onApplied={setHeld} onReleased={(reason) => { seen = { ...seen, reason }; setHeld(null); }} />;
  }
  async function open(start: AppliedVoucher | null = null) {
    let tree!: ReactTestRenderer;
    seen = { applied: null, locked: false };
    await act(async () => { tree = create(<Parent start={start} />); });
    mounted.push(tree);
    return tree;
  }
  async function holdIt(tree: ReactTestRenderer) {
    await act(async () => { find(tree, 'voucher-checkout-toggle').props.onPress(); });
    await act(async () => { find(tree, `voucher-option-${CLAIM}`).props.onPress(); });
    await act(async () => { find(tree, 'voucher-hold').props.onPress(); });
  }
  beforeEach(() => { mockFunded.preview.mockResolvedValue(preview()); });

  it('held on the server but the answer was lost: the hold is read back, not dropped', async () => {
    mockFunded.reserve.mockRejectedValue(timeout());
    const tree = await open();
    mockFunded.getHold.mockResolvedValue(server());
    await holdIt(tree);
    expect(seen).toMatchObject({ locked: false, applied: { reservationId: 'hold', customerDueVnd: 70000 } });
    expect(mockFunded.reserve).toHaveBeenCalledTimes(1);
  });

  it('not processed yet: payments stay locked, and the check repeats the same request with the same key', async () => {
    mockFunded.reserve.mockRejectedValueOnce(timeout());
    const tree = await open();
    await holdIt(tree);
    expect(seen).toMatchObject({ locked: true, applied: null });
    expect(text(tree)).toContain('Chưa rõ kết quả giữ voucher');
    mockFunded.reserve.mockResolvedValue(reservation);
    mockFunded.getHold.mockResolvedValue(server());
    await act(async () => { find(tree, 'voucher-recheck').props.onPress(); });
    expect(mockFunded.reserve.mock.calls[1]).toEqual(mockFunded.reserve.mock.calls[0]);
    expect(seen).toMatchObject({ locked: false, applied: { reservationId: 'hold' } });
  });

  it('is still locked after leaving the screen and after the app was closed, then settles with the server', async () => {
    mockFunded.reserve.mockRejectedValue(timeout());
    let tree = await open();
    await holdIt(tree);
    const key = mockFunded.reserve.mock.calls[0][2];
    await act(async () => { tree.unmount(); });
    await resetVoucherAttempts(false); // a new run of the app: only the phone's storage is left
    mockFunded.getHold.mockRejectedValue(timeout());
    tree = await open();
    expect(seen).toMatchObject({ locked: true, applied: null });
    await act(async () => { tree.unmount(); });
    mockFunded.getHold.mockResolvedValue(server());
    tree = await open();
    expect(seen).toMatchObject({ locked: false, applied: { reservationId: 'hold' } });
    expect(voucherAttemptOf('order')).toMatchObject({ phase: 'held', reservationId: 'hold' });
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('a clear refusal, or a hold that already ended, unlocks the payment; a second tap sends nothing', async () => {
    let answer!: (reason: unknown) => void;
    mockFunded.reserve.mockReturnValueOnce(new Promise((_, reject) => { answer = reject; }));
    const tree = await open();
    await holdIt(tree);
    await act(async () => { find(tree, 'voucher-hold')?.props.onPress(); });
    expect(mockFunded.reserve).toHaveBeenCalledTimes(1);
    expect(seen.locked).toBe(true);
    await act(async () => { answer(refusal('CONFLICT')); });
    expect(seen).toMatchObject({ locked: false, applied: null });
    expect(text(tree)).toContain('Ưu đãi đã hết lượt áp dụng.');
    mockFunded.reserve.mockRejectedValueOnce(timeout());
    await act(async () => { find(tree, `voucher-option-${CLAIM}`).props.onPress(); });
    await act(async () => { find(tree, 'voucher-hold').props.onPress(); });
    expect(seen.locked).toBe(true);
    mockFunded.reserve.mockRejectedValueOnce(new VoucherHoldEndedError('Thời gian giữ voucher đã hết.'));
    await act(async () => { find(tree, 'voucher-recheck').props.onPress(); });
    expect(seen).toMatchObject({ locked: false, applied: null, reason: 'Thời gian giữ voucher đã hết.' });
  });

  it('a release without an answer: still held stays held, gone is gone, unreadable stays locked', async () => {
    mockFunded.release.mockRejectedValue(timeout());
    mockFunded.getHold.mockResolvedValue(server());
    let tree = await open(applied);
    await act(async () => { find(tree, 'voucher-release').props.onPress(); });
    expect(seen).toMatchObject({ locked: false, applied: { reservationId: 'hold' } });
    expect(text(tree)).toContain('Chưa bỏ được voucher');
    mockFunded.getHold.mockRejectedValue(timeout());
    await act(async () => { find(tree, 'voucher-release').props.onPress(); });
    expect(seen.locked).toBe(true);
    await act(async () => { tree.unmount(); });
    mockFunded.getHold.mockResolvedValue(null);
    tree = await open(applied);
    expect(seen).toMatchObject({ locked: false, applied: null });
    expect(voucherAttemptOf('order')).toBeNull();
  });

  it('opening the screen picks up a hold the server has; a look-up that fails with nothing pending locks nothing', async () => {
    mockFunded.getHold.mockResolvedValueOnce(server());
    const tree = await open();
    expect(seen).toMatchObject({ locked: false, applied: { reservationId: 'hold' } });
    await act(async () => { tree.unmount(); });
    await resetVoucherAttempts();
    mockFunded.getHold.mockRejectedValue(timeout());
    await open();
    expect(seen).toMatchObject({ locked: false, applied: null });
  });

  it('a hold past its time that the server still has (a payment waits on it) keeps the payment locked', async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    mockFunded.reserve.mockRejectedValue(timeout());
    const tree = await open();
    await holdIt(tree);
    expect(seen.locked).toBe(true);
    mockFunded.getHold.mockResolvedValue({ reservation: { ...reservation, expiresAt: past }, preview: preview() });
    await act(async () => { find(tree, 'voucher-recheck').props.onPress(); });
    expect(seen).toMatchObject({ locked: true, applied: null });
    mockFunded.getHold.mockResolvedValue(null);
    await act(async () => { find(tree, 'voucher-recheck').props.onPress(); });
    expect(seen).toMatchObject({ locked: false, applied: null });
  });
});

describe('TH-02: the saved records are read late, not at all, or for somebody else', () => {
  const KEY = 'fixhome.voucher-attempts.v1';
  const record = (user: string, scopeId = 'order') => ({ [`${user}/${scopeId}`]: { scopeId, claimId: CLAIM, phase: 'reserving', attemptId: `key-${user}`, at: Date.now() } });
  const signIn = (id: string | null) => useAuthStore.setState({ user: id ? { id, role: 'customer' } as never : null, isAuthenticated: !!id });
  const late = () => {
    let answer!: (raw: string | null) => void;
    (AsyncStorage.getItem as jest.Mock).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    return (raw: string | null) => answer(raw);
  };
  beforeEach(async () => { signIn('a'); await resetVoucherAttempts(false); });
  afterEach(async () => { await act(async () => { signIn(null); }); await resetVoucherAttempts(); });

  it('A signs out during the read: the late answer changes nothing for B, whose new request is kept', async () => {
    const answer = late();
    const reading = restoreVoucherAttempts();
    expect(voucherLocked('order', null)).toBe(true);
    signIn(null); signIn('b');
    expect(voucherLocked('order', null)).toBe(false);
    mockFunded.reserve.mockRejectedValue(new Error('timeout'));
    await reserveVoucher('order', CLAIM, preview() as never);
    const mine = voucherAttemptOf('order');
    answer(JSON.stringify({ ...record('a'), ...record('b') })); await reading;
    expect(voucherAttemptOf('order')).toBe(mine);
    expect(Object.keys(JSON.parse(stored.get(KEY)!))).toEqual(['b/order']);
    signIn('a');
    expect(voucherAttemptOf('order')).toBeNull();
  });

  it('a read error is not an empty list: the records on the phone are not written over and come back on the next read', async () => {
    stored.set(KEY, JSON.stringify(record('a', 'other')));
    const getItem = AsyncStorage.getItem as jest.Mock;
    const works = getItem.getMockImplementation()!;
    getItem.mockRejectedValue(new Error('disk'));
    await restoreVoucherAttempts();
    expect(voucherLocked('order', null)).toBe(true);
    mockFunded.getHold.mockResolvedValue(null);
    expect(await checkVoucherHold('order')).toEqual({ kind: 'none' });
    expect(voucherLocked('order', null)).toBe(false);
    expect(voucherLocked('other', null)).toBe(true);
    mockFunded.reserve.mockRejectedValue(new Error('timeout'));
    await reserveVoucher('order', CLAIM, preview() as never);
    expect(Object.keys(JSON.parse(stored.get(KEY)!))).toEqual(['a/other']);
    getItem.mockImplementation(works);
    await restoreVoucherAttempts();
    expect(voucherAttemptOf('other')).toMatchObject({ attemptId: 'key-a' });
    await act(async () => undefined);
    expect(Object.keys(JSON.parse(stored.get(KEY)!)).sort()).toEqual(['a/order', 'a/other']);
  });

  it('a damaged file is not an empty list either, and the next record replaces it', async () => {
    stored.set(KEY, '{broken');
    await restoreVoucherAttempts();
    expect(voucherLocked('order', null)).toBe(true);
    await checkVoucherHold('order');
    expect(voucherLocked('order', null)).toBe(false);
    mockFunded.reserve.mockRejectedValue(new Error('timeout'));
    await reserveVoucher('order', CLAIM, preview() as never);
    expect(Object.keys(JSON.parse(stored.get(KEY)!))).toEqual(['a/order']);
  });

  it('a check asked for during the read waits for it, then settles the saved request', async () => {
    const answer = late();
    const check = checkVoucherHold('order', { replay: true });
    await act(async () => undefined);
    expect(mockFunded.getHold).not.toHaveBeenCalled(); expect(mockFunded.reserve).not.toHaveBeenCalled();
    mockFunded.reserve.mockResolvedValue(reservation);
    mockFunded.getHold.mockResolvedValue({ reservation, preview: preview() });
    answer(JSON.stringify(record('a')));
    expect(await check).toMatchObject({ kind: 'held', voucher: { reservationId: 'hold' } });
    expect(mockFunded.reserve).toHaveBeenCalledWith(CLAIM, 'order', 'key-a');
    expect(mockFunded.release).not.toHaveBeenCalled();
  });
});
