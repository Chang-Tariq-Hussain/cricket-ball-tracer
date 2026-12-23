import type { NativeFrame, NativeFrameExtractor } from '@/services/video/nativeFrameExtractor';
import type { ExtractionJob, ExtractionOptions } from '@/types/frames';

import { selectFrames } from './frameSamplingService';
import type { StoredFrame } from './frameStorageService';
import type { SourceVideo, VideoMetadataService } from './videoMetadataService';

/** Kept low so one extraction cannot fill a phone; about 12 s of 240 fps video. */
export const MAX_FRAMES = 3000;

export class ExtractionError extends Error {}

export interface ExtractionPlan {
  video: SourceVideo;
  job: ExtractionJob;
  estimatedBytes: number;
}

export interface FrameSession {
  next(limit: number): Promise<StoredFrame[]>;
  close(): Promise<void>;
}

export class FrameExtractionService {
  constructor(
    private readonly metadata: VideoMetadataService,
    private readonly extractor: NativeFrameExtractor,
  ) {}

  readVideo(uri: string): Promise<SourceVideo> {
    return this.metadata.read(uri);
  }

  plan(projectId: string, video: SourceVideo, options: ExtractionOptions): ExtractionPlan {
    const indices = selectFrames(video.timestampsUs, options.sampling, options.startMs, options.endMs);
    const longest = Math.max(video.width, video.height);
    const scale = options.maxDimension > 0 && longest > options.maxDimension ? options.maxDimension / longest : 1;
    return {
      video,
      // A deliberately generous JPEG estimate of a third of a byte per pixel.
      estimatedBytes: Math.ceil(indices.length * video.width * video.height * scale * scale * 0.33),
      job: {
        version: 1,
        projectId,
        options,
        sourceFrameCount: video.timestampsUs.length,
        targets: indices.map((frameIndex) => ({ frameIndex, timestampUs: video.timestampsUs[frameIndex]! })),
      },
    };
  }

  /** Decodes only the given targets. Timestamps are reported from the first frame of the video. */
  async openSession(
    videoUri: string,
    job: ExtractionJob,
    targets: ExtractionJob['targets'],
    firstTimestampUs: number,
    directory: string,
  ): Promise<FrameSession> {
    const id = await this.extractor.open(
      videoUri,
      targets.map((t) => t.timestampUs),
      directory,
      job.options.maxDimension,
    );
    let position = 0;
    const toRecord = (frame: NativeFrame): StoredFrame => {
      const target = targets[position++]!;
      return {
        frameId: `${job.projectId}:${target.frameIndex}`,
        projectId: job.projectId,
        frameIndex: target.frameIndex,
        timestampMs: (target.timestampUs - firstTimestampUs) / 1000,
        width: frame.width,
        height: frame.height,
        fileName: frame.uri ? frame.uri.slice(frame.uri.lastIndexOf('/') + 1) : null,
        extractionStatus: frame.uri ? 'ok' : 'failed',
      };
    };
    return {
      next: async (limit) => (await this.extractor.nextBatch(id, limit)).map(toRecord),
      close: () => this.extractor.close(id),
    };
  }

  /** The single frame closest to a time, saved into `directory`. */
  async frameAt(videoUri: string, timestampMs: number, directory: string, maxDimension = 0): Promise<NativeFrame> {
    const video = await this.metadata.read(videoUri);
    const first = video.timestampsUs[0]!;
    const wanted = first + timestampMs * 1000;
    const time = video.timestampsUs.reduce((best, t) => (Math.abs(t - wanted) < Math.abs(best - wanted) ? t : best), first);
    const id = await this.extractor.open(videoUri, [time], directory, maxDimension);
    try {
      const [frame] = await this.extractor.nextBatch(id, 1);
      if (!frame?.uri) throw new ExtractionError('That frame could not be decoded.');
      return frame;
    } finally {
      await this.extractor.close(id);
    }
  }
}
