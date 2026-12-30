import React, { useEffect, useRef } from 'react';
import { AppState, AppStateStatus, View } from 'react-native';
import { Stack, usePathname, useRouter } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { useStore } from '@/store';
import { subscribeUpdateDownloadProgress } from '@/native/FocusNative';
import { AppDrawer } from '@/components/AppDrawer';
import { OnboardingGuide } from '@/components/OnboardingGuide';
import { RestrictedSettingsGuideModal } from '@/components/RestrictedSettingsGuideModal';
import { SetupWizardModal } from '@/components/SetupWizardModal';
import { MandatoryUpdateGate } from '@/components/MandatoryUpdateGate';

function RootNavigator() {
  const { colors } = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const hydrateFromNative = useStore((s) => s.hydrateFromNative);
  const loadInstalledApps = useStore((s) => s.loadInstalledApps);
  const checkUpdates = useStore((s) => s.checkUpdates);
  const runBackgroundAutoUpdateCheck = useStore((s) => s.runBackgroundAutoUpdateCheck);
  const setUpdateDownload = useStore((s) => s.setUpdateDownload);
  const syncActiveDownloadStatus = useStore((s) => s.syncActiveDownloadStatus);
  const ringingAlarm = useStore((s) => s.ringingAlarm);
  const restrictedGuideOpen = useStore((s) => s.restrictedGuideOpen);
  const setRestrictedGuideOpen = useStore((s) => s.setRestrictedGuideOpen);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);

  useEffect(() => {
    hydrateFromNative();
    loadInstalledApps(false);
    syncActiveDownloadStatus().catch(() => {});
    // Silently check and stage updates in background (60-min client cooldown; never auto-pops OS installer)
    checkUpdates(true).catch(() => {});
    runBackgroundAutoUpdateCheck().catch(() => {});

    const unsubDownload = subscribeUpdateDownloadProgress((progress) => {
      setUpdateDownload(progress);
    });

    const sub = AppState.addEventListener('change', (nextState) => {
      if (appStateRef.current.match(/inactive|background/) && nextState === 'active') {
        hydrateFromNative();
        loadInstalledApps(false).catch(() => {});
        syncActiveDownloadStatus().catch(() => {});
        checkUpdates(true).catch(() => {});
        runBackgroundAutoUpdateCheck().catch(() => {});
      }
      appStateRef.current = nextState;
    });

    const interval = setInterval(() => {
      if (AppState.currentState === 'active') {
        hydrateFromNative();
      }
    }, 5000);

    return () => {
      unsubDownload();
      sub.remove();
      clearInterval(interval);
    };
  }, [
    hydrateFromNative,
    loadInstalledApps,
    checkUpdates,
    runBackgroundAutoUpdateCheck,
    setUpdateDownload,
    syncActiveDownloadStatus,
  ]);

  const pushingAlarmRef = useRef(false);

  useEffect(() => {
    if (ringingAlarm?.active && pathname !== '/alarm-ring') {
      if (!pushingAlarmRef.current) {
        pushingAlarmRef.current = true;
        router.push('/alarm-ring');
      }
    } else {
      pushingAlarmRef.current = false;
    }
  }, [ringingAlarm?.active, pathname, router]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="(tabs)" options={{ animation: 'none' }} />
        <Stack.Screen name="settings" options={{ animation: 'slide_from_right' }} />
        <Stack.Screen name="alarm-ring" options={{ gestureEnabled: false, animation: 'none' }} />
      </Stack>
      <AppDrawer />
      <OnboardingGuide />
      <SetupWizardModal />
      <RestrictedSettingsGuideModal
        visible={restrictedGuideOpen}
        onClose={() => setRestrictedGuideOpen(false)}
      />
      <MandatoryUpdateGate />
    </View>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <RootNavigator />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
