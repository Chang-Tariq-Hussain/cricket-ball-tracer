/**
 * Where to look again, closer up, after the release. The model sees a small part
 * of the picture enlarged, which makes a small ball bigger. These crops only add
 * candidates: the whole-picture ones stay, and the tracker decides as before.
 */
import type { Delivery } from '@/features/tracking/delivery';
import type { BoundingBox } from '@/types/detection';

/** Sides of the crop, as shares of the frame height. It widens the longer the ball is unseen. */
const BASE = 0.3;
const GROW = 0.04;
const MAX = 0.6;
const FOR_MS = 1500;

export interface Crop {
  /** Position in the frame list. */
  index: number;
  region: BoundingBox;
}

interface At {
  i: number;
  x: number;
  y: number;
}

export function planSearch(delivery: Delivery, times: number[], aspect: number): Crop[] {
  const seen: At[] = delivery.balls.flatMap((b, i) =>
    b.box && b.state !== 'predicted' ? [{ i, x: (b.box.x + b.box.width / 2) * aspect, y: b.box.y + b.box.height / 2 }] : [],
  );
  const release = delivery.release;
  const startMs = release?.timeMs ?? (seen[0] ? times[seen[0].i]! : null);
  if (startMs === null) return [];
  const origin = release ? { x: release.at.x, y: release.at.y } : seen[0]!;
  const startIndex = times.findIndex((t) => t >= startMs);

  return times.flatMap((time, index): Crop[] => {
    if (time < startMs || time - startMs > FOR_MS || delivery.balls[index]!.state === 'confirmed') return [];
    const before = seen.filter((s) => s.i < index);
    const after = seen.find((s) => s.i > index);
    const last = before[before.length - 1];
    const prior = before[before.length - 2];
    let centre: { x: number; y: number };
    if (last && after) {
      const share = (index - last.i) / (after.i - last.i);
      centre = { x: last.x + (after.x - last.x) * share, y: last.y + (after.y - last.y) * share };
    } else if (last && prior) {
      const ahead = (index - last.i) / (last.i - prior.i);
      centre = { x: last.x + (last.x - prior.x) * ahead, y: last.y + (last.y - prior.y) * ahead };
    } else centre = last ?? origin;
    // Wider the longer it is unseen, and the faster it was last moving.
    const since = time - times[last?.i ?? startIndex]!;
    const step = last && prior ? Math.hypot(last.x - prior.x, last.y - prior.y) / (times[last.i]! - times[prior.i]! || 1) : 0;
    const side = Math.min(MAX, BASE + (Math.max(0, since) / 33) * GROW + step * Math.max(0, Math.min(since, 200)) * 0.25);
    const width = Math.min(1, side / aspect);
    const within = (v: number, size: number) => Math.min(1 - size, Math.max(0, v - size / 2));
    return [{ index, region: { x: within(centre.x / aspect, width), y: within(centre.y, side), width, height: side } }];
  });
}
