import { addBox, emptyAnnotation, markNoBall } from '@/features/detection/annotations';
import { BallDetectionService } from '@/features/detection/ballDetectionService';
import { DetectionJobManager } from '@/features/detection/detectionJobManager';
import { detectionStorage } from '@/features/detection/detectionStorage';
import { exportDataset } from '@/features/detection/exportDataset';
import type { FrameStorageService } from '@/features/frames/frameStorageService';
import { compareRuns, matches, rates, runKey, score, type RunFrame, type SavedRun, type Truth } from '@/features/validation/metrics';
import { watchStalls } from '@/features/validation/performance';
import { exportValidation, reportText, type ReportData } from '@/features/validation/report';
import { snapshot, truthsFrom } from '@/features/validation/runs';
import { MIN_EVIDENCE_FRAMES, missingEvidence, type Evidence } from '@/features/validation/scenarios';
import { DEFAULT_META, validationStorage } from '@/features/validation/validationStorage';
import type { FrameRecord } from '@/types/frames';

import { fakeDetector } from './support/fakeDetector';
import { ASPECT, body, candidate, scene } from './support/scenes';

jest.mock('expo-file-system', () => jest.requireActual('./support/fakeFileSystem').fakeFileSystem());
const { File, Directory, Paths } = jest.requireMock('expo-file-system');

const box = (x: number) => ({ x, y: 0.5, width: 0.02, height: 0.03 });
const at = (x: number, confidence = 0.9, nearLeg = false) => ({ box: box(x), confidence, nearLeg });
const frame = (frameIndex: number, candidates: RunFrame['candidates'], tracked: number | null): RunFrame => ({
  frameIndex,
  candidates,
  tracked: tracked === null ? null : box(tracked),
  state: tracked === null ? 'lost' : 'confirmed',
});
const run = (frames: RunFrame[], extra: Partial<SavedRun> = {}): SavedRun => ({
  modelId: 'model-1000',
  modelName: 'balls.tflite',
  appVersion: '1.5.0',
  grid: 1,
  createdAt: 1,
  releaseMs: null,
  frames,
  ...extra,
});
const truths = (entries: [number, number | null][]) =>
  new Map<number, Truth>(entries.map(([i, x]) => [i, { frameIndex: i, boxes: x === null ? [] : [box(x)] }]));
const order = [0, 1, 2, 3, 4, 5];

test('a position matches only within about a ball width of the label', () => {
  expect(matches(box(0.51), [box(0.5)], ASPECT)).toBe(true);
  expect(matches(box(0.55), [box(0.5)], ASPECT)).toBe(false);
  expect(matches(box(0.5), [], ASPECT)).toBe(false);
});

test('false positives, misses, wrong picks and unproposed balls are counted separately', () => {
  // 0 found, 1 wrong pick (ball available), 2 dropped, 3 never proposed, 4 false alarm on a shoe, 5 rightly empty.
  const frames = [
    frame(0, [at(0.1)], 0.1),
    frame(1, [at(0.2), at(0.7)], 0.7),
    frame(2, [at(0.3)], null),
    frame(3, [], null),
    frame(4, [at(0.8, 0.9, true)], 0.8),
    frame(5, [], null),
  ];
  const labels = truths([[0, 0.1], [1, 0.2], [2, 0.3], [3, 0.4], [4, null], [5, null]]);
  const c = score(run(frames), 'tracking', labels, order, 0.3, ASPECT);
  expect(c).toMatchObject({ frames: 6, ballFrames: 4, tp: 1, fp: 2, fn: 3, fpNoBall: 1, fpNearLeg: 1, wrongPick: 1, dropped: 1, notProposed: 1 });
  const r = rates(c);
  expect(r.precision).toBeCloseTo(1 / 3);
  expect(r.recall).toBeCloseTo(1 / 4);
  expect(r.f1).toBeCloseTo(2 / 7);
});

