// Night 27/12 (2): the voucher wallet keeps working when the general offers fail, saves a code once on a double tap,
// and a save whose answer was lost is read back from the wallet before saying it failed.
import React from 'react';
import { Text, TextInput, TouchableOpacity } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import CustomerVouchersScreen from './CustomerVouchersScreen';
import { vouchersApi } from '../../api/vouchers.api';
import { VOUCHER_SAVED_NOTE } from './voucher-view';

jest.mock('@react-navigation/native', () => {
  const R = jest.requireActual<typeof import('react')>('react');
  return { useFocusEffect: (cb: () => void) => R.useEffect(cb, [cb]) };
});
jest.mock('react-native-safe-area-context', () => {
  const R = jest.requireActual<typeof import('react')>('react');
  return { SafeAreaView: ({ children }: { children?: React.ReactNode }) => R.createElement(R.Fragment, null, children) };
});
jest.mock('../../components/BackButton', () => ({ __esModule: true, default: () => null }));
jest.mock('../../components/customer/CustomerSkeleton', () => ({ __esModule: true, default: () => null }));
jest.mock('../../api/vouchers.api', () => ({ ...jest.requireActual('../../api/vouchers.api'), vouchersApi: { wallet: jest.fn(), general: jest.fn(), claim: jest.fn() } }));

const api = vouchersApi as unknown as Record<'wallet' | 'general' | 'claim', jest.Mock>;
const policy = { discount: 'FIXED' as const, value: 20000, capVnd: null, minimumVnd: 0 };
const claimRow = (code: string) => ({ id: `claim-${code}`, campaignId: `camp-${code}`, status: 'CLAIMED' as const, redeemedAt: null, policy,
  campaign: { code, name: `Ưu đãi ${code}`, kind: 'GENERAL' as const, startsAt: '2026-12-01T00:00:00Z', endsAt: '2027-01-31T00:00:00Z', active: true } });
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const texts = (r: ReactTestRenderer) => r.root.findAllByType(Text).map((n) => [n.props.children].flat().join('')).join('\n');
const saveBtn = (r: ReactTestRenderer) => r.root.findAllByType(TouchableOpacity).find((t) => t.props.accessibilityLabel === 'Lưu mã vào ví')!;
async function mount() { let r!: ReactTestRenderer; await act(async () => { r = create(<CustomerVouchersScreen />); }); await flush(); return r; }
async function typeCode(r: ReactTestRenderer, code: string) { await act(async () => { r.root.findByType(TextInput).props.onChangeText(code); }); }

beforeEach(() => {
  jest.clearAllMocks();
  api.wallet.mockResolvedValue([claimRow('TET2027')]);
  api.general.mockResolvedValue([]);
});

it('happy: shows the saved vouchers', async () => {
  const r = await mount();
  expect(texts(r)).toContain('Ưu đãi TET2027');
});

it('a failed general offers read keeps the wallet on screen; the general tab says it did not load', async () => {
  api.general.mockRejectedValue({ response: { status: 503 } });
  const r = await mount();
  expect(texts(r)).toContain('Ưu đãi TET2027');
  await act(async () => { r.root.findAllByType(TouchableOpacity).find((t) => t.props.accessibilityLabel === 'Ưu đãi chung')!.props.onPress(); });
  expect(texts(r)).toContain('Chưa tải được ưu đãi chung');
});

it('a failed wallet read still shows the error with "Thử lại" (unhappy)', async () => {
  api.wallet.mockRejectedValueOnce(new Error('Network Error'));
  const r = await mount();
  expect(texts(r)).toContain('Thử lại');
});

it('two fast taps on "Lưu vào ví" save the code once', async () => {
  const r = await mount();
  await typeCode(r, 'NEWYEAR');
  let finish!: (v: unknown) => void;
  api.claim.mockReturnValueOnce(new Promise((res) => { finish = res; }));
  const press = saveBtn(r).props.onPress;
  await act(async () => { press(); press(); });
  expect(api.claim).toHaveBeenCalledTimes(1);
  await act(async () => { finish(claimRow('NEWYEAR')); });
  await flush();
});

it('a save with no answer that did land is reported as saved after reading the wallet back', async () => {
  const r = await mount();
  await typeCode(r, 'newyear');
  api.claim.mockRejectedValueOnce(Object.assign(new Error('timeout'), { isAxiosError: true, request: {} }));
  api.wallet.mockResolvedValue([claimRow('TET2027'), claimRow('NEWYEAR')]);
  await act(async () => { saveBtn(r).props.onPress(); });
  await flush();
  expect([r.root.findByProps({ testID: 'voucher-feedback' }).props.children].flat().join('')).toBe(VOUCHER_SAVED_NOTE);
  expect(texts(r)).not.toContain('Chưa lưu được ưu đãi');
  expect(r.root.findByType(TextInput).props.value).toBe('');
});

it('a save with no answer that did not land says so and keeps the code', async () => {
  const r = await mount();
  await typeCode(r, 'NEWYEAR');
  api.claim.mockRejectedValueOnce(Object.assign(new Error('timeout'), { isAxiosError: true, request: {} }));
  await act(async () => { saveBtn(r).props.onPress(); });
  await flush();
  expect(texts(r)).toContain('Chưa lưu được ưu đãi');
  expect(r.root.findByType(TextInput).props.value).toBe('NEWYEAR');
});

it('a refused code shows the server reason without a wallet read-back', async () => {
  const r = await mount();
  await typeCode(r, 'BADCODE');
  api.wallet.mockClear();
  api.claim.mockRejectedValueOnce({ response: { status: 404, data: { message: 'Mã ưu đãi không tồn tại.' } } });
  await act(async () => { saveBtn(r).props.onPress(); });
  await flush();
  expect(texts(r)).toContain('Mã ưu đãi không tồn tại.');
  expect(api.wallet).not.toHaveBeenCalled();
});
