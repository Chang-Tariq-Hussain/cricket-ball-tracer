/**
 * Bowler identification on made-up poses. These check the rules; they are not
 * footage and say nothing about real-world accuracy.
 */
import { emptyAnnotation, addBox } from '@/features/detection/annotations';
import { findBowler, linkPeople, type PoseFrame } from '@/features/tracking/bowler';
import { analyseDelivery } from '@/features/tracking/delivery';
import type { Person } from '@/types/detection';

import { ASPECT, FPS, candidate, scene } from './support/scenes';

type XY = [number, number];
interface Shape {
  /** Feet position and body height, in frame heights. */
  x: number;
  feet?: number;
  height?: number;
  left?: XY;
  right?: XY;
}

/** Hands are given in body heights from the shoulder; negative y is up. */
function person({ x, feet = 0.8, height = 0.5, left = [-0.05, 0.3], right = [0.05, 0.3] }: Shape): Person {
  const at = (dx: number, dy: number) => ({ x: (x + dx * height) / ASPECT, y: feet - height + dy * height, score: 0.9 });
  const arm = (side: number, hand: XY) => ({ elbow: at(side + hand[0] / 2, 0.22 + hand[1] / 2), wrist: at(side + hand[0], 0.22 + hand[1]) });
  const l = arm(-0.06, left);
  const r = arm(0.06, right);
  return {
    score: 0.9,
    box: { x: (x - height * 0.2) / ASPECT, y: feet - height, width: (height * 0.4) / ASPECT, height },
    keypoints: [
      at(0, 0.08), at(0, 0.07), at(0, 0.07), at(0, 0.07), at(0, 0.07),
      at(-0.06, 0.22), at(0.06, 0.22),
      l.elbow, r.elbow, l.wrist, r.wrist,
      at(-0.04, 0.52), at(0.04, 0.52),
      at(-0.04, 0.75), at(0.04, 0.75),
      at(-0.04, 0.98), at(0.04, 0.98),
    ],
  };
}

/** An overarm swing that is highest around frame `top`. */
function overarm(i: number, top: number, side: 1 | -1): XY {
  const angle = Math.PI * Math.min(1, Math.max(0, (i - top + 4) / 6));
  return [side * (0.05 + Math.sin(angle) * 0.2), Math.cos(angle) * 0.33];
}

interface Run {
  side?: 'left' | 'right';
  /** 'behind' runs away from the camera, getting smaller. */
  view?: 'side' | 'front' | 'behind';
  start?: number;
}

/** Comes in for 20 frames, then bowls with the hand highest near frame 22. */
function bowler(i: number, { side = 'right', view = 'side', start = 0.4 }: Run = {}): Person {
  const coming = Math.min(i, 24);
  const hand = overarm(i, 22, side === 'right' ? 1 : -1);
  const shape: Shape =
    view === 'side'
      ? { x: start + coming * 0.018 }
      : view === 'front'
        ? { x: start + 0.4, feet: 0.55 + coming * 0.012, height: 0.25 + coming * 0.01 }
        : { x: start + 0.4, feet: 0.99 - coming * 0.01, height: 0.6 - coming * 0.009 };
  return person({ ...shape, [side]: hand });
}

const umpire = () => person({ x: 0.95, height: 0.52 });
const keeper = () => person({ x: 1.6, height: 0.28, feet: 0.45, left: [0.02, 0.2], right: [-0.02, 0.2] });
/** Both hands on the bat, lifting it over the shoulder and swinging. */
function batter(i: number): Person {
  const hand = overarm(i, 26, 1);
  return person({ x: 1.35, height: 0.3, feet: 0.6, right: hand, left: [hand[0] + 0.1, hand[1]] });
}
/** A small, blurry, distant person whose wrist position jumps about, as in the reported screenshots. */
const jittery = (i: number) =>
  person({ x: 1.2, height: 0.22, feet: 0.45, right: i % 7 === 3 ? [0.1, -0.3] : [0.05, 0.25] });

const poses = (count: number, people: (i: number) => Person[]): PoseFrame[] =>
  Array.from({ length: count }, (_, i) => ({ timeMs: Math.round((i * 1000) / FPS), people: people(i) }));

const others = (i: number) => [umpire(), keeper(), batter(i), jittery(i)];
const who = (frames: PoseFrame[], wanted: (i: number) => Person) => {
  const { bowler: found } = findBowler(frames, ASPECT);
  return found && found.sightings.get(10)?.box.x === wanted(10).box.x ? found.arm : null;
};

test.each<[string, Run]>([
  ['right arm, side view', {}],
  ['left arm, side view', { side: 'left' }],
  ['front view', { view: 'front' }],
  ['view from behind the bowler', { view: 'behind' }],
  ['left arm from behind', { view: 'behind', side: 'left' }],
])('the bowler is found among batter, keeper, umpire and a jittery figure: %s', (_, how) => {
  // Clothing colour is not looked at, so it cannot favour anyone.
  const run = (i: number) => bowler(i, how);
  const frames = poses(36, (i) => [...others(i), run(i)]);
  expect(who(frames, run)).toBe(how.side ?? 'right');
});

test('a batter, keeper, umpire and jitter alone give no bowler', () => {
  const { bowler: found, identification } = findBowler(poses(36, others), ASPECT);
  expect(found).toBeNull();
  expect(identification).toBe('none');
});

