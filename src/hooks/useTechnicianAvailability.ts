import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useFocusEffect } from '@react-navigation/native';
import { technicianProfileApi } from '../api/technician-profile.api';
import { walletApi } from '../api/wallet.api';
import { availabilityText } from '../utils/availability';
import { walletJobState } from '../screens/technician/technician-wallet-presentation';
import { formatVnd } from '../utils/format';
import { extractApiErrorMessage } from '../utils/input-validation';

/** No HTTP answer at all (offline, timeout): the change may or may not have reached the server. */
const noAnswer = (err: unknown) => !(err as { response?: unknown } | null)?.response;
const OFFLINE_TEXT = 'Kiểm tra kết nối mạng rồi thử lại.';
const READ_BACK_LIMIT_MS = 5000;

/** Reads the profile back, but never longer than a few seconds: offline, a new connection can wait for the network
 * far past the request timeout, and the switch must not stay on "Đang cập nhật…" meanwhile. Null when unknown. */
function readBackProfile() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), READ_BACK_LIMIT_MS); });
  return Promise.race([technicianProfileApi.getMyProfile().catch(() => null), limit]).finally(() => clearTimeout(timer));
}

/** Technician "nhận đơn mới" switch. Refreshes on focus; the in-flight flag blocks double taps. */
export function useTechnicianAvailability() {
  const [isAvailable, setIsAvailable] = useState<boolean | null>(null);
  const [toggling, setToggling] = useState(false);
  const [autoAccept, setAutoAccept] = useState<boolean | null>(null);
  const [togglingAuto, setTogglingAuto] = useState(false);
  const [status, setStatus] = useState<{ title: string; detail: string; receiving: boolean } | null>(null);

  /** What the switch means right now (schedule, time off); the manual flag alone when the read fails. */
  const refreshStatus = useCallback(() => {
    // A failed read (offline) keeps the last known line instead of falling back to the bare switch text.
    return technicianProfileApi.getMyAvailability().then((a) => setStatus(availabilityText(a))).catch(() => undefined);
  }, []);

  useFocusEffect(
    useCallback(() => {
      let mounted = true;
      technicianProfileApi
        .getMyProfile()
        .then((profile) => {
          if (!mounted) return;
          setIsAvailable(profile.isAvailable);
          setAutoAccept(profile.autoAcceptInvitations);
        })
        .catch(() => {});
      refreshStatus();
      return () => { mounted = false; };
    }, [refreshStatus]),
  );

  const toggle = useCallback(async () => {
    if (isAvailable === null || toggling) return;
    Haptics.selectionAsync();
    setToggling(true);
    try {
      // Below the wallet minimum the switch cannot go on (as on web). A failed wallet read leaves it to the server.
      if (!isAvailable) {
        const wallet = await walletApi.getMyWallet().catch(() => null);
        const jobState = wallet ? walletJobState(wallet) : null;
        if (jobState === 'exited') {
          Alert.alert('Bạn đã dừng hợp tác', 'Bạn không nhận đơn mới. Muốn nhận lại, hãy gửi yêu cầu quay lại ở mục Hợp tác với FixHome trong Tài khoản.');
          return;
        }
        if (wallet && jobState === 'below') {
          Alert.alert('Ví chưa đủ mức tối thiểu', `Cần tối thiểu ${formatVnd(wallet.minimumBalance)} để nhận việc. Vui lòng nạp tiền vào ví.`);
          return;
        }
      }
      const updated = await technicianProfileApi.updateMyProfile({ isAvailable: !isAvailable });
      setIsAvailable(updated.isAvailable);
      refreshStatus();
    } catch (err: unknown) {
      if (noAnswer(err)) {
        // The answer was lost, not necessarily the change: read back what the server holds before saying it failed.
        const profile = await readBackProfile();
        if (profile) {
          setIsAvailable(profile.isAvailable);
          refreshStatus();
          if (profile.isAvailable === !isAvailable) return;
        }
        Alert.alert('Chưa cập nhật được trạng thái nhận việc', OFFLINE_TEXT);
        return;
      }
      Alert.alert('Chưa cập nhật được', extractApiErrorMessage(err, 'Không thể cập nhật trạng thái nhận việc.'));
    } finally {
      setToggling(false);
    }
  }, [isAvailable, toggling, refreshStatus]);

  /** Resolves true when the switch was saved, so the caller can reload invitations the backend just took. */
  const toggleAutoAccept = useCallback(async (): Promise<boolean> => {
    if (autoAccept === null || togglingAuto) return false;
    Haptics.selectionAsync();
    setTogglingAuto(true);
    try {
      const updated = await technicianProfileApi.updateMyProfile({ autoAcceptInvitations: !autoAccept });
      setAutoAccept(updated.autoAcceptInvitations);
      return true;
    } catch (err: unknown) {
      if (noAnswer(err)) {
        const profile = await readBackProfile();
        if (profile) {
          setAutoAccept(profile.autoAcceptInvitations);
          if (profile.autoAcceptInvitations === !autoAccept) return true;
        }
        Alert.alert('Chưa đổi được chế độ tự nhận việc', OFFLINE_TEXT);
        return false;
      }
      Alert.alert('Chưa đổi được', extractApiErrorMessage(err, 'Chưa đổi được chế độ tự nhận việc. Vui lòng thử lại.'));
      return false;
    } finally {
      setTogglingAuto(false);
    }
  }, [autoAccept, togglingAuto]);

  /** Pull-to-refresh: reads the switch and its schedule line again (after a network drop they were stale). */
  const refresh = useCallback(async () => {
    await Promise.all([
      technicianProfileApi.getMyProfile().then((profile) => { setIsAvailable(profile.isAvailable); setAutoAccept(profile.autoAcceptInvitations); }).catch(() => undefined),
      refreshStatus(),
    ]);
  }, [refreshStatus]);

  return { isAvailable, status, toggling, toggle, autoAccept, togglingAuto, toggleAutoAccept, refresh };
}
