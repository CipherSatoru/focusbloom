import React from 'react';
import { View, TouchableOpacity, Text, StyleSheet } from 'react-native';
import { useRouter, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { HomeIcon, CalendarIcon, ClockIcon, ChartIcon } from '@/components/icons/Icons';

const TABS = [
  { key: 'today', label: 'Today', route: '/' as const, Icon: HomeIcon },
  { key: 'plan', label: 'Plan', route: '/plan' as const, Icon: CalendarIcon },
  { key: 'focus', label: 'Focus', route: '/focus' as const, Icon: ClockIcon },
  { key: 'progress', label: 'Progress', route: '/progress' as const, Icon: ChartIcon },
];

export const BottomNav: React.FC = () => {
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { colors, theme } = useTheme();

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
            : pathname === tab.route;
        const tint = active ? colors.primaryText : colors.textMuted;
        const Icon = tab.Icon;

        return (
          <TouchableOpacity
            key={tab.key}
            style={styles.item}
            activeOpacity={0.75}
            onPress={() => {
              if (!active) {
                Haptics.selectionAsync().catch(() => {});
                router.replace(tab.route);
              }
            }}
          >
            <Icon size={20} color={tint} strokeWidth={active ? 2.1 : 1.7} />
            <Text
              style={[
                styles.label,
                {
                  color: tint,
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
    borderTopWidth: 1,
    paddingTop: 10,
    paddingHorizontal: 8,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 2,
  },
  label: {
    fontSize: 11,
  },
});
