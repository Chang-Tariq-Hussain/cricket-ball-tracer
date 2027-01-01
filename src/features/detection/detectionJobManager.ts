import { mean, watchStalls } from '@/features/validation/performance';
import { snapshot } from '@/features/validation/runs';
import { validationStorage } from '@/features/validation/validationStorage';
import { trackingView } from '@/features/validation/videoInfo';
import type { CameraView } from '@/features/tracking/space';
import type { FrameResult, Grid, Size } from '@/types/detection';
import type { FrameRecord } from '@/types/frames';

import type { BallDetectionService } from './ballDetectionService';
import type { Crop } from './focusedSearch';
import { detectionStorage } from './detectionStorage';
import { sameObject } from './zoom';

/** Results are saved this often, so little is lost if the app is closed. */
const BATCH_SIZE = 5;
/** 2: results carry body pose and movement. */
const RESULT_VERSION = 2;

export interface DetectionJob {
  projectId: string | null;
  status: 'idle' | 'running' | 'pausing' | 'paused' | 'completed' | 'failed';
  done: number;
  failed: number;
  total: number;
  msPerFrame: number | null;
  error: string | null;
}

const IDLE: DetectionJob = { projectId: null, status: 'idle', done: 0, failed: 0, total: 0, msPerFrame: null, error: null };

export interface DetectionInput {
  projectId: string;
  frames: FrameRecord[];
  video: Size;
  grid: Grid;
  /** Look again, closer up, as each frame is detected. */
  zoom?: boolean;
  /** Needed to keep a copy of the run for later comparison. */
  view?: CameraView;
}

const previousOf = (frames: FrameRecord[], frame: FrameRecord) => frames[frames.indexOf(frame) - 1];

/** Runs one batch at a time, holding one frame image in memory (natively) at once. */
export class DetectionJobManager {
  private snapshot: DetectionJob = IDLE;
  private listeners = new Set<() => void>();
  private task: Promise<void> | null = null;
  private stopRequested = false;

  constructor(private readonly service: BallDetectionService) {}

  getSnapshot = (): DetectionJob => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get busy(): boolean {
    return this.task !== null;
  }

  whenIdle(): Promise<void> {
    return this.task ?? Promise.resolve();
  }

  /**
   * Starts or continues: frames already detected with the same model and tiling
   * are skipped, and failed ones are tried again.
   */
  run(input: DetectionInput): void {
    if (this.task) return;
    this.stopRequested = false;
    this.update({ ...IDLE, projectId: input.projectId, status: 'running' });
    this.task = this.process(input)
      .catch((error: unknown) => {
        this.update({ status: 'failed', error: error instanceof Error ? error.message : 'Detection failed.' });
      })
      .finally(() => {
        this.task = null;
      });
  }

  pause(): void {
    if (this.snapshot.status === 'running') {
      this.stopRequested = true;
      this.update({ status: 'pausing' });
    }
  }

  /** Stops and discards this project's model results. Labels are kept. */
  async cancel(projectId: string): Promise<void> {
    if (this.snapshot.projectId === projectId) {
      this.pause();
      await this.whenIdle();
      this.update(IDLE);
    }
    await detectionStorage.removeResults(projectId);
  }

  /**
   * Looks again, closer up, at the planned places and adds what is found. The
   * whole-frame candidates are kept; an earlier second search is replaced.
   */
  async focus(input: DetectionInput, plan: Crop[]): Promise<{ crops: number; added: number; ms: number }> {
    if (this.task) return { crops: 0, added: 0, ms: 0 };
    const work = (async () => {
      const started = Date.now();
      const existing = await detectionStorage.results(input.projectId);
      const changed: FrameResult[] = [];
      let added = 0;
      let failures = 0;
      for (const { index, region } of plan) {
        const frame = input.frames[index];
        const result = frame && existing.get(frame.frameIndex);
        if (!frame || result?.status !== 'ok') continue;
        try {
          const whole = result.detections.filter((d) => !d.focused);
          const fresh = (await this.service.detectArea(frame, input.video, region)).filter((d) =>
            whole.every((w) => !sameObject(w.box, d.box, frame.width / frame.height)),
          );
          added += fresh.length;
          changed.push({ ...result, detections: [...whole, ...fresh] });
        } catch {
          failures++;
        }
      }
      if (changed.length) {
        await detectionStorage.append(input.projectId, changed);
        await detectionStorage.markFocused(input.projectId);
        await this.keep(input).catch(() => undefined);
      }
      const ms = Date.now() - started;
      const memory = await this.service.memory();
      await validationStorage
        .addPerformance(input.projectId, {
          kind: 'focused',
          date: Date.now(),
          device: memory?.device ?? 'Unknown device',
          emulator: memory?.emulator ?? false,
          frames: changed.length + failures,
          failures,
          totalMs: ms,
          perFrameMs: changed.length ? ms / changed.length : null,
          detectMs: null,
          poseMs: null,
          sceneMs: null,
          peakMemoryMb: memory?.usedMb ?? null,
          longestStallMs: 0,
        })
        .catch(() => undefined);
      return { crops: changed.length, added, ms };
    })();
    this.task = work.then(
      () => undefined,
      () => undefined,
    ).finally(() => {
      this.task = null;
    });
    return work;
  }

