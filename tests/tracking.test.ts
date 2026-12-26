import { findBowler } from '@/features/tracking/bowler';
import { analyseDelivery } from '@/features/tracking/delivery';
import { drawDelivery } from '@/features/tracking/drawing';
import { compare } from '@/features/tracking/evaluate';
import { emptyAnnotation, addBox, markNoBall, reject } from '@/features/detection/annotations';

import { ASPECT, body, candidate, scene } from './support/scenes';

/** The ball leaves the hand at frame 10 and falls, bouncing at frame 22. */
const flight = (i: number): [number, number] => {
  const t = i - 10;
  return [0.36 + t * 0.055, i <= 22 ? 0.25 + t * 0.012 + t * t * 0.0028 : 0.25 + 12 * 0.012 + 144 * 0.0028 - (i - 22) * 0.03];
};

/** The bowler's hand swings from hip height up over the head around frame 9. */
const hand = (i: number): [number, number] => {
  const angle = Math.PI * Math.min(1, Math.max(0, (i - 5) / 6));
  return [0.33 + Math.sin(angle) * 0.1, 0.4 + Math.cos(angle) * 0.16];
};

/**
 * A white shoe on a walking keeper and a round logo both outscore the ball.
 * The ball is weak, and missing for two frames.
 */
const delivery = (ballFrom = 10, ballTo = 28) =>
  scene(36, (i) => {
    const keeper = 1.45 + i * 0.006;
    const detections = [
      candidate(`shoe-${i}`, [keeper + 0.02, 0.79], 0.85, 0.025, 0.6),
      candidate(`logo-${i}`, [1.1, 0.2], 0.8, 0.03, 0),
    ];
    if (i >= ballFrom && i <= ballTo && i !== 17 && i !== 18) {
      detections.push(candidate(`ball-${i}`, flight(i), 0.35, 0.02, 0.9));
    }
    return { detections, people: [body(0.3, hand(i)), body(keeper)] };
  });

test('the bowler is the person whose arm swings over, not the other one', () => {
  const input = delivery();
  const frames = input.frames.map((f) => ({ timeMs: f.timestampMs, people: input.results.get(f.frameIndex)!.people! }));
  const bowler = findBowler(frames, ASPECT)!;
  expect(bowler.arm).toBe('right');
  expect(bowler.sightings.get(0)!.box.x).toBeCloseTo(0.2 / ASPECT);
  expect(findBowler(frames.map((f) => ({ ...f, people: f.people.slice(1) })), ASPECT)).toBeNull();
});

test('the moving ball is chosen over a brighter shoe and logo', () => {
  const { balls, release, tracks } = analyseDelivery(delivery());
  expect(tracks).toHaveLength(1);
  for (let i = 10; i <= 28; i++) {
    if (i === 17 || i === 18) {
      expect(balls[i]).toMatchObject({ state: 'predicted', detectionId: null, confidence: null });
    } else expect(balls[i]).toMatchObject({ state: 'confirmed', detectionId: `ball-${i}` });
  }
  expect(balls[29]!.state).toBe('predicted');
  expect(balls[35]!.state).toBe('lost');
  expect(balls[2]!.state).toBe('lost');
  expect(release).toMatchObject({ source: 'ball', timeMs: 333 });
});

test('with no ball in the video, shoes and logos are not reported', () => {
  const { balls, release } = analyseDelivery(delivery(99, 99));
  expect(balls.every((b) => b.state === 'lost')).toBe(true);
  expect(release!.source).toBe('arm');
});

test('a shaking camera does not turn a logo into a moving ball', () => {
  const input = scene(30, (i) => {
    const dx = i % 2 ? 0.03 : -0.03;
    return { detections: [candidate(`logo-${i}`, [1 + (i % 2 ? 0.03 : 0), 0.3], 0.9)], shift: [i ? dx : 0, 0] };
  });
  expect(analyseDelivery(input).tracks).toEqual([]);
});

test('a ball coming towards a front-on camera is kept although it barely moves', () => {
  const input = scene(12, (i) => ({
    detections: [candidate(`b-${i}`, [0.9 + i * 0.002, 0.35 + i * 0.006], 0.5, 0.015 + i * 0.002, 0.7)],
  }));
  expect(analyseDelivery({ ...input, view: 'front' }).tracks).toHaveLength(1);
});

test('corrections change the track: rejected boxes are dropped and marked balls are kept', () => {
  const input = delivery();
  const annotations = new Map([
    [12, reject(emptyAnnotation(12, 400), 'ball-12')],
    [13, markNoBall(emptyAnnotation(13, 433))],
    [2, addBox(emptyAnnotation(2, 67), { x: 0.5, y: 0.5, width: 0.02, height: 0.02 }, 'white-ball')],
  ]);
  const { balls } = analyseDelivery({ ...input, annotations });
  expect(balls[12]!.state).toBe('predicted');
  expect(balls[13]!.state).toBe('lost');
  expect(balls[2]).toMatchObject({ state: 'confirmed', manual: true });
});

test('comparison against labels: single-frame picks the shoe, tracking finds the ball', () => {
  const input = delivery();
  const annotations = new Map(
    input.frames.map(({ frameIndex: i, timestampMs }) => {
      const ball = input.results.get(i)!.detections.find((d) => d.id === `ball-${i}`);
      const label = emptyAnnotation(i, timestampMs);
      return [i, ball ? addBox(label, ball.box, 'white-ball') : markNoBall(label)];
    }),
  );
  const result = compare({ ...input, annotations }, 0.3);
  expect(result.singleFrame).toMatchObject({ found: 0, recall: 0, precision: 0 });
  expect(result.tracking).toMatchObject({ found: 17, false: 0, missed: 0, precision: 1, recall: 1 });
});

test('the preview marks predictions differently, and debugging shows every candidate', () => {
  const input = delivery();
  const found = analyseDelivery(input);
  const at = (i: number, debug: boolean) => drawDelivery(found, i, input.frames[i]!.timestampMs, input.results.get(i), debug, ASPECT);
  expect(at(12, false).overlays.map((o) => o.kind)).toEqual(['model', 'bowler']);
  expect(at(17, false).overlays.map((o) => o.kind)).toEqual(['predicted', 'bowler']);
  expect(at(17, false).marks).toContainEqual(expect.objectContaining({ key: 'trail-17', hollow: true }));
  expect(at(10, false).marks.some((m) => m.type === 'ring')).toBe(true);
  expect(at(12, true).overlays.filter((o) => o.kind === 'model')).toHaveLength(3);
});

test('a long noisy video is analysed in reasonable time', () => {
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const input = scene(900, (i) => ({
    detections: Array.from({ length: 10 }, (_, n) => candidate(`n-${i}-${n}`, [random() * 1.7, random()], random() * 0.5)),
  }));
  const started = Date.now();
  analyseDelivery(input);
  console.info(`900 frames with 10 random candidates each: ${Date.now() - started} ms`);
  expect(Date.now() - started).toBeLessThan(20000);
}, 30000);
