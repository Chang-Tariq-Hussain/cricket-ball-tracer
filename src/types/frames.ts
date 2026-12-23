export type ExtractionStatus = 'ok' | 'failed';

export interface FrameRecord {
  frameId: string;
  projectId: string;
  /** Presentation time from the start of the video, as recorded. */
  timestampMs: number;
  /** Position among all frames of the source video, not among the extracted ones. */
  frameIndex: number;
  width: number;
  height: number;
  localUri: string | null;
  extractionStatus: ExtractionStatus;
}

export type Sampling =
  | { mode: 'every' }
  | { mode: 'interval'; intervalMs: number }
  | { mode: 'rate'; framesPerSecond: number };

export interface ExtractionOptions {
  sampling: Sampling;
  startMs: number;
  /** null means the end of the video. */
  endMs: number | null;
  /** Longest side of saved frames; 0 keeps the original size. */
  maxDimension: number;
}

/** What was asked for. Written once when a job starts. */
export interface ExtractionJob {
  version: 1;
  projectId: string;
  options: ExtractionOptions;
  sourceFrameCount: number;
  targets: { frameIndex: number; timestampUs: number }[];
}
