import { authApi } from '../api/auth.api';
import { useAuthStore } from '../store/auth.store';
import { isTransientRequestError } from '../utils/request-errors';
import { isMobileRole, NON_MOBILE_ACCOUNT_MESSAGE } from '../utils/mobile-role';
import { technicianLandingRoute } from '../screens/technician/technician-onboarding';
import { UserRole } from '../types';
import { storageService } from './storage.service';

/** Waits between profile retries while the phone is offline or the server is busy. */
export const RESTORE_RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 15_000];

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface RestoreSessionOptions {
  isActive: () => boolean;
  /** Called once the first transient failure happens, so the splash can say it is retrying. */
  onWaitingForNetwork?: () => void;
  /** The saved session belongs to an account the app does not serve (Service Manager/Admin); it was signed out. */
  onRefused?: (message: string) => void;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Restore the saved session on app start. Only an authentication refusal (the client has already
 * cleared tokens when refresh is refused) ends the session; being offline, a 5xx or a 429 keeps the
 * tokens and retries, so opening the app without signal no longer signs the person out.
 */
export async function restoreSession({ isActive, onWaitingForNetwork, onRefused, sleep = wait }: RestoreSessionOptions): Promise<void> {
  let attempt = 0;
  while (isActive()) {
    const token = await storageService.getToken();
    if (!token) {
      if (attempt > 0 && isActive()) useAuthStore.getState().logout();
      return;
    }
    try {
      const user = await authApi.getProfile();
      if (!isMobileRole(user?.role)) {
        // A Service Manager/Admin session (signed in before this check, or by another path) is revoked here
        // instead of opening a half-signed-in guest screen with no way out (27/12).
        await authApi.logout();
        if (isActive()) { useAuthStore.getState().logout(); onRefused?.(NON_MOBILE_ACCOUNT_MESSAGE); }
        return;
      }
      // An approved technician opens straight on the workspace instead of mounting onboarding first (27/12).
      const technicianWorkspaceApproved = user.role === UserRole.TECHNICIAN
        ? (await technicianLandingRoute()) === 'TechnicianMain'
        : undefined;
      const currentToken = await storageService.getToken();
      if (isActive() && currentToken) useAuthStore.getState().setAuth(currentToken, user, technicianWorkspaceApproved === undefined ? undefined : { technicianWorkspaceApproved });
      return;
    } catch (err) {
      if (!isTransientRequestError(err)) {
        // Protected screens remain unavailable until profile validation succeeds.
        if (isActive()) useAuthStore.getState().logout();
        return;
      }
      if (attempt === 0) onWaitingForNetwork?.();
      await sleep(RESTORE_RETRY_DELAYS_MS[Math.min(attempt, RESTORE_RETRY_DELAYS_MS.length - 1)]);
      attempt += 1;
    }
  }
}
