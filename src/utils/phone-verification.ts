import { Alert } from 'react-native';
import { useAuthStore } from '../store/auth.store';

// The backend refuses booking / accepting work until the phone is verified (PHONE_NOT_VERIFIED, 403).
export const PHONE_NOT_VERIFIED_EVENT = 'fixhome:phone-not-verified';

export function isPhoneNotVerified(error: unknown): boolean {
  const r = (error as { response?: { status?: number; data?: { code?: string; error?: { code?: string } } } } | null)?.response;
  return r?.status === 403 && (r.data?.error?.code ?? r.data?.code) === 'PHONE_NOT_VERIFIED';
}

/** Open the screen holding the phone verification card for the signed-in role. */
export async function openPhoneVerification(): Promise<void> {
  const { rootNavigationRef } = await import('../navigation/root-navigation'); // lazy: keeps this module free of the navigation container
  if (!rootNavigationRef.isReady()) return;
  if (useAuthStore.getState().user?.role === 'technician') rootNavigationRef.navigate('TechnicianMain', { screen: 'Profile' });
  else rootNavigationRef.navigate('CustomerSecurity');
}

export function promptPhoneVerification(): void {
  Alert.alert('Cần xác thực số điện thoại', 'Hãy xác thực số điện thoại bằng mã SMS để tiếp tục.', [
    { text: 'Để sau', style: 'cancel' },
    { text: 'Xác thực ngay', onPress: () => void openPhoneVerification() },
  ]);
}
