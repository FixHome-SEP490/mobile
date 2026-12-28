// src/utils/permission-settings.ts
//
// When the person has refused a camera, photo library or microphone permission for good, asking
// again does nothing: the phone no longer shows the system prompt. The only way back is the
// app's page in Cài đặt, so the alert offers that button instead of a dead end.
import { Alert, Linking } from 'react-native';

/** True when the system will not show its prompt again (the person chose "Don't ask again"). */
export function isPermanentlyDenied(permission: { granted?: boolean; canAskAgain?: boolean } | null | undefined): boolean {
  return !!permission && permission.granted !== true && permission.canAskAgain === false;
}

/** The refusal message, with "Mở Cài đặt" when only the settings page can turn it back on. */
export function showPermissionProblem(title: string, message: string, needsSettings: boolean): void {
  if (!needsSettings) {
    Alert.alert(title, message);
    return;
  }
  Alert.alert(title, `${message} Bạn có thể bật lại quyền trong Cài đặt của máy.`, [
    { text: 'Để sau', style: 'cancel' },
    { text: 'Mở Cài đặt', onPress: () => { void Linking.openSettings().catch(() => undefined); } },
  ]);
}
