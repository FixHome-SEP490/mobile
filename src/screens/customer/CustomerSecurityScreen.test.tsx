import React from 'react';
import { Alert, Text, TextInput, TouchableOpacity } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { UserRole, type UserInfo } from '../../types';

const mockNavigate = jest.fn();
const mockGoBack = jest.fn();
const mockResetNavigation = jest.fn();
const mockForgotPassword = jest.fn();
const mockResetPassword = jest.fn();
const mockRevokeAllSessions = jest.fn();
const mockLogoutApi = jest.fn();
const mockLogoutStore = jest.fn();
const mockBeginSessionTransition = jest.fn();
const mountedTrees: ReactTestRenderer[] = [];

const customer: UserInfo = {
  id: 'customer-security-1',
  email: 'customer.security@example.test',
  fullName: 'Customer Security',
  role: UserRole.CUSTOMER,
};

let mockAuthState = {
  user: customer as UserInfo | null,
  isAuthenticated: true,
  sessionGeneration: 7,
  logout: mockLogoutStore,
  beginSessionTransition: mockBeginSessionTransition,
};

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
    goBack: mockGoBack,
    reset: mockResetNavigation,
  }),
}));

jest.mock('react-native-safe-area-context', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return { SafeAreaView: Native.View };
});

jest.mock('@expo/vector-icons', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ReactModule = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Native = require('react-native');
  return {
    Ionicons: ({ name }: { name: string }) =>
      ReactModule.createElement(Native.Text, { testID: `icon-${name}` }, name),
  };
});

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Medium: 'medium', Heavy: 'heavy' },
}));

jest.mock('../../constants/theme', () => ({
  useAppTheme: () => ({
    isDark: false,
    colors: {
      primary: '#2563EB',
      primaryStrong: '#1D4ED8',
      primarySoft: '#EFF6FF',
      background: '#F8FAFC',
      surface: '#FFFFFF',
      text: '#0F172A',
      textSecondary: '#64748B',
      muted: '#94A3B8',
      border: '#E2E8F0',
      success: '#059669',
      error: '#DC2626',
    },
  }),
}));

jest.mock('../../store/auth.store', () => ({
  useAuthStore: Object.assign(
    (selector: (state: typeof mockAuthState) => unknown) => selector(mockAuthState),
    {
      getState: () => mockAuthState,
    },
  ),
}));

jest.mock('../../api/auth.api', () => ({
  authApi: {
    forgotPassword: (...args: unknown[]) => mockForgotPassword(...args),
    resetPassword: (...args: unknown[]) => mockResetPassword(...args),
    revokeAllSessions: (...args: unknown[]) => mockRevokeAllSessions(...args),
    logout: (...args: unknown[]) => mockLogoutApi(...args),
  },
}));

function screenElement() {
  const { default: CustomerSecurityScreen } = jest.requireActual('./CustomerSecurityScreen') as {
    default: React.ComponentType;
  };
  return React.createElement(CustomerSecurityScreen);
}

async function mountScreen(): Promise<ReactTestRenderer> {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(screenElement());
    await Promise.resolve();
  });
  mountedTrees.push(tree);
  return tree;
}

function findButton(tree: ReactTestRenderer, label: string) {
  return tree.root.findAllByType(TouchableOpacity).find(
    (node) => node.props.accessibilityLabel === label,
  );
}

