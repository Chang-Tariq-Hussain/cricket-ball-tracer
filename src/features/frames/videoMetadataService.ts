import type { NativeFrameExtractor } from '@/services/video/nativeFrameExtractor';

export interface SourceVideo {
  width: number;
  height: number;
  rotation: number;
  mimeType: string;
  /** Raw presentation times, used to ask the decoder for frames. */
  timestampsUs: number[];
  /** Time of the last frame, from the first. */
  lastFrameMs: number;
  /** Average over the file; phone video is often not constant. */
  averageFps: number | null;
}

export class VideoMetadataService {
  constructor(private readonly extractor: NativeFrameExtractor) {}

  async read(uri: string): Promise<SourceVideo> {
    const info = await this.extractor.inspect(uri);
    const first = info.timestampsUs[0] ?? 0;
    const lastFrameMs = ((info.timestampsUs.at(-1) ?? first) - first) / 1000;
    return {
      ...info,
      lastFrameMs,
      averageFps: lastFrameMs > 0 ? ((info.timestampsUs.length - 1) * 1000) / lastFrameMs : null,
    };
  }
}
