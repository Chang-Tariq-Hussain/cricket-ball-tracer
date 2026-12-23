import type { ExtractionJob, FrameRecord } from '@/types/frames';

/** A record as stored: the file name only, so the app directory can move. */
export type StoredFrame = Omit<FrameRecord, 'localUri'> & { fileName: string | null };

export interface StoredChunk {
  elapsedMs: number;
  frames: StoredFrame[];
}

export interface ExtractionState {
  job: ExtractionJob;
  /** One entry per processed target, in time order. A retry replaces the earlier failure. */
  frames: FrameRecord[];
  elapsedMs: number;
}

/**
 * Indexed manifest: job.json is written once and each batch adds one small file,
 * so progress survives a crash without rewriting a large document.
 */
export interface FrameStorageService {
  directoryUri(projectId: string): string;
  load(projectId: string): Promise<ExtractionState | null>;
  create(job: ExtractionJob): Promise<void>;
  append(projectId: string, chunk: StoredChunk): Promise<void>;
  remove(projectId: string): Promise<void>;
  freeBytes(): number | null;
}

export function mergeChunks(chunks: readonly StoredChunk[], resolve: (fileName: string) => string) {
  const byIndex = new Map<number, FrameRecord>();
  let elapsedMs = 0;
  for (const chunk of chunks) {
    elapsedMs += chunk.elapsedMs;
    for (const { fileName, ...frame } of chunk.frames) {
      byIndex.set(frame.frameIndex, { ...frame, localUri: fileName ? resolve(fileName) : null });
    }
  }
  return { elapsedMs, frames: [...byIndex.values()].sort((a, b) => a.frameIndex - b.frameIndex) };
}
