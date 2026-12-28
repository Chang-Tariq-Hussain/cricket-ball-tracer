import { accept, addBox, emptyAnnotation, isLabelled, markNoBall, reject, undo } from '@/features/detection/annotations';
import { BallDetectionService, classesFor, orient } from '@/features/detection/ballDetectionService';
import { DetectionJobManager } from '@/features/detection/detectionJobManager';
import { detectionStorage } from '@/features/detection/detectionStorage';
import { exportDataset, labelText } from '@/features/detection/exportDataset';
import { boxBetween, moveBox, resizeBox, toImage } from '@/features/detection/geometry';
import type { FrameStorageService } from '@/features/frames/frameStorageService';
import type { FrameRecord } from '@/types/frames';

import { fakeDetector } from './support/fakeDetector';

jest.mock('expo-file-system', () => jest.requireActual('./support/fakeFileSystem').fakeFileSystem());
const { File, Directory, Paths } = jest.requireMock('expo-file-system');

const video = { width: 1920, height: 1080 };
let projects = 0;
let clock = 0;
const nextProject = () => `p-${++projects}`;

const frames = (count: number): FrameRecord[] =>
  Array.from({ length: count }, (_, i) => {
    const file = new File(Paths.document, `frame-${i}.jpg`);
    file.write(`image ${i}`);
    return {
      frameId: `p:${i}`,
      projectId: 'p',
      frameIndex: i,
      timestampMs: i * 33,
      width: 960,
      height: 540,
      localUri: file.uri,
      extractionStatus: 'ok',
    };
  });

async function setup(classCount = 3) {
  const { fake, detector } = fakeDetector();
  fake.classCount = classCount;
  const service = new BallDetectionService(detector, () => ++clock); // A real clock can repeat within a test.
  const source = new File(Paths.document, 'source.tflite');
  source.write('model');
  return { fake, service, source, jobs: new DetectionJobManager(service) };
}

beforeEach(async () => {
  await new BallDetectionService(fakeDetector().detector).removeModel();
});

test('only models with cricket ball outputs are accepted, and a refused one keeps the old model', async () => {
  expect(classesFor(1)).toEqual(['cricket-ball']);
  expect(classesFor(80)).toBeNull();
  const { fake, service, source } = await setup();
  const first = await service.importModel(source, 'balls.tflite');
  fake.classCount = 80;
  await expect(service.importModel(source, 'coco.tflite')).rejects.toThrow('not a cricket ball model');
  expect(await service.model()).toEqual(first);
  expect(new Directory(Paths.document, 'models').list()).toHaveLength(2); // model + model.json
});

test('detections carry class, confidence, time and the centre in original video pixels', async () => {
  const { service, source } = await setup();
  await service.importModel(source, 'balls.tflite');
  const [, frame] = frames(2);
  const result = await service.detect(frame!, video, 1);
  expect(result.detections[0]).toMatchObject({ ballClass: 'tennis-ball', confidence: 0.8, timestampMs: 33 });
  expect(result.detections[0]!.centerX).toBeCloseTo(0.125 * 1920);
  expect(result.detections[0]!.centerY).toBeCloseTo(0.25 * 1080);
  expect(orient(video, { width: 540, height: 960 })).toEqual({ width: 1080, height: 1920 });
});

test('there is no detection without a model', async () => {
  const { service } = await setup();
  await expect(service.detect(frames(1)[0]!, video, 1)).rejects.toThrow('No ball detection model');
});

test('pause, resume without repeating frames, retry failures, then cancel', async () => {
  const { fake, service, source, jobs } = await setup();
  await service.importModel(source, 'balls.tflite');
  const all = frames(12);
  const input = { projectId: nextProject(), frames: all, video, grid: 1 as const };
  fake.failing.add(all[1]!.localUri!);
  fake.beforeDetect = async (count) => {
    if (count === 7) jobs.pause();
  };

  jobs.run(input);
  await jobs.whenIdle();
  expect(jobs.getSnapshot()).toMatchObject({ status: 'paused', done: 6, failed: 1, total: 12 });
  expect((await detectionStorage.results(input.projectId)).size).toBe(7);

  jobs.run(input);
  await jobs.whenIdle();
  expect(jobs.getSnapshot()).toMatchObject({ status: 'failed', done: 11, failed: 1 });
  expect(fake.images).toHaveLength(13); // 12 frames, plus the failed one again

  fake.failing.clear();
  jobs.run(input);
  await jobs.whenIdle();
  expect(jobs.getSnapshot()).toMatchObject({ status: 'completed', done: 12, failed: 0, msPerFrame: 40 });
  expect(fake.images).toHaveLength(14);

  await detectionStorage.saveAnnotation(input.projectId, markNoBall(emptyAnnotation(0, 0)));
  await jobs.cancel(input.projectId);
  expect((await detectionStorage.results(input.projectId)).size).toBe(0);
  expect((await detectionStorage.annotations(input.projectId)).size).toBe(1);
});

