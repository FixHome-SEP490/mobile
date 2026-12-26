// 27/12: a code asked for again too soon still opens the box (the last code works) and "Gửi lại" waits.
import React from 'react';
import { Text } from 'react-native';
import ContactVerificationCard from './ContactVerificationCard';
import { authApi } from '../../api/auth.api';
import { useAuthStore } from '../../store/auth.store';
import { UserRole } from '../../types';

jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../../api/auth.api', () => ({ authApi: { sendVerification: jest.fn(), confirmVerification: jest.fn() } }));

type Node = { props: Record<string, any> };
type Tree = { root: { findByProps: (p: Record<string, unknown>) => Node; findAllByProps: (p: Record<string, unknown>) => Node[]; findAllByType: (t: unknown) => Node[] }; unmount: () => void };
const { act, create } = jest.requireActual('react-test-renderer') as { act: (cb: () => void | Promise<void>) => Promise<void>; create: (e: React.ReactElement) => Tree };
const api = authApi as unknown as { sendVerification: jest.Mock; confirmVerification: jest.Mock };
let tree: Tree;
const texts = () => tree.root.findAllByType(Text).map((n) => [n.props.children].flat().filter((c) => typeof c === 'string').join('')).join('\n');
const press = async (label: string) => { await act(async () => { await tree.root.findByProps({ accessibilityLabel: label }).props.onPress(); }); };

beforeEach(() => {
  jest.clearAllMocks();
  useAuthStore.getState().setAuth('t', { id: 'u1', email: 'u1@fixhome.test', phoneNumber: '0901234567', fullName: 'U', role: UserRole.CUSTOMER, isEmailVerified: false, isPhoneVerified: false } as never);
});
afterEach(async () => { if (tree) await act(async () => tree.unmount()); });

it('opens the code box when the server says a code was just sent, and waits before sending another', async () => {
  api.sendVerification.mockRejectedValueOnce({ response: { status: 400, data: { error: { message: 'Vui lòng đợi 40 giây trước khi yêu cầu mã OTP mới' } } } });
  await act(async () => { tree = create(<ContactVerificationCard />); });
  await press('Xác thực email');
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Mã xác thực gồm 6 số' }).length).toBeGreaterThan(0);
  expect(texts()).toContain('Mã vừa gửi vẫn dùng được.');
  expect(texts()).toContain('Gửi lại sau 40s');
  expect(tree.root.findByProps({ accessibilityLabel: 'Gửi lại mã' }).props.disabled).toBe(true);
  await press('Gửi lại mã');
  expect(api.sendVerification).toHaveBeenCalledTimes(1);
});

it('a normal send counts down from the server time; another error shows its reason without opening the box', async () => {
  api.sendVerification.mockRejectedValueOnce({ response: { status: 429, data: { error: { message: 'Bạn thao tác quá nhanh, vui lòng thử lại sau.' } } } });
  await act(async () => { tree = create(<ContactVerificationCard />); });
  await press('Xác thực email');
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Mã xác thực gồm 6 số' })).toHaveLength(0);
  api.sendVerification.mockResolvedValueOnce({ resendAvailableAt: new Date(Date.now() + 60_000).toISOString() });
  await press('Xác thực email');
  expect(tree.root.findAllByProps({ accessibilityLabel: 'Mã xác thực gồm 6 số' }).length).toBeGreaterThan(0);
  expect(texts()).toMatch(/Gửi lại sau (59|60)s/);
});

it('a double tap sends one code', async () => {
  let release!: () => void;
  api.sendVerification.mockImplementation(() => new Promise((resolve) => { release = () => resolve({}); }));
  await act(async () => { tree = create(<ContactVerificationCard />); });
  const button = tree.root.findByProps({ accessibilityLabel: 'Xác thực email' });
  await act(async () => { void button.props.onPress(); void button.props.onPress(); });
  expect(api.sendVerification).toHaveBeenCalledTimes(1);
  await act(async () => { release(); });
});
