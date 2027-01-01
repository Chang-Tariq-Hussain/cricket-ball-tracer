import { Directory, File, Paths } from 'expo-file-system';

import type { NativeBallDetector, NativeObject } from '@/services/detector/nativeBallDetector';
import { readJson, writeJson } from '@/services/storage/json';
import { BALL_CLASSES, type BallClass, type BoundingBox, type Detection, type FrameResult, type Grid, type ModelInfo, type Size } from '@/types/detection';
import type { FrameRecord } from '@/types/frames';

import { merge, zoomRegions } from './zoom';

/** Kept low so the confidence slider can be changed without running the model again. */
export const MIN_STORED_SCORE = 0.05;

export class DetectionError extends Error {}

const folder = () => new Directory(Paths.document, 'models');

/** The class list is decided by the model's output size; anything else is refused. */
export function classesFor(classCount: number): readonly BallClass[] | null {
  if (classCount === BALL_CLASSES.length) return BALL_CLASSES;
  return classCount === 1 ? ['cricket-ball'] : null;
}

/** The video's size turned the same way up as its extracted frames. */
export function orient(video: Size, frame: Size): Size {
  return video.width > video.height === frame.width > frame.height ? video : { width: video.height, height: video.width };
}

function toDetection(o: NativeObject, id: string, model: ModelInfo, timestampMs: number, original: Size): Detection {
  return {
    id,
    ballClass: model.classes[o.classIndex] ?? model.classes[0]!,
    confidence: o.score,
    box: { x: o.x, y: o.y, width: o.width, height: o.height },
    centerX: (o.x + o.width / 2) * original.width,
    centerY: (o.y + o.height / 2) * original.height,
    timestampMs,
  };
}

/** Overlap as a share of the area both boxes cover. */
export function overlap(a: BoundingBox, b: BoundingBox): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  const both = width * height;
  return both / (a.width * a.height + b.width * b.height - both);
}

/** Owns the one imported model and runs it on extracted frames. */
export class BallDetectionService {
  private loadedId: string | null = null;

  constructor(
    private readonly native: NativeBallDetector,
    private readonly now: () => number = Date.now,
  ) {}

  async model(): Promise<ModelInfo | null> {
    const info = await readJson<ModelInfo>(new File(folder(), 'model.json'));
    return info && new File(folder(), `${info.id}.tflite`).exists ? info : null;
  }

  /** Copies the file in and checks it loads. The previous model is kept if it does not. */
  async importModel(source: File, name: string): Promise<ModelInfo> {
    folder().create({ intermediates: true, idempotent: true });
    const id = `model-${this.now()}`;
    const target = new File(folder(), `${id}.tflite`);
    await source.copy(target);
    try {
      this.loadedId = null;
      const loaded = await this.native.load(target.uri);
      const classes = classesFor(loaded.classCount);
      if (!classes) {
        throw new DetectionError(
          `This model detects ${loaded.classCount} kinds of object. It is not a cricket ball model (which has 1 or 3).`,
        );
      }
      const previous = await this.model();
      const info: ModelInfo = { id, name, classes, inputSize: loaded.inputSize, sizeBytes: target.size ?? 0 };
      await writeJson(folder(), 'model.json', info);
      if (previous) new File(folder(), `${previous.id}.tflite`).delete();
      this.loadedId = id;
      return info;
    } catch (error) {
      if (target.exists) target.delete();
      throw error;
    }
  }

  async removeModel(): Promise<void> {
    await this.release();
    if (folder().exists) folder().delete();
  }

  async load(): Promise<ModelInfo> {
    const info = await this.model();
    if (!info) throw new DetectionError('No ball detection model has been imported.');
    if (this.loadedId !== info.id) {
      this.loadedId = null;
      await this.native.load(new File(folder(), `${info.id}.tflite`).uri);
      this.loadedId = info.id;
    }
    return info;
  }

  /** null when the device cannot say. */
  memory(): Promise<{ usedMb: number; device: string; emulator: boolean } | null> {
    return this.native.memory().catch(() => null);
  }

