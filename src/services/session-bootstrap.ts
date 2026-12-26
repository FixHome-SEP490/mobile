import { authApi } from '../api/auth.api';
import { useAuthStore } from '../store/auth.store';
import { isTransientRequestError } from '../utils/request-errors';
import { storageService } from './storage.service';

/** Waits between profile retries while the phone is offline or the server is busy. */
export const RESTORE_RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 15_000];

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface RestoreSessionOptions {
  isActive: () => boolean;
  /** Called once the first transient failure happens, so the splash can say it is retrying. */
  onWaitingForNetwork?: () => void;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Restore the saved session on app start. Only an authentication refusal (the client has already
 * cleared tokens when refresh is refused) ends the session; being offline, a 5xx or a 429 keeps the
 * tokens and retries, so opening the app without signal no longer signs the person out.
 */
export async function restoreSession({ isActive, onWaitingForNetwork, sleep = wait }: RestoreSessionOptions): Promise<void> {
  let attempt = 0;
  while (isActive()) {
    const token = await storageService.getToken();
    if (!token) {
      if (attempt > 0 && isActive()) useAuthStore.getState().logout();
      return;
    }
    try {
      const user = await authApi.getProfile();
      const currentToken = await storageService.getToken();
      if (isActive() && currentToken) useAuthStore.getState().setAuth(currentToken, user);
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
