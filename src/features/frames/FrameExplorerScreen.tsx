import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Alert } from 'react-native';

import { Button } from '@/components/Button';
import { Screen } from '@/components/Layout';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { VideoPanel } from '@/features/video-preview/VideoPanel';
import { useServices } from '@/services/AppServices';
import type { ExtractionOptions } from '@/types/frames';
import type { Project } from '@/types/project';

import { ExtractionSetup } from './ExtractionSetup';
import { nearestPosition } from './frameNavigationService';
import type { ExtractionState } from './frameStorageService';
import { FrameViewer } from './FrameViewer';
import { JobProgress } from './JobProgress';
import type { JobSnapshot } from './processingJobManager';
import type { SourceVideo } from './videoMetadataService';

/** What to show for saved data when no job for this project is in memory, e.g. after a restart. */
function fromDisk(projectId: string, state: ExtractionState): JobSnapshot {
  const saved = state.frames.filter((f) => f.extractionStatus === 'ok').length;
  const failed = state.frames.length - saved;
  const total = state.job.targets.length;
  const status = saved === total ? 'completed' : failed > 0 && state.frames.length === total ? 'failed' : 'paused';
  const error = status === 'failed' ? `${failed} frame(s) could not be decoded.` : null;
  return { projectId, status, saved, failed, total, elapsedMs: state.elapsedMs, framesPerSecond: null, remainingMs: null, error };
}

export function FrameExplorerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { projects, extraction, frames: storage, jobs } = useServices();
  const liveJob = useSyncExternalStore(jobs.subscribe, jobs.getSnapshot);

  const [project, setProject] = useState<Project | null>(null);
  const [video, setVideo] = useState<SourceVideo | null>(null);
  const [state, setState] = useState<ExtractionState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [position, setPosition] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ seconds: number } | null>(null);
  const videoPositionMs = useRef(0);

  const mine = liveJob.projectId === id ? liveJob : null;
  const running = mine?.status === 'preparing' || mine?.status === 'running' || mine?.status === 'pausing';

  useEffect(() => {
    let current = true;
    (async () => {
      const found = await projects.find(id);
      if (!found) throw new Error('This project no longer exists.');
      const info = await extraction.readVideo(found.sourceVideoUri);
      if (!current) return;
      setProject(found);
      setVideo(info);
    })().catch((cause: unknown) => {
      if (current) setError(cause instanceof Error ? cause.message : 'The video could not be read.');
    });
    return () => {
      current = false;
    };
  }, [id, projects, extraction, attempt]);

  // Re-read the manifest on status changes, after the first batch, then every 100 frames.
  const processed = mine ? mine.saved + mine.failed : 0;
  const progressKey = mine ? `${mine.status}:${processed > 0}:${Math.floor(processed / 100)}` : 'none';
  useEffect(() => {
    let current = true;
    storage.load(id).then((loaded) => current && setState(loaded), () => undefined);
    return () => {
      current = false;
    };
  }, [id, storage, progressKey]);

  useEffect(() => {
    if (!running) return;
    activateKeepAwakeAsync('extraction').catch(() => undefined);
    return () => {
      deactivateKeepAwake('extraction').catch(() => undefined);
    };
  }, [running]);

  const report = useCallback((cause: unknown) => {
    Alert.alert('Extraction', cause instanceof Error ? cause.message : 'Something went wrong.');
  }, []);

  if (error) {
    return (
      <ErrorState
        title="Frames unavailable"
        message={error}
        onRetry={() => {
          setError(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  if (!project || !video) return <LoadingState label="Reading frame timestamps…" />;

  const shown = mine && mine.status !== 'idle' ? mine : state ? fromDisk(id, state) : null;
  const records = state?.frames ?? [];

  const start = (options: ExtractionOptions) => {
    const begin = () => {
      setPosition(0);
      setState(null);
      jobs.start(project, options).catch(report);
    };
    if (!state) return begin();
    Alert.alert('Replace frames?', 'The frames already extracted for this project will be deleted.', [
      { text: 'Keep them', style: 'cancel' },
      { text: 'Replace', style: 'destructive', onPress: begin },
    ]);
  };

  const discard = () =>
    Alert.alert('Delete extracted frames?', 'Your video and project are kept.', [
      { text: 'Keep frames', style: 'cancel' },
      {
        text: 'Delete frames',
        style: 'destructive',
        onPress: () => {
          jobs
            .cancel(id)
            .then(() => setState(null))
            .catch(report);
        },
      },
    ]);

  return (
    <Screen>
      <VideoPanel
        uri={project.sourceVideoUri}
        width={project.videoWidth}
        height={project.videoHeight}
        duration={project.videoDuration}
        onPosition={(seconds) => {
          videoPositionMs.current = seconds * 1000;
        }}
        seekRequest={seekRequest}
      />

      {shown && shown.status !== 'completed' ? (
        <JobProgress job={shown} onPause={() => jobs.pause()} onResume={() => jobs.resume(project).catch(report)} onCancel={discard} />
      ) : null}

      <FrameViewer
        frames={records}
        position={position}
        onMove={setPosition}
        onShowInVideo={(timestampMs) => setSeekRequest({ seconds: timestampMs / 1000 })}
      />
      {records.length > 1 ? (
        <Button
          label="Jump to the frame at the video position"
          variant="secondary"
          onPress={() => setPosition(nearestPosition(records, videoPositionMs.current))}
        />
      ) : null}

      {!running ? (
        <ExtractionSetup
          makePlan={(options) => extraction.plan(id, video, options)}
          position={() => videoPositionMs.current}
          onStart={start}
          disabled={jobs.busy}
        />
      ) : null}
      {!running && state ? <Button label="Delete extracted frames" variant="danger" icon="trash-outline" onPress={discard} /> : null}
    </Screen>
  );
}
