import { emptyAnnotation, addBox, markNoBall } from '@/features/detection/annotations';
import { BallDetectionService } from '@/features/detection/ballDetectionService';
import { DetectionJobManager } from '@/features/detection/detectionJobManager';
import { detectionStorage } from '@/features/detection/detectionStorage';
import { MANIFEST_HEADER, manifestRows } from '@/features/detection/exportDataset';
import { planSearch } from '@/features/detection/focusedSearch';
import { labelQueue, nextToLabel } from '@/features/detection/labelQueue';
import { analyseDelivery } from '@/features/tracking/delivery';
import { breakdown, runKey, score, type SavedRun, type Truth } from '@/features/validation/metrics';
import { DEFAULT_META, validationStorage } from '@/features/validation/validationStorage';
import { classFor, trackingView } from '@/features/validation/videoInfo';
import type { FrameRecord } from '@/types/frames';

import { fakeDetector } from './support/fakeDetector';
import { ASPECT, candidate, scene } from './support/scenes';

jest.mock('expo-file-system', () => jest.requireActual('./support/fakeFileSystem').fakeFileSystem());
const { File, Paths } = jest.requireMock('expo-file-system');

test('every frame near the release is suggested for labelling, and every tenth elsewhere', () => {
  const queue = labelQueue(100, 40);
  expect(queue.slice(0, 5)).toEqual([0, 10, 20, 30, 35]);
  expect(queue.filter((i) => i >= 35 && i <= 70)).toHaveLength(36);
  expect(labelQueue(25, null)).toEqual([0, 10, 20]);
  expect(nextToLabel([0, 10, 20], 10, (i) => i === 20)).toBe(0);
  expect(nextToLabel([0, 10], 0, () => true)).toBe(-1);
});

test('camera view and ball type come from the user, with the project setting as fallback', () => {
  expect(trackingView('batter-end', 'side')).toBe('front');
  expect(trackingView('unknown', 'side')).toBe('side');
  expect([classFor('yellow-tennis'), classFor('white-tennis'), classFor('red-tape'), classFor('unknown')]).toEqual([
    'tennis-ball', 'white-ball', 'red-ball', null,
  ]);
});

test('the manifest ties each label to its frame, time, visibility, release point and view', () => {
  const meta = { ...DEFAULT_META, view: 'batter-end' as const, ball: 'white-tape' as const, releaseFrame: 4, releasePoint: { x: 0.5, y: 0.25 } };
  const ball = addBox(emptyAnnotation(7, 233), { x: 0.1, y: 0.2, width: 0.02, height: 0.04 }, 'white-ball');
  expect(manifestRows('p__f7', 'p', meta, ball)).toEqual([
    'p__f7.jpg,p,batter-end,white-tape,7,233,1,4,0.500000,0.250000,2,0.110000,0.220000,0.020000,0.040000,,0',
  ]);
  const none = manifestRows('p__f8', 'p', DEFAULT_META, markNoBall(emptyAnnotation(8, 266)))[0]!;
  expect(none.split(',')).toHaveLength(MANIFEST_HEADER.split(',').length);
  expect(none).toBe('p__f8.jpg,p,unknown,unknown,8,266,0,,,,,,,,,,0');
});

/** The ball is lost for the second half of its flight. */
const lostBall = () =>
  scene(30, (i) => ({
    detections: i >= 5 && i <= 14 ? [candidate(`b-${i}`, [0.3 + (i - 5) * 0.04, 0.3 + (i - 5) * 0.01], 0.6, 0.02, 0.9)] : [],
  }));

test('the closer search looks ahead of the lost ball with a widening crop, inside the picture', () => {
  const input = lostBall();
  const plan = planSearch(analyseDelivery(input), input.frames.map((f) => f.timestampMs), ASPECT);
  expect(plan[0]!.index).toBe(15);
  expect(plan.every((c) => c.index >= 15)).toBe(true);
  const first = plan[0]!.region;
  const later = plan[8]!.region;
  // It contains where the ball would be next.
  expect((0.3 + 10 * 0.04) / ASPECT).toBeGreaterThan(first.x);
  expect((0.3 + 10 * 0.04) / ASPECT).toBeLessThan(first.x + first.width);
  expect(later.height).toBeGreaterThan(first.height);
  for (const { region } of plan) {
    expect(region.x).toBeGreaterThanOrEqual(0);
    expect(region.y + region.height).toBeLessThanOrEqual(1.000001);
  }
  expect(planSearch(analyseDelivery(scene(10, () => ({}))), [0, 33], ASPECT)).toEqual([]);
});

