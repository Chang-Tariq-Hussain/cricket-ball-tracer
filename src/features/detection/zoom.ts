/**
 * Looking again, closer up, as part of detection. The whole frame is shrunk to
 * the model's 640 pixels, so a small ball can end up a few pixels wide. Crops of
 * about 640 frame pixels keep the extracted detail. ml/contract.py mirrors this,
 * so the same rule can be measured on labelled frames.
 */
import type { BoundingBox, Detection, Size } from '@/types/detection';

/** A candidate this sure is not looked at again. */
export const SURE = 0.6;
/** A previous frame's candidate below this is not worth following. */
const FOLLOW = 0.15;
export const MAX_CROPS = 3;
const IOU = 0.45;

const area = (b: BoundingBox) => b.width * b.height;
const shared = (a: BoundingBox, b: BoundingBox) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** Two boxes for one object; the same rule as Detections.same in Kotlin. */
export function sameObject(a: BoundingBox, b: BoundingBox, aspect: number): boolean {
  const both = shared(a, b);
  if (both / (area(a) + area(b) - both) >= IOU) return true;
  const small = Math.min(area(a), area(b));
  if (small < 0.3 * Math.max(area(a), area(b))) return false;
  if (both >= 0.7 * small) return true;
  const side = Math.min(a.width * aspect, a.height, b.width * aspect, b.height);
  const dx = (a.x + a.width / 2 - b.x - b.width / 2) * aspect;
  const dy = a.y + a.height / 2 - b.y - b.height / 2;
  return Math.hypot(dx, dy) < 0.35 * side;
}

/**
 * Where to look again: around this frame's unsure candidates, then around where
 * the previous frame's candidates were. Empty when a crop would add no detail.
 */
export function zoomRegions(found: Detection[], previous: Detection[], frame: Size, inputSize: number): BoundingBox[] {
  const longer = Math.max(frame.width, frame.height);
  const side = Math.min(inputSize, longer / 2);
  if (side <= 0) return [];
  const width = Math.min(1, side / frame.width);
  const height = Math.min(1, side / frame.height);
  const byScore = (list: Detection[]) => [...list].sort((a, b) => b.confidence - a.confidence);
  const seeds = [
    ...byScore(found.filter((d) => d.confidence < SURE)).slice(0, 2),
    ...byScore(previous.filter((d) => d.confidence >= FOLLOW && !found.some((f) => f.confidence >= SURE))).slice(0, 2),
  ];
  const regions: BoundingBox[] = [];
  for (const { box } of seeds) {
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    // Already well inside a crop that will be searched.
    if (regions.some((r) => Math.abs(x - r.x - r.width / 2) < r.width / 4 && Math.abs(y - r.y - r.height / 2) < r.height / 4)) continue;
    const within = (v: number, size: number) => Math.min(1 - size, Math.max(0, v - size / 2));
    regions.push({ x: within(x, width), y: within(y, height), width, height });
    if (regions.length === MAX_CROPS) break;
  }
  return regions;
}

/** One list, best first, with one box per object. */
export function merge(whole: Detection[], closer: Detection[], aspect: number): Detection[] {
  const kept: Detection[] = [];
  for (const d of [...whole, ...closer].sort((a, b) => b.confidence - a.confidence)) {
    if (!kept.some((k) => sameObject(k.box, d.box, aspect))) kept.push(d);
  }
  return kept;
}
