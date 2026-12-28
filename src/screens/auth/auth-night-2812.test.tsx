// Night 28/12: account screens lock against double taps, say "no connection" / "outcome unknown" instead of
// blaming the person's input, offer sign-in once the account is active, and open an approved technician
// straight on the workspace.
import React from 'react';
import { Alert, Text } from 'react-native';
import LoginScreen from './LoginScreen';
import RegisterScreen from './RegisterScreen';
import VerifyRegisterOtpScreen from './VerifyRegisterOtpScreen';
import ForgotPasswordScreen from './ForgotPasswordScreen';
import ResetPasswordScreen from './ResetPasswordScreen';
import { RESET_OUTCOME_UNKNOWN, SMS_SEND_FAILED, VERIFY_OUTCOME_UNKNOWN } from './auth-request-error';

const mockNavigate = jest.fn();
const mockReset = jest.fn();
const mockSetAuth = jest.fn();
const mockHandoff = jest.fn();
const mockLanding = jest.fn();
let mockParams: Record<string, unknown> | undefined;
let mockStoreUser: { role: string } | null = null;
const mockApi = {
  login: jest.fn(), register: jest.fn(), verifyRegisterOtp: jest.fn(), resendRegisterOtp: jest.fn(),
  forgotPassword: jest.fn(), resetPassword: jest.fn(), exchangeGoogleCode: jest.fn(), checkAvailability: jest.fn(),
};
jest.mock('../../api/auth.api', () => ({ get authApi() { return mockApi; } }));
jest.mock('../../store', () => ({ useAuthStore: Object.assign(() => ({ setAuth: mockSetAuth }), { getState: () => ({ user: mockStoreUser }) }) }));
jest.mock('../../navigation/root-navigation', () => ({ handoffAuthenticatedRoute: (name: string) => mockHandoff(name) }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ navigate: mockNavigate, reset: mockReset, goBack: jest.fn(), getParent: () => undefined }),
  useRoute: () => ({ params: mockParams }),
}));
jest.mock('../../services/customer-first-run', () => ({ markCustomerFirstRunSeen: jest.fn(async () => undefined) }));
jest.mock('../../services/google-auth.service', () => ({ startGoogleSignIn: jest.fn(), GoogleSignInCancelled: class extends Error {}, googleSignInErrorMessage: () => 'x' }));
jest.mock('../technician/technician-onboarding', () => ({ technicianLandingRoute: () => mockLanding() }));
jest.mock('expo-haptics', () => ({ impactAsync: jest.fn(), selectionAsync: jest.fn(), ImpactFeedbackStyle: { Medium: 'medium' } }));
jest.mock('react-native-safe-area-context', () => { const Native = jest.requireActual('react-native'); return { SafeAreaView: Native.View }; });
jest.mock('@expo/vector-icons', () => { const Native = jest.requireActual('react-native'); return { Ionicons: Native.View }; });

type Node = { props: Record<string, any> };
type Tree = { root: { findByProps: (p: Record<string, unknown>) => Node; findAllByProps: (p: Record<string, unknown>) => Node[]; findAllByType: (t: unknown) => Node[] }; unmount: () => void };
const { act, create } = jest.requireActual('react-test-renderer') as { act: (cb: () => void | Promise<void>) => Promise<void>; create: (e: React.ReactElement) => Tree };
let tree: Tree | undefined;
const render = async (element: React.ReactElement) => { await act(async () => { tree = create(element); }); };
const node = (label: string) => tree!.root.findByProps({ accessibilityLabel: label });
const fill = async (label: string, value: string) => { await act(async () => { node(label).props.onChangeText(value); }); };
const press = async (label: string) => { await act(async () => { await node(label).props.onPress(); }); };
const texts = () => tree!.root.findAllByType(Text).map((n) => [n.props.children].flat().filter((c) => typeof c === 'string').join('')).join('\n');
const has = (label: string) => tree!.root.findAllByProps({ accessibilityLabel: label }).length > 0;
const NO_ANSWER = { isAxiosError: true, request: {} };
const refused = (status: number, message: string) => ({ response: { status, data: { error: { message } } } });
let alertSpy: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = undefined;
  mockStoreUser = null;
  mockApi.checkAvailability.mockResolvedValue({ emailTaken: false, emailPending: false, phoneTaken: false });
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(async () => {
  if (tree) await act(async () => tree!.unmount());
  tree = undefined;
  jest.restoreAllMocks();
});

async function fillRegister() {
  await fill('Họ và tên', 'Nguyễn Văn An');
  await fill('Email', 'an@fixhome.test');
  await fill('Mật khẩu', 'Secret!123');
  await fill('Xác nhận mật khẩu', 'Secret!123');
  await fill('Số điện thoại', '0901234567');
}

