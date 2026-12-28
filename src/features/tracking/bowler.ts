/**
 * Decides which person is bowling. Seeing a person, following them and naming
 * their role are separate steps: a confident pose says nothing about who bowls.
 *
 * The bowler is only named when one person both comes in (runs or steps towards
 * delivery) and takes one arm over the shoulder. Otherwise the answer is
 * "uncertain" and the user can choose.
 */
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
/** Arm joints need to be clearer than this to count as part of a swing. */
const ARM_SEEN = 0.25;
/** Torso lengths per second the hand must move, relative to the shoulder. */
const MIN_SWING = 3;
/** Torso lengths the hand must reach above the shoulder: over the head, not at the chest. */
const MIN_HEIGHT = 0.5;
/** Body heights a bowler covers, moving or changing size, while coming in. */
const MIN_APPROACH = 0.35;
/** A second person scoring this close to the first makes the answer uncertain. */
const RIVAL = 0.75;
const LINK_GAP_MS = 600;

export type Arm = 'left' | 'right';

export interface PoseFrame {
  timeMs: number;
  people: Person[];
  /** How far the picture moved since the previous frame, 0..1. */
  shift?: { x: number; y: number };
}

export interface Sighting {
  frame: number;
  timeMs: number;
  person: Person;
  /** Centre of the body box with camera movement removed, in frame heights. */
  at: Point;
}

export interface ArmSample {
  frame: number;
  timeMs: number;
  shoulder: Point;
  wrist: Point;
  torso: number;
}

/** A person the user tapped: a frame position in the list, and where they tapped (0..1). */
export interface Pick {
  frame: number;
  x: number;
  y: number;
}

export interface Bowler {
  arm: Arm;
  /** The bowler's sighting in each frame where they were found. */
  sightings: Map<number, Person>;
  /** The moment in the swing when the hand was highest; null if no swing was seen. */
  top: ArmSample | null;
  manual: boolean;
}

export type Identification = 'auto' | 'manual' | 'uncertain' | 'none';

export interface BowlerResult {
  /** Everyone, each with a number that stays theirs while they can be followed. */
  people: Sighting[][];
  bowler: Bowler | null;
  identification: Identification;
}

export function point(person: Person, index: number, aspect: number, seen = SEEN): Point | null {
  const k: Keypoint | undefined = person.keypoints[index];
  return k && k.score >= seen ? toSpace(k, aspect) : null;
}

const middle = (a: Point | null, b: Point | null) => (a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : (a ?? b));

export function torsoLength(person: Person, aspect: number): number {
  const shoulders = middle(point(person, BODY.leftShoulder, aspect), point(person, BODY.rightShoulder, aspect));
  const hips = middle(point(person, BODY.leftHip, aspect), point(person, BODY.rightHip, aspect));
  // Fall back to a share of the body box when shoulders or hips are hidden.
  const measured = shoulders && hips ? distance(shoulders, hips) : 0;
  // A bent bowler's torso looks short, which would exaggerate every movement.
  return Math.max(measured, person.box.height * 0.2, 0.01);
}

/** Joins the people of consecutive frames, using where each one was heading. */
export function linkPeople(frames: PoseFrame[], aspect: number): Sighting[][] {
  const tracks: Sighting[][] = [];
  let camera = { x: 0, y: 0 };
  frames.forEach(({ timeMs, people, shift }, frame) => {
    camera = { x: camera.x + (shift?.x ?? 0) * aspect, y: camera.y + (shift?.y ?? 0) };
    const seen = people.map((person) => ({
      frame,
      timeMs,
      person,
      at: { x: (person.box.x + person.box.width / 2) * aspect - camera.x, y: person.box.y + person.box.height / 2 - camera.y },
    }));
    const pairs = tracks.flatMap((track) => {
      const last = track[track.length - 1]!;
      if (timeMs - last.timeMs > LINK_GAP_MS) return [];
      // Velocity over a few frames, so someone walking behind another keeps their own number.
      const before = track[Math.max(0, track.length - 4)]!;
      const span = last.timeMs - before.timeMs;
      const ahead = span ? (timeMs - last.timeMs) / span : 0;
      const expected = { x: last.at.x + (last.at.x - before.at.x) * ahead, y: last.at.y + (last.at.y - before.at.y) * ahead };
      return seen.flatMap((s) => {
        const ratio = s.person.box.height / (last.person.box.height || 1);
        const off = distance(s.at, expected) / Math.max(s.person.box.height, last.person.box.height, 0.01);
        return off < 0.6 && ratio > 0.55 && ratio < 1.8 ? [{ track, s, cost: off + Math.abs(Math.log(ratio)) * 0.5 }] : [];
      });
    });
    const used = new Set<object>();
    for (const { track, s } of pairs.sort((a, b) => a.cost - b.cost)) {
      if (used.has(track) || used.has(s)) continue;
      used.add(track).add(s);
      track.push(s);
    }
    for (const s of seen) if (!used.has(s)) tracks.push([s]);
  });
  return tracks;
}

