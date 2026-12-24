import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MapPinOff } from 'lucide-react-native';
import ToneNote from './ToneNote';
import { useAppTheme } from '../constants/theme';

/**
 * FINAL F05: the server refused a new repair order because the address lies in a paused service area.
 * The server's wording is shown as is (same as web); what the customer entered is kept.
 */
export default function ServiceAreaPausedBanner({
  message,
  onChooseAddress,
  onDismiss,
}: {
  message: string;
  onChooseAddress: () => void;
  onDismiss: () => void;
}) {
  const { colors } = useAppTheme();
  return (
    <View testID="service-area-paused-banner" style={styles.wrap}>
      <ToneNote tone="warning" icon={MapPinOff} alert>
        {`${message} Thông tin bạn đã nhập vẫn được giữ.`}
      </ToneNote>
      <View style={styles.row}>
        <TouchableOpacity
          testID="service-area-paused-choose"
          accessibilityRole="button"
          accessibilityLabel="Chọn địa chỉ khác"
          style={[styles.primary, { backgroundColor: colors.primaryStrong }]}
          onPress={onChooseAddress}
        >
          <Text style={styles.primaryText}>Chọn địa chỉ khác</Text>
        </TouchableOpacity>
        <TouchableOpacity
          testID="service-area-paused-dismiss"
          accessibilityRole="button"
          accessibilityLabel="Đóng thông báo"
          style={[styles.secondary, { borderColor: colors.border }]}
          onPress={onDismiss}
        >
          <Text style={[styles.secondaryText, { color: colors.text }]}>Đóng</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  row: { flexDirection: 'row', gap: 8 },
  primary: { flex: 1, minHeight: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  primaryText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  secondary: { minHeight: 48, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  secondaryText: { fontSize: 14, fontWeight: '600' },
});
