import React, { useSyncExternalStore } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Smartphone } from 'lucide-react-native';
import ToneNote from '../ToneNote';
import { useAppTheme } from '../../constants/theme';
import { useAuthStore } from '../../store/auth.store';
import { openPhoneVerification } from '../../utils/phone-verification';

/** Shown while the phone number is not verified: booking / accepting work needs it (same wording as web). */
export default function PhoneVerifyNotice({ purpose, inset }: { purpose: 'book' | 'accept'; inset?: boolean }) {
  const { colors } = useAppTheme();
  const show = useSyncExternalStore(useAuthStore.subscribe, () => useAuthStore.getState().user?.isPhoneVerified === false);
  if (!show) return null;
  return (
    <View testID="phone-verify-notice" style={[styles.wrap, inset && styles.inset]}>
      <ToneNote tone="warning" icon={Smartphone} alert>
        {`Cần xác thực số điện thoại bằng mã SMS trước khi ${purpose === 'book' ? 'đặt lịch' : 'nhận việc'}.`}
      </ToneNote>
      <TouchableOpacity
        testID="phone-verify-action"
        accessibilityRole="button"
        accessibilityLabel="Xác thực ngay"
        style={[styles.primary, { backgroundColor: colors.primaryStrong }]}
        onPress={() => void openPhoneVerification()}
      >
        <Text style={styles.primaryText}>Xác thực ngay</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  inset: { marginHorizontal: 16, marginTop: 12 },
  primary: { minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  primaryText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
});
