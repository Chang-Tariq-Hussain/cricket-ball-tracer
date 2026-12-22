export interface Palette {
  background: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  blue: string;
  green: string;
  danger: string;
  onAccent: string;
}

export const palettes: Record<'dark' | 'light', Palette> = {
  dark: {
    background: '#0D0F13',
    surface: '#171A21',
    surfaceAlt: '#20242D',
    border: '#2C313C',
    text: '#F4F6FA',
    textMuted: '#A3ABBA',
    blue: '#2FD3FF',
    green: '#4CF59A',
    danger: '#FF7A85',
    onAccent: '#06131A',
  },
  light: {
    background: '#F4F6F9',
    surface: '#FFFFFF',
    surfaceAlt: '#E9EDF3',
    border: '#D3D9E3',
    text: '#12151B',
    textMuted: '#525B6B',
    // Darker accents keep text contrast readable on light surfaces.
    blue: '#006C93',
    green: '#087443',
    danger: '#B42333',
    onAccent: '#FFFFFF',
  },
};

export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32 } as const;
export const radius = { sm: 8, md: 14, lg: 20, pill: 999 } as const;
export const type = {
  title: { fontSize: 24, fontWeight: '800' },
  heading: { fontSize: 17, fontWeight: '700' },
  body: { fontSize: 15, fontWeight: '400' },
  caption: { fontSize: 13, fontWeight: '400' },
} as const;
export const MIN_TOUCH = 48;
