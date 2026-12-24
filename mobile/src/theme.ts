import { MD3LightTheme, configureFonts } from 'react-native-paper';

export const colors = {
  navy: '#0B1F4B',
  navySoft: '#16306B',
  primary: '#1D4ED8',
  primarySoft: '#DBEAFE',
  bg: '#F4F6FB',
  card: '#FFFFFF',
  text: '#0F172A',
  muted: '#64748B',
  border: '#E2E8F0',
  success: '#15803D',
  successSoft: '#DCFCE7',
  danger: '#DC2626',
  dangerSoft: '#FEE2E2',
  warning: '#EA580C',
  warningSoft: '#FFEDD5',
  info: '#0284C7',
  infoSoft: '#E0F2FE',
  grey: '#94A3B8',
  greySoft: '#F1F5F9',
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };
export const radius = { sm: 8, md: 12, lg: 16 };

export const theme = {
  ...MD3LightTheme,
  roundness: 3,
  fonts: configureFonts({ config: { fontFamily: undefined } }),
  colors: {
    ...MD3LightTheme.colors,
    primary: colors.primary,
    onPrimary: '#FFFFFF',
    primaryContainer: colors.primarySoft,
    onPrimaryContainer: colors.navy,
    secondary: colors.navy,
    secondaryContainer: '#E0E7FF',
    onSecondaryContainer: colors.navy,
    background: colors.bg,
    surface: colors.card,
    surfaceVariant: colors.greySoft,
    onSurface: colors.text,
    onSurfaceVariant: colors.muted,
    outline: colors.border,
    error: colors.danger,
    elevation: { ...MD3LightTheme.colors.elevation, level1: '#FFFFFF', level2: '#F8FAFF' },
  },
};

export type Tone = 'success' | 'danger' | 'warning' | 'info' | 'neutral' | 'primary';

export function toneColors(tone: Tone): { fg: string; bg: string } {
  switch (tone) {
    case 'success':
      return { fg: colors.success, bg: colors.successSoft };
    case 'danger':
      return { fg: colors.danger, bg: colors.dangerSoft };
    case 'warning':
      return { fg: colors.warning, bg: colors.warningSoft };
    case 'info':
      return { fg: colors.info, bg: colors.infoSoft };
    case 'primary':
      return { fg: colors.primary, bg: colors.primarySoft };
    default:
      return { fg: colors.muted, bg: colors.greySoft };
  }
}

export function statusTone(status: string): Tone {
  switch (status) {
    case 'PAID':
    case 'COMPLETED':
    case 'ACTIVE':
      return status === 'ACTIVE' ? 'primary' : 'success';
    case 'OVERDUE':
    case 'CANCELLED':
      return status === 'CANCELLED' ? 'neutral' : 'danger';
    case 'PENDING':
    case 'PARTIALLY_PAID':
    case 'PENDING_APPROVAL':
      return 'warning';
    case 'APPROVED':
      return 'info';
    default:
      return 'neutral';
  }
}