  async release(): Promise<void> {
    this.loadedId = null;
    await this.native.release().catch(() => undefined);
  }

  async detect(
    frame: FrameRecord, video: Size, grid: Grid, previous?: FrameRecord,
    /** Set to look again, closer up; carries the previous frame's candidates. */
    zoom?: { previous: Detection[] },
  ): Promise<FrameResult> {
    const model = await this.load();
    if (!frame.localUri) throw new DetectionError('This frame has no image.');
    const output = await this.native.detect(frame.localUri, MIN_STORED_SCORE, grid);
    const original = orient(video, frame);
    const result: FrameResult = {
      frameIndex: frame.frameIndex,
      timestampMs: frame.timestampMs,
      status: 'ok',
      error: null,
      latencyMs: output.latencyMs,
      detections: output.objects.map((o, n) =>
        toDetection(o, `${model.id}-${frame.frameIndex}-${grid}-${n}`, model, frame.timestampMs, original),
      ),
    };
    if (zoom) await this.lookCloser(result, frame, video, model, zoom.previous);
    await this.addScene(result, frame.localUri, previous?.localUri ?? null);
    return result;
  }

  /** The closer look only adds to what the whole frame gave, so its failure is not the frame's. */
  private async lookCloser(result: FrameResult, frame: FrameRecord, video: Size, model: ModelInfo, previous: Detection[]) {
    const regions = zoomRegions(result.detections, previous, frame, model.inputSize);
    if (!regions.length) return;
    try {
      const output = await this.native.detect(
        frame.localUri!,
        MIN_STORED_SCORE,
        1,
        regions.flatMap((r) => [r.x, r.y, r.width, r.height]),
      );
      const original = orient(video, frame);
      const closer = output.objects.map((o, n) => ({
        ...toDetection(o, `${model.id}-${frame.frameIndex}-zoom-${n}`, model, frame.timestampMs, original),
        zoomed: true,
      }));
      result.latencyMs += output.latencyMs;
      result.detections = merge(result.detections, closer, frame.width / frame.height);
    } catch {
      // Keep the whole-frame result.
    }
  }

  /** Searches one part of a frame; boxes are still relative to the whole frame. */
  async detectArea(frame: FrameRecord, video: Size, area: BoundingBox): Promise<Detection[]> {
    const model = await this.load();
    if (!frame.localUri) throw new DetectionError('This frame has no image.');
    const output = await this.native.detect(frame.localUri, MIN_STORED_SCORE, 1, [area.x, area.y, area.width, area.height]);
    const original = orient(video, frame);
    return output.objects.map((o, n) => ({
      ...toDetection(o, `${model.id}-${frame.frameIndex}-crop-${n}`, model, frame.timestampMs, original),
      focused: true,
    }));
  }

  /** Body pose and movement help tracking, but detection still counts if they fail. */
  private async addScene(result: FrameResult, uri: string, previousUri: string | null): Promise<void> {
    try {
      const scene = await this.native.analyze(
        uri,
        previousUri,
        result.detections.map(({ box }) => [box.x, box.y, box.width, box.height]),
      );
      result.people = scene.people.map((p) => ({
        score: p.score,
        box: { x: p.box[0]!, y: p.box[1]!, width: p.box[2]!, height: p.box[3]! },
        keypoints: Array.from({ length: p.keypoints.length / 3 }, (_, i) => ({
          x: p.keypoints[i * 3]!,
          y: p.keypoints[i * 3 + 1]!,
          score: p.keypoints[i * 3 + 2]!,
        })),
      }));
      result.shift = { x: scene.shift[0]!, y: scene.shift[1]! };
      result.sceneMs = scene.latencyMs;
      result.poseMs = scene.poseMs;
      result.detections.forEach((d, i) => {
        if ((scene.motion[i] ?? -1) >= 0) d.motion = scene.motion[i];
      });
    } catch (error) {
      result.sceneError = error instanceof Error ? error.message : 'Pose analysis failed.';
    }
  }
}