function hasText(tree: ReactTestRenderer, value: string): boolean {
  return tree.root.findAllByType(Text).some((node) => {
    const children = node.props.children;
    if (Array.isArray(children)) return children.join('') === value;
    return children === value;
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockAuthState = {
    user: customer,
    isAuthenticated: true,
    sessionGeneration: 7,
    logout: mockLogoutStore,
    beginSessionTransition: mockBeginSessionTransition,
  };
  mockForgotPassword.mockResolvedValue({ message: 'OTP sent' });
  mockResetPassword.mockResolvedValue({ message: 'Password reset' });
  mockRevokeAllSessions.mockResolvedValue(undefined);
  mockLogoutApi.mockResolvedValue(undefined);
});

afterEach(() => {
  act(() => {
    while (mountedTrees.length) mountedTrees.pop()?.unmount();
  });
  jest.clearAllTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('CustomerSecurityScreen', () => {
  it('renders only real supported security/session actions for the signed-in customer', async () => {
    const tree = await mountScreen();

    expect(hasText(tree, 'Bảo mật tài khoản')).toBe(true);
    expect(hasText(tree, customer.email)).toBe(true);
    expect(hasText(tree, 'Đăng xuất tất cả thiết bị')).toBe(true);
    expect(hasText(tree, 'Hệ thống hiện hỗ trợ kết thúc phiên, chưa cung cấp danh sách chi tiết từng thiết bị.')).toBe(true);
  });

  it('requests OTP for the current account email and opens the password form', async () => {
    const tree = await mountScreen();
    const send = findButton(tree, 'Gửi mã OTP để đổi mật khẩu');
    expect(send).toBeDefined();

    await act(async () => {
      send?.props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockForgotPassword).toHaveBeenCalledWith(customer.email);
    expect(tree.root.findAllByType(TextInput).some(
      (node) => node.props.accessibilityLabel === 'Mã OTP đổi mật khẩu',
    )).toBe(true);
    expect(hasText(tree, 'Mã OTP đã được gửi đến email tài khoản của bạn.')).toBe(true);
  });

  it('S10: a resend cooldown opens the form for the code already sent and shows the wait', async () => {
    mockForgotPassword.mockRejectedValueOnce({ response: { status: 400, data: { error: { message: 'Vui lòng đợi 42 giây trước khi yêu cầu mã OTP mới' } } } });
    const tree = await mountScreen();
    await act(async () => {
      findButton(tree, 'Gửi mã OTP để đổi mật khẩu')?.props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(tree.root.findAllByType(TextInput).some(
      (node) => node.props.accessibilityLabel === 'Mã OTP đổi mật khẩu',
    )).toBe(true);
    expect(hasText(tree, 'Mã vừa gửi vẫn dùng được. Nhập mã đó hoặc chờ để gửi mã mới.')).toBe(true);
    expect(hasText(tree, 'Gửi lại sau 42s')).toBe(true);
    expect(findButton(tree, 'Gửi lại mã OTP')?.props.disabled).toBe(true);
  });

  it('S10: another refusal still shows the server reason and keeps the form closed', async () => {
    mockForgotPassword.mockRejectedValueOnce({ response: { status: 400, data: { error: { message: 'Email chưa được đăng ký.' } } } });
    const tree = await mountScreen();
    await act(async () => {
      findButton(tree, 'Gửi mã OTP để đổi mật khẩu')?.props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hasText(tree, 'Email chưa được đăng ký.')).toBe(true);
    expect(tree.root.findAllByType(TextInput).some(
      (node) => node.props.accessibilityLabel === 'Mã OTP đổi mật khẩu',
    )).toBe(false);
  });

  it('S10: a double tap sends one code', async () => {
    let resolve!: (v: unknown) => void;
    mockForgotPassword.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    const tree = await mountScreen();
    const send = findButton(tree, 'Gửi mã OTP để đổi mật khẩu');
    await act(async () => { send?.props.onPress(); send?.props.onPress(); await Promise.resolve(); });
    expect(mockForgotPassword).toHaveBeenCalledTimes(1);
    await act(async () => { resolve({ message: 'OTP sent' }); await Promise.resolve(); await Promise.resolve(); });
  });

  it('resets the password then clears the current local session', async () => {
    const tree = await mountScreen();
    await act(async () => {
      findButton(tree, 'Gửi mã OTP để đổi mật khẩu')?.props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });

    const inputs = tree.root.findAllByType(TextInput);
    const otp = inputs.find((node) => node.props.accessibilityLabel === 'Mã OTP đổi mật khẩu');
    const password = inputs.find((node) => node.props.accessibilityLabel === 'Mật khẩu mới');
    const confirm = inputs.find((node) => node.props.accessibilityLabel === 'Xác nhận mật khẩu mới');

    act(() => {
      otp?.props.onChangeText('123456');
      password?.props.onChangeText('SecurePassword1!');
      confirm?.props.onChangeText('SecurePassword1!');
    });

    await act(async () => {
      findButton(tree, 'Xác nhận đổi mật khẩu')?.props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockResetPassword).toHaveBeenCalledWith(
      customer.email,
      '123456',
      'SecurePassword1!',
    );
    expect(mockLogoutApi).toHaveBeenCalledTimes(1);
    expect(mockLogoutStore).toHaveBeenCalledTimes(1);
    expect(mockResetNavigation).toHaveBeenCalledWith({
      index: 0,
      routes: [{ name: 'Auth' }],
    });
  });

  it('keeps the local session when revoke-all fails and reports the failure', async () => {
    mockRevokeAllSessions.mockRejectedValueOnce(new Error('offline'));
    const tree = await mountScreen();
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);

    act(() => findButton(tree, 'Đăng xuất tất cả thiết bị')?.props.onPress());

    const buttons = alertSpy.mock.calls[0]?.[2] ?? [];
    const destructive = buttons.find((button) => button.style === 'destructive');
    await act(async () => {
      await destructive?.onPress?.();
      await Promise.resolve();
    });

    expect(mockRevokeAllSessions).toHaveBeenCalledTimes(1);
    expect(mockLogoutApi).not.toHaveBeenCalled();
    expect(mockLogoutStore).not.toHaveBeenCalled();
    expect(hasText(tree, 'Chưa thể đăng xuất các thiết bị khác. Phiên hiện tại vẫn được giữ.')).toBe(true);
  });

  it('does not clear a newer session when an old revoke-all request resolves late', async () => {
    let resolveRevoke: (() => void) | undefined;
    mockRevokeAllSessions.mockImplementationOnce(
      () => new Promise<void>((resolve) => { resolveRevoke = resolve; }),
    );
    const tree = await mountScreen();
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);

    act(() => findButton(tree, 'Đăng xuất tất cả thiết bị')?.props.onPress());
    const destructive = (alertSpy.mock.calls[0]?.[2] ?? []).find(
      (button) => button.style === 'destructive',
    );

    act(() => {
      destructive?.onPress?.();
    });
    mockAuthState = { ...mockAuthState, sessionGeneration: 8 };
    await act(async () => {
      resolveRevoke?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockLogoutApi).not.toHaveBeenCalled();
    expect(mockLogoutStore).not.toHaveBeenCalled();
    expect(mockResetNavigation).not.toHaveBeenCalled();
  });

  describe('night 28/12: password reset double tap and unknown outcome', () => {
    async function openFilledForm() {
      const tree = await mountScreen();
      await act(async () => {
        findButton(tree, 'Gửi mã OTP để đổi mật khẩu')?.props.onPress();
        await Promise.resolve();
        await Promise.resolve();
      });
      const inputs = tree.root.findAllByType(TextInput);
      act(() => {
        inputs.find((n) => n.props.accessibilityLabel === 'Mã OTP đổi mật khẩu')?.props.onChangeText('123456');
        inputs.find((n) => n.props.accessibilityLabel === 'Mật khẩu mới')?.props.onChangeText('SecurePassword1!');
        inputs.find((n) => n.props.accessibilityLabel === 'Xác nhận mật khẩu mới')?.props.onChangeText('SecurePassword1!');
      });
      return tree;
    }

    it('two quick taps send the reset once', async () => {
      let reject!: (e: unknown) => void;
      mockResetPassword.mockImplementationOnce(() => new Promise((_, r) => { reject = r; }));
      const tree = await openFilledForm();
      const confirm = findButton(tree, 'Xác nhận đổi mật khẩu');
      await act(async () => { confirm?.props.onPress(); confirm?.props.onPress(); await Promise.resolve(); });
      expect(mockResetPassword).toHaveBeenCalledTimes(1);
      await act(async () => {
        reject({ response: { status: 400, data: { error: { message: 'Mã OTP không chính xác. Bạn còn 4 lần thử.' } } } });
        await Promise.resolve(); await Promise.resolve();
      });
      // A refusal shows the reason and the form works again.
      expect(hasText(tree, 'Mã OTP không chính xác. Bạn còn 4 lần thử.')).toBe(true);
      await act(async () => { findButton(tree, 'Xác nhận đổi mật khẩu')?.props.onPress(); await Promise.resolve(); await Promise.resolve(); });
      expect(mockResetPassword).toHaveBeenCalledTimes(2);
    });

    it('a reset with no answer says the outcome is unknown instead of blaming the code', async () => {
      mockResetPassword.mockRejectedValueOnce({ isAxiosError: true, request: {}, code: 'ECONNABORTED' });
      const tree = await openFilledForm();
      await act(async () => { findButton(tree, 'Xác nhận đổi mật khẩu')?.props.onPress(); await Promise.resolve(); await Promise.resolve(); });
      expect(hasText(tree, 'Chưa xác nhận được kết quả đổi mật khẩu. Nếu mật khẩu đã đổi, phiên này sẽ kết thúc và bạn đăng nhập lại bằng mật khẩu mới; nếu chưa, hãy thử lại.')).toBe(true);
      expect(hasText(tree, 'Không thể cập nhật mật khẩu. Vui lòng kiểm tra mã OTP và thử lại.')).toBe(false);
      expect(mockLogoutStore).not.toHaveBeenCalled();
    });

    it('sending the code offline says there is no connection', async () => {
      mockForgotPassword.mockRejectedValueOnce({ isAxiosError: true, request: {} });
      const tree = await mountScreen();
      await act(async () => {
        findButton(tree, 'Gửi mã OTP để đổi mật khẩu')?.props.onPress();
        await Promise.resolve(); await Promise.resolve();
      });
      expect(hasText(tree, 'Không có kết nối mạng. Kiểm tra kết nối rồi thử lại.')).toBe(true);
    });
  });
});
