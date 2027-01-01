/**
 * Picks the ball out of all candidates by how they move across frames. The whole
 * video is available, so tracks are built and compared afterwards, rather than
 * committing to a candidate frame by frame.
 */
import { distance, median, type CameraView, type Point } from './space';

export interface Candidate {
  /** Position of the frame in the list, not the source frame number. */
  frame: number;
  timeMs: number;
  id: string;
  /** Centre and size in frame heights. */
  at: Point;
  size: number;
  score: number;
  motion?: number;
  /** Placed or confirmed by the user. */
  manual?: boolean;
}

export interface FrameContext {
  /** Where the camera has moved the picture, summed from the start. */
  camera: Point;
  /** Knees and ankles of everyone in the frame, with their torso length. */
  legs: { at: Point; torso: number }[];
}

export interface Release {
  timeMs: number;
  at: Point;
  radius: number;
}

/**
 * What is known about the scene, used only to choose between paths. A path is
 * never discarded for being outside the pitch or heading the wrong way.
 */
export interface ScenePrior {
  inPlay(at: Point, frame: number): boolean;
  /** Which way a delivery should set off from the release, or null. */
  heading(release: Point, frame: number): Point | null;
}

export function sceneWeight(points: Candidate[], scene: ScenePrior | null, release: Release | null): number {
  if (!scene) return 1;
  const outside = points.filter((p) => !scene.inPlay(p.at, p.frame)).length / points.length;
  let weight = 1 - 0.6 * outside;
  // The first part of a path that begins around the release.
  const early = release ? points.filter((p) => p.timeMs >= release.timeMs - 100 && p.timeMs <= release.timeMs + 350) : [];
  const first = early[0];
  const last = early[early.length - 1];
  if (first && last && first !== last) {
    const way = scene.heading(release!.at, first.frame);
    const moved = { x: last.at.x - first.at.x, y: last.at.y - first.at.y };
    const length = Math.hypot(moved.x, moved.y) * (way ? Math.hypot(way.x, way.y) : 0);
    if (way && length > 0.002) weight *= 1 + (0.3 * (moved.x * way.x + moved.y * way.y)) / length;
  }
  return weight;
}

export interface Track {
  points: Candidate[];
  score: number;
  /** Short, weak, or barely better than another explanation. */
  uncertain: boolean;
}

/** Frame heights per second. Faster than any ball seen from a usable distance. */
const MAX_SPEED = 8;
/** A time, not a frame count, so 30 and 60 fps and uneven frame rates are treated alike. */
const MAX_GAP_MS = 175;
export const PER_FRAME = 8;
const MIN_TRAVEL: Record<CameraView, number> = { side: 0.12, front: 0.03, other: 0.06 };

const steady = (c: Candidate, context: FrameContext[]): Point => {
  const camera = context[c.frame]!.camera;
  return { x: c.at.x - camera.x, y: c.at.y - camera.y };
};

/**
 * Candidates that stay at one spot of the background for a long time are logos,
 * marks and other fixtures, however much the detector likes them.
 */
export function fixtures(candidates: Candidate[], context: FrameContext[], view: CameraView): Set<Candidate> {
  // A ball coming straight at the camera barely moves, so be stricter there.
  const radius = view === 'front' ? 0.004 : 0.008;
  // Bucketed by position, so long videos do not compare every candidate with every other.
  const cells = new Map<string, Candidate[]>();
  const cell = (p: Point) => [Math.floor(p.x / radius), Math.floor(p.y / radius)] as const;
  for (const c of candidates) {
    const key = cell(steady(c, context)).join();
    const list = cells.get(key);
    if (list) list.push(c);
    else cells.set(key, [c]);
  }
  const found = new Set<Candidate>();
  for (const c of candidates) {
    if (c.manual) continue;
    const here = steady(c, context);
    const [cx, cy] = cell(here);
    let count = 0;
    let first = Infinity;
    let last = -Infinity;
    for (let x = cx - 1; x <= cx + 1; x++) {
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (const other of cells.get(`${x},${y}`) ?? []) {
          if (distance(steady(other, context), here) > radius) continue;
          count++;
          first = Math.min(first, other.timeMs);
          last = Math.max(last, other.timeMs);
        }
      }
    }
    if (count >= 8 && last - first >= 500) found.add(c);
  }
  return found;
}

