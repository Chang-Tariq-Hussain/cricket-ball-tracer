import { analyseDelivery, type Delivery, type DeliveryInput } from '@/features/tracking/delivery';
import { BODY, point, torsoLength } from '@/features/tracking/bowler';
import { distance, toSpace, type CameraView } from '@/features/tracking/space';
import type { BoundingBox, FrameAnnotation, FrameResult } from '@/types/detection';

import app from '../../../app.json';
import type { SavedRun, Truth } from './metrics';

export const APP_VERSION: string = app.expo.version;

export interface RunInput {
  frames: { frameIndex: number; timestampMs: number }[];
  results: ReadonlyMap<number, FrameResult>;
  aspect: number;
  view: CameraView;
  modelId: string;
  modelName: string;
  grid: number;
  focused?: boolean;
  zoom?: boolean;
  /** Set for a run that uses what the user marked: the pitch and the release. */
  hints?: Pick<DeliveryInput, 'calibration' | 'releaseFrame' | 'releasePoint' | 'picks' | 'arm'>;
}

function nearLeg(box: BoundingBox, result: FrameResult, aspect: number): boolean {
  const at = toSpace({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, aspect);
  return (result.people ?? []).some((person) => {
    const reach = torsoLength(person, aspect) * 0.45;
    return [BODY.leftKnee, BODY.rightKnee, BODY.leftAnkle, BODY.rightAnkle].some((i) => {
      const leg = point(person, i, aspect);
      return leg !== null && distance(leg, at) < reach;
    });
  });
}

/** Tracking is run without labels, so it is never marked against its own answers. */
export function snapshot(input: RunInput, createdAt: number): { run: SavedRun; delivery: Delivery } {
  const { frames, results, aspect, view } = input;
  const delivery = analyseDelivery({ frames, results, aspect, view, ...input.hints });
  const run: SavedRun = {
    modelId: input.modelId,
    modelName: input.modelName,
    appVersion: APP_VERSION,
    grid: input.grid,
    focused: input.focused ?? false,
    zoom: input.zoom ?? false,
    createdAt,
    guided: !!input.hints,
    // A marked release cannot also be used to score the release estimate.
    releaseMs: input.hints ? null : (delivery.release?.timeMs ?? null),
    frames: frames.flatMap(({ frameIndex }, i) => {
      const result = results.get(frameIndex);
      if (result?.status !== 'ok') return [];
      const ball = delivery.balls[i]!;
      return [
        {
          frameIndex,
          ms: result.latencyMs,
          candidates: result.detections.map((d) => ({
            box: d.box,
            confidence: d.confidence,
            nearLeg: nearLeg(d.box, result, aspect),
            focused: d.focused ?? false,
          })),
          tracked: ball.state === 'confirmed' || ball.state === 'uncertain' ? ball.box : null,
          state: ball.state,
        },
      ];
    }),
  };
  return { run, delivery };
}

/** Only frames where the user said where the ball is, or that there is none. */
export function truthsFrom(annotations: ReadonlyMap<number, FrameAnnotation>): Map<number, Truth> {
  return new Map(
    [...annotations.values()]
      .filter((a) => a.noBall || a.boxes.length)
      .map((a) => [a.frameIndex, { frameIndex: a.frameIndex, boxes: a.boxes.map((b) => b.box) }]),
  );
}
