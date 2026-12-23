import type { ExtractionJob, ExtractionOptions } from '@/types/frames';

import { ExtractionError, MAX_FRAMES, type FrameExtractionService, type FrameSession } from './frameExtractionService';
import type { FrameStorageService } from './frameStorageService';

const BATCH_SIZE = 10;
const SPACE_RESERVE_BYTES = 200 * 1024 * 1024;

export type JobStatus = 'idle' | 'preparing' | 'running' | 'pausing' | 'paused' | 'completed' | 'failed';

export interface JobSnapshot {
  projectId: string | null;
  status: JobStatus;
  /** Frames saved successfully. */
  saved: number;
  failed: number;
  total: number;
  elapsedMs: number;
  framesPerSecond: number | null;
  remainingMs: number | null;
  error: string | null;
}

const IDLE: JobSnapshot = {
  projectId: null,
  status: 'idle',
  saved: 0,
  failed: 0,
  total: 0,
  elapsedMs: 0,
  framesPerSecond: null,
  remainingMs: null,
  error: null,
};

export interface JobSource {
  id: string;
  sourceVideoUri: string;
}

/**
 * Runs at most one extraction, pulling small batches from the decoder. Every
 * batch is written to disk before the next is requested, so a pause, crash or
 * restart loses at most one batch.
 */
export class ProcessingJobManager {
  private snapshot: JobSnapshot = IDLE;
  private listeners = new Set<() => void>();
  private task: Promise<void> | null = null;
  private stopRequested = false;
  /** A start that has not reached disk yet, so that Retry repeats it. */
  private pending: { projectId: string; options: ExtractionOptions } | null = null;

  constructor(
    private readonly extraction: FrameExtractionService,
    private readonly storage: FrameStorageService,
    /** Told whether a project now has a complete set of frames. */
    private readonly onFramesChanged: (projectId: string, complete: boolean) => Promise<void> = async () => {},
    private readonly now: () => number = Date.now,
  ) {}

  getSnapshot = (): JobSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get busy(): boolean {
    return this.task !== null;
  }

  /** Resolves when the current run has stopped. */
  whenIdle(): Promise<void> {
    return this.task ?? Promise.resolve();
  }

  /** Replaces any frames already extracted for this project. */
  start(source: JobSource, options: ExtractionOptions): Promise<void> {
    if (this.task) return this.run(source, options);
    this.pending = { projectId: source.id, options };
    return this.run(source, options);
  }

  /** Continues after a pause, failure or restart, and retries frames that failed. */
  resume(source: JobSource): Promise<void> {
    return this.run(source, this.pending?.projectId === source.id ? this.pending.options : null);
  }

  pause(): void {
    if (this.snapshot.status === 'running' || this.snapshot.status === 'preparing') {
      this.stopRequested = true;
      this.update({ status: 'pausing' });
    }
  }

  /** Stops if running and deletes this project's frames. The source video is never touched. */
  async cancel(projectId: string): Promise<void> {
    if (this.snapshot.projectId === projectId) {
      this.pause();
      await this.whenIdle();
    }
    await this.storage.remove(projectId);
    await this.onFramesChanged(projectId, false);
    if (this.pending?.projectId === projectId) this.pending = null;
    if (this.snapshot.projectId === projectId) this.update(IDLE);
  }

  private run(source: JobSource, options: ExtractionOptions | null): Promise<void> {
    if (this.task) return Promise.reject(new ExtractionError('Another extraction is still running. Pause it first.'));
    this.stopRequested = false;
    this.update({ ...IDLE, projectId: source.id, status: 'preparing' });
    this.task = this.process(source, options)
      .catch((error: unknown) => {
        this.update({
          status: 'failed',
          remainingMs: null,
          error: error instanceof Error && error.message ? error.message : 'Frame extraction failed.',
        });
      })
      .finally(() => {
        this.task = null;
      });
    return Promise.resolve();
  }

  private async process(source: JobSource, options: ExtractionOptions | null): Promise<void> {
    const video = await this.extraction.readVideo(source.sourceVideoUri);
    let job: ExtractionJob;
    let done = new Set<number>();
    let previousMs = 0;

    if (options) {
      const plan = this.extraction.plan(source.id, video, options);
      if (plan.job.targets.length === 0) throw new ExtractionError('There are no frames in that time range.');
      if (plan.job.targets.length > MAX_FRAMES) {
        throw new ExtractionError(`That is ${plan.job.targets.length} frames. Choose a shorter range or sample fewer (limit ${MAX_FRAMES}).`);
      }
      // Checked before anything is deleted.
      this.requireSpace(plan.estimatedBytes);
      await this.onFramesChanged(source.id, false);
      await this.storage.create(plan.job); // Replaces any earlier frames.
      this.pending = null;
      job = plan.job;
    } else {
      const state = await this.storage.load(source.id);
      if (!state) throw new ExtractionError('There is no extraction to resume. Start a new one.');
      job = state.job;
      previousMs = state.elapsedMs;
      done = new Set(state.frames.filter((f) => f.extractionStatus === 'ok').map((f) => f.frameIndex));
    }

    const targets = job.targets.filter((t) => !done.has(t.frameIndex));
    let saved = done.size;
    let failed = 0;
    let processed = 0;
    const started = this.now();
    let checkpoint = started;
    this.update({ total: job.targets.length, saved, elapsedMs: previousMs });

    let session: FrameSession | null = null;
    try {
      if (targets.length > 0 && !this.stopRequested) {
        session = await this.extraction.openSession(
          source.sourceVideoUri,
          job,
          targets,
          video.timestampsUs[0]!,
          this.storage.directoryUri(source.id),
        );
        if (!this.stopRequested) this.update({ status: 'running' });
      }
      while (session && processed < targets.length && !this.stopRequested) {
        this.requireSpace(0);
        const frames = await session.next(BATCH_SIZE);
        if (frames.length === 0) throw new ExtractionError('The decoder returned no frames.');
        const time = this.now();
        await this.storage.append(source.id, { elapsedMs: time - checkpoint, frames });
        checkpoint = time;
        processed += frames.length;
        const ok = frames.filter((f) => f.extractionStatus === 'ok').length;
        saved += ok;
        failed += frames.length - ok;
        const runMs = time - started;
        // Too few samples give a wild estimate, so show none until there are ten.
        const rate = processed >= 10 && runMs > 0 ? (processed * 1000) / runMs : null;
        this.update({
          saved,
          failed,
          elapsedMs: previousMs + runMs,
          framesPerSecond: rate,
          remainingMs: rate ? ((targets.length - processed) / rate) * 1000 : null,
        });
      }
    } finally {
      await session?.close().catch(() => undefined);
    }

    if (processed < targets.length) {
      this.update({ status: 'paused', remainingMs: null });
    } else if (failed > 0) {
      this.update({ status: 'failed', remainingMs: null, error: `${failed} frame(s) could not be decoded.` });
    } else {
      await this.onFramesChanged(source.id, true);
      this.update({ status: 'completed', remainingMs: null });
    }
  }

  private requireSpace(extraBytes: number): void {
    const free = this.storage.freeBytes();
    if (free !== null && free < extraBytes + SPACE_RESERVE_BYTES) {
      throw new ExtractionError('Not enough free space. Free some storage, sample fewer frames or use a smaller size.');
    }
  }

  private update(change: Partial<JobSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    this.listeners.forEach((listener) => listener());
  }
}
