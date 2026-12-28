// 27/12: signed-in auth routes refresh like any request, reads survive a dropped connection once,
// and another account never reads the previous account's cached GETs.
import axios, { AxiosError, AxiosHeaders, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';
import apiClient, { clearApiCache, isPublicAuthEndpoint } from './client';
import { storageService } from '../services/storage.service';
import { useAuthStore } from '../store/auth.store';
import { UserRole, type UserInfo } from '../types';

jest.mock('../constants', () => ({ APP_CONFIG: { API_BASE_URL: 'http://fixhome.test/api/v1', REQUEST_TIMEOUT: 1000 } }));
jest.mock('../services/storage.service', () => ({
  storageService: { getToken: jest.fn(), setToken: jest.fn(), removeToken: jest.fn(), getRefreshToken: jest.fn(), setRefreshToken: jest.fn(), removeRefreshToken: jest.fn(), clearAll: jest.fn() },
}));

const storage = storageService as jest.Mocked<typeof storageService>;
const originalAdapter = apiClient.defaults.adapter;
const userA: UserInfo = { id: 'account-a', email: 'a@fixhome.test', fullName: 'A', role: UserRole.CUSTOMER };
const userB: UserInfo = { id: 'account-b', email: 'b@fixhome.test', fullName: 'B', role: UserRole.CUSTOMER };
const ok = (config: InternalAxiosRequestConfig, data: unknown = { ok: true }): AxiosResponse => ({ data, status: 200, statusText: 'OK', headers: new AxiosHeaders(), config });
const statusError = (config: InternalAxiosRequestConfig, status: number) => new AxiosError(`HTTP ${status}`, undefined, config, undefined, { ...ok(config, {}), status });
const networkError = (config: InternalAxiosRequestConfig) => new AxiosError('Network Error', 'ERR_NETWORK', config, {});
const timeoutError = (config: InternalAxiosRequestConfig) => new AxiosError('timeout', 'ECONNABORTED', config, {});

beforeEach(() => {
  clearApiCache();
  jest.clearAllMocks();
  storage.getToken.mockResolvedValue('access-a');
  storage.getRefreshToken.mockResolvedValue('refresh-a');
  useAuthStore.setState({ token: null, user: null, isAuthenticated: false, isLoading: false, sessionGeneration: 0 });
  useAuthStore.getState().setAuth('access-a', userA);
});
afterEach(() => {
  apiClient.defaults.adapter = originalAdapter;
  jest.restoreAllMocks();
});

describe('isPublicAuthEndpoint', () => {
  it.each(['/auth/login', '/auth/register', '/auth/refresh', '/auth/google/exchange', '/auth/verify-register-otp', '/auth/resend-register-otp', '/auth/forgot-password', '/auth/reset-password', '/auth/availability'])('%s needs no session', (url) => {
    expect(isPublicAuthEndpoint(url)).toBe(true);
  });
  it.each(['/auth/verify-email/send', '/auth/verify-phone/confirm', '/auth/logout', '/me', '/bookings'])('%s is a signed-in route', (url) => {
    expect(isPublicAuthEndpoint(url)).toBe(false);
  });
});

describe('401 on auth routes', () => {
  it('a signed-in auth route (verify email) refreshes and replays once', async () => {
    let calls = 0;
    apiClient.defaults.adapter = (async (config: InternalAxiosRequestConfig) => (++calls === 1 ? Promise.reject(statusError(config, 401)) : ok(config))) as AxiosAdapter;
    const refresh = jest.spyOn(axios, 'post').mockResolvedValue({ data: { data: { accessToken: 'access-2', refreshToken: 'refresh-2' } } } as AxiosResponse);
    await expect(apiClient.post('/auth/verify-email/send')).resolves.toMatchObject({ data: { ok: true } });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(calls).toBe(2);
  });
  it('a wrong password on login is not turned into a refresh', async () => {
    apiClient.defaults.adapter = (async (config: InternalAxiosRequestConfig) => Promise.reject(statusError(config, 401))) as AxiosAdapter;
    const refresh = jest.spyOn(axios, 'post');
    await expect(apiClient.post('/auth/login', {})).rejects.toMatchObject({ response: { status: 401 } });
    expect(refresh).not.toHaveBeenCalled();
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });
  it('a caller that handles the 401 itself (logout) is not replayed', async () => {
    apiClient.defaults.adapter = (async (config: InternalAxiosRequestConfig) => Promise.reject(statusError(config, 401))) as AxiosAdapter;
    const refresh = jest.spyOn(axios, 'post');
    await expect(apiClient.post('/auth/logout', {}, { skipAuthRefresh: true } as never)).rejects.toMatchObject({ response: { status: 401 } });
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('a read that hits a dropped connection', () => {
  it('is retried once quietly and succeeds', async () => {
    let calls = 0;
    apiClient.defaults.adapter = (async (config: InternalAxiosRequestConfig) => (++calls === 1 ? Promise.reject(networkError(config)) : ok(config, { n: calls }))) as AxiosAdapter;
    await expect(apiClient.get('/orders')).resolves.toMatchObject({ data: { n: 2 } });
    expect(calls).toBe(2);
  });
  it.each([502, 503, 504])('a %s gateway blip is retried once', async (status) => {
    let calls = 0;
    apiClient.defaults.adapter = (async (config: InternalAxiosRequestConfig) => (++calls === 1 ? Promise.reject(statusError(config, status)) : ok(config))) as AxiosAdapter;
    await expect(apiClient.get('/orders')).resolves.toBeTruthy();
    expect(calls).toBe(2);
  });
  it('gives up after the one retry with the Vietnamese message', async () => {
    let calls = 0;
    apiClient.defaults.adapter = (async (config: InternalAxiosRequestConfig) => { calls += 1; return Promise.reject(networkError(config)); }) as AxiosAdapter;
    const error = await apiClient.get('/orders').catch((e: Error) => e);
    expect(calls).toBe(2);
    expect((error as Error).message).not.toMatch(/Network Error/);
  });
  it('a timeout is not retried (it already waited the whole timeout)', async () => {
    let calls = 0;
    apiClient.defaults.adapter = (async (config: InternalAxiosRequestConfig) => { calls += 1; return Promise.reject(timeoutError(config)); }) as AxiosAdapter;
    await expect(apiClient.get('/orders')).rejects.toBeTruthy();
    expect(calls).toBe(1);
  });
  it('a write is never retried automatically', async () => {
    let calls = 0;
    apiClient.defaults.adapter = (async (config: InternalAxiosRequestConfig) => { calls += 1; return Promise.reject(networkError(config)); }) as AxiosAdapter;
    await expect(apiClient.post('/bookings', {})).rejects.toBeTruthy();
    expect(calls).toBe(1);
  });
  it('a 4xx answer is never retried', async () => {
    let calls = 0;
    apiClient.defaults.adapter = (async (config: InternalAxiosRequestConfig) => { calls += 1; return Promise.reject(statusError(config, 404)); }) as AxiosAdapter;
    await expect(apiClient.get('/orders/x')).rejects.toBeTruthy();
    expect(calls).toBe(1);
  });
});

describe('GET cache across accounts', () => {
  it('another account never gets the previous account\'s cached read', async () => {
    let calls = 0;
    apiClient.defaults.adapter = (async (config: InternalAxiosRequestConfig) => ok(config, { n: ++calls })) as AxiosAdapter;
    expect((await apiClient.get('/me')).data).toEqual({ n: 1 });
    expect((await apiClient.get('/me')).data).toEqual({ n: 1 });
    useAuthStore.getState().logout();
    useAuthStore.getState().setAuth('access-b', userB);
    expect((await apiClient.get('/me')).data).toEqual({ n: 2 });
  });
  it('a read made before the profile is known is not served after sign-in', async () => {
    useAuthStore.getState().logout();
    let calls = 0;
    apiClient.defaults.adapter = (async (config: InternalAxiosRequestConfig) => ok(config, { n: ++calls })) as AxiosAdapter;
    await apiClient.get('/me');
    useAuthStore.getState().setAuth('access-a', userA);
    useAuthStore.getState().logout();
    expect((await apiClient.get('/me')).data).toEqual({ n: 2 });
  });
});

describe('hard deadline', () => {
  it('a request whose connection waits for the network fails as a timeout, once, and the native call is aborted', async () => {
    jest.useFakeTimers();
    try {
      let calls = 0;
      let innerSignal: AbortSignal | undefined;
      apiClient.defaults.adapter = ((config: InternalAxiosRequestConfig) => {
        calls += 1;
        innerSignal = config.signal as AbortSignal;
        return new Promise(() => undefined);
      }) as AxiosAdapter;
      const pending = apiClient.get('/jobs/mine');
      const settled = pending.then(() => 'resolved', (error: AxiosError) => error.code);
      await jest.advanceTimersByTimeAsync(5999);
      expect(innerSignal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await expect(settled).resolves.toBe('ECONNABORTED');
      expect(innerSignal?.aborted).toBe(true);
      expect(calls).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a normal answer is not touched by the deadline', async () => {
    apiClient.defaults.adapter = (async (config: InternalAxiosRequestConfig) => ok(config, { fine: true })) as AxiosAdapter;
    await expect(apiClient.post('/notifications/read-all')).resolves.toMatchObject({ data: { fine: true } });
  });
});
