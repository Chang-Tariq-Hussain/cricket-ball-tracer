import * as SQLite from 'expo-sqlite';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { BallDetectionService } from '@/features/detection/ballDetectionService';
import { DetectionJobManager } from '@/features/detection/detectionJobManager';
import { expoFrameStorage } from '@/features/frames/expoFrameStorage';
import { FrameExtractionService } from '@/features/frames/frameExtractionService';
import type { FrameStorageService } from '@/features/frames/frameStorageService';
import { ProcessingJobManager } from '@/features/frames/processingJobManager';
import { VideoMetadataService } from '@/features/frames/videoMetadataService';
import { ProjectRepository } from '@/features/projects/projectRepository';
import { ProjectService } from '@/features/projects/projectService';
import { SettingsRepository, type ThemePreference } from '@/features/settings/settingsRepository';
import { migrate } from '@/services/database/database';
import { nativeBallDetector } from '@/services/detector/nativeBallDetector';
import { expoProjectFiles } from '@/services/storage/expoProjectFiles';
import type { ProjectFiles } from '@/services/storage/projectFiles';
import { nativeFrameExtractor } from '@/services/video/nativeFrameExtractor';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { ThemeProvider } from '@/theme/ThemeProvider';

interface Services {
  projects: ProjectService;
  files: ProjectFiles;
  extraction: FrameExtractionService;
  frames: FrameStorageService;
  jobs: ProcessingJobManager;
  detector: BallDetectionService;
  detection: DetectionJobManager;
  settings: SettingsRepository;
}

interface Ready extends Services {
  theme: ThemePreference;
}

const Context = createContext<Services | null>(null);

async function start(): Promise<Ready> {
  const db = await SQLite.openDatabaseAsync('cricket-ball-tracer.db');
  await migrate(db);
  const projects = new ProjectService(new ProjectRepository(db), expoProjectFiles);
  await projects.cleanUp().catch(() => undefined); // Housekeeping must never block the app.
  const settings = new SettingsRepository(db);
  const extraction = new FrameExtractionService(new VideoMetadataService(nativeFrameExtractor), nativeFrameExtractor);
  const jobs = new ProcessingJobManager(extraction, expoFrameStorage, (id, complete) =>
    projects.setStatus(id, complete ? 'frames-ready' : 'awaiting-detection'),
  );
  const detector = new BallDetectionService(nativeBallDetector);
  const detection = new DetectionJobManager(detector);
  return { detector, detection, projects, files: expoProjectFiles, extraction, frames: expoFrameStorage, jobs, settings, theme: await settings.getTheme() };
}

/** Opens local storage, then provides services and the saved theme. */
export function AppServicesProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState<Ready | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    start().then(setReady, () => setFailed(true));
  }, []);
  useEffect(load, [load]);

  // Android may reclaim the decoder in the background, so pause cleanly first.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'background' || !ready) return;
      ready.jobs.pause();
      ready.detection.pause();
      // Free the model's memory while the app is out of sight.
      ready.detection.whenIdle().then(() => ready.detector.release());
    });
    return () => subscription.remove();
  }, [ready]);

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