describe('Đăng ký', () => {
  it('two quick taps register once, and a refusal lets the person try again', async () => {
    let reject!: (e: unknown) => void;
    mockApi.register.mockImplementationOnce(() => new Promise((_, r) => { reject = r; }));
    await render(<RegisterScreen />);
    await fillRegister();
    await act(async () => { const b = node('Đăng ký tài khoản'); void b.props.onPress(); void b.props.onPress(); });
    expect(mockApi.register).toHaveBeenCalledTimes(1);
    await act(async () => { reject(refused(409, 'Email is already registered')); });
    expect(alertSpy).toHaveBeenLastCalledWith('Lỗi đăng ký', 'Email này đã được đăng ký. Vui lòng đăng nhập hoặc dùng email khác.');
    mockApi.register.mockResolvedValueOnce({ email: 'an@fixhome.test', channel: 'EMAIL', expiresInMinutes: 5, message: 'ok' });
    await press('Đăng ký tài khoản');
    expect(mockApi.register).toHaveBeenCalledTimes(2);
    expect(mockReset).toHaveBeenCalledWith(expect.objectContaining({ routes: [expect.objectContaining({ name: 'VerifyRegisterOtp' })] }));
  });

  it('offline says there is no connection, not "kiểm tra thông tin"', async () => {
    mockApi.register.mockRejectedValueOnce(NO_ANSWER);
    await render(<RegisterScreen />);
    await fillRegister();
    await press('Đăng ký tài khoản');
    expect(alertSpy).toHaveBeenLastCalledWith('Lỗi đăng ký', 'Không có kết nối mạng. Kiểm tra kết nối rồi thử lại.');
  });

  it('a server fault while sending the SMS code points at the email channel', async () => {
    mockApi.register.mockRejectedValueOnce(refused(503, 'SMS chưa được cấu hình'));
    await render(<RegisterScreen />);
    await fillRegister();
    await press('SMS, Gửi vào số điện thoại');
    await press('Đăng ký tài khoản');
    expect(alertSpy).toHaveBeenLastCalledWith('Lỗi đăng ký', SMS_SEND_FAILED);
  });

  it('a name with an emoji or a 2000-character name never reaches the server', async () => {
    await render(<RegisterScreen />);
    await fillRegister();
    await fill('Họ và tên', 'An 😀');
    await press('Đăng ký tài khoản');
    await fill('Họ và tên', 'A'.repeat(2000));
    await press('Đăng ký tài khoản');
    expect(mockApi.register).not.toHaveBeenCalled();
    expect(texts()).toContain('Họ tên tối đa 200 ký tự');
  });
});

describe('Quên mật khẩu', () => {
  it('two quick taps send one code and open the code screen once', async () => {
    let resolve!: (v: unknown) => void;
    mockApi.forgotPassword.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    await render(<ForgotPasswordScreen />);
    await fill('Email', 'an@fixhome.test');
    await act(async () => { const b = node('Gửi mã OTP'); void b.props.onPress(); void b.props.onPress(); });
    expect(mockApi.forgotPassword).toHaveBeenCalledTimes(1);
    await act(async () => { resolve({ message: 'ok' }); });
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('ResetPassword', { email: 'an@fixhome.test' });
  });

  it('offline says there is no connection and the button works again', async () => {
    mockApi.forgotPassword.mockRejectedValueOnce(NO_ANSWER);
    await render(<ForgotPasswordScreen />);
    await fill('Email', 'an@fixhome.test');
    await press('Gửi mã OTP');
    expect(texts()).toContain('Không có kết nối mạng. Kiểm tra kết nối rồi thử lại.');
    mockApi.forgotPassword.mockResolvedValueOnce({ message: 'ok' });
    await press('Gửi mã OTP');
    expect(mockApi.forgotPassword).toHaveBeenCalledTimes(2);
  });
});