test('changing the tiling runs every frame again', async () => {
  const { fake, service, source, jobs } = await setup();
  await service.importModel(source, 'balls.tflite');
  const input = { projectId: nextProject(), frames: frames(3), video };
  for (const grid of [1, 2] as const) {
    jobs.run({ ...input, grid });
    await jobs.whenIdle();
  }
  expect(fake.images).toHaveLength(6);
});

test('labels are edited apart from model output', () => {
  const box = { x: 0.1, y: 0.2, width: 0.1, height: 0.2 };
  const detection = { id: 'd', ballClass: 'cricket-ball' as const, confidence: 0.4, box, centerX: 0, centerY: 0, timestampMs: 0 };
  const accepted = accept(accept(emptyAnnotation(3, 99), detection, 'white-ball'), detection, 'white-ball');
  expect(accepted.boxes).toEqual([{ box, ballClass: 'white-ball', detectionId: 'd' }]);
  const rejected = reject(accepted, 'd');
  expect(rejected).toMatchObject({ boxes: [], rejected: ['d'] });
  expect(isLabelled(rejected)).toBe(false);
  expect(undo(rejected, 'd')).toEqual(emptyAnnotation(3, 99));
  expect(isLabelled(markNoBall(accepted))).toBe(true);
  expect(labelText(addBox(emptyAnnotation(0, 0), box, 'red-ball'))).toBe('1 0.150000 0.300000 0.100000 0.200000');
});

test('touches map onto the frame through letterboxing and zoom', () => {
  const view = { width: 400, height: 400 };
  const image = { width: 200, height: 100 }; // shown 400 × 200, 100 from the top
  expect(toImage({ x: 100, y: 150 }, view, image, 1, { x: 0, y: 0 })).toEqual({ x: 0.25, y: 0.25 });
  expect(toImage({ x: 100, y: 150 }, view, image, 2, { x: 0, y: 0 })).toEqual({ x: 0.375, y: 0.375 });
  expect(toImage({ x: 0, y: 0 }, view, image, 1, { x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
  expect(boxBetween({ x: 0.5, y: 0.1 }, { x: 0.2, y: 0.4 })).toMatchObject({ x: 0.2, y: 0.1 });
});

test('export writes images and labels for labelled frames only', async () => {
  const id = nextProject();
  const all = frames(3);
  const storage = { load: async () => ({ frames: all }) } as unknown as FrameStorageService;
  await detectionStorage.saveAnnotation(id, markNoBall(emptyAnnotation(0, 0)));
  await detectionStorage.saveAnnotation(id, addBox(emptyAnnotation(1, 33), { x: 0, y: 0, width: 0.5, height: 0.5 }, 'white-ball'));
  await detectionStorage.saveAnnotation(id, reject(emptyAnnotation(2, 66), 'x'));
  await detectionStorage.saveAnnotation(id, markNoBall(emptyAnnotation(9, 300))); // no longer extracted

  const destination = new Directory(Paths.document, 'exports');
  destination.create();
  expect(await exportDataset([id], storage, destination, 1)).toEqual({ images: 2, missing: 1, testVideos: 0 });
  const root = `${destination.path}/cricket-labels-1`;
  expect(new Directory(root, 'images').list().map((f: { name: string }) => f.name).sort()).toEqual([`${id}__f0.jpg`, `${id}__f1.jpg`]);
  expect(await new File(root, 'labels', `${id}__f1.txt`).text()).toBe('2 0.250000 0.250000 0.500000 0.500000');
  expect(await new File(root, 'labels', `${id}__f0.txt`).text()).toBe('');
});

test('a box can be moved and resized without leaving the frame', () => {
  const box = { x: 0.5, y: 0.5, width: 0.1, height: 0.1 };
  expect(moveBox(box, 1, -1)).toEqual({ x: 0.9, y: 0, width: 0.1, height: 0.1 });
  const wider = resizeBox(box, 0.1, 0, { width: 0.01, height: 0.01 });
  expect(wider.x).toBeCloseTo(0.45);
  expect(wider.width).toBeCloseTo(0.2);
  expect(resizeBox(box, -1, -1, { width: 0.02, height: 0.02 })).toMatchObject({ width: 0.02, height: 0.02 });
});
