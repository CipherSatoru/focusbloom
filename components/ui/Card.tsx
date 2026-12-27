import React from 'react';
import { View, Text, StyleSheet, ViewStyle, TextStyle } from 'react-native';
import { useTheme } from '@/theme/ThemeProvider';

interface CardProps {
  children: React.ReactNode;
  style?: ViewStyle;
  header?: string;
  headerRight?: React.ReactNode;
  headerStyle?: TextStyle;
  padding?: 'sm' | 'md' | 'lg';
  variant?: 'default' | 'soft' | 'danger' | 'primary';
}

export const Card: React.FC<CardProps> = ({
  children,
  style,
  header,
  headerRight,
  headerStyle,
  padding = 'md',
  variant = 'default',
}) => {
  const { colors, theme } = useTheme();

  const pad =
    padding === 'sm' ? 12 : padding === 'lg' ? 20 : 16;

  const variantStyle: ViewStyle =
    variant === 'soft'
      ? { backgroundColor: colors.surfaceAlt, borderColor: colors.border }
      : variant === 'danger'
        ? { backgroundColor: colors.dangerSoft, borderColor: colors.danger }
        : variant === 'primary'
          ? { backgroundColor: colors.primarySoft, borderColor: colors.primary }
          : { backgroundColor: colors.surface, borderColor: colors.border };

  return (
    <View
      style={[
        styles.card,
        { borderRadius: theme.radii.card, padding: pad },
        variantStyle,
        style,
      ]}
    >
      {(header || headerRight) && (
        <View style={styles.headerRow}>
          {header ? (
            <Text
              style={[
                styles.header,
                {
                  fontFamily: theme.typography.heading.fontFamily,
                  fontWeight: theme.typography.heading.fontWeight,
                  color: colors.textPrimary,
                },
                headerStyle,
              ]}
            >
              {header}
            </Text>
          ) : (
            <View />
          )}
          {headerRight}
        </View>
      )}
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    width: '100%',
    borderWidth: 1,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  header: {
    fontSize: 17,
    lineHeight: 22,
  },
});
