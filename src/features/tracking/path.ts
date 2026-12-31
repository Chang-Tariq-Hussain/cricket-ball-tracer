/**
 * Geometry of a ball's path over time: where it was between sightings, where it
 * may be next, and which later paths can be the same ball. Everything works on
 * timestamps, so uneven frame rates need nothing special.
 */
import { fit } from '@/features/scene/bounce';

import { distance, type Point } from './space';
import type { Candidate, Track } from './tracker';

const linear = (a: Candidate, b: Candidate, timeMs: number): Point => {
  const share = (timeMs - a.timeMs) / (b.timeMs - a.timeMs || 1);
  return { x: a.at.x + (b.at.x - a.at.x) * share, y: a.at.y + (b.at.y - a.at.y) * share };
};

/** A curve through the points, as gravity and perspective bend the path; null if it cannot be fitted. */
function curve(points: Candidate[], timeMs: number): Point | null {
  const t = points.map((p) => (p.timeMs - timeMs) / 1000);
  const x = fit(t.map((s) => [1, s, s * s]), points.map((p) => p.at.x));
  const y = fit(t.map((s) => [1, s, s * s]), points.map((p) => p.at.y));
  return x && y ? { x: x.c[0]!, y: y.c[0]! } : null;
}

/** Whether the ball keeps going the same way up or down, so one curve describes it. */
const steadyFall = (points: Candidate[]) => {
  const falls = points.slice(1).map((p, i) => Math.sign(p.at.y - points[i]!.at.y));
  return falls.every((f) => f >= 0) || falls.every((f) => f <= 0);
};

/** Between sighting i and the next one. Around a turn, a straight line guesses less wildly. */
export function pathBetween(points: Candidate[], i: number, timeMs: number): Point {
  const near = points.slice(Math.max(0, i - 2), i + 4);
  return (near.length >= 4 && steadyFall(near) && curve(near, timeMs)) || linear(points[i]!, points[i + 1]!, timeMs);
}

/** Just past the last sighting. */
export function pathAhead(points: Candidate[], timeMs: number): Point {
  const recent = points.slice(-5);
  return (recent.length >= 4 && steadyFall(recent) && curve(recent, timeMs)) || linear(points[points.length - 2]!, points[points.length - 1]!, timeMs);
}

/** Whether `later` can be the same ball as `earlier`, including after a bounce. */
export function follows(earlier: Candidate[], later: Candidate[]): boolean {
  const end = earlier[earlier.length - 1]!;
  const from = earlier[Math.max(0, earlier.length - 4)]!;
  const start = later[0]!;
  const dt = (start.timeMs - end.timeMs) / 1000;
  if (dt <= 0 || dt > 0.5 || earlier.length < 2) return false;
  const seconds = (end.timeMs - from.timeMs) / 1000 || 1;
  const v = { x: (end.at.x - from.at.x) / seconds, y: (end.at.y - from.at.y) / seconds };
  const x = end.at.x + v.x * dt;
  const falls = v.y > 0 ? [v.y, -0.7 * v.y, 0.35 * v.y] : [v.y];
  const off = Math.min(...falls.map((vy) => distance(start.at, { x, y: end.at.y + vy * dt })));
  return off <= 0.035 + 0.35 * Math.hypot(v.x, v.y) * dt;
}

/** How long after release another path is still taken to be the same delivery or a distraction. */
const DELIVERY_MS = 1500;

/**
 * The delivery is the strongest path around the release. Another path during the
 * delivery is kept only if it can be the same ball; paths the user touched are
 * always kept. Without a trusted release nothing is set aside.
 */
export function continuations(tracks: Track[], release: { timeMs: number; at: Point; radius: number } | null) {
  const releaseMs = release?.timeMs ?? null;
  const byScore = [...tracks].sort((a, b) => b.score - a.score);
  const inTime = [...tracks].sort((a, b) => a.points[0]!.timeMs - b.points[0]!.timeMs);
  const around = (t: Track) =>
    releaseMs !== null && t.points.some((p) => p.timeMs >= releaseMs - 50 && p.timeMs <= releaseMs + 600);
  // A path leaving from the hand beats a stronger one that merely happens at the same time.
  const fromHand = (t: Track) =>
    !!release &&
    t.points.some((p) => Math.abs(p.timeMs - release.timeMs) <= 300 && distance(p.at, release.at) <= release.radius * 2);
  const primary = release ? (byScore.find((t) => around(t) && fromHand(t)) ?? byScore.find(around)) : byScore[0];
  if (!primary) return { path: [] as Candidate[], pathUncertain: false, kept: tracks, setAside: [] as Track[] };

  let path = primary.points;
  const setAside: Track[] = [];
  if (releaseMs !== null) {
    const end = releaseMs + DELIVERY_MS;
    const during = (t: Track) =>
      t !== primary && t.points[t.points.length - 1]!.timeMs >= releaseMs && t.points[0]!.timeMs <= end;
    for (const t of inTime.filter((o) => during(o) && o.points[0]!.timeMs > primary.points[0]!.timeMs)) {
      if (follows(path, t.points)) path = [...path, ...t.points];
      else if (!t.points.some((p) => p.manual)) setAside.push(t);
    }
    for (const t of inTime.filter((o) => during(o) && o.points[0]!.timeMs < primary.points[0]!.timeMs).reverse()) {
      if (follows(t.points, path)) path = [...t.points, ...path];
      else if (!t.points.some((p) => p.manual)) setAside.push(t);
    }
  }
  return { path, pathUncertain: primary.uncertain, kept: tracks.filter((t) => !setAside.includes(t)), setAside };
}
