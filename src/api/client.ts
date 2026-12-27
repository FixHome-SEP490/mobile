// src/api/client.ts
import { DeviceEventEmitter } from 'react-native';
import axios, {
  AxiosError as AxiosErrorClass,
  type AxiosAdapter,
  type AxiosInstance,
  type AxiosRequestConfig,
  type InternalAxiosRequestConfig,
  type AxiosError,
} from 'axios';
import { APP_CONFIG } from '../constants';
import { storageService } from '../services/storage.service';
import { useAuthStore } from '../store/auth.store';
import { userFacingRequestError } from '../utils/input-validation';
import { isTransientRequestError } from '../utils/request-errors';

interface AuthSessionSnapshot {
  generation: number;
  userId: string | null;
  isAuthenticated: boolean;
}

type SessionAwareRequestConfig = InternalAxiosRequestConfig & {
  _retry?: boolean;
  _netRetry?: boolean;
  _authSession?: AuthSessionSnapshot;
  /** The caller handles a 401 itself (logout revokes the refresh token it sent in the body). */
  skipAuthRefresh?: boolean;
};

interface ActiveRefresh {
  session: AuthSessionSnapshot;
  promise: Promise<string>;
}

let activeRefresh: ActiveRefresh | null = null;

class StaleAuthSessionError extends Error {
  constructor() {
    super('Authentication session changed while the request was in flight');
    this.name = 'StaleAuthSessionError';
  }
}

function getAuthSessionSnapshot(): AuthSessionSnapshot {
  const state = useAuthStore.getState();
  return {
    generation: state.sessionGeneration,
    userId: state.user?.id ?? null,
    isAuthenticated: state.isAuthenticated,
  };
}

function isSameAuthSession(
  left: AuthSessionSnapshot,
  right: AuthSessionSnapshot,
): boolean {
  return (
    left.generation === right.generation &&
    left.userId === right.userId &&
    left.isAuthenticated === right.isAuthenticated
  );
}

function isCurrentAuthSession(session: AuthSessionSnapshot): boolean {
  return isSameAuthSession(session, getAuthSessionSnapshot());
}

function assertCurrentAuthSession(session: AuthSessionSnapshot): void {
  if (!isCurrentAuthSession(session)) {
    throw new StaleAuthSessionError();
  }
}

function isAuthEndpoint(url?: string): boolean {
  return Boolean(url?.startsWith('/auth/') || url?.includes('/auth/'));
}

/**
 * Routes that need no access token: a 401 there is a wrong password/code, never an expired session, so it
 * must not trigger a refresh. Signed-in auth routes (verify email/phone, logout of every device) do refresh
 * like any other request (27/12: an expired 15-minute token used to fail them for good).
 */
const PUBLIC_AUTH_ROUTES = ['login', 'register', 'refresh', 'google', 'verify-register-otp', 'resend-register-otp', 'forgot-password', 'reset-password', 'availability'];
export function isPublicAuthEndpoint(url?: string): boolean {
  const match = /(?:^|\/)auth\/([a-z-]+)/.exec(url ?? '');
  return !!match && PUBLIC_AUTH_ROUTES.includes(match[1]);
}

