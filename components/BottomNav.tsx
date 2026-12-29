import React from 'react';
import { View, TouchableOpacity, Text, StyleSheet } from 'react-native';
import { useRouter, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import {
  HomeIcon,
  CalendarIcon,
  ClockIcon,
  TrophyIcon,
} from '@/components/icons/Icons';

interface TabDef {
  key: string;
  route: '/' | '/plan' | '/focus' | '/progress';
  label: string;
  renderIcon: (color: string) => React.ReactNode;
}

const TABS: TabDef[] = [
  {
    key: 'home',
    route: '/',
    label: 'Home',
    renderIcon: (color) => <HomeIcon size={20} color={color} />,
  },
  {
    key: 'plan',
    route: '/plan',
    label: 'Plan',
    renderIcon: (color) => <CalendarIcon size={20} color={color} />,
  },
  {
    key: 'focus',
    route: '/focus',
    label: 'Focus',
    renderIcon: (color) => <ClockIcon size={20} color={color} />,
  },
  {
    key: 'levels',
    route: '/progress',
    label: 'Levels',
    renderIcon: (color) => <TrophyIcon size={20} color={color} />,
  },
];

export const BottomNav: React.FC = () => {
  const { colors, theme } = useTheme();
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          paddingBottom: Math.max(insets.bottom, 10),
        },
      ]}
    >
      {TABS.map((tab) => {
        const active =
          tab.route === '/'
            ? pathname === '/' || pathname === '/index'
            : pathname.startsWith(tab.route);
        const iconColor = active ? colors.primaryText : colors.textMuted;

        return (
          <TouchableOpacity
            key={tab.key}
            onPress={() => {
              if (!active) {
                Haptics.selectionAsync().catch(() => {});
                router.replace(tab.route);
              }
            }}
            activeOpacity={0.75}
            style={styles.item}
          >
            <View
              style={[
                styles.pill,
                active && { backgroundColor: colors.primarySoft },
              ]}
            >
              {tab.renderIcon(iconColor)}
            </View>
            <Text
              style={[
                styles.label,
                {
                  color: active ? colors.textPrimary : colors.textMuted,
                  fontFamily: active
                    ? theme.typography.bodyMedium.fontFamily
                    : theme.typography.body.fontFamily,
                  fontWeight: active ? '600' : '400',
                },
              ]}
            >
              {tab.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    paddingHorizontal: 8,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  pill: {
    paddingHorizontal: 18,
    paddingVertical: 5,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 12,
  },
});