/** The share of a track that moves along with someone's leg or foot, as a shoe does. */
export function onBody(points: Candidate[], context: FrameContext[]): number {
  const near = points.flatMap((p) => {
    let best: { dx: number; dy: number; torso: number; d: number } | null = null;
    for (const leg of context[p.frame]!.legs) {
      const d = distance(p.at, leg.at);
      if (d < leg.torso * 0.45 && (!best || d < best.d)) best = { dx: p.at.x - leg.at.x, dy: p.at.y - leg.at.y, torso: leg.torso, d };
    }
    return best ? [best] : [];
  });
  if (near.length < 3) return 0;
  // A ball flying past a foot changes its offset; a shoe keeps it.
  const dx = median(near.map((n) => n.dx));
  const dy = median(near.map((n) => n.dy));
  const held = near.filter((n) => Math.hypot(n.dx - dx, n.dy - dy) < n.torso * 0.2).length;
  return held / points.length;
}

/** Grows a track one way in time from its two end points. */
function extend(track: Candidate[], byFrame: Candidate[][], step: 1 | -1): void {
  const end = () => (step === 1 ? track[track.length - 1]! : track[0]!);
  const beside = () => (step === 1 ? track[track.length - 2]! : track[1]!);
  for (let f = end().frame + step; f >= 0 && f < byFrame.length; f += step) {
    const last = end();
    const prior = beside();
    const next = byFrame[f]!;
    if (!next.length) continue;
    // Widely spaced frames still get to look two ahead.
    if (Math.abs(next[0]!.timeMs - last.timeMs) > MAX_GAP_MS && Math.abs(f - last.frame) > 2) break;
    const ratio = (next[0]!.timeMs - last.timeMs) / (last.timeMs - prior.timeMs || 1);
    const vx = (last.at.x - prior.at.x) * ratio;
    const vy = (last.at.y - prior.at.y) * ratio;
    const travelled = Math.hypot(vx, vy);
    // Wider the longer it has been unseen, but not without limit.
    const gate = Math.min(0.12, 0.025 + travelled * 0.5);
    // The ball may carry on, or have bounced and started upwards.
    const straight = { x: last.at.x + vx, y: last.at.y + vy };
    const bounced = { x: straight.x, y: last.at.y - Math.abs(vy) * 0.7 };
    // Towards or away from the camera a bounce may only slow the fall on screen.
    const slowed = { x: straight.x, y: last.at.y + vy * 0.35 };
    const bounce = step === 1 ? vy > 0 : false;
    let best: Candidate | null = null;
    let bestCost = Infinity;
    for (const c of next) {
      const off = Math.min(
        distance(c.at, straight),
        bounce ? Math.min(distance(c.at, bounced), distance(c.at, slowed)) + 0.01 : Infinity,
      );
      const sizeRatio = c.size / (last.size || c.size);
      if (off > gate || sizeRatio > 2.2 || sizeRatio < 0.45) continue;
      const cost = off / gate - c.score * 0.5;
      if (cost < bestCost) {
        best = c;
        bestCost = cost;
      }
    }
    if (best) {
      if (step === 1) track.push(best);
      else track.unshift(best);
    }
  }
}

/** 0..1: how closely each point follows from the two before it. One sharp turn (a bounce) is forgiven. */
function smoothness(points: Candidate[]): number {
  const errors: number[] = [];
  for (let i = 2; i < points.length; i++) {
    const [a, b, c] = [points[i - 2]!, points[i - 1]!, points[i]!];
    const ratio = (c.timeMs - b.timeMs) / (b.timeMs - a.timeMs || 1);
    const predicted = { x: b.at.x + (b.at.x - a.at.x) * ratio, y: b.at.y + (b.at.y - a.at.y) * ratio };
    errors.push(distance(predicted, c.at) / (distance(b.at, c.at) + 0.01));
  }
  if (errors.length > 2) errors.splice(errors.indexOf(Math.max(...errors)), 1);
  const mean = errors.reduce((sum, e) => sum + e, 0) / (errors.length || 1);
  return 1 / (1 + 2 * mean);
}