test('the detector alone takes its most confident box above the threshold', () => {
  const frames = [frame(0, [at(0.1, 0.4), at(0.7, 0.8)], 0.1), frame(1, [at(0.2, 0.2)], 0.2)];
  const c = score(run(frames), 'plain', truths([[0, 0.1], [1, 0.2]]), order, 0.3, ASPECT);
  expect(c).toMatchObject({ tp: 0, fp: 1, fn: 2, wrongPick: 1, dropped: 1 });
});

test('a video with no visible ball has no recall, and every report is a false positive', () => {
  const frames = [frame(0, [], null), frame(1, [at(0.5)], 0.5)];
  const c = score(run(frames), 'tracking', truths([[0, null], [1, null]]), order, 0.3, ASPECT);
  expect(c).toMatchObject({ ballFrames: 0, fp: 1, fpNoBall: 1, pairs: 0 });
  expect(rates(c)).toEqual({ precision: 0, recall: null, f1: 0, continuity: null, iou: null, falsePerFrame: 0.5, msPerFrame: null });
  const clean = score(run([frame(0, [], null)]), 'tracking', truths([[0, null]]), order, 0.3, ASPECT);
  expect(rates(clean)).toEqual({ precision: null, recall: null, f1: null, continuity: null, iou: null, falsePerFrame: 0, msPerFrame: null });
});

test('continuity and interruptions only join frames that are really neighbours', () => {
  const frames = [0, 1, 2, 3, 5].map((i) => frame(i, [at(0.1)], i === 2 ? null : 0.1));
  // Frame 4 is unlabelled, so 3 and 5 are not a pair.
  const c = score(run(frames), 'tracking', truths([[0, 0.1], [1, 0.1], [2, 0.1], [3, 0.1], [5, 0.1]]), order, 0.3, ASPECT);
  expect(c).toMatchObject({ pairs: 3, keptPairs: 1, interruptions: 1, longestStretch: 2 });
});

test('runs are compared on identical labelled frames, and release error uses the marked frame', () => {
  const video = {
    runs: [
      run([frame(0, [at(0.1)], 0.1), frame(1, [at(0.2)], 0.2)], { releaseMs: 100 }),
      run([frame(0, [at(0.1)], 0.1)], { modelId: 'model-2000', releaseMs: null }),
    ],
    truths: truths([[0, 0.1], [1, 0.2]]),
    order,
    timesMs: new Map([[1, 33]]),
    releaseFrame: 1,
    aspect: ASPECT,
  };
  const keys = video.runs.map(runKey);
  expect(new Set(keys).size).toBe(2); // Same file name, different model.
  const rows = compareRuns([video], keys, 0.3);
  expect(rows.map((r) => r.counts.frames)).toEqual([1, 1, 1, 1]);
  expect(rows[1]!.releaseErrorsMs).toEqual([67]);
  expect(rows[3]).toMatchObject({ releaseErrorsMs: [], releaseNotEstimated: 1 });
  // A video lacking one of the runs is left out of the totals.
  const other = { ...video, runs: [video.runs[0]!] };
  expect(compareRuns([video, other], keys, 0.3)[0]!.videos).toBe(1);
});

test('corrected labels become the truth, and rejections alone do not', () => {
  const annotations = new Map([
    [1, addBox(emptyAnnotation(1, 33), box(0.2), 'white-ball', 'wrong-one')],
    [2, markNoBall(emptyAnnotation(2, 66))],
    [3, { ...emptyAnnotation(3, 99), rejected: ['x'] }],
  ]);
  expect([...truthsFrom(annotations).values()]).toEqual([
    { frameIndex: 1, boxes: [box(0.2)] },
    { frameIndex: 2, boxes: [] },
  ]);
});

test('a saved copy records what tracking said without labels, and flags candidates by feet', () => {
  const input = scene(1, () => ({ detections: [candidate('shoe', [0.52, 0.79], 0.9)], people: [body(0.5)] }));
  const { run: saved } = snapshot({ ...input, modelId: 'model-1', modelName: 'm', grid: 1 }, 5);
  expect(saved.frames[0]).toMatchObject({ state: 'lost', tracked: null, candidates: [{ nearLeg: true }] });
});

