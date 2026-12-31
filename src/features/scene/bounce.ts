/**
 * Finds a bounce from a change in the ball's own path. A bounce pushes the ball
 * upwards, so its vertical speed jumps; gravity and perspective only change it
 * gradually. Only sightings are used, never predicted positions.
 */
import type { Point } from '@/features/tracking/space';

import { PITCH_WIDTH_M, scaleAt, solve, type Pitch } from './pitch';

export interface Sighted {
  frame: number;
  timeMs: number;
  /** Frame heights, with camera movement removed. */
  at: Point;
}

/**
 * observed: the path turns at a moment with sightings on both sides.
 * uncertain: it turns somewhere in frames where the ball was not seen.
 * predicted: no turn seen; only where a falling ball would meet the pitch (side view).
 */
export type BounceStatus = 'observed' | 'uncertain' | 'predicted';

export interface Bounce {
  status: BounceStatus;
  /** The nearest frame in the list. */
  frame: number;
  timeMs: number;
  at: Point;
  /** Metres from the batter's stumps and from the middle line; only for an observed bounce on a calibrated pitch. */
  ground: { fromBatter: number; fromMiddle: number } | null;
}

/** Least squares; returns coefficients and root mean square error. */
export function fit(rows: number[][], values: number[]): { c: number[]; error: number } | null {
  const n = rows[0]!.length;
  const normal = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => rows.reduce((s, r) => s + r[i]! * r[j]!, 0)));
  const c = solve(normal, Array.from({ length: n }, (_, i) => rows.reduce((s, r, k) => s + r[i]! * values[k]!, 0)));
  if (!c) return null;
  const squares = rows.reduce((s, r, k) => s + (r.reduce((t, v, i) => t + v * c[i]!, 0) - values[k]!) ** 2, 0);
  return { c, error: Math.sqrt(squares / rows.length) };
}

/** How far the turn must move the ball from where it was heading, in frame heights. */
const MIN_TURN = 0.012;
/** Sightings looked at on each side; a longer stretch bends too much with perspective. */
const WINDOW = 8;

interface Turn {
  at: number;
  height: number;
  /** How much better a turn explains the sightings than a smooth curve. */
  gain: number;
}

export function findBounce(points: Sighted[], pitch: Pitch | null): Bounce | null {
  if (points.length < 6) return null;
  const t0 = points[0]!.timeMs;
  const t = points.map((p) => (p.timeMs - t0) / 1000);

  let best: Turn | null = null;
  // Try every moment, including between frames.
  for (let i = 2; i < points.length - 2; i++) {
    const from = Math.max(0, i + 1 - WINDOW);
    const near = points.slice(from, i + 1 + WINDOW);
    const times = t.slice(from, i + 1 + WINDOW);
    const y = near.map((p) => p.at.y);
    const smooth = fit(times.map((s) => [1, s - t[i]!, (s - t[i]!) ** 2]), y);
    if (!smooth) continue;
    for (const share of [0, 0.25, 0.5, 0.75]) {
      const tk = t[i]! + (t[i + 1]! - t[i]!) * share;
      const before = near.filter((_, k) => times[k]! <= tk);
      const after = near.filter((_, k) => times[k]! > tk);
      if (before.length < 3 || after.length < 2) continue;
      const hinge = fit(times.map((s) => [1, s - tk, (s - tk) ** 2, Math.max(0, s - tk)]), y);
      if (!hinge) continue;
      const [height, falling, , kick] = hinge.c as [number, number, number, number];
      // The turn has to be upwards, big enough to see, and after a ball moving down.
      const turned = -kick * Math.min(times[times.length - 1]! - tk, tk - times[0]!);
      if (turned < MIN_TURN || hinge.error > 0.012 || hinge.error > smooth.error * 0.6 || falling < -0.3 * -kick) continue;
      // Not turned back or thrown sideways as off a bat.
      const speed = (list: Sighted[]) =>
        (list[list.length - 1]!.at.x - list[0]!.at.x) / ((list[list.length - 1]!.timeMs - list[0]!.timeMs) / 1000 || 1);
      const [vx, wx] = [speed(before.slice(-4)), speed(after.slice(0, 4))];
      if (Math.abs(wx - vx) > Math.max(0.6 * -kick, 0.35 * Math.abs(vx))) continue;
      const gain = smooth.error / Math.max(hinge.error, 0.001);
      if (!best || gain > best.gain) best = { at: tk, height, gain };
    }
  }
  if (!best) return null;

  const k = t.filter((s) => s <= best.at).length - 1;
  const [a, b] = [points[k]!, points[k + 1]!];
  const gap = (b.timeMs - a.timeMs) / 1000 || 1;
  const share = (best.at - t[k]!) / gap;
  const at = { x: a.at.x + (b.at.x - a.at.x) * share, y: best.height };
  // At most one frame unseen at the turn.
  const seenAround =
    b.frame - a.frame <= 2 && t.filter((s) => s <= best.at).length >= 3 && t.filter((s) => s > best.at).length >= 3;
  const nearest = share < 0.5 ? a : b;
  const g = seenAround ? (pitch?.toGround(at) ?? null) : null;
  // A turn that would be far off the pitch is not a bounce on it.
  if (g && pitch && (g.x < -2 || g.x > PITCH_WIDTH_M + 2 || g.y < 0 || g.y > pitch.lengthM + 2)) return null;
  return {
    status: seenAround ? 'observed' : 'uncertain',
    frame: nearest.frame,
    timeMs: t0 + best.at * 1000,
    at,
    ground: g && pitch?.lengthKnown ? { fromBatter: pitch.lengthM - g.y, fromMiddle: g.x - PITCH_WIDTH_M / 2 } : null,
  };
}

/**
 * From the side, the pitch is a near-level band, so a falling ball meets it about
 * where its path crosses the middle line. From either end that does not hold.
 */
export function predictBounce(points: Sighted[], pitch: Pitch): Bounce | null {
  const recent = points.slice(-6);
  if (recent.length < 4) return null;
  const last = recent[recent.length - 1]!;
  const t = recent.map((p) => (p.timeMs - last.timeMs) / 1000);
  const xs = fit(t.map((s) => [1, s]), recent.map((p) => p.at.x));
  const ys = fit(t.map((s) => [1, s, s * s]), recent.map((p) => p.at.y));
  if (!xs || !ys || ys.c[1]! <= 0) return null;
  for (let s = 0.02; s <= 0.6; s += 0.02) {
    const at = { x: xs.c[0]! + xs.c[1]! * s, y: ys.c[0]! + ys.c[1]! * s + ys.c[2]! * s * s };
    const g = pitch.toGround(at);
    if (!g || g.y < 0 || g.y > pitch.lengthM) continue;
    const ground = pitch.toPicture({ x: PITCH_WIDTH_M / 2, y: g.y });
    if (ground && at.y >= ground.y - 0.04 * scaleAt(pitch, g)) {
      return { status: 'predicted', frame: last.frame, timeMs: last.timeMs + s * 1000, at, ground: null };
    }
  }
  return null;
}
