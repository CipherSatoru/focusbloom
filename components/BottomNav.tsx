import React, { useEffect, useRef, useState } from 'react';
import { View, TouchableOpacity, Text, StyleSheet, Animated, LayoutChangeEvent } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import {
  HomeIcon,
  CalendarIcon,
  ClockIcon,
  TrophyIcon,
} from '@/components/icons/Icons';

interface TabMeta {
  label: string;
  renderIcon: (color: string) => React.ReactNode;
}

const TAB_META: Record<string, TabMeta> = {
  index: {
    label: 'Home',
    renderIcon: (color) => <HomeIcon size={20} color={color} />,
  },
  plan: {
    label: 'Plan',
    renderIcon: (color) => <CalendarIcon size={20} color={color} />,
  },
  focus: {
    label: 'Focus',
    renderIcon: (color) => <ClockIcon size={20} color={color} />,
  },
  progress: {
    label: 'Levels',
    renderIcon: (color) => <TrophyIcon size={20} color={color} />,
  },
};

const PILL_WIDTH = 56;
const BAR_HORIZONTAL_PADDING = 8;

export const BottomNav: React.FC<BottomTabBarProps> = ({ state, navigation }) => {
  const { colors, theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [barWidth, setBarWidth] = useState(0);
  const pillTranslateX = useRef(new Animated.Value(0)).current;
  const hasLaidOutRef = useRef(false);

  const tabCount = Math.max(1, state.routes.length);
  const innerWidth = Math.max(0, barWidth - BAR_HORIZONTAL_PADDING * 2);
  const slotWidth = innerWidth / tabCount;
  const targetPillX =
    slotWidth > 0 ? BAR_HORIZONTAL_PADDING + state.index * slotWidth + (slotWidth - PILL_WIDTH) / 2 : 0;

  useEffect(() => {
    if (slotWidth <= 0) return;
    if (!hasLaidOutRef.current) {
      hasLaidOutRef.current = true;
      pillTranslateX.setValue(targetPillX);
      return;
    }
    Animated.spring(pillTranslateX, {
      toValue: targetPillX,
      useNativeDriver: true,
      tension: 180,
      friction: 22,
    }).start();
  }, [targetPillX, slotWidth, pillTranslateX]);

  const handleBarLayout = (e: LayoutChangeEvent) => {
    const nextWidth = e.nativeEvent.layout.width;
    if (Math.abs(nextWidth - barWidth) > 0.5) {
      setBarWidth(nextWidth);
    }
  };

  return (
    <View
      onLayout={handleBarLayout}
      style={[
        styles.bar,
        {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          paddingBottom: Math.max(insets.bottom, 10),
        },
      ]}
    >
      {slotWidth > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.slidingPill,
            {
              backgroundColor: colors.primarySoft,
              transform: [{ translateX: pillTranslateX }],
            },
          ]}
        />
      )}

      {state.routes.map((route, index) => {
        const active = state.index === index;
        const meta = TAB_META[route.name] ?? {
          label: route.name,
          renderIcon: (color: string) => <HomeIcon size={20} color={color} />,
        };
        const iconColor = active ? colors.primaryText : colors.textMuted;

        return (
          <TouchableOpacity
            key={route.key}
            accessibilityRole="button"
            accessibilityState={active ? { selected: true } : {}}
            accessibilityLabel={meta.label}
            onPress={() => {
              const event = navigation.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!active && !event.defaultPrevented) {
                Haptics.selectionAsync().catch(() => {});
                navigation.navigate(route.name, route.params);
              }
            }}
            activeOpacity={0.75}
            style={styles.item}
          >
            <View style={styles.pillSlot}>
              {meta.renderIcon(iconColor)}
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
              {meta.label}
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
    position: 'relative',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    paddingHorizontal: BAR_HORIZONTAL_PADDING,
  },
  slidingPill: {
    position: 'absolute',
    top: 8,
    left: 0,
    width: PILL_WIDTH,
    height: 30,
    borderRadius: 999,
  },
  item: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  pillSlot: {
    width: PILL_WIDTH,
    height: 30,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 12,
  },
});
