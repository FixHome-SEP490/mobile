import { Alert, Linking } from 'react-native';
import { isPermanentlyDenied, showPermissionProblem } from './permission-settings';

describe('permission refused for good (bug 402)', () => {
  afterEach(() => jest.restoreAllMocks());

  it('is permanent only when the system will not ask again', () => {
    expect(isPermanentlyDenied({ granted: false, canAskAgain: false })).toBe(true);
    expect(isPermanentlyDenied({ granted: false, canAskAgain: true })).toBe(false);
    expect(isPermanentlyDenied({ granted: true, canAskAgain: false })).toBe(false);
    expect(isPermanentlyDenied(null)).toBe(false);
  });

  it('offers Mở Cài đặt only when the settings page is the way back', () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const open = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    showPermissionProblem('Ảnh', 'Hãy cho phép dùng camera.', false);
    expect(alert).toHaveBeenLastCalledWith('Ảnh', 'Hãy cho phép dùng camera.');
    showPermissionProblem('Ảnh', 'Hãy cho phép dùng camera.', true);
    const buttons = alert.mock.calls[1][2] as { text: string; onPress?: () => void }[];
    expect(buttons.map((b) => b.text)).toEqual(['Để sau', 'Mở Cài đặt']);
    buttons[1].onPress!();
    expect(open).toHaveBeenCalledTimes(1);
  });
});
