import React from 'react';
import { Image, View, Text, StyleSheet } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';

interface AppAvatarProps {
  name: string;
  iconUri?: string | null;
  size?: number;
}

/**
 * Displays the real installed Android app icon when available,
 * falling back to a crisp neutral letter monogram (zero raw emojis).
 */
export const AppAvatar: React.FC<AppAvatarProps> = ({ name, iconUri, size = 36 }) => {
  const { colors, theme } = useTheme();
  const initials = (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');

  if (iconUri) {
    return (
      <Image
        source={{ uri: iconUri }}
        style={{
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.24),
        }}
      />
    );
  }

  return (
    <View
      style={[
        styles.monogram,
        {
          width: size,
          height: size,
          borderRadius: Math.round(size * 0.24),
          backgroundColor: colors.surfaceAlt,
          borderColor: colors.border,
        },
      ]}
    >
      <Text
        style={{
          fontFamily: theme.typography.bodyMedium.fontFamily,
          fontWeight: theme.typography.bodyMedium.fontWeight,
          color: colors.textSecondary,
          fontSize: Math.round(size * 0.36),
        }}
      >
        {initials || '?'}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  monogram: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
