// src/navigation/AppNavigator.tsx
import CustomerWarrantyClaimDetailScreen, { CustomerWarrantyDetailScreen } from '../screens/customer/CustomerWarrantyClaimDetailScreen';
import React, { useEffect, useRef } from 'react';
import { Alert, AppState, DeviceEventEmitter, Linking } from 'react-native';
import { PHONE_NOT_VERIFIED_EVENT, promptPhoneVerification } from '../utils/phone-verification';
import { NavigationContainer, useRoute } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../types';
import { useAuthStore } from '../store';
import AuthNavigator from './AuthNavigator';
import CustomerNavigator from './CustomerNavigator';
import TechnicianNavigator from './TechnicianNavigator';
import { UserRole } from '../types';
import CustomerServicesScreen from '../screens/customer/CustomerServicesScreen';
import CustomerServiceDetailScreen from '../screens/customer/CustomerServiceDetailScreen';
import CustomerAIDiagnosisScreen from '../screens/customer/CustomerAIDiagnosisScreen';
import CustomerBookingCreateScreen from '../screens/customer/CustomerBookingCreateScreen';
import CustomerAIChatScreen from '../screens/customer/CustomerAIChatScreen';
import CustomerMatchingScreen from '../screens/customer/CustomerMatchingScreen';
import CustomerBookingDetailScreen from '../screens/customer/CustomerBookingDetailScreen';
import CustomerFailedRepairRebookScreen from '../screens/customer/CustomerFailedRepairRebookScreen';
import CustomerVisitScreen from '../screens/customer/CustomerVisitScreen';
import CustomerVisitCreateScreen from '../screens/customer/CustomerVisitCreateScreen';
import CustomerRepairHistoryScreen from '../screens/customer/CustomerRepairHistoryScreen';
import CustomerWarrantiesScreen from '../screens/customer/CustomerWarrantiesScreen';
import CustomerSecurityScreen from '../screens/customer/CustomerSecurityScreen';
import CustomerVouchersScreen from '../screens/customer/CustomerVouchersScreen';
import CustomerWalletScreen from '../features/order-flow/customer/CustomerWalletScreen';
import CustomerKycScreen from '../features/customer-kyc/CustomerKycScreen';
import CustomerWithdrawScreen from '../features/customer-withdrawal/CustomerWithdrawScreen';
import PublicOrderTrackingScreen from '../screens/guest/PublicOrderTrackingScreen';
import TechnicianKycScreen from '../screens/technician/TechnicianKycScreen';
import TechnicianOnboardingScreen from '../screens/technician/TechnicianOnboardingScreen';
import TechnicianOfficeVisitScreen from '../screens/technician/TechnicianOfficeVisitScreen';
import TechnicianCooperationScreen from '../screens/technician/TechnicianCooperationScreen';
import TechnicianWalletScreen from '../screens/technician/TechnicianWalletScreen';
import TechnicianReviewsScreen from '../screens/technician/TechnicianReviewsScreen';
import TechnicianScheduleScreen from '../screens/technician/TechnicianScheduleScreen';
import TechnicianServiceAreasScreen from '../screens/technician/TechnicianServiceAreasScreen';
import TechnicianSkillsScreen from '../screens/technician/TechnicianSkillsScreen';
import TechnicianEvidenceScreen from '../screens/technician/TechnicianEvidenceScreen';
import TechnicianEarningsScreen from '../screens/technician/TechnicianEarningsScreen';
import TechnicianNotificationsScreen from '../screens/technician/TechnicianNotificationsScreen';
import ChatListScreen from '../screens/chat/ChatListScreen';
import ChatThreadScreen from '../screens/chat/ChatThreadScreen';
import SupportCaseStandaloneScreen from '../features/order-flow/aftercare/SupportCaseStandaloneScreen';
import SupportChatScreen from '../features/order-flow/aftercare/SupportChatScreen';
import SupportGeneralCreateScreen from '../features/support/SupportGeneralCreateScreen';
import AssistedBookingConfirmScreen from '../features/support/AssistedBookingConfirmScreen';
import TechnicianHistoricalAppealScreen from '../features/support/TechnicianHistoricalAppealScreen';
import CallOverlay from '../components/call/CallOverlay';