interface Swing {
  score: number;
  top: ArmSample;
}

const smooth = (points: Point[]): Point[] =>
  points.map((_, i) => {
    const near = points.slice(Math.max(0, i - 1), i + 2);
    return near.length < 3 ? points[i]! : { x: median(near.map((p) => p.x)), y: median(near.map((p) => p.y)) };
  });

/**
 * An overarm action: a nearly straight arm moving fast, the hand going from
 * below the shoulder to well above it and staying there for more than a blink.
 * `strict` also refuses two hands held together, which is how a bat is held.
 */
function swing(track: Sighting[], arm: Arm, aspect: number, strict: boolean): Swing | null {
  const [s, e, w, other] =
    arm === 'left'
      ? [BODY.leftShoulder, BODY.leftElbow, BODY.leftWrist, BODY.rightWrist]
      : [BODY.rightShoulder, BODY.rightElbow, BODY.rightWrist, BODY.leftWrist];
  const torso = median(track.map((t) => torsoLength(t.person, aspect)));
  const seen = track.flatMap(({ frame, timeMs, person }) => {
    const shoulder = point(person, s, aspect, ARM_SEEN);
    const elbow = point(person, e, aspect, ARM_SEEN);
    const wrist = point(person, w, aspect, ARM_SEEN);
    if (!shoulder || !elbow || !wrist) return [];
    return [{ frame, timeMs, shoulder, elbow, wrist, partner: point(person, other, aspect) }];
  });
  // Positions relative to the shoulder, so running does not count; a median drops single-frame jumps.
  const hand = smooth(seen.map((p) => ({ x: (p.wrist.x - p.shoulder.x) / torso, y: (p.wrist.y - p.shoulder.y) / torso })));
  const bend = smooth(seen.map((p) => ({ x: (p.elbow.x - p.shoulder.x) / torso, y: (p.elbow.y - p.shoulder.y) / torso })));
  const height = hand.map((h) => -h.y);

  let best: Swing | null = null;
  for (let i = 1; i < seen.length; i++) {
    const now = seen[i]!;
    if (height[i]! < (strict ? MIN_HEIGHT : 0.3)) continue;
    const within = (from: number, to: number) => seen.map((_, j) => j).filter((j) => seen[j]!.timeMs - now.timeMs >= from && seen[j]!.timeMs - now.timeMs <= to);
    if (strict && within(-150, 150).filter((j) => j !== i && height[j]! >= 0.2).length === 0) continue;
    if (!within(-800, -1).some((j) => height[j]! < 0)) continue;
    let speed = 0;
    for (const j of within(-300, 0)) {
      if (j === 0) continue;
      const seconds = (seen[j]!.timeMs - seen[j - 1]!.timeMs) / 1000;
      if (seconds > 0 && seconds <= 0.3) speed = Math.max(speed, distance(hand[j]!, hand[j - 1]!) / seconds);
    }
    const straight = Math.hypot(hand[i]!.x, hand[i]!.y) / (Math.hypot(bend[i]!.x, bend[i]!.y) + distance(hand[i]!, bend[i]!) || 1);
    if (speed < MIN_SWING || straight < 0.8) continue;
    if (strict && now.partner && distance(now.wrist, now.partner) / torso < 0.35) continue;
    const score = Math.min(1, speed / 10) * Math.min(1, height[i]!) * straight * straight;
    if (!best || score > best.score) {
      const top = within(-250, 250).reduce((a, b) => (height[b]! > height[a]! ? b : a), i);
      const { frame, timeMs, shoulder, wrist } = seen[top]!;
      best = { score, top: { frame, timeMs, shoulder, wrist, torso } };
    }
  }
  return best;
}

