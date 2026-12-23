import type { Sampling } from '@/types/frames';

/**
 * Picks frame indices from the real timestamps. Sampling never changes a
 * timestamp and never invents a frame: for each sampling instant it takes the
 * first frame at or after it, so sparse stretches yield fewer frames.
 */
export function selectFrames(
  timestampsUs: readonly number[],
  sampling: Sampling,
  startMs = 0,
  endMs: number | null = null,
): number[] {
  const first = timestampsUs[0];
  if (first === undefined) return [];
  // Half a millisecond of slack absorbs rounding in the displayed range.
  const start = startMs * 1000 - 500;
  const end = endMs === null ? Infinity : endMs * 1000 + 500;
  const inRange: number[] = [];
  timestampsUs.forEach((time, index) => {
    const relative = time - first;
    if (relative >= start && relative <= end) inRange.push(index);
  });
  if (sampling.mode === 'every') return inRange;

  const step = sampling.mode === 'interval' ? sampling.intervalMs * 1000 : 1_000_000 / sampling.framesPerSecond;
  if (!(step > 0) || inRange.length === 0) return [];

  const origin = timestampsUs[inRange[0]!]!;
  const picked: number[] = [];
  let slot = 0;
  for (const index of inRange) {
    const elapsed = timestampsUs[index]! - origin;
    if (elapsed >= slot * step - 500) {
      picked.push(index);
      slot = Math.floor((elapsed + 500) / step) + 1;
    }
  }
  return picked;
}
