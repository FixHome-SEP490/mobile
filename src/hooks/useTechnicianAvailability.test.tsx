import React from 'react';
import { Alert } from 'react-native';
import { act, create } from 'react-test-renderer';
import { technicianProfileApi } from '../api/technician-profile.api';
import { walletApi } from '../api/wallet.api';
import { useTechnicianAvailability } from './useTechnicianAvailability';

jest.mock('expo-haptics', () => ({ selectionAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useFocusEffect: (cb: () => void) => jest.requireActual('react').useEffect(cb, [cb]) }));
jest.mock('../api/technician-profile.api', () => ({
  technicianProfileApi: { getMyProfile: jest.fn(), updateMyProfile: jest.fn(), getMyAvailability: jest.fn() },
}));
jest.mock('../api/wallet.api', () => ({ walletApi: { getMyWallet: jest.fn() } }));

const profileApi = technicianProfileApi as jest.Mocked<typeof technicianProfileApi>;
const wallet = walletApi as jest.Mocked<typeof walletApi>;

const seen: { hook?: ReturnType<typeof useTechnicianAvailability> } = {};
function Probe() {
  const hook = useTechnicianAvailability();
  React.useEffect(() => { seen.hook = hook; });
  return null;
}
const current = () => seen.hook!;
async function mount() {
  await act(async () => { create(<Probe />); });
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  profileApi.getMyProfile.mockResolvedValue({ isAvailable: false, autoAcceptInvitations: false } as never);
  profileApi.getMyAvailability.mockResolvedValue({ state: 'paused', receiving: false, until: null, nextStartAt: null });
});

describe('useTechnicianAvailability', () => {
  it('exposes the schedule-aware status', async () => {
    await mount();
    expect(current().status?.title).toBe('Tạm nghỉ nhận đơn');
  });

  it('refuses to switch on below the deposit floor', async () => {
    wallet.getMyWallet.mockResolvedValue({ eligibleForJobs: false, minimumBalance: 200000 } as never);
    await mount();
    await act(async () => { await current().toggle(); });
    expect(profileApi.updateMyProfile).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('Ví chưa đủ mức tối thiểu', expect.stringContaining('200.000'));
  });

  it('SM-07: after stopping cooperation says so instead of asking for a top-up', async () => {
    wallet.getMyWallet.mockResolvedValue({ eligibleForJobs: false, minimumBalance: 200000, availableBalance: 100000, withdrawableBalance: 0, cooperationState: 'EXITED', minimumReleased: false } as never);
    await mount();
    await act(async () => { await current().toggle(); });
    expect(profileApi.updateMyProfile).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('Bạn đã dừng hợp tác', expect.not.stringContaining('nạp'));
  });

  it('switches on when the wallet is eligible', async () => {
    wallet.getMyWallet.mockResolvedValue({ eligibleForJobs: true, minimumBalance: 200000 } as never);
    profileApi.updateMyProfile.mockResolvedValue({ isAvailable: true } as never);
    await mount();
    await act(async () => { await current().toggle(); });
    expect(profileApi.updateMyProfile).toHaveBeenCalledWith({ isAvailable: true });
  });

  it('a lost answer whose change did reach the server shows the new state without an error', async () => {
    wallet.getMyWallet.mockResolvedValue({ eligibleForJobs: true, minimumBalance: 200000 } as never);
    profileApi.updateMyProfile.mockRejectedValue(new Error('timeout of 15000ms exceeded'));
    await mount();
    profileApi.getMyProfile.mockResolvedValue({ isAvailable: true, autoAcceptInvitations: false } as never);
    await act(async () => { await current().toggle(); });
    expect(current().isAvailable).toBe(true);
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('offline: keeps the old state and points at the connection', async () => {
    wallet.getMyWallet.mockResolvedValue({ eligibleForJobs: true, minimumBalance: 200000 } as never);
    profileApi.updateMyProfile.mockRejectedValue(new Error('Network Error'));
    await mount();
    profileApi.getMyProfile.mockRejectedValue(new Error('Network Error'));
    await act(async () => { await current().toggle(); });
    expect(current().isAvailable).toBe(false);
    expect(Alert.alert).toHaveBeenCalledWith('Chưa cập nhật được trạng thái nhận việc', 'Kiểm tra kết nối mạng rồi thử lại.');
  });

  it('offline: a read-back that never answers still frees the switch after a few seconds', async () => {
    wallet.getMyWallet.mockResolvedValue({ eligibleForJobs: true, minimumBalance: 200000 } as never);
    profileApi.updateMyProfile.mockRejectedValue(new Error('Network Error'));
    await mount();
    jest.useFakeTimers();
    try {
      profileApi.getMyProfile.mockReturnValue(new Promise(() => undefined) as never);
      let done = false;
      await act(async () => { void current().toggle().then(() => { done = true; }); });
      expect(current().toggling).toBe(true);
      await act(async () => { jest.advanceTimersByTime(5000); });
      await act(async () => { await Promise.resolve(); });
      expect(done).toBe(true);
      expect(current().toggling).toBe(false);
      expect(current().isAvailable).toBe(false);
      expect(Alert.alert).toHaveBeenCalledWith('Chưa cập nhật được trạng thái nhận việc', 'Kiểm tra kết nối mạng rồi thử lại.');
    } finally {
      jest.useRealTimers();
    }
  });

  it('auto-accept: a lost answer whose change reached the server counts as saved', async () => {
    profileApi.updateMyProfile.mockRejectedValue(new Error('timeout'));
    await mount();
    profileApi.getMyProfile.mockResolvedValue({ isAvailable: false, autoAcceptInvitations: true } as never);
    let saved = false;
    await act(async () => { saved = await current().toggleAutoAccept(); });
    expect(saved).toBe(true);
    expect(current().autoAccept).toBe(true);
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
