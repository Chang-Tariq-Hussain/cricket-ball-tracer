import Constants from 'expo-constants';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { AppText } from '@/components/AppText';
import { Card, InfoRow, Screen } from '@/components/Layout';
import { OptionGroup } from '@/components/OptionGroup';
import { useServices } from '@/services/AppServices';
import { useTheme } from '@/theme/ThemeProvider';
import { formatBytes, UNKNOWN } from '@/utils/format';

import { THEME_PREFERENCES, type ThemePreference } from './settingsRepository';

const THEME_LABELS: Record<ThemePreference, string> = { dark: 'Dark', light: 'Light', system: 'System' };

export function SettingsScreen() {
  const { projects, files } = useServices();
  const { preference, setPreference } = useTheme();
  const [storage, setStorage] = useState<{ count: number; used: number; free: number | null } | null>(null);
  const [failed, setFailed] = useState(false);

  useFocusEffect(
    useCallback(() => {
      Promise.all([projects.list(), files.usedBytes()]).then(
        ([list, used]) => setStorage({ count: list.length, used, free: files.freeBytes() }),
        () => setFailed(true),
      );
    }, [projects, files]),
  );

  const pending = failed ? UNKNOWN : 'Calculating…';

  return (
    <Screen>
      <OptionGroup label="Theme" options={THEME_PREFERENCES} labels={THEME_LABELS} value={preference} onChange={setPreference} />

      <Card>
        <AppText variant="heading">Units</AppText>
        <InfoRow label="Default speed unit" value="km/h" />
        <AppText variant="caption" tone="muted">
          Speed estimation is not available yet.
        </AppText>
      </Card>

      <Card>
        <AppText variant="heading">Storage</AppText>
        <InfoRow label="Projects" value={storage ? String(storage.count) : pending} />
        <InfoRow label="Used by projects" value={storage ? formatBytes(storage.used) : pending} />
        <InfoRow label="Free on device" value={storage ? formatBytes(storage.free) : pending} />
      </Card>

      <Card>
        <AppText variant="heading">About</AppText>
        <InfoRow label="App version" value={Constants.expoConfig?.version ?? UNKNOWN} />
        <AppText tone="muted">
          Cricket Ball Tracer keeps your bowling videos on this device. Nothing is uploaded. Ball detection runs on your phone once you import a model. Tracking and speed estimates
          are planned for future updates.
        </AppText>
      </Card>
    </Screen>
  );
}
