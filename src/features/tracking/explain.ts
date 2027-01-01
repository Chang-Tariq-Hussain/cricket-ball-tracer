/**
 * Why each of the model's boxes on a frame was used or not. The raw boxes are
 * never changed: this only reads them next to what tracking decided.
 */
import type { Detection } from '@/types/detection';

import { candidatesFor, contextFor, type Delivery, type DeliveryInput } from './delivery';
import { fixtures, onBody, PER_FRAME } from './tracker';

export interface Verdict {
  detection: Detection;
  /** chosen: it is the ball shown. kept: passed the filters, not chosen. removed: filtered out. */
  status: 'chosen' | 'kept' | 'removed';
  reason: string;
}

export function explain(input: DeliveryInput, delivery: Delivery): (frame: number) => Verdict[] {
  const context = contextFor(input);
  const candidates = candidatesFor(input);
  const considered = candidates.filter((c) => delivery.gateMs === null || c.manual || c.timeMs >= delivery.gateMs);
  const fixed = new Set([...fixtures(considered, context, input.view)].map((c) => c.id));
  return (frame) => {
    const record = input.frames[frame];
    if (!record) return [];
    const label = input.annotations?.get(record.frameIndex);
    const ranked = candidates
      .filter((c) => c.frame === frame && !fixed.has(c.id))
      .sort((a, b) => b.score - a.score)
      .map((c) => c.id);
    const detections = [...(input.results.get(record.frameIndex)?.detections ?? [])].sort((a, b) => b.confidence - a.confidence);
    return detections.map((detection): Verdict => {
      const say = (status: Verdict['status'], reason: string): Verdict => ({ detection, status, reason });
      const ball = delivery.balls[frame]!;
      if (label?.noBall) return say('removed', 'you marked this frame as having no ball');
      if (label?.rejected.includes(detection.id)) return say('removed', 'you rejected it');
      if (label?.boxes.length) return say('removed', 'your own box is used on this frame');
      if (detection.id === ball.detectionId) {
        return say('chosen', ball.state === 'uncertain' ? 'on the tracked path, but that path is uncertain' : 'moves like the ball across frames');
      }
      if (delivery.gateMs !== null && record.timestampMs < delivery.gateMs) return say('removed', 'before the ball is released');
      if (fixed.has(detection.id)) return say('removed', 'stays on one spot of the background, like a logo or mark');
      if (ranked.indexOf(detection.id) >= PER_FRAME) return say('removed', `weaker than ${PER_FRAME} others on this frame`);
      if (delivery.setAside.some((t) => t.points.some((p) => p.id === detection.id))) {
        return say('removed', 'moves on a path that does not follow the delivery');
      }
      const point = candidates.find((c) => c.id === detection.id);
      if (point && onBody([point, point, point], context) > 0) return say('kept', 'not chosen: it is beside a knee or foot');
      return say('kept', 'not chosen: it does not fit the ball’s movement');
    });
  };
}
