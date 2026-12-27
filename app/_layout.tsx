import React, { useEffect } from 'react';
import { AppState, Linking } from 'react-native';
import { Stack, useRouter, usePathname } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';
import { useStore } from '@/store';

function RootNavigator() {
  const router = useRouter();
  const pathname = usePathname();
  const { colors } = useTheme();
  const hydrateFromNative = useStore((s) => s.hydrateFromNative);
  const refreshRingingState = useStore((s) => s.refreshRingingState);
  const loadInstalledApps = useStore((s) => s.loadInstalledApps);
  const runUpdateCheck = useStore((s) => s.runUpdateCheck);
  const ringingAlarm = useStore((s) => s.ringingAlarm);
  const activeFocus = useStore((s) => s.snapshot.activeFocusSession);

  useEffect(() => {
    hydrateFromNative();
    loadInstalledApps();
    runUpdateCheck().catch(() => {});

    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        hydrateFromNative();
      }
    });

    // Listen to deep links (e.g. focusbloom://alarm-ring while app is already foregrounded)
    const urlSub = Linking.addEventListener('url', () => {
      hydrateFromNative();
    });

    return () => {
      appSub.remove();
      urlSub.remove();
    };
  }, []);

  // Poll ringing state every 3s while an active focus session is running so in-app Study Check-Ins pin immediately
  useEffect(() => {
    if (!activeFocus) return;
    const id = setInterval(() => {
      refreshRingingState().catch(() => {});
    }, 3000);
    return () => clearInterval(id);
  }, [activeFocus?.sessionId]);

  useEffect(() => {
    if (ringingAlarm && pathname !== '/alarm-ring') {
      router.replace('/alarm-ring');
    }
  }, [ringingAlarm, pathname]);

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: 'fade',
      }}
    >
      <Stack.Screen name="index" />
      <Stack.Screen name="plan" />
      <Stack.Screen name="focus" />
      <Stack.Screen name="progress" />
      <Stack.Screen name="settings" options={{ animation: 'slide_from_right' }} />
      <Stack.Screen
        name="alarm-ring"
        options={{
          animation: 'fade',
          gestureEnabled: false,
        }}
      />
    </Stack>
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
