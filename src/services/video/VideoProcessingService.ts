/**
 * Contracts for Phase 2 onwards. There are deliberately no implementations:
 * the app must not present placeholder output as real detection or speed.
 * Native (Kotlin) modules can implement these behind a TypeScript adapter.
 */
import type { BallType } from '@/types/project';
import type { BallDetection, Trajectory } from '@/types/trajectory';

export interface FrameSamplingOptions {
  framesPerSecond?: number;
  startMs?: number;
  endMs?: number;
}

/** A decoded frame held on disk or natively, never as pixels in JS memory. */
export interface FrameRef {
  frameIndex: number;
  timestampMs: number;
  uri: string;
  width: number;
  height: number;
}

export interface FrameExtractor {
  extractFrames(videoUri: string, options: FrameSamplingOptions, signal?: AbortSignal): AsyncIterable<FrameRef>;
}

/** Future OpenCV pre-processing. */
export interface FrameProcessor {
  process(frame: FrameRef): Promise<FrameRef>;
}

/** Future on-device LiteRT / YOLO engine. */
export interface BallDetector {
  load(ballType: BallType): Promise<void>;
  detect(frame: FrameRef): Promise<BallDetection[]>;
  dispose(): Promise<void>;
}

export interface BallTracker {
  track(detections: readonly BallDetection[]): Promise<Trajectory>;
}

export interface PitchCalibration {
  /** Two image points a known real-world distance apart. */
  pointA: { x: number; y: number };
  pointB: { x: number; y: number };
  distanceMetres: number;
}

export interface SpeedEstimate {
  kmh: number;
  uncertaintyKmh: number;
}

export interface SpeedEstimator {
  estimate(trajectory: Trajectory, calibration: PitchCalibration): Promise<SpeedEstimate | null>;
}

/** Future native Android rendering / export. */
export interface VideoRenderer {
  render(videoUri: string, trajectory: Trajectory, outputUri: string, signal?: AbortSignal): Promise<void>;
}

export interface VideoProcessingService {
  frames: FrameExtractor;
  processor: FrameProcessor;
  detector: BallDetector;
  tracker: BallTracker;
  speed: SpeedEstimator;
  renderer: VideoRenderer;
}
