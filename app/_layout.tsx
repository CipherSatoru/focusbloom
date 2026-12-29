import React, { useEffect, useRef } from 'react';
import { AppState, AppStateStatus, View } from 'react-native';
import { Stack, usePathname, useRouter } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { useStore } from '@/store';
import { AppDrawer } from '@/components/AppDrawer';
import { OnboardingGuide } from '@/components/OnboardingGuide';
import { RestrictedSettingsGuideModal } from '@/components/RestrictedSettingsGuideModal';

function RootNavigator() {
  const { colors } = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const hydrateFromNative = useStore((s) => s.hydrateFromNative);
  const loadInstalledApps = useStore((s) => s.loadInstalledApps);
  const checkUpdates = useStore((s) => s.checkUpdates);
  const runBackgroundAutoUpdateCheck = useStore((s) => s.runBackgroundAutoUpdateCheck);
  const ringingAlarm = useStore((s) => s.ringingAlarm);
  const restrictedGuideOpen = useStore((s) => s.restrictedGuideOpen);
  const setRestrictedGuideOpen = useStore((s) => s.setRestrictedGuideOpen);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);

  useEffect(() => {
    hydrateFromNative();
    loadInstalledApps();
    // Silently check and stage updates in background (never auto-pops OS installer in a loop)
    checkUpdates(true).catch(() => {});
    runBackgroundAutoUpdateCheck().catch(() => {});

    const sub = AppState.addEventListener('change', (nextState) => {
      if (appStateRef.current.match(/inactive|background/) && nextState === 'active') {
        hydrateFromNative();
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
      sub.remove();
      clearInterval(interval);
    };
  }, [hydrateFromNative, loadInstalledApps, checkUpdates, runBackgroundAutoUpdateCheck]);

  useEffect(() => {
    if (ringingAlarm?.active && pathname !== '/alarm-ring') {
      router.push('/alarm-ring');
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
        <Stack.Screen name="alarm-ring" options={{ gestureEnabled: false, animation: 'fade' }} />
      </Stack>
      <AppDrawer />
      <OnboardingGuide />
      <RestrictedSettingsGuideModal
        visible={restrictedGuideOpen}
        onClose={() => setRestrictedGuideOpen(false)}
      />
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
