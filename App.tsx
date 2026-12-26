// App.tsx - FixHome Mobile Entry Point
import React, { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { MenuProvider } from 'react-native-popup-menu';
import AppNavigator from './src/navigation/AppNavigator';
import BootstrapSplash from './src/components/BootstrapSplash';
import { hasSeenCustomerFirstRun } from './src/services/customer-first-run';
import { restoreSession } from './src/services/session-bootstrap';
import { useAuthStore } from './src/store/auth.store';
import { startPush } from './src/services/push.service';

// Before the first screen, so a tap on a push that launched the app is not lost.
startPush();

export default function App() {
  const isLoading = useAuthStore(state => state.isLoading);
  const [firstRunSeen, setFirstRunSeen] = useState<boolean | null>(null);
  const [waitingForNetwork, setWaitingForNetwork] = useState(false);
  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const seen = await hasSeenCustomerFirstRun();
        if (mounted) setFirstRunSeen(seen);
        await restoreSession({
          isActive: () => mounted,
          onWaitingForNetwork: () => { if (mounted) setWaitingForNetwork(true); },
          onRefused: (message) => Alert.alert('Không đăng nhập được', message),
        });
      } catch {
        // Protected screens remain unavailable until profile validation succeeds.
        if (mounted) useAuthStore.getState().logout();
      } finally {
        if (mounted) useAuthStore.getState().setLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, []);
  if (isLoading || firstRunSeen === null) {
    return <BootstrapSplash message={waitingForNetwork ? 'Không có kết nối mạng. Đang thử kết nối lại…' : undefined} />;
  }
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <BottomSheetModalProvider>
        <MenuProvider>
          <StatusBar style="auto" />
          <AppNavigator firstRunSeen={firstRunSeen} />
        </MenuProvider>
      </BottomSheetModalProvider>
    </GestureHandlerRootView>
  );
}