test('a scenario cannot be judged without labelled evidence', () => {
  const evidence = { labelledFrames: MIN_EVIDENCE_FRAMES, ballFrames: 8, noBallFrames: 0 } as Evidence;
  expect(missingEvidence('red-ball', null)).toMatch('Run detection');
  expect(missingEvidence('red-ball', { ...evidence, labelledFrames: 3 })).toMatch('at least 10');
  expect(missingEvidence('no-ball', evidence)).toMatch('No ball');
  expect(missingEvidence('red-ball', { ...evidence, ballFrames: 0 })).toMatch('Label the ball');
  expect(missingEvidence('red-ball', evidence)).toBeNull();
});

test('a finished run is kept with its timings, survives a new model, and test videos stay out of training data', async () => {
  const { detector } = fakeDetector();
  let clock = 1000;
  const service = new BallDetectionService(detector, () => ++clock);
  await service.removeModel();
  const source = new File(Paths.document, 'm.tflite');
  source.write('model');
  await service.importModel(source, 'balls.tflite');
  const jobs = new DetectionJobManager(service);
  const frames: FrameRecord[] = [0, 1].map((i) => {
    const image = new File(Paths.document, `v-${i}.jpg`);
    image.write('image');
    return { frameId: `v:${i}`, projectId: 'v-1', frameIndex: i, timestampMs: i * 33, width: 960, height: 540, localUri: image.uri, extractionStatus: 'ok' };
  });
  const input = { projectId: 'v-1', frames, video: { width: 960, height: 540 }, grid: 1 as const, view: 'side' as const };
  jobs.run(input);
  await jobs.whenIdle();
  const first = await validationStorage.runs('v-1');
  expect(first).toHaveLength(1);
  expect(first[0]!.frames).toHaveLength(2);
  expect((await validationStorage.performance('v-1'))[0]).toMatchObject({ device: 'Test device', frames: 2, failures: 0, peakMemoryMb: 200, detectMs: 40, sceneMs: 20 });

  await service.importModel(source, 'balls.tflite');
  jobs.run(input);
  await jobs.whenIdle();
  expect(await validationStorage.runs('v-1')).toHaveLength(2);

  // Labelling changes neither the model's results nor the saved copies.
  const results = await detectionStorage.results('v-1');
  await detectionStorage.saveAnnotation('v-1', addBox(emptyAnnotation(0, 0), box(0.5), 'white-ball'));
  expect(await detectionStorage.results('v-1')).toEqual(results);
  expect((await validationStorage.runs('v-1'))[0]).toEqual(first[0]);

  await validationStorage.saveMeta('v-1', { ...DEFAULT_META, testOnly: true });
  const storage = { load: async () => ({ frames }) } as unknown as FrameStorageService;
  const out = new Directory(Paths.document, 'out');
  out.create();
  expect(await exportDataset(['v-1'], storage, out, 1)).toEqual({ images: 0, missing: 0, testVideos: 1 });

  const data: ReportData = {
    video: 'Nets', date: 0, threshold: 0.3, totalFrames: 2, labelledFrames: 1,
    rows: compareRuns(
      [{ runs: first, truths: truths([[0, 0.5]]), order: [0, 1], timesMs: new Map(), releaseFrame: null, aspect: ASPECT }],
      first.map(runKey),
      0.3,
    ),
    scenarios: {}, performance: await validationStorage.performance('v-1'), trackingMs: 3,
  };
  expect(reportText(data)).toContain('Recall: 0%');
  expect(reportText(data)).toContain('White tennis ball, white shoes in the picture: not tested');
  const annotations = [...(await detectionStorage.annotations('v-1')).values()];
  expect(await exportValidation(out, data, { id: 'v-1', runs: first, annotations, meta: { ...DEFAULT_META, testOnly: true }, frames }, 2)).toBe(1);
  expect(new Directory(out, 'cricket-validation-2').list().map((f: { name: string }) => f.name).sort()).toEqual(['data.json', 'images', 'labels', 'report.md']);
});

test('a blocked script thread is noticed', () => {
  jest.useFakeTimers();
  let now = 0;
  const stop = watchStalls(() => now);
  now = 1200;
  jest.advanceTimersByTime(200);
  expect(stop()).toBe(1000);
  jest.useRealTimers();
});
