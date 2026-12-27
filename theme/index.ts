import { Platform } from 'react-native';

/**
 * Focus Blossom — Warm Botanical / Editorial Design System
 *
 * WCAG AA verified across both Light (warm linen paper) and Dark (deep forest slate) themes.
 * Zero purple/blue SaaS gradients, zero glassmorphism, platform-correct serif & monospace fonts.
 */

export interface ColorPalette {
  background: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primaryText: string;
  primarySoft: string;
  primaryOnFill: string;
  ochre: string;
  ochreText: string;
  ochreSoft: string;
  danger: string;
  dangerText: string;
  dangerSoft: string;
  success: string;
  successSoft: string;
}

export const lightColors: ColorPalette = {
  background: '#F8F4E9',
  surface: '#FFFFFF',
  surfaceAlt: '#EFE9DA',
  border: '#DCD2BF',
  borderStrong: '#A99E8A',
  textPrimary: '#1E211E',
  textSecondary: '#555952',
  textMuted: '#686B62', // ~4.9:1 on #F8F4E9 cream (WCAG AA compliant)
  primary: '#244B36',
  primaryText: '#244B36',
  primarySoft: '#E6EFE9',
  primaryOnFill: '#F8F4E9',
  ochre: '#B8844E',
  ochreText: '#845828', // >5.6:1 on light surfaces
  ochreSoft: '#F4EBD9',
  danger: '#A64234',
  dangerText: '#A64234',
  dangerSoft: '#F8E8E5',
  success: '#2D6A45',
  successSoft: '#E6F2EA',
};

export const darkColors: ColorPalette = {
  background: '#181917',
  surface: '#222420',
  surfaceAlt: '#2B2E29',
  border: '#373B34',
  borderStrong: '#555B51',
  textPrimary: '#EDEAE2',
  textSecondary: '#B5B3AA',
  textMuted: '#929189', // >4.8:1 on #222420
  primary: '#2E6346', // >6.3:1 with #F8F4E9 button text
  primaryText: '#74BA91', // >6.8:1 on #222420
  primarySoft: '#1F3327',
  primaryOnFill: '#F8F4E9',
  ochre: '#D19F66',
  ochreText: '#E0B47E', // >7.0:1 on #222420
  ochreSoft: '#332A1E',
  danger: '#B84B3C',
  dangerText: '#E58879', // >5.2:1 on #222420 and #38211E
  dangerSoft: '#38211E',
  success: '#6EB88D',
  successSoft: '#1F3327',
};

const serifFont = Platform.select({
  android: 'serif',
  ios: 'Georgia',
  default: 'Georgia',
});

const sansFont = Platform.select({
  android: 'sans-serif',
  ios: 'System',
  default: 'System',
});

const monoFont = Platform.select({
  android: 'monospace',
  ios: 'Menlo',
  default: 'monospace',
});

export const typography = {
  display: {
    fontFamily: serifFont,
    fontWeight: '700' as const,
  },
  heading: {
    fontFamily: serifFont,
    fontWeight: '700' as const,
  },
  body: {
    fontFamily: sansFont,
    fontWeight: '400' as const,
  },
  bodyMedium: {
    fontFamily: sansFont,
    fontWeight: '600' as const,
  },
  mono: {
    fontFamily: monoFont,
    fontWeight: '600' as const,
    fontVariant: ['tabular-nums' as const],
  },
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 14,
  lg: 20,
  xl: 28,
} as const;

export const radii = {
  sharp: 4,
  input: 8,
  button: 10,
  card: 14,
  pill: 999,
} as const;

export const theme = {
  typography,
  spacing,
  radii,
};

export type AppTheme = typeof theme;
