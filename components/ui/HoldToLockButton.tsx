import React, { useRef, useState, useEffect } from 'react';
import { Pressable, View, Text, StyleSheet } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { LockIcon } from '@/components/icons/Icons';

interface HoldToLockButtonProps {
  label: string;
  holdingLabel?: string;
  durationMs?: number;
  disabled?: boolean;
  onComplete: () => void;
}

/**
 * Deliberate 1.5s press-and-hold confirmation control so a user never
 * accidentally locks themselves into a 30-day strict plan from an exploratory tap.
 */
export const HoldToLockButton: React.FC<HoldToLockButtonProps> = ({
  label,
  holdingLabel = 'Keep holding to lock...',
  durationMs = 1500,
  disabled = false,
  onComplete,
}) => {
  const { colors, theme } = useTheme();
  const [progress, setProgress] = useState(0);
  const [isHolding, setIsHolding] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startMsRef = useRef<number>(0);
  const completedRef = useRef<boolean>(false);

  const clearHold = () => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    setIsHolding(false);
    setProgress(0);
  };

  useEffect(() => clearHold, []);

  const handlePressIn = () => {
    if (disabled) return;
    completedRef.current = false;
    setIsHolding(true);
    startMsRef.current = Date.now();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

    intervalRef.current = setInterval(() => {
      const elapsed = Date.now() - startMsRef.current;
      const pct = Math.min(100, (elapsed / durationMs) * 100);
      setProgress(pct);
      if (pct >= 100 && !completedRef.current) {
        completedRef.current = true;
        clearHold();
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        onComplete();
      }
    }, 30);
  };

  return (
    <Pressable
      onPressIn={handlePressIn}
      onPressOut={clearHold}
      disabled={disabled}
      style={[
        styles.container,
        {
          backgroundColor: colors.primary,
          borderRadius: theme.radii.button,
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      <View
        style={[
          styles.fill,
          {
            width: `${progress}%`,
            backgroundColor: colors.danger,
          },
        ]}
      />
      <View style={styles.content}>
        <LockIcon size={17} color={colors.primaryOnFill} />
        <Text
          style={[
            styles.text,
            {
              color: colors.primaryOnFill,
              fontFamily: theme.typography.bodyMedium.fontFamily,
              fontWeight: theme.typography.bodyMedium.fontWeight,
            },
          ]}
        >
          {isHolding ? holdingLabel : label}
        </Text>
      </View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    minHeight: 52,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  fill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  text: {
    fontSize: 15,
  },
});
