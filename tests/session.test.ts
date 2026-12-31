/** The delivery session as a whole, on the simulated camera. Not real footage. */
import { deliveryRecord } from '@/features/session/record';
import { analyseSession, searchIsStale, timing, type SessionSource } from '@/features/session/session';
import { DEFAULT_META, type VideoMeta } from '@/features/validation/validationStorage';
import type { Detection, FrameAnnotation } from '@/types/detection';

import { shoot, type Shot } from './support/camera';

const thing = (id: string, x: number, y: number): Detection => ({
  id,
  ballClass: 'cricket-ball',
  confidence: 0.9,
  box: { x, y, width: 0.012, height: 0.017 },
  centerX: 0,
  centerY: 0,
  timestampMs: 0,
});

function session(shot: Shot, meta: Partial<VideoMeta> = {}) {
  const made = shoot(shot);
  const at = made.cam.project(made.truth.at(0));
  const source: SessionSource = {
    frames: made.input.frames.map((f) => ({
      ...f,
      width: Math.round(made.cam.aspect * 1000),
      height: 1000,
    })),
    results: made.input.results,
    annotations: new Map<number, FrameAnnotation>(),
    view: shot.view === 'side' ? 'side' : 'front',
    meta: {
      ...DEFAULT_META,
      releaseFrame: made.releaseAt,
      releasePoint: { x: at.x, y: at.y },
      pitch: made.cam.calibration(),
      playback: 1,
      ...meta,
    },
  };
  return { made, source };
}

const ids = (source: SessionSource) => analyseSession(source, 'corrected')!.delivery.balls.map((b) => b.detectionId);

test('a second object does not take over the trail once the ball is lost', () => {
  const { source, made } = session({
    view: 'side',
    fps: 60,
    extra: (i) => (i >= 22 ? [thing(`other-${i}`, 0.15 + (i - 22) * 0.012, 0.1)] : []),
  });
  // The ball is last seen well before the other object appears.
  for (const [i, r] of source.results) if (i > 16) r.detections = r.detections.filter((d) => !d.id.startsWith('ball'));
  const { delivery } = analyseSession(source, 'corrected')!;
  expect(delivery.path.length).toBeGreaterThan(5);
  expect(delivery.setAside.length).toBeGreaterThan(0);
  expect(delivery.balls.slice(made.releaseAt).some((b) => b.detectionId?.startsWith('other'))).toBe(false);
});

test('five hidden frames are bridged, marked as predicted, and the ball picked up again', () => {
  const { source } = session({ view: 'side', fps: 30, hidden: [9, 10, 11, 12, 13] });
  const { delivery } = analyseSession(source, 'corrected')!;
  expect(delivery.balls.slice(9, 14).map((b) => b.state)).toEqual(Array(5).fill('predicted'));
  for (let i = 9; i <= 13; i++) expect(delivery.balls[i]).toMatchObject({ state: 'predicted', detectionId: null });
  expect(delivery.balls[14]).toMatchObject({ state: 'confirmed', reacquired: true });
});

test('uneven frame times are followed by their timestamps', () => {
  const { source, made } = session({ view: 'side', fps: 60 });
  source.frames = source.frames.filter((f) => f.frameIndex <= made.releaseAt || f.frameIndex % 3 !== 0);
  expect(timing(source.frames).variable).toBe(true);
  const { delivery, flight } = analyseSession(source, 'corrected')!;
  expect(delivery.path.length).toBeGreaterThan(20);
  expect(flight.bounce?.status).toBe('observed');
  expect(Math.abs(flight.bounce!.timeMs - made.bounceMs)).toBeLessThan(40);
});

test('changing the release recalculates everything and drops the closer search made for the old one', () => {
  const { source, made } = session({ view: 'side', fps: 30 });
  const found = source.results.get(8)!;
  found.detections = found.detections.map((d) => ({ ...d, focused: true }));
  const searched = { releaseFrame: source.meta.releaseFrame, releasePoint: source.meta.releasePoint };
  source.meta = { ...source.meta, searched };
  expect(searchIsStale(source.meta)).toBe(false);
  expect(ids(source)[8]).toBe('ball-8');

  source.meta = { ...source.meta, releaseFrame: made.releaseAt + 2, releasePoint: null };
  expect(searchIsStale(source.meta)).toBe(true);
  const after = ids(source);
  expect(after[made.releaseAt]).toBeNull();
  expect(after[8]).toBeNull();
  // The stored detections themselves are untouched.
  expect(source.results.get(8)!.detections).toHaveLength(1);
});

test('a release marked late is noticed and no speed is given', () => {
  const { source, made } = session({ view: 'side', fps: 60 });
  source.meta = { ...source.meta, releaseFrame: made.releaseAt + 6, releasePoint: null };
  const { flight } = analyseSession(source, 'corrected')!;
  expect(flight.speed).toMatchObject({ available: false, reason: expect.stringContaining('in flight before') });
});

test('the record keeps the app’s own answer apart from the corrections', () => {
  const { source, made } = session({ view: 'side', fps: 60 });
  const wrong = { x: 0.5, y: 0.1, width: 0.012, height: 0.017 };
  source.annotations = new Map([[10, { frameIndex: 10, timestampMs: 167, boxes: [{ box: wrong, ballClass: 'red-ball', detectionId: null }], rejected: [] } as never]]);
  const record = deliveryRecord(source, { id: 'abc', modelName: 'm.tflite', cameraView: 'side' }, 1)!;
  expect(record.corrected.ball[10]).toMatchObject({ state: 'corrected' });
  expect(record.ai.ball[10]!.x).not.toBeCloseTo(wrong.x + wrong.width / 2);
  expect(record.ai.speed.available).toBe(false);
  expect(record.corrections.releaseFrame).toBe(made.releaseAt);
  expect(record.corrections.pitchRoughnessM).toBeGreaterThan(0);
  const by = Object.fromEntries(record.checks.map((c) => [c.label, c]));
  expect(by['Release']!.status).toBe('corrected');
  expect(by['Bowler']!.status).toBe('unavailable');
  expect(by['Bounce']!.status).toBe('confirmed');
  expect(by['Wrong object']!.detail).toContain('0 right, 1 on something else');
  expect(JSON.stringify(record)).not.toContain('file:');
});

test('without anything from the user, checks never claim more than a guess', () => {
  const { source } = session({ view: 'bowler-end', fps: 30 }, { releaseFrame: null, releasePoint: null, pitch: null });
  const record = deliveryRecord(source, { id: 'abc', modelName: null, cameraView: 'bowler-end' }, 1)!;
  expect(record.corrected.speed.available).toBe(false);
  expect(record.checks.filter((c) => c.status === 'corrected')).toEqual([]);
  expect(record.checks.find((c) => c.label === 'Release')!.status).toBe('unavailable');
});
