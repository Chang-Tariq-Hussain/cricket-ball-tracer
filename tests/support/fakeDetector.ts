import type { NativeBallDetector, NativeObject, NativeScene } from '@/services/detector/nativeBallDetector';

/** Stands in for the Kotlin module in tests. The app itself never produces detections without a model. */
export function fakeDetector() {
  const fake = {
    classCount: 3,
    loads: [] as string[],
    images: [] as string[],
    failing: new Set<string>(),
    areas: [] as number[][],
    cropObjects: [] as NativeObject[],
    objects: [{ classIndex: 0, score: 0.8, x: 0.1, y: 0.2, width: 0.05, height: 0.1 }] as NativeObject[],
    scene: { latencyMs: 20, people: [], shift: [0, 0], motion: [] } as NativeScene,
    beforeDetect: async (_count: number) => {},
  };
  const detector: NativeBallDetector = {
    load: async (uri) => {
      fake.loads.push(uri);
      return { inputSize: 640, classCount: fake.classCount };
    },
    detect: async (uri, _minScore, _grid, area) => {
      if (area?.length) {
        fake.areas.push(area);
        return { latencyMs: 40, objects: fake.cropObjects };
      }
      fake.images.push(uri);
      await fake.beforeDetect(fake.images.length);
      if (fake.failing.has(uri)) throw new Error('This frame image could not be read.');
      return { latencyMs: 40, objects: fake.objects };
    },
    analyze: async () => fake.scene,
    memory: async () => ({ usedMb: 200, device: 'Test device', emulator: false }),
    release: async () => {},
  };
  return { fake, detector };
}
