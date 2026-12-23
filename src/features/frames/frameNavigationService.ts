import type { FrameRecord } from '@/types/frames';

export const clampPosition = (position: number, count: number): number =>
  count === 0 ? 0 : Math.min(count - 1, Math.max(0, Math.round(position)));

/** Index of the extracted frame closest in time. Frames must be in time order. */
export function nearestPosition(frames: readonly FrameRecord[], timestampMs: number): number {
  let low = 0;
  let high = frames.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (frames[middle]!.timestampMs < timestampMs) low = middle + 1;
    else high = middle;
  }
  const before = frames[low - 1];
  return before && timestampMs - before.timestampMs <= frames[low]!.timestampMs - timestampMs ? low - 1 : Math.max(0, low);
}
