/**
 * Pitch, bounce and speed rules against a virtual camera. Synthetic: these
 * numbers measure the geometry, not the app's accuracy on real video.
 */
import { pitchFrom, playArea, inside, target, usable } from '@/features/scene/pitch';
import { analyseFlight } from '@/features/scene/flight';
import { NEEDS_CALIBRATION } from '@/features/scene/speed';
import { analyseDelivery } from '@/features/tracking/delivery';
import { toSpace } from '@/features/tracking/space';

import { camera, LENGTH_M, shoot, type Shot, type ViewName } from './support/camera';

const VIEWS: ViewName[] = ['side', 'bowler-end', 'batter-end'];
const trackingFor = (v: ViewName) => (v === 'side' ? ('side' as const) : ('front' as const));

function run(shot: Shot, options: { playback?: number; noise?: number; marked?: boolean; releaseOff?: number } = {}) {
  const made = shoot(shot);
  const { playback = shot.slow ?? 1, noise = 0, marked = true, releaseOff = 0 } = options;
  const calibration = marked ? made.cam.calibration(noise) : null;
  const releaseFrame = made.releaseAt + releaseOff;
  const at = made.cam.project(made.truth.at(0));
  const view = trackingFor(shot.view);
  const delivery = analyseDelivery({
    ...made.input,
    view,
    calibration,
    releaseFrame,
    releasePoint: { x: at.x, y: at.y },
  });
  const flight = analyseFlight({
    delivery,
    times: made.input.frames.map((f) => f.timestampMs),
    camera: made.input.frames.map(() => ({ x: 0, y: 0 })),
    aspect: made.cam.aspect,
    view,
    calibration,
    calibrationAt: calibration ? 0 : -1,
    playback,
    markedReleaseMs: made.input.frames[releaseFrame]!.timestampMs,
  });
  return { ...made, delivery, flight };
}

test('the marked corners map the picture to metres and back', () => {
  for (const view of VIEWS) {
    const cam = camera(view);
    const pitch = pitchFrom(cam.calibration(), cam.aspect)!;
    const spot = cam.project([0.9, 13, 0]);
    const ground = pitch.toGround(toSpace(spot, cam.aspect))!;
    expect(ground.x).toBeCloseTo(0.9, 4);
    expect(ground.y).toBeCloseTo(13, 4);
    const back = pitch.toPicture(ground)!;
    expect(back.x).toBeCloseTo(spot.x * cam.aspect, 6);
    expect(back.y).toBeCloseTo(spot.y, 6);
    expect(inside(playArea(pitch), toSpace(cam.project([1.5, 10, 1.5]), cam.aspect))).toBe(true);
    expect(target(pitch)).not.toBeNull();
    expect(pitch.lengthM).toBeCloseTo(LENGTH_M);
  }
});

test('corners that do not go round the pitch are refused', () => {
  const [a, b, c, d] = camera('side').calibration().corners;
  expect(usable([a!, b!, c!, d!])).toBe(true);
  expect(usable([a!, c!, b!, d!])).toBe(false);
  expect(usable([a!, b!, c!])).toBe(false);
  expect(pitchFrom({ frameIndex: 0, lengthYards: 22, corners: [a!, a!, a!, a!] }, 1)).toBeNull();
});

test('a turn in the ball path is found as the bounce in all three views', () => {
  for (const view of VIEWS) {
    const { flight, bounceFrame, truth, delivery, releaseAt } = run({ view, fps: 30 });
    expect(delivery.balls[releaseAt + 3]!.state).toBe('confirmed');
    expect(flight.bounce).toMatchObject({ status: 'observed' });
    expect(Math.abs(flight.bounce!.frame - bounceFrame)).toBeLessThanOrEqual(1);
    expect(Math.abs(flight.bounce!.ground!.fromBatter - (LENGTH_M - truth.bounce[1]))).toBeLessThan(1.2);
  }
});

test('a bounce hidden from view is reported as uncertain, never observed', () => {
  const at = Math.round(shoot({ view: 'side' }).bounceFrame);
  const { flight } = run({ view: 'side', hidden: [at - 1, at, at + 1] });
  expect(flight.bounce).toMatchObject({ status: 'uncertain', ground: null });
  expect(flight.speed.available).toBe(false);
});

