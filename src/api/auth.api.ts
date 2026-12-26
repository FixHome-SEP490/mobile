// src/api/auth.api.ts
import apiClient, { refreshSession } from './client';
import { isAuthRejection } from '../utils/request-errors';
import { storageService } from '../services/storage.service';
import { useAuthStore } from '../store/auth.store';
import type {
  UserInfo,
  RegisterResponse,
  ResendOtpResponse,
  OtpChannel,
  ForgotPasswordResponse,
  ResetPasswordResponse,
} from '../types';

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  fullName: string;
  email: string;
  password: string;
  phoneNumber?: string;
  role: 'customer' | 'technician';
  verifyChannel?: OtpChannel;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  user: UserInfo;
}

export interface RefreshResponse {
  accessToken: string;
  refreshToken: string;
}

/** Unwrap the `{ data: T }` envelope the Backend uses */
function unwrap<T>(payload: { data: T } | T): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

export const authApi = {
  async login(data: LoginRequest): Promise<AuthResponse> {
    useAuthStore.getState().beginSessionTransition();
    const res = await apiClient.post<{ data: AuthResponse } | AuthResponse>(
      '/auth/login',
      { identifier: data.email.trim(), password: data.password },
    );
    const result = unwrap(res.data);
    // Persist tokens
    await storageService.setToken(result.accessToken);
    await storageService.setRefreshToken(result.refreshToken);
    return result;
  },

  /**
   * Bước hai của đăng nhập Google: đổi mã bàn giao lấy phiên thật.
   *
   * Mã bàn giao chỉ sống 60 giây và đi qua thanh địa chỉ trình duyệt; token
   * thật chỉ xuất hiện ở lời gọi POST này rồi vào thẳng expo-secure-store.
   */
  async exchangeGoogleCode(code: string): Promise<AuthResponse> {
    const res = await apiClient.post<{ data: AuthResponse } | AuthResponse>(
      '/auth/google/exchange',
      { code, deviceInfo: 'Mobile - FixHome app' },
    );
    const result = unwrap(res.data);
    await storageService.setToken(result.accessToken);
    await storageService.setRefreshToken(result.refreshToken);
    return result;
  },

  /** Backend now requires OTP verification before issuing tokens; no auto-login here. */
  async register(data: RegisterRequest): Promise<RegisterResponse> {
    const res = await apiClient.post<
      { data: RegisterResponse } | RegisterResponse
    >('/auth/register', data);
    return unwrap(res.data);
  },

  async checkAvailability(params: {
    email?: string;
    phoneNumber?: string;
  }): Promise<{ emailTaken: boolean; emailPending: boolean; phoneTaken: boolean }> {
    const res = await apiClient.get<
      | { data: { emailTaken: boolean; emailPending: boolean; phoneTaken: boolean } }
      | { emailTaken: boolean; emailPending: boolean; phoneTaken: boolean }
    >('/auth/availability', { params });
    return unwrap(res.data);
  },

  async verifyRegisterOtp(email: string, otp: string, channel?: OtpChannel): Promise<AuthResponse> {
    useAuthStore.getState().beginSessionTransition();
    const res = await apiClient.post<{ data: AuthResponse } | AuthResponse>(
      '/auth/verify-register-otp',
      { email, otp, channel },
    );
    const result = unwrap(res.data);
    await storageService.setToken(result.accessToken);
    await storageService.setRefreshToken(result.refreshToken);
    return result;
  },

  async resendRegisterOtp(email: string, channel?: OtpChannel): Promise<ResendOtpResponse> {
    const res = await apiClient.post<
      { data: ResendOtpResponse } | ResendOtpResponse
    >('/auth/resend-register-otp', { email, channel });
    return unwrap(res.data);
  },

  /** Xác thực email / SĐT trong hồ sơ (đã đăng nhập). */
  async sendVerification(kind: 'email' | 'phone'): Promise<{ resendAvailableAt?: string }> {
    const res = await apiClient.post<
      { data: { resendAvailableAt?: string } } | { resendAvailableAt?: string }
    >(`/auth/verify-${kind}/send`);
    return unwrap(res.data);
  },

  async confirmVerification(
    kind: 'email' | 'phone',
    otp: string,
  ): Promise<{ isEmailVerified: boolean; isPhoneVerified: boolean }> {
    type Flags = { isEmailVerified: boolean; isPhoneVerified: boolean };
    const res = await apiClient.post<{ data: Flags } | Flags>(`/auth/verify-${kind}/confirm`, { otp });
    return unwrap(res.data);
  },

  async forgotPassword(email: string): Promise<ForgotPasswordResponse> {
    const res = await apiClient.post<
      { data: ForgotPasswordResponse } | ForgotPasswordResponse
    >('/auth/forgot-password', { email });
    return unwrap(res.data);
  },

  async resetPassword(
    email: string,
    otp: string,
    newPassword: string,
  ): Promise<ResetPasswordResponse> {
    const res = await apiClient.post<
      { data: ResetPasswordResponse } | ResetPasswordResponse
    >('/auth/reset-password', { email, otp, newPassword });
    return unwrap(res.data);
  },

  async getProfile(): Promise<UserInfo> {
    const res = await apiClient.get<{ data: UserInfo } | UserInfo>('/me');
    return unwrap(res.data);
  },

  async refresh(): Promise<RefreshResponse> {
    const refreshToken = await storageService.getRefreshToken();
    if (!refreshToken) throw new Error('No refresh token available');
    const res = await apiClient.post<
      { data: RefreshResponse } | RefreshResponse
    >('/auth/refresh', { refreshToken });
    const result = unwrap(res.data);
    await storageService.setToken(result.accessToken);
    await storageService.setRefreshToken(result.refreshToken);
    return result;
  },

  /** Revoke every refresh-token session for the currently authenticated account. */
  async revokeAllSessions(): Promise<void> {
    await apiClient.post('/auth/logout', {});
  },


  async logout(): Promise<void> {
    useAuthStore.getState().beginSessionTransition();
    try {
      const refreshToken = await storageService.getRefreshToken();
      try {
        await apiClient.post('/auth/logout', { refreshToken });
      } catch (err) {
        // The logout route sits behind the access-token guard. When the 15-minute access token has
        // already expired, rotate once through the shared refresh path and revoke the new refresh
        // token, otherwise the old session would stay alive on the server.
        if (!isAuthRejection(err) || !refreshToken) throw err;
        await refreshSession();
        const rotated = await storageService.getRefreshToken();
        await apiClient.post('/auth/logout', { refreshToken: rotated ?? refreshToken });
      }
    } catch {
      // ignore network error on logout
    }
    await storageService.removeToken();
    await storageService.removeRefreshToken();
  },
};