/** How far someone came, or grew or shrank, in the 1.5 s before `until`; in body heights. */
function approach(track: Sighting[], until: number): number {
  const before = track.filter((t) => t.timeMs <= until && until - t.timeMs <= 1500);
  if (before.length < 6 || before[before.length - 1]!.timeMs - before[0]!.timeMs < 250) return 0;
  const end = (items: Sighting[]) => ({
    x: median(items.map((t) => t.at.x)),
    y: median(items.map((t) => t.at.y)),
    height: median(items.map((t) => t.person.box.height)),
  });
  const from = end(before.slice(0, 3));
  const to = end(before.slice(-3));
  return (distance(from, to) + Math.abs(to.height - from.height)) / (median(before.map((t) => t.person.box.height)) || 1);
}

const sightingsOf = (track: Sighting[]) => new Map(track.map((t) => [t.frame, t.person]));

function automatic(people: Sighting[][], aspect: number): { bowler: Bowler | null; identification: Identification } {
  const found = people.flatMap((track) => {
    const swings = (['left', 'right'] as const).flatMap((arm) => {
      const result = swing(track, arm, aspect, true);
      return result ? [{ arm, ...result }] : [];
    });
    const best = swings.sort((a, b) => b.score - a.score)[0];
    if (!best) return [];
    const came = approach(track, best.top.timeMs);
    return [{ track, ...best, came, total: came >= MIN_APPROACH ? 0.4 * best.score + 0.6 * Math.min(1, came / 0.8) : 0 }];
  });
  if (!found.length) return { bowler: null, identification: 'none' };
  const [first, second] = found.sort((a, b) => b.total - a.total);
  if (!first!.total || (second?.total ?? 0) > first!.total * RIVAL) return { bowler: null, identification: 'uncertain' };
  return {
    bowler: { arm: first!.arm, sightings: sightingsOf(first!.track), top: first!.top, manual: false },
    identification: 'auto',
  };
}

/** The person under a tap: the smallest body box containing it, else the nearest one close by. */
export function personAt(people: Person[], x: number, y: number): Person | null {
  const inside = people
    .filter((p) => x >= p.box.x && x <= p.box.x + p.box.width && y >= p.box.y && y <= p.box.y + p.box.height)
    .sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height);
  if (inside[0]) return inside[0];
  const off = (p: Person) => Math.hypot(p.box.x + p.box.width / 2 - x, p.box.y + p.box.height / 2 - y);
  const near = [...people].sort((a, b) => off(a) - off(b))[0];
  return near && off(near) < 0.08 ? near : null;
}

/**
 * The user's choice. Each tap applies from its frame onwards, and the first one
 * also before it, so a lost or swapped identity can be put right further on.
 */
function chosen(people: Sighting[][], picks: Pick[], arm: Arm | 'auto', aspect: number): Bowler | null {
  const locked = [...picks]
    .sort((a, b) => a.frame - b.frame)
    .flatMap((pick) => {
      const here = people.flatMap((track) => track.filter((t) => t.frame === pick.frame));
      const person = personAt(here.map((s) => s.person), pick.x, pick.y);
      const track = people.find((t) => t.some((s) => s.frame === pick.frame && s.person === person));
      return track ? [{ from: pick.frame, track }] : [];
    });
  if (!locked.length) return null;
  const track = locked.flatMap(({ from, track: t }, i) => {
    const start = i === 0 ? 0 : from;
    const end = locked[i + 1]?.from ?? Infinity;
    return t.filter((s) => s.frame >= start && s.frame < end);
  });
  const arms = arm === 'auto' ? (['right', 'left'] as const) : [arm];
  const best = arms
    .flatMap((side) => {
      const result = swing(track, side, aspect, true) ?? swing(track, side, aspect, false);
      return result ? [{ side, ...result }] : [];
    })
    .sort((a, b) => b.score - a.score)[0];
  return { arm: best?.side ?? (arm === 'left' ? 'left' : 'right'), sightings: sightingsOf(track), top: best?.top ?? null, manual: true };
}

export function findBowler(frames: PoseFrame[], aspect: number, picks: Pick[] = [], arm: Arm | 'auto' = 'auto'): BowlerResult {
  const people = linkPeople(frames, aspect);
  const manual = picks.length ? chosen(people, picks, arm, aspect) : null;
  return manual ? { people, bowler: manual, identification: 'manual' } : { people, ...automatic(people, aspect) };
}
