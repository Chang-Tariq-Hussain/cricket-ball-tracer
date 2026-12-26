/**
 * Tracking works in "frame heights": y is 0..1 and x is scaled by the aspect ratio,
 * so a distance means the same in both directions.
 */
export interface Point {
  x: number;
  y: number;
}

export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const toSpace = (p: Point, aspect: number): Point => ({ x: p.x * aspect, y: p.y });

export function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
}

export type CameraView = 'side' | 'front' | 'other';
