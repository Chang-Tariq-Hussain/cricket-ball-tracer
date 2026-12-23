import { FrameExtractionService } from '@/features/frames/frameExtractionService';
import { clampPosition, nearestPosition } from '@/features/frames/frameNavigationService';
import { selectFrames } from '@/features/frames/frameSamplingService';
import { ProcessingJobManager } from '@/features/frames/processingJobManager';
import { VideoMetadataService } from '@/features/frames/videoMetadataService';
import { expoFrameStorage as storage } from '@/features/frames/expoFrameStorage';
import type { ExtractionOptions, FrameRecord } from '@/types/frames';

import { fakeExtractor } from './support/fakeExtractor';

jest.mock('expo-file-system', () => jest.requireActual('./support/fakeFileSystem').fakeFileSystem());

const fileSystem = jest.requireMock('expo-file-system');
const at30 = (n: number) => Array.from({ length: n }, (_, i) => Math.round((i * 1_000_000) / 30));
const EVERY: ExtractionOptions = { sampling: { mode: 'every' }, startMs: 0, endMs: null, maxDimension: 1280 };

let project = 0;
function setup(timestamps = at30(45), changes: [string, boolean][] = []) {
  const { fake, extractor } = fakeExtractor(timestamps);
  const extraction = new FrameExtractionService(new VideoMetadataService(extractor), extractor);
  const manager = () =>
    new ProcessingJobManager(extraction, storage, async (id, complete) => void changes.push([id, complete]));
  return { fake, extraction, manager, jobs: manager(), source: { id: `p-${++project}`, sourceVideoUri: 'file:///v.mp4' }, changes };
}
async function run(jobs: ProcessingJobManager, begin: Promise<void>) {
  await begin;
  await jobs.whenIdle();
  return jobs.getSnapshot();
}
beforeEach(() => {
  fileSystem.Paths.availableDiskSpace = 10 * 1024 ** 3;
});

