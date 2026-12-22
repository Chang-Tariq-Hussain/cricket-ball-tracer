import type { SqlDatabase } from '@/services/database/database';

export const THEME_PREFERENCES = ['dark', 'light', 'system'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export class SettingsRepository {
  constructor(private readonly db: SqlDatabase) {}

  async getTheme(): Promise<ThemePreference> {
    const row = await this.db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', ['theme']);
    return THEME_PREFERENCES.find((option) => option === row?.value) ?? 'dark';
  }

  async setTheme(theme: ThemePreference): Promise<void> {
    await this.db.runAsync(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ['theme', theme],
    );
  }
}
