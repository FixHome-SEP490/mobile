// #385: an approved technician on a cold start must not see the registration screen (title + logout) flash before home.
import React from 'react';
import { Text, TouchableOpacity } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useAuthStore } from '../../store';
import { technicianOnboardingApi } from '../../api/technician-onboarding.api';
import TechnicianOnboardingScreen from './TechnicianOnboardingScreen';

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ addListener: () => () => undefined, reset: jest.fn(), navigate: jest.fn(), goBack: jest.fn() }),
  useFocusEffect: () => undefined,
}));
jest.mock('react-native-safe-area-context', () => {
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { SafeAreaView: View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) };
});
jest.mock('lucide-react-native', () => {
  const ReactModule = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  const Icon = () => ReactModule.createElement(View);
  return new Proxy({}, { get: () => Icon });
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-haptics', () => ({ impactAsync: jest.fn(), ImpactFeedbackStyle: { Medium: 'medium' } }));
jest.mock('../../hooks/useLiveRefresh', () => ({ useLiveRefresh: () => undefined }));
jest.mock('../../api/technician-onboarding.api', () => ({ technicianOnboardingApi: { getStatus: jest.fn() } }));
jest.mock('../../api/services.api', () => ({ servicesApi: { getServices: async () => ({ data: [] }), getCategories: async () => [] } }));
jest.mock('../../api/geo.api', () => ({ geoApi: { getProvinces: async () => [] } }));
jest.mock('../../api/technician-profile.api', () => ({ technicianProfileApi: { getMyProfile: async () => null, getMyServices: async () => [], getMySkillEvidence: async () => [] } }));

const getStatus = jest.mocked(technicianOnboardingApi.getStatus);
let screen: ReactTestRenderer;
const text = () => screen.root.findAllByType(Text).map((node) => node.props.children).flat().join(' ');
const logout = () => screen.root.findAllByType(TouchableOpacity).filter((node) => node.props.accessibilityLabel === 'Đăng xuất');

beforeEach(() => {
  useAuthStore.setState({
    isAuthenticated: true, isLoading: false, token: 't', sessionGeneration: 1, technicianWorkspaceApproved: false,
    user: { id: 'tech-1', role: 'technician', fullName: 'Thợ A' } as never,
  });
});

it('shows only a loading state while the profile is unknown, then hands an approved account to its workspace', async () => {
  let resolve!: (value: unknown) => void;
  getStatus.mockReturnValue(new Promise((yes) => { resolve = yes; }) as never);
  await act(async () => { screen = create(<TechnicianOnboardingScreen />); });
  expect(screen.root.findAllByProps({ testID: 'technician-onboarding-boot' }).length).toBeGreaterThan(0);
  expect(text()).not.toContain('Đăng ký kỹ thuật viên');
  expect(logout()).toHaveLength(0);

  await act(async () => { resolve({ onboardingStatus: 'approved', currentStep: 5 }); });
  expect(useAuthStore.getState().technicianWorkspaceApproved).toBe(true);
  screen.unmount();
});

it('a technician still registering sees the form with its logout button once the profile is read', async () => {
  getStatus.mockResolvedValue({ onboardingStatus: 'draft', currentStep: 1, citizenIdNumber: '012345678901' } as never);
  await act(async () => { screen = create(<TechnicianOnboardingScreen />); });
  expect(text()).toContain('Đăng ký kỹ thuật viên');
  expect(logout()).toHaveLength(1);
  screen.unmount();
});

it('night 27/12: "Thử lại" after a failed first load runs the whole first load, filling the saved form back', async () => {
  getStatus.mockClear();
  getStatus.mockRejectedValueOnce(new Error('Network Error'));
  await act(async () => { screen = create(<TechnicianOnboardingScreen />); });
  expect(text()).toContain('Không thể tải hồ sơ');
  getStatus.mockResolvedValue({ onboardingStatus: 'draft', currentStep: 1, citizenIdNumber: '012345678901', fullName: 'Nguyễn Văn A' } as never);
  const retry = screen.root.findAllByProps({ testID: 'onboarding-retry-load' })[0];
  await act(async () => { retry.props.onPress(); });
  expect(getStatus).toHaveBeenCalledTimes(2);
  expect(text()).not.toContain('Không thể tải hồ sơ');
  expect(screen.root.findAll((n) => n.props.value === 'Nguyễn Văn A').length).toBeGreaterThan(0);
  screen.unmount();
});

it('night 27/12: a retry that fails again keeps the error and the retry button', async () => {
  getStatus.mockRejectedValue(new Error('Network Error'));
  await act(async () => { screen = create(<TechnicianOnboardingScreen />); });
  await act(async () => { screen.root.findAllByProps({ testID: 'onboarding-retry-load' })[0].props.onPress(); });
  expect(text()).toContain('Không thể tải hồ sơ');
  expect(screen.root.findAllByProps({ testID: 'onboarding-retry-load' }).length).toBeGreaterThan(0);
  screen.unmount();
});

it('28/12: a submitted profile waiting for review shows one "Kiểm tra lại trạng thái" button, not two', async () => {
  getStatus.mockResolvedValue({ onboardingStatus: 'submitted', currentStep: 5, reviewStage: 'identity_review', kycStatus: 'pending' } as never);
  await act(async () => { screen = create(<TechnicianOnboardingScreen />); });
  expect(text()).toContain('Đang chờ xét duyệt');
  const checks = screen.root.findAllByType(Text).filter((node) => node.props.children === 'Kiểm tra lại trạng thái');
  expect(checks).toHaveLength(1);
  screen.unmount();
});

it('UAT 28/12: rejected, new ID documents sent but profile not re-sent: says what is left instead of "no reason given"', async () => {
  getStatus.mockResolvedValue({ onboardingStatus: 'rejected', currentStep: 5, kycSubmitted: true, verificationStatus: 'pending', rejectionReason: null } as never);
  await act(async () => { screen = create(<TechnicianOnboardingScreen />); });
  expect(text()).toContain('Hồ sơ chưa gửi lại');
  expect(text()).toContain('Gửi hồ sơ xét duyệt');
  expect(text()).not.toContain('chưa cung cấp lý do');
  expect(text()).toContain('Tiếp tục gửi hồ sơ');
  screen.unmount();
});

it('a plain rejection still shows the reviewer reason and "Chỉnh sửa hồ sơ"', async () => {
  getStatus.mockResolvedValue({ onboardingStatus: 'rejected', currentStep: 5, kycSubmitted: true, verificationStatus: 'rejected', rejectionReason: 'Ảnh mờ' } as never);
  await act(async () => { screen = create(<TechnicianOnboardingScreen />); });
  expect(text()).toContain('Hồ sơ chưa đạt yêu cầu');
  expect(text()).toContain('Ảnh mờ');
  expect(text()).toContain('Chỉnh sửa hồ sơ');
  screen.unmount();
});
