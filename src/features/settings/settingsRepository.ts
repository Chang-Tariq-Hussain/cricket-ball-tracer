import type { SqlDatabase } from '@/services/database/database';
import type { Grid } from '@/types/detection';

export const THEME_PREFERENCES = ['dark', 'light', 'system'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export class SettingsRepository {
  constructor(private readonly db: SqlDatabase) {}

  async getTheme(): Promise<ThemePreference> {
    const value = await this.get('theme');
    return THEME_PREFERENCES.find((option) => option === value) ?? 'dark';
  }

  setTheme(theme: ThemePreference): Promise<void> {
    return this.set('theme', theme);
  }

  /** Lowest model confidence that is shown. */
  async getThreshold(): Promise<number> {
    const value = Number((await this.get('detectionThreshold')) ?? NaN);
    return value > 0 && value < 1 ? value : 0.3;
  }

  setThreshold(threshold: number): Promise<void> {
    return this.set('detectionThreshold', String(threshold));
  }

  async getGrid(): Promise<Grid> {
    const value = await this.get('detectionGrid');
    return value === '2' ? 2 : value === '3' ? 3 : 1;
  }

  setGrid(grid: Grid): Promise<void> {
    return this.set('detectionGrid', String(grid));
  }

  /** On unless the user turned it off. */
  async getZoom(): Promise<boolean> {
    return (await this.get('detectionZoom')) !== 'off';
  }

  setZoom(on: boolean): Promise<void> {
    return this.set('detectionZoom', on ? 'on' : 'off');
  }

  private async get(key: string): Promise<string | null> {
    const row = await this.db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', [key]);
    return row?.value ?? null;
  }

  private async set(key: string, value: string): Promise<void> {
    await this.db.runAsync(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      [key, value],
    );
  }
}
