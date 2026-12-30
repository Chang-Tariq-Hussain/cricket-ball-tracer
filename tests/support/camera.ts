/**
 * A made-up pinhole camera looking at a made-up delivery in three dimensions.
 * It gives exact ground truth for the geometry; it says nothing about real footage.
 */
import { PITCH_WIDTH_M, type Calibration } from '@/features/scene/pitch';
import type { Detection, FrameResult } from '@/types/detection';

type Vec = [number, number, number];
export type ViewName = 'side' | 'bowler-end' | 'batter-end';

export const LENGTH_YD = 22;
export const LENGTH_M = 22 * 0.9144;

const CAMERAS: Record<ViewName, { eye: Vec; look: Vec; aspect: number; focal: number }> = {
  side: { eye: [-17, 10, 3], look: [1.5, 10, 0.8], aspect: 16 / 9, focal: 1.2 },
  'bowler-end': { eye: [2.3, -7, 3], look: [1.5, 11, 0], aspect: 9 / 16, focal: 1.3 },
  'batter-end': { eye: [0.7, 27, 3], look: [1.5, 9, 0], aspect: 9 / 16, focal: 1.3 },
};

const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec): Vec => {
  const n = Math.hypot(...a);
  return [a[0] / n, a[1] / n, a[2] / n];
};
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

export function camera(name: ViewName) {
  const { eye, look, aspect, focal } = CAMERAS[name];
  const forward = unit(minus(look, eye));
  const right = unit(cross(forward, [0, 0, 1]));
  const down = cross(forward, right);
  /** World metres to 0..1 of the frame, and depth. */
  const project = (p: Vec) => {
    const d = minus(p, eye);
    const depth = dot(d, forward);
    return { x: 0.5 + (focal * dot(d, right)) / depth / aspect, y: 0.5 + (focal * dot(d, down)) / depth, depth };
  };
  const calibration = (noise = 0): Calibration => ({
    frameIndex: 0,
    lengthYards: LENGTH_YD,
    corners: ([[0, 0, 0], [PITCH_WIDTH_M, 0, 0], [PITCH_WIDTH_M, LENGTH_M, 0], [0, LENGTH_M, 0]] as Vec[]).map((c, i) => {
      const { x, y } = project(c);
      return { x: x + (i % 2 ? noise : -noise) / aspect, y: y + (i < 2 ? noise : -noise) };
    }),
  });
  return { aspect, focal, project, calibration };
}

/** Released by the popping crease, falls under gravity, bounces once. */
export function delivery(kmh: number) {
  const g = 9.81;
  const start: Vec = [1.3, 1.22, 2];
  const speed = kmh / 3.6;
  const vz = -1;
  const toBounce = (vz + Math.sqrt(vz * vz + 2 * g * (start[2] - 0.036))) / g;
  const forwards = Math.sqrt(speed * speed - vz * vz);
  const at = (s: number): Vec => {
    const y = start[1] + forwards * s;
    if (s <= toBounce) return [start[0], y, start[2] + vz * s - (g * s * s) / 2];
    const up = 0.6 * (g * toBounce - vz);
    const after = s - toBounce;
    return [start[0], y, 0.036 + up * after - (g * after * after) / 2];
  };
  const spot = at(toBounce);
  const straight = Math.hypot(spot[0] - start[0], spot[1] - start[1], spot[2] - start[2]);
  return { at, toBounce, bounce: spot, averageKmh: (straight / toBounce) * 3.6 };
}

export interface Shot {
  view: ViewName;
  kmh?: number;
  fps?: number;
  /** Frame at which the ball leaves the hand. */
  releaseAt?: number;
  /** Video plays this many times slower than life. */
  slow?: number;
  hidden?: number[];
  extra?: (frame: number) => Detection[];
}

export function shoot({ view, kmh = 90, fps = 30, releaseAt = 4, slow = 1, hidden = [], extra }: Shot) {
  const cam = camera(view);
  const truth = delivery(kmh);
  const step = 1000 / fps;
  const count = releaseAt + Math.ceil((truth.toBounce + 0.3) * slow * fps) + 1;
  const frames = Array.from({ length: count }, (_, i) => ({ frameIndex: i, timestampMs: Math.round(i * step) }));
  const results = new Map<number, FrameResult>(
    frames.map(({ frameIndex, timestampMs }) => {
      const s = ((frameIndex - releaseAt) * step) / 1000 / slow;
      const detections = extra?.(frameIndex) ?? [];
      if (s >= 0 && !hidden.includes(frameIndex)) {
        const p = cam.project(truth.at(s));
        const size = Math.max(0.006, (cam.focal * 0.072) / p.depth);
        if (p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1) {
          detections.push({
            id: `ball-${frameIndex}`,
            ballClass: 'cricket-ball',
            confidence: 0.6,
            box: { x: p.x - size / cam.aspect / 2, y: p.y - size / 2, width: size / cam.aspect, height: size },
            centerX: 0,
            centerY: 0,
            timestampMs,
          });
        }
      }
      return [frameIndex, { frameIndex, timestampMs, status: 'ok', error: null, latencyMs: 1, detections, people: [], shift: { x: 0, y: 0 } }];
    }),
  );
  return {
    cam,
    truth,
    releaseAt,
    releaseMs: frames[releaseAt]!.timestampMs,
    /** When and where the real bounce is, in video time. */
    bounceMs: releaseAt * step + truth.toBounce * slow * 1000,
    bounceFrame: releaseAt + truth.toBounce * slow * fps,
    input: { frames, results, aspect: cam.aspect },
  };
}