/** One quiet retry for a read that hit a dropped connection or a gateway blip (not a timeout: that already waited). */
const GET_RETRY_DELAY_MS = 700;
function shouldRetryRead(error: AxiosError, request: SessionAwareRequestConfig | undefined): boolean {
  if (!request || request._netRetry || (request.method ?? 'get').toLowerCase() !== 'get') return false;
  if (request.signal && (request.signal as AbortSignal).aborted) return false;
  if (axios.isCancel(error) || error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT' || error.code === 'ERR_CANCELED') return false;
  const status = error.response?.status;
  if (status === undefined) return Boolean(error.isAxiosError || error.request !== undefined);
  return status === 502 || status === 503 || status === 504;
}

async function clearAuthForMatchingSession(
  session: AuthSessionSnapshot,
): Promise<void> {
  if (!isCurrentAuthSession(session)) return;

  await storageService.clearAll();

  if (!isCurrentAuthSession(session)) return;
  useAuthStore.getState().logout();
}

async function performRefresh(session: AuthSessionSnapshot): Promise<string> {
  assertCurrentAuthSession(session);

  const refreshToken = await storageService.getRefreshToken();
  assertCurrentAuthSession(session);
  if (!refreshToken) {
    throw new Error('No refresh token available');
  }

  const res = await axios.post(
    `${APP_CONFIG.API_BASE_URL}/auth/refresh`,
    { refreshToken },
    { timeout: APP_CONFIG.REQUEST_TIMEOUT },
  );

  assertCurrentAuthSession(session);

  const data = res.data?.data ?? res.data;
  const newAccessToken = data.accessToken;
  const newRefreshToken = data.refreshToken;

  if (
    typeof newAccessToken !== 'string' ||
    !newAccessToken ||
    typeof newRefreshToken !== 'string' ||
    !newRefreshToken
  ) {
    throw new Error('Invalid refresh response');
  }

  await storageService.setToken(newAccessToken);
  if (!isCurrentAuthSession(session)) {
    const currentToken = useAuthStore.getState().token;
    if (currentToken) {
      await storageService.setToken(currentToken);
    }
    throw new StaleAuthSessionError();
  }

  await storageService.setRefreshToken(newRefreshToken);
  assertCurrentAuthSession(session);

  const currentUser = useAuthStore.getState().user;
  if (currentUser) {
    useAuthStore.getState().setAuth(newAccessToken, currentUser);
  }

  return newAccessToken;
}

function getOrStartRefresh(session: AuthSessionSnapshot): Promise<string> {
  if (activeRefresh && isSameAuthSession(activeRefresh.session, session)) {
    return activeRefresh.promise;
  }

  const entry: ActiveRefresh = {
    session,
    promise: performRefresh(session),
  };
  activeRefresh = entry;

  void entry.promise.then(
    () => {
      if (activeRefresh === entry) activeRefresh = null;
    },
    () => {
      if (activeRefresh === entry) activeRefresh = null;
    },
  );

  return entry.promise;
}

/**
 * Rotate the tokens of the current session through the one shared refresh path. Used where a
 * request cannot ride the interceptor: logout (an auth route) and the chat socket handshake.
 * Never clears the session itself; the caller decides what a failure means.
 */
export function refreshSession(): Promise<string> {
  return getOrStartRefresh(getAuthSessionSnapshot());
}

// Short-lived GET cache: re-entering a screen right after leaving it reads from memory instead of
// reloading. Any successful mutation, socket push, or session change clears it.
const GET_CACHE_TTL_MS = 30_000;

/** Per-request opt-out of the GET cache: the response is still stored for later reads. */
export type FreshReadConfig = AxiosRequestConfig & { skipCache?: boolean };
const GET_CACHE_MAX = 100;
const getCache = new Map<string, { at: number; data: unknown }>();

export function clearApiCache(): void {
  getCache.clear();
}

// Another person signing in on this phone must never be served the previous account's cached reads,
// including reads made before the profile was known (restore reads /me with no user in the store yet).
if (typeof useAuthStore?.subscribe === 'function') {
  useAuthStore.subscribe((state, previous) => {
    if (state.isAuthenticated !== previous.isAuthenticated || state.user?.id !== previous.user?.id) clearApiCache();
  });
}

function cacheKey(config: InternalAxiosRequestConfig): string | null {
  if ((config.method ?? 'get').toLowerCase() !== 'get' || isAuthEndpoint(config.url)) return null;
  if (config.responseType && config.responseType !== 'json') return null; // never keep photo/video bytes in memory
  const userId = useAuthStore.getState().user?.id ?? '';
  return `${userId}|${config.baseURL ?? ''}${config.url}?${JSON.stringify(config.params ?? {})}`;
}

/**
 * A hard deadline over the request timeout. On Android the native timeout covers connecting and reading, not the
 * host lookup: offline, a request that needs a new connection waits for the network to come back, so a screen sat on
 * "Đang tải…" for minutes. Past the timeout plus a margin the request is aborted and fails as a timeout, which every
 * screen already treats as "outcome unknown, try again".
 */
const HARD_DEADLINE_MARGIN_MS = 5000;
type DeadlineAdapter = AxiosAdapter & { _hardDeadline?: true };
export function withHardDeadline(inner: AxiosAdapter): AxiosAdapter {
  if ((inner as DeadlineAdapter)._hardDeadline) return inner;
  const wrapped: DeadlineAdapter = (config) => {
    const timeout = typeof config.timeout === 'number' ? config.timeout : 0;
    if (timeout <= 0 || typeof AbortController === 'undefined') return inner(config);
    const limit = timeout + HARD_DEADLINE_MARGIN_MS;
    const controller = new AbortController();
    const outer = config.signal as AbortSignal | undefined;
    if (outer?.aborted) controller.abort();
    else outer?.addEventListener?.('abort', () => controller.abort());
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new AxiosErrorClass(`timeout of ${limit}ms exceeded`, AxiosErrorClass.ECONNABORTED, config));
      }, limit);
    });
    return Promise.race([inner({ ...config, signal: controller.signal }), deadline]).finally(() => clearTimeout(timer));
  };
  wrapped._hardDeadline = true;
  return wrapped;
}

