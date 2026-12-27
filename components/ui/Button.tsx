import React from 'react';
import {
  TouchableOpacity,
  Text,
  StyleSheet,
  ViewStyle,
  TextStyle,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps {
  title: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  fullWidth?: boolean;
  icon?: React.ReactNode;
  style?: ViewStyle;
  textStyle?: TextStyle;
}

export const Button: React.FC<ButtonProps> = ({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  disabled = false,
  fullWidth = false,
  icon,
  style,
  textStyle,
}) => {
  const { colors, theme } = useTheme();

  const handlePress = () => {
    if (disabled) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    onPress();
  };

  const containerBg: ViewStyle =
    variant === 'primary'
      ? { backgroundColor: colors.primary, borderWidth: 0 }
      : variant === 'secondary'
        ? { backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.borderStrong }
        : variant === 'outline'
          ? { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: colors.borderStrong }
          : variant === 'danger'
            ? { backgroundColor: colors.danger, borderWidth: 0 }
            : { backgroundColor: 'transparent', borderWidth: 0 };

  const labelColor =
    variant === 'primary'
      ? colors.primaryOnFill
      : variant === 'danger'
        ? '#FFFFFF'
        : variant === 'ghost'
          ? colors.textSecondary
          : colors.textPrimary;

  const sizePad: ViewStyle =
    size === 'sm'
      ? { paddingHorizontal: 14, paddingVertical: 8, minHeight: 36 }
      : size === 'lg'
        ? { paddingHorizontal: 22, paddingVertical: 15, minHeight: 52 }
        : { paddingHorizontal: 18, paddingVertical: 12, minHeight: 44 };

  const fontSize = size === 'sm' ? 13 : size === 'lg' ? 16 : 15;

  return (
    <TouchableOpacity
      onPress={handlePress}
      disabled={disabled}
      activeOpacity={0.78}
      style={[
        styles.button,
        {
          borderRadius: theme.radii.button,
          opacity: disabled ? 0.48 : 1,
          width: fullWidth ? '100%' : undefined,
        },
        containerBg,
        sizePad,
        style,
      ]}
    >
      {icon && <View style={styles.iconWrap}>{icon}</View>}
      <Text
        style={[
          styles.text,
          {
            color: labelColor,
            fontFamily: theme.typography.bodyMedium.fontFamily,
            fontWeight: theme.typography.bodyMedium.fontWeight,
            fontSize,
          },
          textStyle,
        ]}
      >
        {title}
      </Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    textAlign: 'center',
  },
  iconWrap: {
    marginRight: 8,
  },
});
