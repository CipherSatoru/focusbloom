import React from 'react';
import { View, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';

interface CardProps {
  children: React.ReactNode;
  style?: ViewStyle | ViewStyle[];
  variant?: 'default' | 'subtle' | 'accent' | 'danger' | 'outlined';
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

export const Card: React.FC<CardProps> = ({
  children,
  style,
  variant = 'default',
  padding = 'md',
}) => {
  const { colors } = useTheme();

  const backgroundColor =
    variant === 'subtle'
      ? colors.surfaceAlt
      : variant === 'accent'
        ? colors.primarySoft
        : variant === 'danger'
          ? colors.dangerSoft
          : variant === 'outlined'
            ? colors.background
            : colors.surface;

  const borderWidth = variant === 'outlined' ? 1 : 0;
  const borderColor = variant === 'outlined' ? colors.border : 'transparent';

  const pad =
    padding === 'none' ? 0 : padding === 'sm' ? 12 : padding === 'lg' ? 22 : 16;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor,
          borderColor,
          borderWidth,
          padding: pad,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 22,
  },
});