const apiClient: AxiosInstance = axios.create({
  baseURL: APP_CONFIG.API_BASE_URL,
  timeout: APP_CONFIG.REQUEST_TIMEOUT,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor – attach JWT token and bind the request to the current auth session.
apiClient.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    const request = config as SessionAwareRequestConfig;
    const currentSession = getAuthSessionSnapshot();

    if (request._authSession) {
      if (!isSameAuthSession(request._authSession, currentSession)) {
        throw new StaleAuthSessionError();
      }
    } else {
      request._authSession = currentSession;
    }

    const key = cacheKey(request);
    const hit = key && !(request as FreshReadConfig).skipCache ? getCache.get(key) : undefined;
    if (hit && Date.now() - hit.at < GET_CACHE_TTL_MS) {
      request.adapter = async () => ({
        data: hit.data,
        status: 200,
        statusText: 'OK',
        headers: {},
        config: request,
        request: { fromCache: true },
      });
    }

    request.adapter = withHardDeadline(axios.getAdapter(request.adapter ?? axios.defaults.adapter));

    const token = await storageService.getToken();
    assertCurrentAuthSession(request._authSession);

    if (token && request.headers) {
      request.headers.Authorization = `Bearer ${token}`;
    }
    return request;
  },
  (error) => Promise.reject(error),
);

// Response interceptor – refresh only within the initiating auth session.
// A 401 comes from the auth guard before any handler runs, so the request (writes included)
// is replayed exactly once with the new token. A failed refresh never replays anything.
apiClient.interceptors.response.use(
  (response) => {
    const key = cacheKey(response.config as InternalAxiosRequestConfig);
    if (!key) {
      if (response.config.method?.toLowerCase() !== 'get') clearApiCache();
    } else if (!(response.request as { fromCache?: boolean } | undefined)?.fromCache) {
      if (getCache.size >= GET_CACHE_MAX) getCache.delete(getCache.keys().next().value as string);
      getCache.set(key, { at: Date.now(), data: response.data });
    }
    return response;
  },
  async (error: AxiosError) => {
    // Screens that show `err.message` never print "Request failed with status code 500",
    // a code or an English sentence: only a Vietnamese one or the generic sentence (PO 22/11/2026).
    if (error && typeof error === 'object') {
      try { error.message = userFacingRequestError(error); } catch { /* keep the original */ }
    }
    const originalRequest = error.config as SessionAwareRequestConfig | undefined;

    // A refused mutation may still have committed (e.g. a disputed cash confirm answers 409 after saving),
    // so the read-back must not be served a stale cached GET.
    if (originalRequest && (originalRequest.method ?? 'get').toLowerCase() !== 'get') clearApiCache();

    if ((error.response?.data as { error?: { code?: string } } | undefined)?.error?.code === 'PHONE_NOT_VERIFIED') {
      DeviceEventEmitter.emit('fixhome:phone-not-verified');
    }

    if (shouldRetryRead(error, originalRequest) && originalRequest?._authSession && isCurrentAuthSession(originalRequest._authSession)) {
      originalRequest._netRetry = true;
      await new Promise<void>((resolve) => setTimeout(resolve, GET_RETRY_DELAY_MS));
      if (isCurrentAuthSession(originalRequest._authSession)) return apiClient(originalRequest);
    }

    if (error.response?.status !== 401 || !originalRequest) {
      return Promise.reject(error);
    }

    const requestSession = originalRequest._authSession;
    if (!requestSession) {
      return Promise.reject(error);
    }

    if (!isCurrentAuthSession(requestSession)) {
      return Promise.reject(new StaleAuthSessionError());
    }

    // A refresh request must never recursively refresh itself.
    if (originalRequest.url?.includes('/auth/refresh')) {
      await clearAuthForMatchingSession(requestSession);
      return Promise.reject(error);
    }

    // Public authentication endpoints (and callers that handle the 401 themselves) are not replayed.
    if (isPublicAuthEndpoint(originalRequest.url) || originalRequest.skipAuthRefresh) {
      return Promise.reject(error);
    }

    // A second 401 after a safe replay invalidates only the same current session.
    if (originalRequest._retry) {
      await clearAuthForMatchingSession(requestSession);
      return Promise.reject(error);
    }

    originalRequest._retry = true;

    try {
      const newAccessToken = await getOrStartRefresh(requestSession);
      assertCurrentAuthSession(requestSession);

      if (originalRequest.headers) {
        originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
      }
      return apiClient(originalRequest);
    } catch (refreshError) {
      if (
        refreshError instanceof StaleAuthSessionError ||
        !isCurrentAuthSession(requestSession)
      ) {
        return Promise.reject(
          refreshError instanceof StaleAuthSessionError
            ? refreshError
            : new StaleAuthSessionError(),
        );
      }

      // Offline, a server fault or a rate limit says nothing about the refresh token:
      // keep the session so the next request can refresh again.
      if (isTransientRequestError(refreshError)) {
        if (refreshError && typeof refreshError === 'object') {
          try { (refreshError as Error).message = userFacingRequestError(refreshError); } catch { /* keep */ }
        }
        return Promise.reject(refreshError);
      }

      await clearAuthForMatchingSession(requestSession);
      return Promise.reject(refreshError);
    }
  },
);

export default apiClient;