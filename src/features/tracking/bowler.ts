/** Finds who is bowling, and with which arm, from how their body moves over time. */
import type { Keypoint, Person } from '@/types/detection';

import { distance, median, toSpace, type Point } from './space';

export const BODY = {
  nose: 0,
  leftShoulder: 5,
  rightShoulder: 6,
  leftElbow: 7,
  rightElbow: 8,
  leftWrist: 9,
  rightWrist: 10,
  leftHip: 11,
  rightHip: 12,
  leftKnee: 13,
  rightKnee: 14,
  leftAnkle: 15,
  rightAnkle: 16,
} as const;

const SEEN = 0.2;
/** Torso lengths per second the wrist must move, above shoulder height, to count as bowling. */
const MIN_SWING = 3;

export type Arm = 'left' | 'right';

export interface Sighting {
  frame: number;
  timeMs: number;
  person: Person;
}

export interface ArmSample {
  frame: number;
  timeMs: number;
  shoulder: Point;
  elbow: Point;
  wrist: Point;
  torso: number;
}

export interface Bowler {
  arm: Arm;
  /** The bowler's sighting in each frame where they were found. */
  sightings: Map<number, Person>;
  /** The moment in the swing when the hand was highest. */
  top: ArmSample;
  /** True when another person or arm moved almost as much like a bowler. */
  uncertain: boolean;
}

export function point(person: Person, index: number, aspect: number): Point | null {
  const k: Keypoint | undefined = person.keypoints[index];
  return k && k.score >= SEEN ? toSpace(k, aspect) : null;
}

const middle = (a: Point | null, b: Point | null) => (a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : (a ?? b));

export function torsoLength(person: Person, aspect: number): number {
  const shoulders = middle(point(person, BODY.leftShoulder, aspect), point(person, BODY.rightShoulder, aspect));
  const hips = middle(point(person, BODY.leftHip, aspect), point(person, BODY.rightHip, aspect));
  // Fall back to a share of the body box when shoulders or hips are hidden.
  return shoulders && hips ? Math.max(distance(shoulders, hips), 0.01) : Math.max(person.box.height * 0.3, 0.01);
}

const centre = (p: Person, aspect: number) => ({ x: (p.box.x + p.box.width / 2) * aspect, y: p.box.y + p.box.height / 2 });

/** Joins the people of consecutive frames into one list of sightings per person. */
export function linkPeople(frames: { timeMs: number; people: Person[] }[], aspect: number): Sighting[][] {
  const tracks: Sighting[][] = [];
  frames.forEach(({ timeMs, people }, frame) => {
    const free = new Set(tracks.filter((t) => timeMs - t[t.length - 1]!.timeMs <= 400));
    for (const person of [...people].sort((a, b) => b.score - a.score)) {
      let best: Sighting[] | null = null;
      // Within 60% of a body height of where they last were.
      let bestDistance = person.box.height * 0.6;
      for (const track of free) {
        const last = track[track.length - 1]!.person;
        const d = distance(centre(person, aspect), centre(last, aspect));
        const ratio = person.box.height / (last.box.height || 1);
        if (d < bestDistance && ratio > 0.6 && ratio < 1.6) {
          best = track;
          bestDistance = d;
        }
      }
      if (best) {
        free.delete(best);
        best.push({ frame, timeMs, person });
      } else tracks.push([{ frame, timeMs, person }]);
    }
  });
  return tracks;
}

/**
 * A bowling swing is a nearly straight arm moving fast with the hand above the
 * shoulder, having been below it shortly before. A keeper's hands stay low, and
 * raising a hand slowly is not fast enough.
 */
function swing(track: Sighting[], arm: Arm, aspect: number): { score: number; top: ArmSample } | null {
  const [s, e, w] =
    arm === 'left'
      ? [BODY.leftShoulder, BODY.leftElbow, BODY.leftWrist]
      : [BODY.rightShoulder, BODY.rightElbow, BODY.rightWrist];
  const torso = median(track.map((t) => torsoLength(t.person, aspect)));
  const samples: ArmSample[] = [];
  for (const { frame, timeMs, person } of track) {
    const shoulder = point(person, s, aspect);
    const elbow = point(person, e, aspect);
    const wrist = point(person, w, aspect);
    if (shoulder && elbow && wrist) samples.push({ frame, timeMs, shoulder, elbow, wrist, torso });
  }

  let best: { score: number; top: ArmSample } | null = null;
  for (let i = 1; i < samples.length; i++) {
    const now = samples[i]!;
    const before = samples[i - 1]!;
    const seconds = (now.timeMs - before.timeMs) / 1000;
    const height = (now.shoulder.y - now.wrist.y) / torso;
    if (seconds <= 0 || seconds > 0.3 || height < 0.2) continue;
    const wasLow = samples.some((p) => p.timeMs < now.timeMs && now.timeMs - p.timeMs <= 800 && p.wrist.y > p.shoulder.y);
    if (!wasLow) continue;
    // Speed of the hand relative to the shoulder, so running does not count.
    const speed =
      distance(
        { x: now.wrist.x - now.shoulder.x, y: now.wrist.y - now.shoulder.y },
        { x: before.wrist.x - before.shoulder.x, y: before.wrist.y - before.shoulder.y },
      ) /
      torso /
      seconds;
    const reach = distance(now.shoulder, now.wrist);
    const straight = reach / (distance(now.shoulder, now.elbow) + distance(now.elbow, now.wrist) || 1);
    const score = speed * straight * straight;
    if (score >= MIN_SWING && (!best || score > best.score)) {
      // The top of this swing: the highest hand within a quarter second of it.
      const top = samples
        .filter((p) => Math.abs(p.timeMs - now.timeMs) <= 250)
        .reduce((a, b) => (b.wrist.y - b.shoulder.y < a.wrist.y - a.shoulder.y ? b : a));
      best = { score, top };
    }
  }
  return best;
}

/** null when nobody moves like a bowler; the app does not guess from size or position. */
export function findBowler(frames: { timeMs: number; people: Person[] }[], aspect: number): Bowler | null {
  const found = linkPeople(frames, aspect)
    .flatMap((track) =>
      (['left', 'right'] as const).flatMap((arm) => {
        const result = swing(track, arm, aspect);
        return result ? [{ track, arm, ...result }] : [];
      }),
    )
    .sort((a, b) => b.score - a.score);
  const best = found[0];
  if (!best) return null;
  return {
    arm: best.arm,
    sightings: new Map(best.track.map((t) => [t.frame, t.person])),
    top: best.top,
    uncertain: (found[1]?.score ?? 0) > best.score * 0.8,
  };
}
