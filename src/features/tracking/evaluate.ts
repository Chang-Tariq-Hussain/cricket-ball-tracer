/** Compares "take the most confident box" with tracking, against the user's own labels. */
import type { BoundingBox, FrameAnnotation } from '@/types/detection';

import { analyseDelivery, type DeliveryInput } from './delivery';
import { distance, toSpace } from './space';

export interface Score {
  /** Labelled balls that were found. */
  found: number;
  /** Positions reported where there is no ball. */
  false: number;
  missed: number;
  /** null when it cannot be worked out. */
  precision: number | null;
  recall: number | null;
}

export interface Comparison {
  frames: number;
  withoutBall: number;
  singleFrame: Score;
  tracking: Score;
}

export function compare(input: DeliveryInput, threshold: number): Comparison {
  const labels = input.annotations ?? new Map<number, FrameAnnotation>();
  // Tracking must not see the answers it is being marked against.
  const tracked = analyseDelivery({ ...input, annotations: undefined }).balls;
  const tally = () => ({ found: 0, false: 0, missed: 0 });
  const single = tally();
  const tracking = tally();
  let frames = 0;
  let withoutBall = 0;

  const centre = (box: BoundingBox) => toSpace({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, input.aspect);
  const judge = (score: ReturnType<typeof tally>, truth: BoundingBox[], said: BoundingBox | null) => {
    const hit = said !== null && truth.some((t) => distance(centre(t), centre(said)) <= Math.max(t.height, t.width * input.aspect, 0.02));
    if (hit) score.found++;
    else {
      if (said) score.false++;
      if (truth.length) score.missed++;
    }
  };

  input.frames.forEach(({ frameIndex }, i) => {
    const label = labels.get(frameIndex);
    const result = input.results.get(frameIndex);
    if (!label || !result || (!label.noBall && !label.boxes.length)) return;
    frames++;
    if (label.noBall) withoutBall++;
    const truth = label.boxes.map((b) => b.box);
    const top = result.detections.filter((d) => d.confidence >= threshold).sort((a, b) => b.confidence - a.confidence)[0];
    judge(single, truth, top?.box ?? null);
    // A predicted position is not a detection.
    const ball = tracked[i]!;
    judge(tracking, truth, ball.state === 'confirmed' || ball.state === 'uncertain' ? ball.box : null);
  });

  const rates = (s: ReturnType<typeof tally>): Score => ({
    ...s,
    precision: s.found + s.false ? s.found / (s.found + s.false) : null,
    recall: s.found + s.missed ? s.found / (s.found + s.missed) : null,
  });
  return { frames, withoutBall, singleFrame: rates(single), tracking: rates(tracking) };
}
