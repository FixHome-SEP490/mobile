// src/utils/mobile-role.ts
//
// The mobile app serves only customers and technicians. Service Manager and Admin accounts sign in on the
// web console; signing them in here left a half-signed-in guest screen with no tabs and no sign-out (27/12).

export const NON_MOBILE_ACCOUNT_MESSAGE = 'Tài khoản quản trị chỉ dùng trên web FixHome.';

export function isMobileRole(role: unknown): role is 'customer' | 'technician' {
  const value = String(role ?? '').toLowerCase();
  return value === 'customer' || value === 'technician';
}

/** The sign-in succeeded on the server but the account is not one the app serves; the session is already revoked. */
export class NonMobileAccountError extends Error {
  constructor() {
    super(NON_MOBILE_ACCOUNT_MESSAGE);
    this.name = 'NonMobileAccountError';
  }
}

export function isNonMobileAccountError(error: unknown): error is NonMobileAccountError {
  return error instanceof NonMobileAccountError || (error as { name?: unknown } | null)?.name === 'NonMobileAccountError';
}