test('an arm action with no run-up, or two similar bowlers, is uncertain and labels nobody', () => {
  const still = poses(36, (i) => [person({ x: 0.5, right: overarm(i, 22, 1) }), umpire()]);
  expect(findBowler(still, ASPECT)).toMatchObject({ identification: 'uncertain', bowler: null });
  const two = poses(36, (i) => [bowler(i), bowler(i, { start: 1.3 })]);
  expect(findBowler(two, ASPECT)).toMatchObject({ identification: 'uncertain', bowler: null });
});

test('identity survives order changes, a short disappearance and walking past someone', () => {
  const frames = poses(36, (i) => {
    const people = [umpire(), ...(i >= 14 && i < 18 ? [] : [bowler(i)]), keeper()];
    return i % 2 ? people.reverse() : people;
  });
  const tracks = linkPeople(frames, ASPECT);
  expect(tracks).toHaveLength(3);
  expect(who(frames, (i) => bowler(i))).toBe('right');
});

test('a bowler who enters late and leaves is still found', () => {
  const frames = poses(50, (i) => [umpire(), ...(i >= 6 && i <= 30 ? [bowler(i)] : [])]);
  expect(who(frames, (i) => bowler(i))).toBe('right');
});

test('a tap overrides the automatic choice and follows that person; a later tap takes over from there', () => {
  const frames = poses(36, (i) => [bowler(i), umpire(), keeper()]);
  const at = (p: Person) => ({ x: p.box.x + p.box.width / 2, y: p.box.y + p.box.height / 2 });
  const picked = findBowler(frames, ASPECT, [{ frame: 5, ...at(umpire()) }]);
  expect(picked.identification).toBe('manual');
  expect(picked.bowler!.sightings.get(30)).toEqual(umpire());
  expect(picked.bowler!.top).toBeNull();
  const corrected = findBowler(frames, ASPECT, [{ frame: 5, ...at(umpire()) }, { frame: 20, ...at(bowler(20)) }]);
  expect(corrected.bowler!.sightings.get(19)).toEqual(umpire());
  expect(corrected.bowler!.sightings.get(22)).toEqual(bowler(22));
  expect(corrected.bowler!.arm).toBe('right');
});

/** The ball leaves the bowling hand at frame 23; a ball-like blob moves about before that. */
function withBall(people: (i: number) => Person[]) {
  return scene(36, (i) => ({
    people: people(i),
    detections: [
      ...(i >= 23 ? [candidate(`ball-${i}`, [0.9 + (i - 23) * 0.06, 0.28 + (i - 23) * 0.015], 0.4, 0.02, 0.9)] : []),
      ...(i >= 4 && i <= 12 ? [candidate(`early-${i}`, [1.4 - (i - 4) * 0.04, 0.15], 0.7, 0.02, 0.8)] : []),
    ],
  }));
}
const states = (d: ReturnType<typeof analyseDelivery>) => d.balls.map((b) => b.state);
const seen = (d: ReturnType<typeof analyseDelivery>) => d.balls.flatMap((b) => (b.detectionId ? [b.detectionId] : []));

test('with a confident bowler, nothing before the release is tracked', () => {
  const delivery = analyseDelivery(withBall((i) => [bowler(i), umpire()]));
  expect(delivery.release).toMatchObject({ source: 'ball' });
  expect(delivery.gateMs).not.toBeNull();
  expect(seen(delivery).every((id) => id.startsWith('ball-'))).toBe(true);
  expect(seen(delivery)).toContain('ball-35'); // Followed far from the bowler.
  expect(states(delivery).slice(0, 22).every((s) => s === 'lost')).toBe(true);
});

test('without a trusted bowler the ball is searched for everywhere, exactly as with no people at all', () => {
  const none = analyseDelivery(withBall(() => []));
  expect(none.gateMs).toBeNull();
  expect(seen(none)).toContain('early-8');
  expect(seen(none)).toContain('ball-30');
  const unsure = analyseDelivery(withBall((i) => [person({ x: 0.5, right: overarm(i, 22, 1) })]));
  expect(unsure.identification).toBe('uncertain');
  expect(states(unsure)).toEqual(states(none));
});

test('a wrongly chosen person cannot hide the ball unless the user chose them', () => {
  // The batter swings after the ball has gone; on their own they are never the bowler.
  const delivery = analyseDelivery(withBall((i) => [batter(i), umpire()]));
  expect(delivery.gateMs).toBeNull();
  expect(seen(delivery)).toContain('ball-25');
});

test('a marked release frame starts the trail there, whoever the bowler is', () => {
  const input = withBall(() => []);
  const delivery = analyseDelivery({ ...input, releaseFrame: 23 });
  expect(delivery.release).toMatchObject({ source: 'user' });
  expect(seen(delivery)[0]).toBe('ball-23');
  expect(seen(delivery).some((id) => id.startsWith('early'))).toBe(false);
  // A ball the user marked before the release is still theirs.
  const annotations = new Map([[2, addBox(emptyAnnotation(2, 67), { x: 0.5, y: 0.5, width: 0.02, height: 0.02 }, 'white-ball')]]);
  expect(analyseDelivery({ ...input, releaseFrame: 23, annotations }).balls[2]!.manual).toBe(true);
});