test('closer-search finds are added beside the whole-frame ones, saved as a separate run', async () => {
  const { fake, detector } = fakeDetector();
  let clock = 5000;
  const service = new BallDetectionService(detector, () => ++clock);
  const source = new File(Paths.document, 'm.tflite');
  source.write('model');
  await service.importModel(source, 'balls.tflite');
  const jobs = new DetectionJobManager(service);
  const frames: FrameRecord[] = [0, 1].map((i) => {
    const image = new File(Paths.document, `c-${i}.jpg`);
    image.write('image');
    return { frameId: `c:${i}`, projectId: 'c-1', frameIndex: i, timestampMs: i * 33, width: 960, height: 540, localUri: image.uri, extractionStatus: 'ok' };
  });
  const input = { projectId: 'c-1', frames, video: { width: 960, height: 540 }, grid: 1 as const, view: 'side' as const };
  jobs.run(input);
  await jobs.whenIdle();
  fake.cropObjects = [
    { ...fake.objects[0]! }, // Already found on the whole frame.
    { classIndex: 0, score: 0.6, x: 0.6, y: 0.6, width: 0.02, height: 0.03 },
  ];
  const plan = [{ index: 1, region: { x: 0.4, y: 0.4, width: 0.3, height: 0.5 } }];
  expect(await jobs.focus(input, plan)).toMatchObject({ crops: 1, added: 1 });
  expect(await jobs.focus(input, plan)).toMatchObject({ added: 1 }); // Running it again does not pile up.
  const results = await detectionStorage.results('c-1');
  expect(results.get(1)!.detections.map((d) => !!d.focused)).toEqual([false, true]);
  expect(results.get(0)!.detections).toHaveLength(1);
  expect(fake.areas[0]).toEqual([0.4, 0.4, 0.3, 0.5]);
  const runs = await validationStorage.runs('c-1');
  expect(runs.map((r) => !!r.focused).sort()).toEqual([false, true]);
  expect(new Set(runs.map(runKey)).size).toBe(2);
});

test('scores are split by camera view, and count small balls and fixed spots', () => {
  const box = { x: 0.1, y: 0.5, width: 0.008, height: 0.015 };
  const logo = { box: { x: 0.9, y: 0.05, width: 0.05, height: 0.08 }, confidence: 0.9 };
  const run: SavedRun = {
    modelId: 'model-1', modelName: 'm', appVersion: '1', grid: 1, createdAt: 0, releaseMs: null,
    frames: Array.from({ length: 10 }, (_, i) => ({ frameIndex: i, candidates: [logo, { box, confidence: 0.1, focused: true }], tracked: null, state: 'lost' })),
  };
  const truths = new Map<number, Truth>([[0, { frameIndex: 0, boxes: [box] }]]);
  const order = run.frames.map((f) => f.frameIndex);
  // The detector alone ignores closer-search candidates.
  expect(score(run, 'plain', truths, order, 0.05, ASPECT)).toMatchObject({ tp: 0, fp: 1, fpFixed: 1, smallFrames: 1, smallTp: 0 });
  const video = { runs: [run], truths, order, timesMs: new Map(), releaseFrame: null, aspect: ASPECT };
  const groups = breakdown([{ ...video, view: 'batter-end' }, { ...video, view: 'bowler-end' }], 'view', [runKey(run)], 0.3);
  expect([...new Set(groups.map((g) => g.group))]).toEqual(['batter-end', 'bowler-end']);
});

test('detection looks closer at an unsure candidate, once per frame, and records it apart', async () => {
  const { fake, detector } = fakeDetector();
  fake.objects = [{ classIndex: 0, score: 0.2, x: 0.5, y: 0.5, width: 0.01, height: 0.02 }];
  fake.cropObjects = [{ classIndex: 0, score: 0.7, x: 0.501, y: 0.5, width: 0.01, height: 0.02 }];
  const service = new BallDetectionService(detector);
  jest.spyOn(service, 'load').mockResolvedValue({ id: 'm', name: 'm', classes: ['cricket-ball'], inputSize: 640, sizeBytes: 1 });
  const frame = { frameIndex: 0, timestampMs: 0, localUri: 'file:///f.jpg', width: 1920, height: 1080 } as FrameRecord;
  const result = await service.detect(frame, { width: 1920, height: 1080 }, 1, undefined, { previous: [] });
  expect(fake.areas).toHaveLength(1);
  expect(result.detections).toMatchObject([{ confidence: 0.7, zoomed: true }]);
  expect(result.latencyMs).toBe(80);
  const off = await service.detect(frame, { width: 1920, height: 1080 }, 1);
  expect(off.detections).toMatchObject([{ confidence: 0.2 }]);
  expect(fake.areas).toHaveLength(1);
});