  /** Detects a single frame and saves the result with the current run. */
  async detectOne(input: DetectionInput, frame: FrameRecord): Promise<void> {
    if (this.task) return;
    const work = (async () => {
      await this.prepare(input);
      const before = previousOf(input.frames, frame);
      const known = await detectionStorage.results(input.projectId);
      const zoom = input.zoom ? { previous: (before && known.get(before.frameIndex)?.detections) || [] } : undefined;
      await detectionStorage.append(input.projectId, [await this.service.detect(frame, input.video, input.grid, before, zoom)]);
    })();
    this.task = work.catch(() => undefined).finally(() => {
      this.task = null;
    });
    await work;
  }

  private async prepare({ projectId, grid, zoom = false }: DetectionInput): Promise<void> {
    const model = await this.service.load();
    const run = await detectionStorage.run(projectId);
    if (run?.modelId !== model.id || run.grid !== grid || (run.zoom ?? false) !== zoom || run.version !== RESULT_VERSION) {
      await detectionStorage.startRun(projectId, { modelId: model.id, grid, zoom, version: RESULT_VERSION });
    }
  }

  private async process(input: DetectionInput): Promise<void> {
    await this.prepare(input);
    const existing = await detectionStorage.results(input.projectId);
    const usable = input.frames.filter((f) => f.localUri);
    const todo = usable.filter((f) => existing.get(f.frameIndex)?.status !== 'ok');
    let done = usable.length - todo.length;
    let failed = 0;
    let latency = 0;
    let measured = 0;
    this.update({ total: usable.length, done });
    const started = Date.now();
    const stopWatching = watchStalls();
    const times = { detect: [] as number[], scene: [] as number[], pose: [] as number[] };
    let memory = await this.service.memory();
    let peak = memory?.usedMb ?? null;

    for (let start = 0; start < todo.length && !this.stopRequested; start += BATCH_SIZE) {
      const results: FrameResult[] = [];
      for (const frame of todo.slice(start, start + BATCH_SIZE)) {
        if (this.stopRequested) break;
        try {
          const before = previousOf(input.frames, frame);
          const earlier = before && (results.find((r) => r.frameIndex === before.frameIndex) ?? existing.get(before.frameIndex));
          const zoom = input.zoom ? { previous: earlier?.detections ?? [] } : undefined;
          const result = await this.service.detect(frame, input.video, input.grid, before, zoom);
          latency += result.latencyMs;
          measured++;
          done++;
          results.push(result);
          times.detect.push(result.latencyMs);
          if (result.sceneMs !== undefined) times.scene.push(result.sceneMs);
          if (result.poseMs !== undefined) times.pose.push(result.poseMs);
        } catch (error) {
          failed++;
          results.push({
            frameIndex: frame.frameIndex,
            timestampMs: frame.timestampMs,
            status: 'failed' as const,
            error: error instanceof Error ? error.message : 'Detection failed.',
            latencyMs: 0,
            detections: [],
          });
        }
        this.update({ done, failed, msPerFrame: measured ? latency / measured : null });
        memory = (await this.service.memory()) ?? memory;
        if (memory) peak = Math.max(peak ?? 0, memory.usedMb);
      }
      if (results.length) await detectionStorage.append(input.projectId, results);
    }

    const totalMs = Date.now() - started;
    const longestStallMs = stopWatching();
    if (measured + failed > 0) {
      // Timings are a record, not a result: failing to save them must not fail the run.
      await validationStorage
        .addPerformance(input.projectId, {
          date: Date.now(),
          device: memory?.device ?? 'Unknown device',
          emulator: memory?.emulator ?? false,
          frames: measured + failed,
          failures: failed,
          totalMs,
          perFrameMs: totalMs / (measured + failed),
          detectMs: mean(times.detect),
          poseMs: mean(times.pose),
          sceneMs: mean(times.scene),
          peakMemoryMb: peak,
          longestStallMs,
        })
        .catch(() => undefined);
    }
    if (done + failed === usable.length) await this.keep(input).catch(() => undefined);

    if (done + failed < usable.length) this.update({ status: 'paused' });
    else if (failed) this.update({ status: 'failed', error: `${failed} frame(s) failed.` });
    else this.update({ status: 'completed' });
  }

  /** Keeps a copy of the finished run, so another model's run cannot overwrite it. */
  private async keep({ projectId, frames, view, grid, zoom }: DetectionInput): Promise<void> {
    const model = await this.service.model();
    const usable = frames.filter((f) => f.localUri);
    const first = usable[0];
    if (!model || !first || !view) return;
    const results = await detectionStorage.results(projectId);
    const { view: said } = await validationStorage.meta(projectId);
    const input = {
      frames: usable,
      results,
      aspect: first.width / first.height,
      view: trackingView(said, view),
      modelId: model.id,
      modelName: model.name,
      grid,
      zoom,
      focused: (await detectionStorage.run(projectId))?.focused,
    };
    await validationStorage.saveRun(projectId, snapshot(input, Date.now()).run);
  }

  private update(change: Partial<DetectionJob>): void {
    this.snapshot = { ...this.snapshot, ...change };
    this.listeners.forEach((listener) => listener());
  }
}