/** 0 means "not a ball". Combines several weak signs instead of relying on one. */
export function scoreTrack(points: Candidate[], context: FrameContext[], view: CameraView, release: Release | null): number {
  const manual = points.filter((p) => p.manual).length;
  const moved = points.map((p) => steady(p, context));
  const travel = Math.max(...moved.map((p) => distance(p, moved[0]!)));
  if (!manual && (points.length < 3 || travel < MIN_TRAVEL[view])) return 0;
  const body = onBody(points, context);
  if (!manual && body > 0.6) return 0;

  const confidence = points.reduce((sum, p) => sum + p.score, 0) / points.length;
  const motions = points.flatMap((p) => (p.motion === undefined ? [] : [p.motion]));
  const motion = motions.length ? motions.reduce((a, b) => a + b, 0) / motions.length : 0.5;
  const fromHand =
    release !== null &&
    points.some((p) => Math.abs(p.timeMs - release.timeMs) <= 300 && distance(p.at, release.at) <= release.radius * 2);

  return (
    points.length *
    (0.3 + confidence) *
    smoothness(points) *
    Math.min(1, 0.25 + travel / 0.3) *
    (0.4 + motion) *
    (1 - body * 0.7) *
    (fromHand ? 1.6 : 1) *
    (1 + manual * 3)
  );
}

/** The best tracks that do not overlap in time, so a video may hold several deliveries. */
export function track(
  candidates: Candidate[],
  context: FrameContext[],
  view: CameraView,
  release: Release | null = null,
  scene: ScenePrior | null = null,
): Track[] {
  const skip = fixtures(candidates, context, view);
  const byFrame: Candidate[][] = context.map(() => []);
  for (const c of candidates) if (!skip.has(c)) byFrame[c.frame]!.push(c);
  byFrame.forEach((list) => list.sort((a, b) => Number(b.manual ?? false) - Number(a.manual ?? false) || b.score - a.score));
  byFrame.forEach((list) => list.splice(PER_FRAME));

  const covered = new Set<string>();
  const built: { points: Candidate[]; score: number; rank: number }[] = [];
  const add = (points: Candidate[], score: number) => built.push({ points, score, rank: score * sceneWeight(points, scene, release) });
  byFrame.forEach((list, f) => {
    for (const first of list) {
      for (let g = f + 1; g <= f + 3 && g < byFrame.length; g++) {
        for (const second of byFrame[g]!) {
          if (covered.has(`${first.id}>${second.id}`)) continue;
          const seconds = (second.timeMs - first.timeMs) / 1000;
          const speed = distance(first.at, second.at) / (seconds || 1);
          if (seconds <= 0 || speed > MAX_SPEED || distance(first.at, second.at) < 0.004) continue;
          const points = [first, second];
          extend(points, byFrame, 1);
          extend(points, byFrame, -1);
          for (let i = 1; i < points.length; i++) covered.add(`${points[i - 1]!.id}>${points[i]!.id}`);
          const score = scoreTrack(points, context, view, release);
          if (score > 0) add(points, score);
        }
      }
    }
  });
  // A frame the user marked is a track on its own if nothing connects to it.
  for (const c of candidates) if (c.manual) add([c], scoreTrack([c], context, view, release));

  built.sort((a, b) => b.rank - a.rank);
  const overlaps = (a: Candidate[], b: Candidate[]) => a[0]!.frame <= b[b.length - 1]!.frame && b[0]!.frame <= a[a.length - 1]!.frame;
  const chosen: Track[] = [];
  for (const { points, score, rank } of built) {
    if (score < 1 || chosen.some((t) => overlaps(t.points, points))) continue;
    // A rival is a different path over the same time, not a shorter piece of this one.
    const rival = built.find(
      (o) => o.points !== points && overlaps(o.points, points) && o.points.filter((p) => points.includes(p)).length < o.points.length / 2,
    );
    const confidence = median(points.map((p) => p.score));
    const manual = points.some((p) => p.manual);
    chosen.push({
      points,
      score: rank,
      uncertain: !manual && (points.length < 5 || confidence < 0.2 || (rival?.rank ?? 0) > rank * 0.7),
    });
  }
  return chosen;
}
