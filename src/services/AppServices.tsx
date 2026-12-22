import * as SQLite from 'expo-sqlite';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

import { ProjectRepository } from '@/features/projects/projectRepository';
import { ProjectService } from '@/features/projects/projectService';
import { SettingsRepository, type ThemePreference } from '@/features/settings/settingsRepository';
import { migrate } from '@/services/database/database';
import { expoProjectFiles } from '@/services/storage/expoProjectFiles';
import type { ProjectFiles } from '@/services/storage/projectFiles';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { ThemeProvider } from '@/theme/ThemeProvider';

interface Services {
  projects: ProjectService;
  files: ProjectFiles;
}

interface Ready extends Services {
  settings: SettingsRepository;
  theme: ThemePreference;
}

const Context = createContext<Services | null>(null);

async function start(): Promise<Ready> {
  const db = await SQLite.openDatabaseAsync('cricket-ball-tracer.db');
  await migrate(db);
  const projects = new ProjectService(new ProjectRepository(db), expoProjectFiles);
  await projects.cleanUp().catch(() => undefined); // Housekeeping must never block the app.
  const settings = new SettingsRepository(db);
  return { projects, files: expoProjectFiles, settings, theme: await settings.getTheme() };
}

/** Opens local storage, then provides services and the saved theme. */
export function AppServicesProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState<Ready | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    start().then(setReady, () => setFailed(true));
  }, []);
  useEffect(load, [load]);

  if (!ready) {
    return (
      <ThemeProvider initialPreference="dark">
        {failed ? (
          <ErrorState
            title="Could not open local storage"
            message="Free up some space on your device, then try again."
            onRetry={() => {
              setFailed(false);
              load();
            }}
          />
        ) : (
          <LoadingState label="Starting…" />
        )}
      </ThemeProvider>
    );
  }

  return (
    <Context.Provider value={ready}>
      <ThemeProvider initialPreference={ready.theme} onChange={(theme) => ready.settings.setTheme(theme)}>
        {children}
      </ThemeProvider>
    </Context.Provider>
  );
}

export function useServices(): Services {
  const services = useContext(Context);
  if (!services) throw new Error('useServices must be used inside AppServicesProvider');
  return services;
}
