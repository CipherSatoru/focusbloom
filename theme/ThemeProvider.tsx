import React, { createContext, useContext, useEffect, ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import * as SystemUI from 'expo-system-ui';
import { StatusBar } from 'expo-status-bar';
import { theme, lightColors, darkColors, ColorPalette, AppTheme } from '@/theme/index';
import { useStore } from '@/store';
import { setNativeThemePreference } from '@/native/FocusNative';

interface ThemeContextValue {
  theme: AppTheme;
  colors: ColorPalette;
  isDark: boolean;
  themeMode: 'system' | 'light' | 'dark';
  setThemeMode: (mode: 'system' | 'light' | 'dark') => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme,
  colors: lightColors,
  isDark: false,
  themeMode: 'system',
  setThemeMode: () => {},
});

export const useTheme = (): ThemeContextValue => useContext(ThemeContext);

export const ThemeProvider = ({ children }: { children: ReactNode }) => {
  const systemScheme = useColorScheme();
  const themeMode = useStore((s) => s.themeMode);
  const setStoreThemeMode = useStore((s) => s.setThemeMode);

  const isDark =
    themeMode === 'dark' || (themeMode === 'system' && systemScheme === 'dark');
  const activeColors = isDark ? darkColors : lightColors;

  useEffect(() => {
    setNativeThemePreference(themeMode).catch(() => {});
  }, [themeMode]);

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(activeColors.background).catch(() => {});
  }, [activeColors.background]);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        colors: activeColors,
        isDark,
        themeMode,
        setThemeMode: setStoreThemeMode,
      }}
    >
      <StatusBar style={isDark ? 'light' : 'dark'} backgroundColor="transparent" translucent />
      {children}
    </ThemeContext.Provider>
  );
};
