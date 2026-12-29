import { requireNativeModule } from 'expo';

export interface NativeObject {
  classIndex: number;
  score: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NativeScene {
  latencyMs: number;
  /** The pose model's share of latencyMs. */
  poseMs?: number;
  people: { score: number; box: number[]; keypoints: number[] }[];
  shift: number[];
  /** One per box asked about; -1 when there was no previous frame. */
  motion: number[];
}

/** Contract of the Kotlin module in modules/ball-detector. */
export interface NativeBallDetector {
  load(modelUri: string): Promise<{ inputSize: number; classCount: number }>;
  /** `area` is [x, y, width, height] to search only that part; empty searches the whole frame. */
  detect(imageUri: string, minScore: number, grid: number, area?: number[]): Promise<{ latencyMs: number; objects: NativeObject[] }>;
  analyze(imageUri: string, previousUri: string | null, boxes: number[][]): Promise<NativeScene>;
  memory(): Promise<{ usedMb: number; device: string; emulator: boolean }>;
  release(): Promise<void>;
}

let module: NativeBallDetector | undefined;
const native = () => (module ??= requireNativeModule<NativeBallDetector>('BallDetector'));

export const nativeBallDetector: NativeBallDetector = {
  load: (uri) => native().load(uri),
  detect: (uri, minScore, grid, area = []) => native().detect(uri, minScore, grid, area),
  analyze: (uri, previous, boxes) => native().analyze(uri, previous, boxes),
  memory: () => native().memory(),
  release: () => native().release(),
};