test('before the ball lands only a side view predicts the bounce, and says so', () => {
  const full = shoot({ view: 'side' });
  const last = Math.floor(full.bounceFrame) - 2;
  const hidden = full.input.frames.map((f) => f.frameIndex).filter((i) => i > last);
  const { flight } = run({ view: 'side', hidden });
  expect(flight.bounce).toMatchObject({ status: 'predicted', ground: null });
  expect(flight.speed.available).toBe(false);
  expect(run({ view: 'bowler-end', hidden }).flight.bounce).toBeNull();
});

test('a shown speed is near the true average and its range contains it', () => {
  for (const view of VIEWS) {
    for (const kmh of [70, 100]) {
      const { flight, truth } = run({ view, kmh, fps: 60 });
      // From far to the side a slow ball can be too uncertain to show, which is allowed.
      if (!flight.speed.available) {
        expect([view, kmh, flight.speed.reason]).toEqual(['side', 70, expect.stringContaining('too uncertain')]);
        continue;
      }
      expect(Math.abs(flight.speed.kmh - truth.averageKmh) / truth.averageKmh).toBeLessThan(0.12);
      expect(flight.speed.low).toBeLessThanOrEqual(truth.averageKmh);
      expect(flight.speed.high).toBeGreaterThanOrEqual(truth.averageKmh);
    }
  }
});

test('slow motion is divided out once the user says how slow it is', () => {
  const { flight, truth } = run({ view: 'side', slow: 4, fps: 30 });
  expect(flight.speed.available && Math.abs(flight.speed.kmh - truth.averageKmh) < 6).toBe(true);
});

test('speed is withheld when something it depends on is missing', () => {
  const reason = (r: ReturnType<typeof run>) => (r.flight.speed.available ? 'shown' : r.flight.speed.reason);
  expect(reason(run({ view: 'side', fps: 60 }, { marked: false }))).toBe(NEEDS_CALIBRATION);
  expect(reason(run({ view: 'side', fps: 60 }, { playback: 0 }))).toContain('slowed down');
  // A very fast ball in few frames: one frame either way is too much.
  expect(reason(run({ view: 'side', kmh: 130, fps: 15 }))).not.toBe('shown');
  // Saying normal speed for a 4× slow video gives an unbelievable number.
  expect(reason(run({ view: 'side', slow: 4 }, { playback: 1 }))).toContain('not believable');
});

test('candidates well off the pitch or going the wrong way do not take over the trail', () => {
  const decoy = (i: number) => {
    // A brighter thing crossing the top of the frame, outside the pitch, from release on.
    const x = 0.85 - (i - 4) * 0.035;
    return i < 4 || x < 0.02
      ? []
      : [{ id: `bird-${i}`, ballClass: 'cricket-ball' as const, confidence: 0.95, box: { x, y: 0.04, width: 0.01, height: 0.018 }, centerX: 0, centerY: 0, timestampMs: 0 }];
  };
  const { delivery, releaseAt } = run({ view: 'side', extra: decoy });
  for (let i = releaseAt; i < releaseAt + 12; i++) expect(delivery.balls[i]!.detectionId).toBe(`ball-${i}`);
});

test('a badly marked pitch still keeps the ball', () => {
  const { delivery, releaseAt } = run({ view: 'side' }, { noise: 0.08 });
  for (let i = releaseAt; i < releaseAt + 10; i++) expect(delivery.balls[i]!.detectionId).toBe(`ball-${i}`);
});

test('a release marked two frames late still tracks the ball', () => {
  const { delivery, releaseAt } = run({ view: 'bowler-end' }, { releaseOff: 2 });
  for (let i = releaseAt + 3; i < releaseAt + 12; i++) expect(delivery.balls[i]!.detectionId).toBe(`ball-${i}`);
});

test('a ball found again after a gap says so, and the gap stays predicted', () => {
  const { delivery } = run({ view: 'side', hidden: [9, 10] });
  expect(delivery.balls[9]).toMatchObject({ state: 'predicted', detectionId: null });
  expect(delivery.balls[11]).toMatchObject({ state: 'confirmed', reacquired: true });
});