import CustomerRoleChoiceScreen from '../screens/onboarding/CustomerRoleChoiceScreen';
import CustomerOnboardingScreen from '../screens/onboarding/CustomerOnboardingScreen';
import CustomerGuestHomeScreen from '../screens/guest/CustomerGuestHomeScreen';
import { appEntryRoute, appNavigatorKey } from './app-entry';
import { authApi } from '../api/auth.api';
import { isMobileRole, NON_MOBILE_ACCOUNT_MESSAGE } from '../utils/mobile-role';
import { flushAuthHandoff, rootNavigationRef } from './root-navigation';
import { dropStaleSupportReturn } from './support-return';
import { flushPendingOpen } from '../services/push.service';
import { handleWalletUrl, settleWalletQueue, type WalletReturnNav } from './customer-wallet-return';
import { openedByNotification, parseCallUrl } from '../services/call-intent';
import { handleCallIntent } from '../store/call.store';
import OrderFlowEntry from '../features/order-flow/navigation/OrderFlowEntry';
import { CustomerOrderDetailEntry, TechnicianOrderDetailEntry } from '../features/order-flow/navigation/OrderDetailEntry';
import M7AftercareDevPreviewScreen from '../features/order-flow/aftercare/M7AftercareDevPreviewScreen';
import BookingAftercareScreen from '../features/order-flow/customer/BookingAftercareScreen';
import { TechnicianWarrantyInboxScreen, TechnicianWarrantyDetailScreen, TechnicianWarrantyStepScreen, TechnicianWarrantyTaskScreen } from '../features/order-flow/technician/TechnicianWarrantyScreens';
import WarrantyPartRecordsScreen from '../features/order-flow/shared/WarrantyPartRecordsScreen';
import WarrantyProofScreen from '../features/order-flow/shared/WarrantyProofScreen';
import TechnicianOrderWarrantyScreen from '../features/order-flow/technician/TechnicianOrderWarrantyScreen';

// A tapped push that launched the app opens its screen once the navigator is up.
const onNavigationReady = () => {
  const { isAuthenticated, user } = useAuthStore.getState();
  const state = rootNavigationRef.isReady() ? rootNavigationRef.getRootState() : undefined;
  dropStaleSupportReturn({ authenticated: isAuthenticated, role: user?.role ?? null }, state?.routes[state.index]?.name);
  flushAuthHandoff();
  flushPendingOpen();
};

function TechnicianWarrantyDevPreviewScreen() {
  const route = useRoute<any>();
  return route.params?.claimId ? <TechnicianWarrantyTaskScreen /> : <TechnicianWarrantyInboxScreen />;
}

const Stack = createNativeStackNavigator<RootStackParamList>();

// One thread per conversation: a push for chat B while chat A is open opens B instead of re-labelling A (27/12).
const chatThreadId = ({ params }: { params?: { conversationId?: string } }) => params?.conversationId;

function readWalletNav(): WalletReturnNav {
  return {
    ready: rootNavigationRef.isReady(),
    hasWalletRoute: !!rootNavigationRef.getRootState()?.routeNames.includes('CustomerWallet'),
    navigate: name => { if (rootNavigationRef.isReady()) rootNavigationRef.navigate(name); },
  };
}

/**
 * Root-connected Customer wallet return. Cold getInitialURL and warm url
 * events land here even when the wallet screen is not mounted; only the
 * exact wallet path is accepted and only the safe Customer destination is
 * ever produced. Query flags are ignored; the screen spends the held URL
 * through the frozen GET-only hook. Google/Technician handling untouched.
 */
/**
 * "Nghe" / "Từ chối" / a tap on the phone's ringing call notification (PO 29/11/2026) opens the app
 * on fixhome://call?...; the call store applies it once that call rings in the app.
 */
function CallNotificationGate() {
  useEffect(() => {
    let live = true;
    let activeSince: number | null = AppState.currentState === 'active' ? Date.now() : null;
    const appState = AppState.addEventListener('change', next => {
      if (next !== 'active') activeSince = null;
      else if (activeSince === null) activeSince = Date.now();
    });
    const onUrl = (url: string | null | undefined, cold: boolean) => {
      const intent = live ? parseCallUrl(url) : null;
      if (intent) handleCallIntent({ ...intent, leaveAfter: openedByNotification(cold, AppState.currentState, activeSince) });
    };
    void Linking.getInitialURL().then(url => onUrl(url, true));
    const subscription = Linking.addEventListener('url', event => onUrl(event.url, false));
    return () => { live = false; subscription.remove(); appState.remove(); };
  }, []);
  return null;
}

