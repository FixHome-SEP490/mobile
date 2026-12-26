import { restoreSession } from './session-bootstrap';
import { authApi } from '../api/auth.api';
import { storageService } from './storage.service';
import { useAuthStore } from '../store/auth.store';
import { UserRole, type UserInfo } from '../types';

jest.mock('../api/auth.api', () => ({ authApi: { getProfile: jest.fn(), logout: jest.fn(async () => undefined) } }));
const mockLanding = jest.fn();
jest.mock('../screens/technician/technician-onboarding', () => ({ technicianLandingRoute: () => mockLanding() }));
jest.mock('./storage.service', () => ({ storageService: { getToken: jest.fn() } }));

const getProfile = authApi.getProfile as jest.Mock;
const getToken = storageService.getToken as jest.Mock;
const user: UserInfo = { id: 'u1', email: 'u1@fixhome.test', fullName: 'Khách Một', role: UserRole.CUSTOMER };
const offline = () => Object.assign(new Error('Network Error'), { isAxiosError: true, request: {} });

describe('restoreSession (bug 394)', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    useAuthStore.setState({ token: null, user: null, isAuthenticated: false, isLoading: true, sessionGeneration: 0 });
  });

  it('does not log out when the app is opened offline; it retries and restores the session', async () => {
    getToken.mockResolvedValue('access');
    getProfile.mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline()).mockResolvedValueOnce(user);
    const sleep = jest.fn(async () => undefined);
    const onWaiting = jest.fn();

    await restoreSession({ isActive: () => true, sleep, onWaitingForNetwork: onWaiting });

    expect(useAuthStore.getState().sessionGeneration).toBe(1);
    expect(getProfile).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(onWaiting).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, user, token: 'access' });
  });

  it.each([503, 429])('keeps retrying on a %s answer', async (status) => {
    getToken.mockResolvedValue('access');
    getProfile.mockRejectedValueOnce({ response: { status } }).mockResolvedValueOnce(user);

    await restoreSession({ isActive: () => true, sleep: async () => undefined });

    expect(useAuthStore.getState().isAuthenticated).toBe(true);
  });

  it('ends the session on an authentication refusal', async () => {
    getToken.mockResolvedValue('access');
    getProfile.mockRejectedValue({ response: { status: 401 } });
    useAuthStore.setState({ isAuthenticated: true, user, token: 'access' });

    await restoreSession({ isActive: () => true, sleep: async () => undefined });

    expect(getProfile).toHaveBeenCalledTimes(1);
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it('stops retrying once the app is gone', async () => {
    getToken.mockResolvedValue('access');
    getProfile.mockRejectedValue(offline());
    let active = true;
    const sleep = jest.fn(async () => { active = false; });

    await restoreSession({ isActive: () => active, sleep });

    expect(getProfile).toHaveBeenCalledTimes(1);
  });

  it('does nothing without a saved token', async () => {
    getToken.mockResolvedValue(null);
    await restoreSession({ isActive: () => true });
    expect(getProfile).not.toHaveBeenCalled();
  });

  describe('accounts the app does not serve (27/12)', () => {
    it.each([UserRole.SERVICE_MANAGER, UserRole.ADMIN])('signs a saved %s session out and says why', async (role) => {
      getToken.mockResolvedValue('access');
      getProfile.mockResolvedValue({ ...user, role });
      const onRefused = jest.fn();
      await restoreSession({ isActive: () => true, onRefused });
      expect(authApi.logout).toHaveBeenCalled();
      expect(useAuthStore.getState().isAuthenticated).toBe(false);
      expect(onRefused).toHaveBeenCalledWith('Tài khoản quản trị chỉ dùng trên web FixHome.');
    });
  });

  describe('approved technician opens on the workspace (27/12)', () => {
    const tech = { ...user, id: 't1', role: UserRole.TECHNICIAN };
    it('sets the approval with the session, so onboarding never mounts first', async () => {
      getToken.mockResolvedValue('access');
      getProfile.mockResolvedValue(tech);
      mockLanding.mockResolvedValue('TechnicianMain');
      await restoreSession({ isActive: () => true });
      expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, technicianWorkspaceApproved: true });
    });
    it('a technician not approved (or whose status could not be read) lands on onboarding', async () => {
      getToken.mockResolvedValue('access');
      getProfile.mockResolvedValue(tech);
      mockLanding.mockResolvedValue('TechnicianOnboarding');
      await restoreSession({ isActive: () => true });
      expect(useAuthStore.getState()).toMatchObject({ isAuthenticated: true, technicianWorkspaceApproved: false });
    });
    it('a customer never asks for the technician status', async () => {
      getToken.mockResolvedValue('access');
      getProfile.mockResolvedValue(user);
      await restoreSession({ isActive: () => true });
      expect(mockLanding).not.toHaveBeenCalled();
    });
  });
});
