// 27/12: OTP resend waits for the server cooldown, the technician choice carries its role,
// a phone sign-in of an unverified account gets directions, an admin account is told to use the web.
import React from 'react';
import { Alert, Text } from 'react-native';
import LoginScreen from './LoginScreen';
import RegisterScreen from './RegisterScreen';
import VerifyRegisterOtpScreen from './VerifyRegisterOtpScreen';
import { NonMobileAccountError } from '../../utils/mobile-role';

const mockNavigate = jest.fn();
const mockReset = jest.fn();
let mockParams: Record<string, unknown> | undefined;
const mockApi = { login: jest.fn(), register: jest.fn(), verifyRegisterOtp: jest.fn(), resendRegisterOtp: jest.fn(), exchangeGoogleCode: jest.fn() };
jest.mock('../../api/auth.api', () => ({ get authApi() { return mockApi; } }));
jest.mock('../../store', () => ({ useAuthStore: Object.assign(() => ({ setAuth: jest.fn() }), { getState: () => ({ user: null }) }) }));
jest.mock('../../navigation/root-navigation', () => ({ handoffAuthenticatedRoute: jest.fn() }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, reset: mockReset, goBack: jest.fn(), getParent: () => undefined }),
  useRoute: () => ({ params: mockParams }),
}));
jest.mock('../../services/customer-first-run', () => ({ markCustomerFirstRunSeen: jest.fn(async () => undefined) }));
jest.mock('../../services/google-auth.service', () => ({ startGoogleSignIn: jest.fn(), GoogleSignInCancelled: class extends Error {}, googleSignInErrorMessage: () => 'x' }));
jest.mock('../technician/technician-onboarding', () => ({ technicianLandingRoute: async () => 'TechnicianOnboarding' }));
jest.mock('expo-haptics', () => ({ impactAsync: jest.fn(), selectionAsync: jest.fn(), ImpactFeedbackStyle: { Medium: 'medium' } }));
jest.mock('react-native-safe-area-context', () => { const Native = jest.requireActual('react-native'); return { SafeAreaView: Native.View }; });
jest.mock('@expo/vector-icons', () => { const Native = jest.requireActual('react-native'); return { Ionicons: Native.View }; });

type Node = { props: Record<string, any> };
type Tree = { root: { findByProps: (p: Record<string, unknown>) => Node; findAllByType: (t: unknown) => Node[] }; unmount: () => void };
const { act, create } = jest.requireActual('react-test-renderer') as { act: (cb: () => void | Promise<void>) => Promise<void>; create: (e: React.ReactElement) => Tree };
let tree: Tree;
const render = async (element: React.ReactElement) => { await act(async () => { tree = create(element); }); };
const fill = async (label: string, value: string) => { await act(async () => { tree.root.findByProps({ accessibilityLabel: label }).props.onChangeText(value); }); };
const press = async (label: string) => { await act(async () => { await tree.root.findByProps({ accessibilityLabel: label }).props.onPress(); }); };
const texts = () => tree.root.findAllByType(Text).map((n) => [n.props.children].flat().filter((c) => typeof c === 'string').join('')).join('\n');

beforeEach(() => { jest.clearAllMocks(); jest.useRealTimers(); mockParams = undefined; jest.spyOn(Alert, 'alert').mockImplementation(() => {}); });
afterEach(async () => { if (tree) await act(async () => tree.unmount()); jest.restoreAllMocks(); jest.useRealTimers(); });