function CustomerWalletReturnGate() {
  const { isAuthenticated, user } = useAuthStore();
  const role = user?.role ?? null;
  useEffect(() => {
    let live = true;
    const session = () => {
      const state = useAuthStore.getState();
      return { authenticated: state.isAuthenticated, role: state.user?.role ?? null };
    };
    void Linking.getInitialURL().then(url => { if (live) handleWalletUrl(url, session(), readWalletNav()); });
    const subscription = Linking.addEventListener('url', event => { if (live) handleWalletUrl(event.url, session(), readWalletNav()); });
    return () => { live = false; subscription.remove(); };
  }, []);
  useEffect(() => {
    settleWalletQueue({ authenticated: isAuthenticated, role }, readWalletNav());
  }, [isAuthenticated, role]);
  return null;
}

export default function AppNavigator({ firstRunSeen = false }: { firstRunSeen?: boolean }) {
  const { isAuthenticated, user, sessionGeneration, technicianWorkspaceApproved } = useAuthStore();

  // The backend refused an action because the phone is not verified: offer the way to verify it.
  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener(PHONE_NOT_VERIFIED_EVENT, promptPhoneVerification);
    return () => subscription.remove();
  }, []);

  // Last line of defence: a Service Manager/Admin session that got here by any path is signed out with a
  // reason instead of sitting on a guest screen with no tabs and no sign-out (27/12).
  const refusingRef = useRef(false);
  useEffect(() => {
    if (!isAuthenticated || !user || isMobileRole(user.role) || refusingRef.current) return;
    refusingRef.current = true;
    const refusedId = user.id;
    void authApi.logout().finally(() => {
      refusingRef.current = false;
      const state = useAuthStore.getState();
      if (state.isAuthenticated && state.user?.id === refusedId) state.logout();
      Alert.alert('Không đăng nhập được', NON_MOBILE_ACCOUNT_MESSAGE);
    });
  }, [isAuthenticated, user]);

  // A push tapped on a cold start waits for the signed-in screens; open it once they are mounted.
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    const timer = setTimeout(flushPendingOpen, 0);
    return () => clearTimeout(timer);
  }, [isAuthenticated, user?.id]);

  return (
    <NavigationContainer ref={rootNavigationRef} onReady={onNavigationReady} onStateChange={onNavigationReady}>
      <CustomerWalletReturnGate />
      <CallNotificationGate />
      <Stack.Navigator key={appNavigatorKey(isAuthenticated, user?.role ?? null, user?.id ?? null, technicianWorkspaceApproved)} initialRouteName={appEntryRoute(isAuthenticated, user?.role ?? null, firstRunSeen, sessionGeneration, technicianWorkspaceApproved)} screenOptions={{ headerShown: false }}>
        {isAuthenticated && user?.role === UserRole.TECHNICIAN ? (
          !technicianWorkspaceApproved ? <>
            <Stack.Screen name="TechnicianOnboarding" component={TechnicianOnboardingScreen} />
            <Stack.Screen name="TechnicianKyc" component={TechnicianKycScreen} />
            <Stack.Screen name="TechnicianOfficeVisit" component={TechnicianOfficeVisitScreen} />
            <Stack.Screen name="CustomerSecurity" component={CustomerSecurityScreen} />
            <Stack.Screen name="TechnicianEvidence" component={TechnicianEvidenceScreen} />
          </> : <>
            <Stack.Screen name="TechnicianMain" component={TechnicianNavigator} />
            <Stack.Screen name="CustomerMain" component={CustomerNavigator} />
            <Stack.Screen name="CustomerServices" component={CustomerServicesScreen} />
            <Stack.Screen name="CustomerServiceDetail" component={CustomerServiceDetailScreen} />
            <Stack.Screen name="CustomerAIDiagnosis" component={CustomerAIDiagnosisScreen} />
            <Stack.Screen name="CustomerBookingCreate" component={CustomerBookingCreateScreen} />
            <Stack.Screen name="CustomerAIChat" component={CustomerAIChatScreen} />
            <Stack.Screen name="CustomerMatching" component={CustomerMatchingScreen} />
            <Stack.Screen name="CustomerBookingDetail" component={CustomerBookingDetailScreen} />
            <Stack.Screen name="CustomerVisit" component={CustomerVisitScreen} />
            <Stack.Screen name="CustomerFailedRepairRebook" component={CustomerFailedRepairRebookScreen} />
            <Stack.Screen name="CustomerInterruptionRebook" component={CustomerFailedRepairRebookScreen} />
            <Stack.Screen name="CustomerVisitCreate" component={CustomerVisitCreateScreen} />
            <Stack.Screen name="CustomerOrderDetail" component={CustomerOrderDetailEntry} />
            <Stack.Screen name="CustomerRepairHistory" component={CustomerRepairHistoryScreen} />
            <Stack.Screen name="CustomerWarranties" component={CustomerWarrantiesScreen} />
            <Stack.Screen name="CustomerWarrantyClaimDetail" component={CustomerWarrantyClaimDetailScreen} />
            <Stack.Screen name="CustomerWarrantyDetail" component={CustomerWarrantyDetailScreen} />
            <Stack.Screen name="CustomerSecurity" component={CustomerSecurityScreen} />
            <Stack.Screen name="TechnicianOrderDetail" component={TechnicianOrderDetailEntry} />
            {__DEV__ && <Stack.Screen name="OrderFlowDevPreview" component={OrderFlowEntry} />}
            {__DEV__ && <Stack.Screen name="M7AftercareDevPreview" component={M7AftercareDevPreviewScreen} />}
            {__DEV__ && <Stack.Screen name="BookingAftercareDevPreview" component={BookingAftercareScreen} />}
            {__DEV__ && <Stack.Screen name="TechnicianWarrantyDevPreview" component={TechnicianWarrantyDevPreviewScreen} />}
            <Stack.Screen name="TechnicianKyc" component={TechnicianKycScreen} />
            <Stack.Screen name="TechnicianOnboarding" component={TechnicianOnboardingScreen} />
            <Stack.Screen name="TechnicianOfficeVisit" component={TechnicianOfficeVisitScreen} />
            <Stack.Screen name="TechnicianWarrantyInbox" component={TechnicianWarrantyInboxScreen} />
            <Stack.Screen name="TechnicianWarrantyTask" component={TechnicianWarrantyTaskScreen} />
            <Stack.Screen name="TechnicianWarrantyStep" component={TechnicianWarrantyStepScreen} />
            <Stack.Screen name="TechnicianWarrantyDetail" component={TechnicianWarrantyDetailScreen} />
            <Stack.Screen name="WarrantyPartRecords" component={WarrantyPartRecordsScreen} />
            <Stack.Screen name="TechnicianOrderWarranty" component={TechnicianOrderWarrantyScreen} />
            <Stack.Screen name="TechnicianWallet" component={TechnicianWalletScreen} />
            <Stack.Screen name="TechnicianCooperation" component={TechnicianCooperationScreen} />
            <Stack.Screen name="TechnicianReviews" component={TechnicianReviewsScreen} />
            <Stack.Screen name="TechnicianSchedule" component={TechnicianScheduleScreen} />
            <Stack.Screen name="TechnicianServiceAreas" component={TechnicianServiceAreasScreen} />
            <Stack.Screen name="TechnicianSkills" component={TechnicianSkillsScreen} />
            <Stack.Screen name="TechnicianEvidence" component={TechnicianEvidenceScreen} />
            <Stack.Screen name="TechnicianEarnings" component={TechnicianEarningsScreen} />
            <Stack.Screen name="TechnicianNotifications" component={TechnicianNotificationsScreen} />
            <Stack.Screen name="ChatList" component={ChatListScreen} />
            <Stack.Screen name="ChatThread" component={ChatThreadScreen} getId={chatThreadId} />
            <Stack.Screen name="SupportCaseStandalone" component={SupportCaseStandaloneScreen} />
            <Stack.Screen name="SupportCaseChat" component={SupportChatScreen} />
            <Stack.Screen name="SupportGeneralCreate" component={SupportGeneralCreateScreen} />
            <Stack.Screen name="TechnicianHistoricalAppeal" component={TechnicianHistoricalAppealScreen} />
            <Stack.Screen name="Auth" component={AuthNavigator} />
          </>
        ) : (
          <>
            {/* Public guest routes never mount account/order/AI screens. */}
            <Stack.Screen name="Auth" component={AuthNavigator} />
            <Stack.Screen name="CustomerRoleChoice" component={CustomerRoleChoiceScreen} />
            <Stack.Screen name="CustomerOnboarding" component={CustomerOnboardingScreen} />
            <Stack.Screen name="CustomerGuestHome" component={CustomerGuestHomeScreen} />
            <Stack.Screen name="PublicOrderTracking" component={PublicOrderTrackingScreen} />
            <Stack.Screen name="CustomerServices" component={CustomerServicesScreen} />
            <Stack.Screen name="CustomerServiceDetail" component={CustomerServiceDetailScreen} />
            {isAuthenticated && user?.role === UserRole.CUSTOMER && <>
            <Stack.Screen name="CustomerMain" component={CustomerNavigator} />
            <Stack.Screen name="TechnicianMain" component={TechnicianNavigator} />
            {/* Đăng ký/đăng nhập reset về màn này ngay sau setAuth, lúc nhánh vẫn là chưa đăng nhập. */}
            <Stack.Screen name="TechnicianOnboarding" component={TechnicianOnboardingScreen} />
            <Stack.Screen name="TechnicianOfficeVisit" component={TechnicianOfficeVisitScreen} />
            <Stack.Screen name="CustomerAIDiagnosis" component={CustomerAIDiagnosisScreen} />
            <Stack.Screen name="CustomerBookingCreate" component={CustomerBookingCreateScreen} />
            <Stack.Screen name="CustomerAIChat" component={CustomerAIChatScreen} />
            <Stack.Screen name="CustomerMatching" component={CustomerMatchingScreen} />
            <Stack.Screen name="CustomerBookingDetail" component={CustomerBookingDetailScreen} />
            <Stack.Screen name="CustomerVisit" component={CustomerVisitScreen} />
            <Stack.Screen name="CustomerFailedRepairRebook" component={CustomerFailedRepairRebookScreen} />
            <Stack.Screen name="CustomerInterruptionRebook" component={CustomerFailedRepairRebookScreen} />
            <Stack.Screen name="CustomerVisitCreate" component={CustomerVisitCreateScreen} />
            <Stack.Screen name="CustomerOrderDetail" component={CustomerOrderDetailEntry} />
            <Stack.Screen name="CustomerRepairHistory" component={CustomerRepairHistoryScreen} />
            <Stack.Screen name="CustomerWarranties" component={CustomerWarrantiesScreen} />
            <Stack.Screen name="CustomerWarrantyClaimDetail" component={CustomerWarrantyClaimDetailScreen} />
            <Stack.Screen name="CustomerWarrantyDetail" component={CustomerWarrantyDetailScreen} />
            <Stack.Screen name="WarrantyProof" component={WarrantyProofScreen} />
            <Stack.Screen name="WarrantyPartRecords" component={WarrantyPartRecordsScreen} />
            <Stack.Screen name="CustomerSecurity" component={CustomerSecurityScreen} />
            <Stack.Screen name="CustomerWallet" component={CustomerWalletScreen} />
            <Stack.Screen name="CustomerVouchers" component={CustomerVouchersScreen} />
            <Stack.Screen name="CustomerKyc" component={CustomerKycScreen} />
            <Stack.Screen name="CustomerWithdraw" component={CustomerWithdrawScreen} />
            <Stack.Screen name="TechnicianOrderDetail" component={TechnicianOrderDetailEntry} />
            {__DEV__ && <Stack.Screen name="OrderFlowDevPreview" component={OrderFlowEntry} />}
            {__DEV__ && <Stack.Screen name="M7AftercareDevPreview" component={M7AftercareDevPreviewScreen} />}
            {__DEV__ && <Stack.Screen name="BookingAftercareDevPreview" component={BookingAftercareScreen} />}
            <Stack.Screen name="ChatList" component={ChatListScreen} />
            <Stack.Screen name="ChatThread" component={ChatThreadScreen} getId={chatThreadId} />
            <Stack.Screen name="SupportCaseStandalone" component={SupportCaseStandaloneScreen} />
            <Stack.Screen name="SupportCaseChat" component={SupportChatScreen} />
            <Stack.Screen name="SupportGeneralCreate" component={SupportGeneralCreateScreen} />
            <Stack.Screen name="AssistedBookingConfirm" component={AssistedBookingConfirmScreen} />
            </>}
          </>
        )}
      </Stack.Navigator>
      {/* Voice calls (PO 18/10/2026): one call screen for the whole signed-in app. */}
      {isAuthenticated && <CallOverlay />}
    </NavigationContainer>
  );
}