describe('sampling', () => {
  const vfr = [0, 10_000, 50_000, 60_000, 200_000, 233_000, 500_000, 900_000];

  test('every frame keeps variable-frame-rate timing', () => {
    expect(selectFrames(vfr, { mode: 'every' })).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
  test('interval takes the first real frame at or after each instant, without repeats', () => {
    expect(selectFrames(vfr, { mode: 'interval', intervalMs: 100 })).toEqual([0, 4, 6, 7]);
  });
  test.each([
    [5, 6],
    [10, 3],
    [15, 2],
    [30, 1],
  ])('%i fps from a 30 fps source takes every %ith frame', (framesPerSecond, step) => {
    const picked = selectFrames(at30(31), { mode: 'rate', framesPerSecond });
    expect(picked).toEqual(Array.from({ length: Math.floor(30 / step) + 1 }, (_, i) => i * step));
  });
  test('a rate above the source rate cannot invent frames', () => {
    expect(selectFrames(at30(5), { mode: 'rate', framesPerSecond: 120 })).toEqual([0, 1, 2, 3, 4]);
  });
  test('a time range is inclusive and measured from the first frame', () => {
    const offset = at30(31).map((t) => t + 5_000_000);
    expect(selectFrames(offset, { mode: 'every' }, 100, 200)).toEqual([3, 4, 5, 6]);
    expect(selectFrames(offset, { mode: 'every' }, 5000, null)).toEqual([]);
  });
});

test('navigation clamps and finds the nearest timestamp', () => {
  const frames = [0, 100, 250, 900].map((timestampMs) => ({ timestampMs }) as FrameRecord);
  expect([clampPosition(-1, 4), clampPosition(9, 4), clampPosition(2.4, 4), clampPosition(3, 0)]).toEqual([0, 3, 2, 0]);
  expect([-5, 49, 51, 600, 5000].map((ms) => nearestPosition(frames, ms))).toEqual([0, 0, 1, 3, 3]);
});

test('extracts every frame in bounded batches with original timestamps', async () => {
  const vfr = [70_000, 80_000, 120_000, 570_000];
  const { jobs, source, fake, changes } = setup([...at30(1), ...vfr]);
  const snapshot = await run(jobs, jobs.start(source, EVERY));

  expect(snapshot).toMatchObject({ status: 'completed', saved: 5, failed: 0, total: 5 });
  const state = (await storage.load(source.id))!;
  expect(state.frames.map((f) => f.timestampMs)).toEqual([0, 70, 80, 120, 570]);
  expect(state.frames[1]).toMatchObject({ frameId: `${source.id}:1`, projectId: source.id, frameIndex: 1, width: 1280, extractionStatus: 'ok' });
  expect(state.frames[1]!.localUri).toMatch(/\/frames\/frame-70000\.jpg$/);
  expect([fake.open, fake.closed]).toEqual([1, 1]);
  expect(changes).toEqual([[source.id, false], [source.id, true]]);
});

test('a large job never asks the decoder for more than one small batch', async () => {
  const { jobs, source, fake } = setup(at30(3000));
  expect(await run(jobs, jobs.start(source, EVERY))).toMatchObject({ status: 'completed', saved: 3000 });
  expect(fake.largestBatch).toBeLessThanOrEqual(10);
  expect((await storage.load(source.id))!.frames).toHaveLength(3000);
}, 60_000);

test('pause, then resume without decoding saved frames again', async () => {
  const { jobs, source, fake } = setup();
  fake.beforeBatch = async (n) => void (n === 2 && jobs.pause());
  const paused = await run(jobs, jobs.start(source, EVERY));
  expect(paused).toMatchObject({ status: 'paused', saved: 20, total: 45 });
  expect(fake.closed).toBe(1);

  const done = await run(jobs, jobs.resume(source));
  expect(done).toMatchObject({ status: 'completed', saved: 45 });
  expect(fake.decoded).toEqual(at30(45));
});

test('a crash part-way is recoverable after a restart', async () => {
  const { jobs, manager, source, fake } = setup();
  fake.beforeBatch = async (n) => {
    if (n === 3) throw new Error('decoder died');
  };
  expect(await run(jobs, jobs.start(source, EVERY))).toMatchObject({ status: 'failed', saved: 20, error: 'decoder died' });

  const restarted = manager();
  expect(await run(restarted, restarted.resume(source))).toMatchObject({ status: 'completed', saved: 45 });
  expect(new Set(fake.decoded).size).toBe(fake.decoded.length);
});

test('frames that fail are reported and retried alone', async () => {
  const { jobs, source, fake } = setup();
  fake.failing.add(at30(45)[7]!);
  expect(await run(jobs, jobs.start(source, EVERY))).toMatchObject({ status: 'failed', saved: 44, failed: 1 });

  fake.failing.clear();
  fake.decoded.length = 0;
  expect(await run(jobs, jobs.resume(source))).toMatchObject({ status: 'completed', saved: 45, failed: 0 });
  expect(fake.decoded).toEqual([at30(45)[7]]);
});

test('cancel stops the job and removes only its frames', async () => {
  const { jobs, source, fake } = setup();
  const video = new fileSystem.File(fileSystem.root, 'source.mp4');
  video.write('keep me');
  let cancelled: Promise<void> | undefined;
  fake.beforeBatch = async (n) => void (n === 2 && (cancelled = jobs.cancel(source.id)));
  await jobs.start(source, EVERY);
  await jobs.whenIdle();
  await cancelled;

  expect(jobs.getSnapshot().status).toBe('idle');
  expect(await storage.load(source.id)).toBeNull();
  expect(video.exists).toBe(true);
});

test('low space stops a new job without deleting the old frames, and Retry repeats it', async () => {
  const { jobs, source } = setup();
  await run(jobs, jobs.start(source, EVERY));
  fileSystem.Paths.availableDiskSpace = 1024;

  const sampled: ExtractionOptions = { ...EVERY, sampling: { mode: 'rate', framesPerSecond: 10 } };
  expect(await run(jobs, jobs.start(source, sampled))).toMatchObject({ status: 'failed', error: expect.stringMatching(/free space/) });
  expect((await storage.load(source.id))!.frames).toHaveLength(45);

  fileSystem.Paths.availableDiskSpace = 10 * 1024 ** 3;
  expect(await run(jobs, jobs.resume(source))).toMatchObject({ status: 'completed', total: 15 });
});

test('rejects invalid videos, empty ranges, oversized jobs and a second concurrent job', async () => {
  const { jobs, source } = setup(at30(4000));
  expect(await run(jobs, jobs.start({ id: source.id, sourceVideoUri: 'file:///broken.mp4' }, EVERY))).toMatchObject({ status: 'failed' });
  expect(await run(jobs, jobs.start(source, { ...EVERY, startMs: 999_999 }))).toMatchObject({ error: expect.stringMatching(/no frames/) });
  expect(await run(jobs, jobs.start(source, EVERY))).toMatchObject({ error: expect.stringMatching(/limit 3000/) });

  const first = jobs.start(source, { ...EVERY, endMs: 1000 });
  await expect(jobs.start(source, EVERY)).rejects.toThrow('still running');
  await run(jobs, first);
});

test('an interrupted write leaves earlier batches readable', async () => {
  const { jobs, source } = setup();
  await run(jobs, jobs.start(source, EVERY));
  new fileSystem.File(fileSystem.root, 'projects', source.id, 'frames', 'chunk-000009.json.tmp').write('{"half');
  expect((await storage.load(source.id))!.frames).toHaveLength(45);
});

test('retrieves the single frame closest to a time', async () => {
  const { extraction } = setup();
  const frame = await extraction.frameAt('file:///v.mp4', 345, 'file:///tmp/');
  expect(frame.timestampUs).toBe(at30(45)[10]);
});
