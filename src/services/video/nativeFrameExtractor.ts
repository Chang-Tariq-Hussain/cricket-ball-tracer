import { requireNativeModule } from 'expo';

export interface NativeVideoInfo {
  width: number;
  height: number;
  rotation: number;
  mimeType: string;
  /** Every frame's presentation time, ascending. */
  timestampsUs: number[];
}

export interface NativeFrame {
  timestampUs: number;
  uri: string | null;
  width: number;
  height: number;
  error: string | null;
}

/** Contract of the Kotlin module in modules/frame-extractor. */
export interface NativeFrameExtractor {
  inspect(uri: string): Promise<NativeVideoInfo>;
  /** Starts a forward-only decoding session and returns its id. All decoding shares one thread. */
  open(uri: string, timestampsUs: number[], directory: string, maxDimension: number): Promise<number>;
  nextBatch(sessionId: number, limit: number): Promise<NativeFrame[]>;
  close(sessionId: number): Promise<void>;
}

let module: NativeFrameExtractor | undefined;
const native = () => (module ??= requireNativeModule<NativeFrameExtractor>('FrameExtractor'));

// Loaded on first use so that a build without the module only fails on this feature.
export const nativeFrameExtractor: NativeFrameExtractor = {
  inspect: (uri) => native().inspect(uri),
  open: (uri, timestamps, directory, maxDimension) => native().open(uri, timestamps, directory, maxDimension),
  nextBatch: (id, limit) => native().nextBatch(id, limit),
  close: (id) => native().close(id),
};
