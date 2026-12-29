export type ThemeMode = 'system' | 'light' | 'dark';

export interface ThemeColors {
  background: string;
  surface: string;
  surfaceAlt: string;
  surfaceElevated: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primarySoft: string;
  primaryText: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  danger: string;
  dangerSoft: string;
  dangerText: string;
  success: string;
  successSoft: string;
  successText: string;
  warning: string;
  warningSoft: string;
  warningText: string;
  onPrimary: string;
  primaryOnFill: string;
  onDanger: string;
  scrim: string;
}

export type ColorPalette = ThemeColors;

export const lightColors: ThemeColors = {
  background: '#FFFFFF',
  surface: '#F0F4F9',
  surfaceAlt: '#E9EEF6',
  surfaceElevated: '#FFFFFF',
  border: '#E1E3E1',
  borderStrong: '#C4C7C5',
  textPrimary: '#1F1F1F',
  textSecondary: '#444746',
  textMuted: '#5C605E',
  primary: '#1A73E8',
  primarySoft: '#D3E3FD',
  primaryText: '#0B57D0',
  accent: '#8A5314',
  accentSoft: '#F8ECDD',
  accentText: '#6E400C',
  danger: '#B3261E',
  dangerSoft: '#FCE8E6',
  dangerText: '#B3261E',
  success: '#146C2E',
  successSoft: '#E6F4EA',
  successText: '#137333',
  warning: '#B06000',
  warningSoft: '#FEF7E0',
  warningText: '#8C4D00',
  onPrimary: '#FFFFFF',
  primaryOnFill: '#FFFFFF',
  onDanger: '#FFFFFF',
  scrim: 'rgba(19, 19, 20, 0.45)',
};

export const darkColors: ThemeColors = {
  background: '#131314',
  surface: '#1E1F20',
  surfaceAlt: '#282A2C',
  surfaceElevated: '#242527',
  border: '#333537',
  borderStrong: '#444746',
  textPrimary: '#E3E3E3',
  textSecondary: '#C4C7C5',
  textMuted: '#8E918F',
  primary: '#8AB4F8',
  primarySoft: '#1D2C44',
  primaryText: '#A8C7FA',
  accent: '#E5B567',
  accentSoft: '#332512',
  accentText: '#F2CE8A',
  danger: '#F28B82',
  dangerSoft: '#3C1E1E',
  dangerText: '#F6AEA9',
  success: '#81C995',
  successSoft: '#143020',
  successText: '#A8DAB5',
  warning: '#FDD663',
  warningSoft: '#352B11',
  warningText: '#FDE293',
  onPrimary: '#041E49',
  primaryOnFill: '#041E49',
  onDanger: '#3B0907',
  scrim: 'rgba(0, 0, 0, 0.65)',
};

export const typography = {
  display: {
    fontFamily: 'sans-serif-light',
    fontWeight: '400' as const,
    fontSize: 30,
    lineHeight: 36,
    letterSpacing: -0.5,
  },
  title: {
    fontFamily: 'sans-serif-medium',
    fontWeight: '600' as const,
    fontSize: 22,
    lineHeight: 28,
    letterSpacing: -0.2,
  },
  heading: {
    fontFamily: 'sans-serif-medium',
    fontWeight: '600' as const,
    fontSize: 16,
    lineHeight: 22,
  },
  body: {
    fontFamily: 'sans-serif',
    fontWeight: '400' as const,
    fontSize: 15,
    lineHeight: 22,
  },
  bodyMedium: {
    fontFamily: 'sans-serif-medium',
    fontWeight: '600' as const,
    fontSize: 15,
    lineHeight: 21,
  },
  caption: {
    fontFamily: 'sans-serif',
    fontWeight: '400' as const,
    fontSize: 13,
    lineHeight: 18,
  },
  micro: {
    fontFamily: 'sans-serif-medium',
    fontWeight: '600' as const,
    fontSize: 11,
    lineHeight: 15,
    letterSpacing: 0.4,
  },
  mono: {
    fontFamily: 'monospace',
    fontWeight: '600' as const,
    fontSize: 14,
    lineHeight: 20,
  },
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
};

export const radius = {
  sm: 10,
  md: 16,
  lg: 20,
  xl: 24,
  full: 999,
};

export const radii = {
  sm: 10,
  card: 22,
  button: 999,
  pill: 999,
};

export const theme = {
  typography,
  spacing,
  radius,
  radii,
};

export type AppTheme = typeof theme;
