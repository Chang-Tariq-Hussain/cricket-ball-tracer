import type { NativeFrameExtractor } from '@/services/video/nativeFrameExtractor';

/** Stands in for the Kotlin module. Records what the app asked of it. */
export function fakeExtractor(timestampsUs: number[]) {
  const sessions = new Map<number, number[]>();
  let ids = 0;
  const fake = {
    timestampsUs,
    open: 0,
    closed: 0,
    decoded: [] as number[],
    largestBatch: 0,
    failing: new Set<number>(),
    /** Runs before each batch, so a test can pause or fail part-way. */
    beforeBatch: async (_batch: number) => {},
    batches: 0,
  };
  const extractor: NativeFrameExtractor = {
    inspect: async (uri) => {
      if (uri.includes('broken')) throw new Error('This video could not be opened.');
      return { width: 1280, height: 720, rotation: 0, mimeType: 'video/avc', timestampsUs: fake.timestampsUs };
    },
    open: async (_uri, wanted) => {
      fake.open++;
      sessions.set(++ids, [...wanted]);
      return ids;
    },
    nextBatch: async (id, limit) => {
      await fake.beforeBatch(++fake.batches);
      const batch = sessions.get(id)!.splice(0, limit);
      fake.largestBatch = Math.max(fake.largestBatch, batch.length);
      fake.decoded.push(...batch);
      return batch.map((timestampUs) => {
        const bad = fake.failing.has(timestampUs);
        return {
          timestampUs,
          uri: bad ? null : `file:///frames/frame-${timestampUs}.jpg`,
          width: bad ? 0 : 1280,
          height: bad ? 0 : 720,
          error: bad ? 'missing' : null,
        };
      });
    },
    close: async (id) => {
      fake.closed++;
      sessions.delete(id);
    },
  };
  return { fake, extractor };
}