describe('Đặt lại mật khẩu', () => {
  async function fillReset() {
    mockParams = { email: 'an@fixhome.test' };
    await render(<ResetPasswordScreen />);
    await fill('Mã OTP gồm 6 số', '123456');
    await fill('Mật khẩu mới', 'Secret!123');
    await fill('Xác nhận mật khẩu mới', 'Secret!123');
  }

  it('two quick taps send the reset once', async () => {
    let resolve!: (v: unknown) => void;
    mockApi.resetPassword.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    await fillReset();
    await act(async () => { const b = node('Đặt lại mật khẩu'); void b.props.onPress(); void b.props.onPress(); });
    expect(mockApi.resetPassword).toHaveBeenCalledTimes(1);
    await act(async () => { resolve({ message: 'ok' }); });
    expect(alertSpy).toHaveBeenCalledWith('Thành công', expect.any(String), expect.any(Array));
  });

  it('a timeout says the outcome is unknown and offers the sign-in screen', async () => {
    mockApi.resetPassword.mockRejectedValueOnce({ ...NO_ANSWER, code: 'ECONNABORTED' });
    await fillReset();
    await press('Đặt lại mật khẩu');
    expect(texts()).toContain(RESET_OUTCOME_UNKNOWN);
    await press('Đăng nhập bằng mật khẩu mới');
    expect(mockReset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Login' }] });
  });

  it('a wrong code shows the server reason and no sign-in shortcut', async () => {
    mockApi.resetPassword.mockRejectedValueOnce(refused(400, 'Mã OTP không chính xác. Bạn còn 4 lần thử.'));
    await fillReset();
    await press('Đặt lại mật khẩu');
    expect(texts()).toContain('Mã OTP không chính xác. Bạn còn 4 lần thử.');
    expect(has('Đăng nhập bằng mật khẩu mới')).toBe(false);
  });
});

describe('Nhập mã đăng ký', () => {
  it('no answer on confirm says the outcome is unknown, not that the code failed', async () => {
    mockParams = { email: 'an@fixhome.test', channel: 'EMAIL' };
    mockApi.verifyRegisterOtp.mockRejectedValue(NO_ANSWER);
    await render(<VerifyRegisterOtpScreen />);
    await fill('Mã OTP gồm 6 số', '123456');
    await press('Xác nhận OTP');
    expect(texts()).toContain(VERIFY_OUTCOME_UNKNOWN);
  });

  it('a resend on an account that is already active offers the sign-in screen', async () => {
    mockParams = { email: 'an@fixhome.test', channel: 'EMAIL' };
    mockApi.resendRegisterOtp.mockRejectedValueOnce(refused(400, 'Tài khoản này đã được kích hoạt. Vui lòng đăng nhập.'));
    await render(<VerifyRegisterOtpScreen />);
    await press('Gửi lại OTP');
    expect(texts()).toContain('Tài khoản này đã được kích hoạt. Vui lòng đăng nhập.');
    await press('Về trang đăng nhập');
    expect(mockReset).toHaveBeenCalledWith({ index: 0, routes: [{ name: 'Login' }] });
  });

  it('a resend offline says there is no connection', async () => {
    mockParams = { email: 'an@fixhome.test', channel: 'EMAIL' };
    mockApi.resendRegisterOtp.mockRejectedValueOnce(NO_ANSWER);
    await render(<VerifyRegisterOtpScreen />);
    await press('Gửi lại OTP');
    expect(texts()).toContain('Không có kết nối mạng. Kiểm tra kết nối rồi thử lại.');
    expect(has('Về trang đăng nhập')).toBe(false);
  });
});

describe('Đăng nhập kỹ thuật viên', () => {
  const session = (role: string) => ({ accessToken: 'a', refreshToken: 'r', user: { id: 'u1', role } });

  it('an approved technician is stored as approved before the screens switch', async () => {
    const order: string[] = [];
    mockLanding.mockImplementation(async () => { order.push('landing'); return 'TechnicianMain'; });
    mockSetAuth.mockImplementation(() => { order.push('setAuth'); mockStoreUser = { role: 'technician' }; });
    mockApi.login.mockResolvedValueOnce(session('technician'));
    await render(<LoginScreen />);
    await fill('Email hoặc Số điện thoại', 'tho@fixhome.test');
    await fill('Mật khẩu', 'Secret!123');
    await press('Đăng nhập');
    expect(order).toEqual(['landing', 'setAuth']);
    expect(mockSetAuth).toHaveBeenCalledWith('a', expect.objectContaining({ role: 'technician' }), { technicianWorkspaceApproved: true });
    expect(mockHandoff).toHaveBeenCalledWith('TechnicianMain');
  });

  it('a technician whose status cannot be read opens onboarding, never assumed approved', async () => {
    mockLanding.mockResolvedValue('TechnicianOnboarding');
    mockSetAuth.mockImplementation(() => { mockStoreUser = { role: 'technician' }; });
    mockApi.login.mockResolvedValueOnce(session('technician'));
    await render(<LoginScreen />);
    await fill('Email hoặc Số điện thoại', 'tho@fixhome.test');
    await fill('Mật khẩu', 'Secret!123');
    await press('Đăng nhập');
    expect(mockSetAuth).toHaveBeenCalledWith('a', expect.anything(), { technicianWorkspaceApproved: false });
    expect(mockHandoff).toHaveBeenCalledWith('TechnicianOnboarding');
  });

  it('a customer goes to the customer home without a technician status read', async () => {
    mockSetAuth.mockImplementation(() => { mockStoreUser = { role: 'customer' }; });
    mockApi.login.mockResolvedValueOnce(session('customer'));
    await render(<LoginScreen />);
    await fill('Email hoặc Số điện thoại', 'khach@fixhome.test');
    await fill('Mật khẩu', 'Secret!123');
    await press('Đăng nhập');
    expect(mockLanding).not.toHaveBeenCalled();
    expect(mockSetAuth).toHaveBeenCalledWith('a', expect.objectContaining({ role: 'customer' }));
    expect(mockHandoff).toHaveBeenCalledWith('CustomerMain');
  });
});
