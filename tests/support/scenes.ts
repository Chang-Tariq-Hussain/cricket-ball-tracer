/**
 * Made-up deliveries for testing the tracking rules. They are not video, and say
 * nothing about how accurate the app is on real footage.
 */
import type { Detection, FrameResult, Person } from '@/types/detection';

export const ASPECT = 16 / 9;
export const FPS = 30;

type XY = [number, number];

/** A standing body; `wrist` places the right hand, in frame heights. */
export function body(x: number, wrist: XY = [x + 0.05, 0.55], ankleShift = 0): Person {
  const at = ([px, py]: XY) => ({ x: px / ASPECT, y: py, score: 0.9 });
  const shoulder: XY = [x + 0.03, 0.4];
  const points: XY[] = [
    [x, 0.33], [x, 0.32], [x, 0.32], [x, 0.32], [x, 0.32],
    [x - 0.03, 0.4], shoulder,
    [x - 0.06, 0.48], [(shoulder[0] + wrist[0]) / 2, (shoulder[1] + wrist[1]) / 2],
    [x - 0.07, 0.56], wrist,
    [x - 0.02, 0.55], [x + 0.02, 0.55],
    [x - 0.02, 0.66], [x + 0.02 + ankleShift / 2, 0.66],
    [x - 0.02, 0.78], [x + 0.02 + ankleShift, 0.78],
  ];
  return { score: 0.9, box: { x: (x - 0.1) / ASPECT, y: 0.28, width: 0.2 / ASPECT, height: 0.52 }, keypoints: points.map(at) };
}

export function candidate(id: string, [x, y]: XY, confidence: number, size = 0.02, motion?: number): Detection {
  const box = { x: (x - size / 2) / ASPECT, y: y - size / 2, width: size / ASPECT, height: size };
  return { id, ballClass: 'cricket-ball', confidence, box, centerX: 0, centerY: 0, timestampMs: 0, motion };
}

export function scene(count: number, make: (i: number) => { detections?: Detection[]; people?: Person[]; shift?: XY }) {
  const frames = Array.from({ length: count }, (_, i) => ({ frameIndex: i, timestampMs: Math.round((i * 1000) / FPS) }));
  const results = new Map<number, FrameResult>(
    frames.map(({ frameIndex, timestampMs }, i) => {
      const made = make(i);
      return [
        frameIndex,
        {
          frameIndex,
          timestampMs,
          status: 'ok',
          error: null,
          latencyMs: 1,
          detections: made.detections ?? [],
          people: made.people ?? [],
          shift: { x: (made.shift?.[0] ?? 0) / ASPECT, y: made.shift?.[1] ?? 0 },
        },
      ];
    }),
  );
  return { frames, results, aspect: ASPECT, view: 'side' as const };
}
