import { authApi, LOGOUT_SERVER_DEADLINE_MS } from './auth.api';
import { useAuthStore } from '../store/auth.store';
import apiClient, { refreshSession } from './client';
import { storageService } from '../services/storage.service';
import { UserRole, type UserInfo } from '../types';
import { requestSupportAfterSignIn, takeSupportReturn } from '../navigation/support-return';

jest.mock('./client', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
  },
  refreshSession: jest.fn(),
}));

jest.mock('../services/storage.service', () => ({
  storageService: {
    setToken: jest.fn(),
    setRefreshToken: jest.fn(),
    getRefreshToken: jest.fn(),
    removeToken: jest.fn(),
    removeRefreshToken: jest.fn(),
  },
}));

const mockedClient = apiClient as unknown as {
  get: jest.Mock;
  post: jest.Mock;
};
const mockedStorage = storageService as unknown as {
  setToken: jest.Mock;
  setRefreshToken: jest.Mock;
  getRefreshToken: jest.Mock;
  removeToken: jest.Mock;
  removeRefreshToken: jest.Mock;
};

const user: UserInfo = {
  id: 'user-1',
  email: 'customer@fixhome.test',
  fullName: 'FixHome Customer',
  role: UserRole.CUSTOMER,
};

describe('authApi', () => {
  afterEach(() => {
    jest.resetAllMocks();
  });

  describe('register', () => {
    it('does not persist any token, since the backend requires OTP verification first', async () => {
      mockedClient.post.mockResolvedValue({
        data: {
          data: {
            message: 'OTP sent',
            email: 'customer@fixhome.test',
            expiresInMinutes: 5,
          },
        },
      });

      const result = await authApi.register({
        fullName: 'FixHome Customer',
        email: 'customer@fixhome.test',
        password: 'Secure123!',
        role: 'customer',
      });

      expect(mockedClient.post).toHaveBeenCalledWith(
        '/auth/register',
        expect.objectContaining({ email: 'customer@fixhome.test' }),
      );
      expect(result).toEqual({
        message: 'OTP sent',
        email: 'customer@fixhome.test',
        expiresInMinutes: 5,
      });
      expect(mockedStorage.setToken).not.toHaveBeenCalled();
      expect(mockedStorage.setRefreshToken).not.toHaveBeenCalled();
    });
  });

  describe('verifyRegisterOtp', () => {
    it('verifies the OTP and persists the returned tokens', async () => {
      mockedClient.post.mockResolvedValue({
        data: {
          data: {
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            user,
          },
        },
      });

      const result = await authApi.verifyRegisterOtp('customer@fixhome.test', '123456');

      expect(mockedClient.post).toHaveBeenCalledWith('/auth/verify-register-otp', {
        email: 'customer@fixhome.test',
        otp: '123456',
      });
      expect(result.user).toEqual(user);
      expect(mockedStorage.setToken).toHaveBeenCalledWith('access-1');
      expect(mockedStorage.setRefreshToken).toHaveBeenCalledWith('refresh-1');
    });

    it('propagates a rejected/expired OTP error without touching storage', async () => {
      mockedClient.post.mockRejectedValue({
        response: { data: { message: 'Mã OTP không chính xác' } },
      });

      await expect(
        authApi.verifyRegisterOtp('customer@fixhome.test', '000000'),
      ).rejects.toMatchObject({ response: { data: { message: 'Mã OTP không chính xác' } } });
      expect(mockedStorage.setToken).not.toHaveBeenCalled();
    });
  });

  describe('resendRegisterOtp', () => {
    it('posts the email and returns the resend cooldown', async () => {
      mockedClient.post.mockResolvedValue({
        data: { data: { message: 'OTP resent', resendAvailableAt: '2026-01-01T00:01:00.000Z' } },
      });

      const result = await authApi.resendRegisterOtp('customer@fixhome.test');

      expect(mockedClient.post).toHaveBeenCalledWith('/auth/resend-register-otp', {
        email: 'customer@fixhome.test',
      });
      expect(result.resendAvailableAt).toBe('2026-01-01T00:01:00.000Z');
    });
  });

  describe('forgotPassword', () => {
    it('posts the email and returns the generic confirmation message', async () => {
      mockedClient.post.mockResolvedValue({
        data: { data: { message: 'If the email exists, an OTP was sent' } },
      });

      const result = await authApi.forgotPassword('customer@fixhome.test');

      expect(mockedClient.post).toHaveBeenCalledWith('/auth/forgot-password', {
        email: 'customer@fixhome.test',
      });
      expect(result.message).toBe('If the email exists, an OTP was sent');
    });
  });

  describe('session revocation', () => {
    it('revokes all Backend sessions with an empty logout body', async () => {
      mockedClient.post.mockResolvedValue({ data: { data: { loggedOut: true } } });

      await authApi.revokeAllSessions();

      expect(mockedClient.post).toHaveBeenCalledWith('/auth/logout', {});
      expect(mockedStorage.removeToken).not.toHaveBeenCalled();
      expect(mockedStorage.removeRefreshToken).not.toHaveBeenCalled();
    });

    it('propagates revoke-all failure and keeps local credentials intact', async () => {
      mockedClient.post.mockRejectedValue(new Error('offline'));

      await expect(authApi.revokeAllSessions()).rejects.toThrow('offline');
      expect(mockedStorage.removeToken).not.toHaveBeenCalled();
      expect(mockedStorage.removeRefreshToken).not.toHaveBeenCalled();
    });
  });

  describe('resetPassword', () => {
    it('posts email, otp and newPassword', async () => {
      mockedClient.post.mockResolvedValue({
        data: { data: { message: 'Password reset successfully' } },
      });

      const result = await authApi.resetPassword(
        'customer@fixhome.test',
        '123456',
        'NewSecure123!',
      );

      expect(mockedClient.post).toHaveBeenCalledWith('/auth/reset-password', {
        email: 'customer@fixhome.test',
        otp: '123456',
        newPassword: 'NewSecure123!',
      });
      expect(result.message).toBe('Password reset successfully');
    });

    it('propagates an expired-OTP error from the backend', async () => {
      mockedClient.post.mockRejectedValue({
        response: { data: { message: 'Mã OTP đã hết hạn' } },
      });

      await expect(
        authApi.resetPassword('customer@fixhome.test', '123456', 'NewSecure123!'),
      ).rejects.toMatchObject({ response: { data: { message: 'Mã OTP đã hết hạn' } } });
    });
  });

  describe('logout with an expired access token (bug 399)', () => {
    it('refreshes once and revokes the rotated refresh token', async () => {
      const tokens = ['refresh-old', 'refresh-new'];
      mockedStorage.getRefreshToken.mockImplementation(async () => tokens[0]);
      (refreshSession as jest.Mock).mockImplementation(async () => {
        tokens.shift();
        return 'access-new';
      });
      mockedClient.post
        .mockRejectedValueOnce({ response: { status: 401 } })
        .mockResolvedValueOnce({ data: { data: { ok: true } } });

      await authApi.logout();

      expect(refreshSession).toHaveBeenCalledTimes(1);
      // The first try handles its own 401 (it must revoke the rotated token, not replay the old body).
      expect(mockedClient.post).toHaveBeenNthCalledWith(1, '/auth/logout', { refreshToken: 'refresh-old' }, { skipAuthRefresh: true });
      expect(mockedClient.post).toHaveBeenNthCalledWith(2, '/auth/logout', { refreshToken: 'refresh-new' });
      expect(mockedStorage.removeToken).toHaveBeenCalled();
      expect(mockedStorage.removeRefreshToken).toHaveBeenCalled();
    });

    it('does not refresh when logout fails for another reason, and still clears local tokens', async () => {
      mockedStorage.getRefreshToken.mockResolvedValue('refresh-old');
      mockedClient.post.mockRejectedValueOnce({ request: {}, isAxiosError: true });

      await authApi.logout();

      expect(refreshSession).not.toHaveBeenCalled();
      expect(mockedClient.post).toHaveBeenCalledTimes(1);
      expect(mockedStorage.removeToken).toHaveBeenCalled();
      expect(mockedStorage.removeRefreshToken).toHaveBeenCalled();
    });

    it('still clears local tokens when the refresh is refused', async () => {
      mockedStorage.getRefreshToken.mockResolvedValue('refresh-old');
      (refreshSession as jest.Mock).mockRejectedValue({ response: { status: 401 } });
      mockedClient.post.mockRejectedValueOnce({ response: { status: 401 } });

      await authApi.logout();

      expect(mockedClient.post).toHaveBeenCalledTimes(1);
      expect(mockedStorage.removeToken).toHaveBeenCalled();
      expect(mockedStorage.removeRefreshToken).toHaveBeenCalled();
    });
  });

  describe('sign-in of an account the app does not serve (27/12)', () => {
    const manager = { ...user, id: 'manager-1', role: UserRole.SERVICE_MANAGER };
    const session = { accessToken: 'access', refreshToken: 'refresh', user: manager };

    it.each([
      ['login', () => authApi.login({ email: 'sm@fixhome.test', password: 'x' })],
      ['google', () => authApi.exchangeGoogleCode('code')],
      ['otp', () => authApi.verifyRegisterOtp('sm@fixhome.test', '123456')],
    ])('%s: revokes the new session, clears tokens and throws the web-only message', async (_name, signIn) => {
      mockedClient.post.mockResolvedValueOnce({ data: { data: session } }).mockResolvedValueOnce({ data: {} });
      mockedStorage.getRefreshToken.mockResolvedValue('refresh');
      useAuthStore.setState({ isAuthenticated: false, user: null, token: null });
      requestSupportAfterSignIn();

      await expect(signIn()).rejects.toMatchObject({ name: 'NonMobileAccountError', message: 'Tài khoản quản trị chỉ dùng trên web FixHome.' });

      expect(mockedClient.post).toHaveBeenLastCalledWith('/auth/logout', { refreshToken: 'refresh' }, { skipAuthRefresh: true });
      expect(mockedStorage.removeToken).toHaveBeenCalled();
      expect(mockedStorage.removeRefreshToken).toHaveBeenCalled();
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(takeSupportReturn()).toBe(false);
    });

    it('still refuses and clears tokens when the revoke cannot reach the server', async () => {
      mockedClient.post.mockResolvedValueOnce({ data: { data: { ...session, user: { ...manager, role: UserRole.ADMIN } } } })
        .mockRejectedValueOnce({ request: {}, isAxiosError: true });
      mockedStorage.getRefreshToken.mockResolvedValue('refresh');
      await expect(authApi.login({ email: 'admin@fixhome.test', password: 'x' })).rejects.toMatchObject({ name: 'NonMobileAccountError' });
      expect(mockedStorage.removeToken).toHaveBeenCalled();
    });

    it('a customer or technician signs in normally', async () => {
      mockedClient.post.mockResolvedValueOnce({ data: { data: { ...session, user: { ...manager, role: UserRole.TECHNICIAN } } } });
      await expect(authApi.login({ email: 't@fixhome.test', password: 'x' })).resolves.toMatchObject({ accessToken: 'access' });
      expect(mockedStorage.setToken).toHaveBeenCalledWith('access');
      expect(mockedStorage.removeToken).not.toHaveBeenCalled();
    });
  });

  describe('sign-out never hangs on a dead network (27/12)', () => {
    afterEach(() => { jest.useRealTimers(); });
    it('finishes on the phone after the deadline even if the server never answers', async () => {
      jest.useFakeTimers();
      mockedStorage.getRefreshToken.mockResolvedValue('refresh');
      mockedClient.post.mockImplementation(() => new Promise(() => undefined));
      let done = false;
      const pending = authApi.logout().then(() => { done = true; });
      await jest.advanceTimersByTimeAsync(LOGOUT_SERVER_DEADLINE_MS - 1);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await pending;
      expect(done).toBe(true);
      expect(mockedStorage.removeToken).toHaveBeenCalled();
      expect(mockedStorage.removeRefreshToken).toHaveBeenCalled();
    });
  });
});