describe('registration OTP resend (S9)', () => {
  it('right after registering, "Gửi lại" counts down and sends nothing', async () => {
    mockParams = { email: 'a@fixhome.test', channel: 'EMAIL', resendCooldown: 60 };
    await render(<VerifyRegisterOtpScreen />);
    const resend = tree.root.findByProps({ accessibilityLabel: 'Gửi lại OTP' });
    expect(resend.props.disabled).toBe(true);
    expect(texts()).toContain('Gửi lại (60s)');
    await press('Gửi lại OTP');
    expect(mockApi.resendRegisterOtp).not.toHaveBeenCalled();
  });

  it('a resend the server still refuses starts the countdown it gave', async () => {
    mockParams = { email: 'a@fixhome.test', channel: 'EMAIL' };
    mockApi.resendRegisterOtp.mockRejectedValueOnce({ response: { status: 400, data: { error: { message: 'Vui lòng đợi 42 giây trước khi yêu cầu mã OTP mới' } } } });
    await render(<VerifyRegisterOtpScreen />);
    await press('Gửi lại OTP');
    expect(texts()).toContain('Gửi lại (42s)');
    expect(tree.root.findByProps({ accessibilityLabel: 'Gửi lại OTP' }).props.disabled).toBe(true);
  });

  it('a resend that works counts down until the server time', async () => {
    mockParams = { email: 'a@fixhome.test', channel: 'EMAIL' };
    mockApi.resendRegisterOtp.mockResolvedValueOnce({ message: 'ok', resendAvailableAt: new Date(Date.now() + 30_000).toISOString() });
    await render(<VerifyRegisterOtpScreen />);
    await press('Gửi lại OTP');
    expect(texts()).toMatch(/Gửi lại \((29|30)s\)/);
  });

  it('the auto-submit on the 6th digit plus quick taps on Xác nhận send the code once', async () => {
    mockParams = { email: 'a@fixhome.test', channel: 'EMAIL' };
    let release!: () => void;
    mockApi.verifyRegisterOtp.mockImplementation(() => new Promise((_, reject) => { release = () => reject({ response: { status: 400, data: { error: { message: 'Mã OTP không đúng' } } } }); }));
    await render(<VerifyRegisterOtpScreen />);
    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: 'Mã OTP gồm 6 số' }).props.onChangeText('123456');
      const confirm = tree.root.findByProps({ accessibilityLabel: 'Xác nhận OTP' });
      void confirm.props.onPress(); void confirm.props.onPress();
    });
    expect(mockApi.verifyRegisterOtp).toHaveBeenCalledTimes(1);
    await act(async () => { release(); });
    expect(texts()).toContain('Mã OTP không đúng');
    // After a wrong code the person can try again.
    mockApi.verifyRegisterOtp.mockRejectedValueOnce({ request: {}, isAxiosError: true });
    await press('Xác nhận OTP');
    expect(mockApi.verifyRegisterOtp).toHaveBeenCalledTimes(2);
  });
});

describe('technician entry and sign-in directions (S14, S1)', () => {
  it('Đăng ký opened from the technician choice has Kỹ thuật viên picked', async () => {
    mockParams = { role: 'technician' };
    await render(<RegisterScreen />);
    expect(tree.root.findByProps({ accessibilityLabel: 'Kỹ thuật viên, Gia nhập FixHome' }).props.accessibilityState.selected).toBe(true);
    expect(tree.root.findByProps({ accessibilityLabel: 'Khách hàng, Đặt lịch sửa chữa' }).props.accessibilityState.selected).toBe(false);
  });

  it('Đăng ký opened normally keeps Khách hàng picked', async () => {
    await render(<RegisterScreen />);
    expect(tree.root.findByProps({ accessibilityLabel: 'Khách hàng, Đặt lịch sửa chữa' }).props.accessibilityState.selected).toBe(true);
  });

  it('Login passes the intended role on to Đăng ký', async () => {
    mockParams = { intendedRole: 'technician' };
    await render(<LoginScreen />);
    await press('Đăng ký tài khoản');
    expect(mockNavigate).toHaveBeenCalledWith('Register', { role: 'technician' });
  });

  it('an unverified account signing in by phone is told how to reach the code screen', async () => {
    mockApi.login.mockRejectedValueOnce({ response: { status: 403, data: { error: { message: 'Tài khoản chưa được kích hoạt. Vui lòng xác thực mã OTP gửi về email để hoàn tất đăng ký.' } } } });
    await render(<LoginScreen />);
    await fill('Email hoặc Số điện thoại', '0901234567');
    await fill('Mật khẩu', 'Secret!123');
    await press('Đăng nhập');
    expect(texts()).toContain('Nhập email đã đăng ký vào ô bên dưới rồi đăng nhập lại để mở màn nhập mã xác thực.');
  });

  it('a Service Manager/Admin account is told to use the web and nothing opens', async () => {
    mockApi.login.mockRejectedValueOnce(new NonMobileAccountError());
    await render(<LoginScreen />);
    await fill('Email hoặc Số điện thoại', 'sm@fixhome.test');
    await fill('Mật khẩu', 'Secret!123');
    await press('Đăng nhập');
    expect(texts()).toContain('Tài khoản quản trị chỉ dùng trên web FixHome.');
    expect(mockReset).not.toHaveBeenCalled();
  });
});
