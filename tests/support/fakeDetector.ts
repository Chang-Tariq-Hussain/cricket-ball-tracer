import type { NativeBallDetector, NativeObject } from '@/services/detector/nativeBallDetector';

/** Stands in for the Kotlin module in tests. The app itself never produces detections without a model. */
export function fakeDetector() {
  const fake = {
    classCount: 3,
    loads: [] as string[],
    images: [] as string[],
    failing: new Set<string>(),
    objects: [{ classIndex: 0, score: 0.8, x: 0.1, y: 0.2, width: 0.05, height: 0.1 }] as NativeObject[],
    beforeDetect: async (_count: number) => {},
  };
  const detector: NativeBallDetector = {
    load: async (uri) => {
      fake.loads.push(uri);
      return { inputSize: 640, classCount: fake.classCount };
    },
    detect: async (uri) => {
      fake.images.push(uri);
      await fake.beforeDetect(fake.images.length);
      if (fake.failing.has(uri)) throw new Error('This frame image could not be read.');
      return { latencyMs: 40, objects: fake.objects };
    },
    release: async () => {},
  };
  return { fake, detector };
}
