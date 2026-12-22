import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import type { ThemePreference } from '@/features/settings/settingsRepository';

import { palettes, type Palette } from './tokens';

interface Theme {
  scheme: 'dark' | 'light';
  colors: Palette;
  preference: ThemePreference;
  setPreference(next: ThemePreference): void;
}

const Context = createContext<Theme | null>(null);

interface Props {
  initialPreference: ThemePreference;
  onChange?: (next: ThemePreference) => Promise<void>;
  children: ReactNode;
}

export function ThemeProvider({ initialPreference, onChange, children }: Props) {
  const [preference, setState] = useState(initialPreference);
  const system = useColorScheme();
  const scheme = preference === 'system' ? (system === 'light' ? 'light' : 'dark') : preference;

  const value = useMemo<Theme>(
    () => ({
      scheme,
      colors: palettes[scheme],
      preference,
      setPreference(next) {
        setState(next);
        // If saving fails the choice still applies until the app closes.
        onChange?.(next).catch(() => undefined);
      },
    }),
    [scheme, preference, onChange],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useTheme(): Theme {
  const theme = useContext(Context);
  if (!theme) throw new Error('useTheme must be used inside ThemeProvider');
  return theme;
}
