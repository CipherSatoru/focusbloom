import React from 'react';
import { Easing, View } from 'react-native';
import { Tabs } from 'expo-router';
import { useTheme } from '@/theme/ThemeProvider';
import { BottomNav } from '@/components/BottomNav';

export default function TabsLayout() {
  const { colors } = useTheme();

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Tabs
        detachInactiveScreens={false}
        tabBar={(props) => <BottomNav {...props} />}
        screenOptions={{
          headerShown: false,
          lazy: false,
          animation: 'shift',
          sceneStyle: { backgroundColor: colors.background },
          transitionSpec: {
            animation: 'timing',
            config: {
              duration: 220,
              easing: Easing.out(Easing.cubic),
            },
          },
        }}
      >
        <Tabs.Screen name="index" options={{ title: 'Home' }} />
        <Tabs.Screen name="plan" options={{ title: 'Plan' }} />
        <Tabs.Screen name="focus" options={{ title: 'Focus' }} />
        <Tabs.Screen name="progress" options={{ title: 'Levels' }} />
      </Tabs>
    </View>
  );
}
