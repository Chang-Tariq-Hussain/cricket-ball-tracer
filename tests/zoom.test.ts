import { sameObject, zoomRegions } from '@/features/detection/zoom';
import { explain } from '@/features/tracking/explain';
import { analyseDelivery, type DeliveryInput } from '@/features/tracking/delivery';
import { boxIou, emptyCounts, rates, score, type SavedRun } from '@/features/validation/metrics';
import type { Detection, FrameResult } from '@/types/detection';

const found = (x: number, y: number, confidence: number, id = `${x}-${y}`): Detection => ({
  id,
  ballClass: 'cricket-ball',
  confidence,
  box: { x, y, width: 0.01, height: 0.006 },
  centerX: 0,
  centerY: 0,
  timestampMs: 0,
});
const portrait = { width: 1080, height: 1920 };

test('looks again only where it can help, at the frame’s own detail', () => {
  const [region, ...rest] = zoomRegions([found(0.5, 0.5, 0.2)], [], portrait, 640);
  expect(rest).toHaveLength(0);
  expect(region!.width * portrait.width).toBeCloseTo(640);
  expect(region!.height * portrait.height).toBeCloseTo(640);
  expect(zoomRegions([found(0.5, 0.5, 0.9)], [], portrait, 640)).toEqual([]);
  expect(zoomRegions([], [], portrait, 640)).toEqual([]);
  // Missing on this frame: look where it was on the previous one, even at the picture's edge.
  const [edge] = zoomRegions([], [found(0.985, 0.99, 0.5)], portrait, 640);
  expect(edge!.x + edge!.width).toBeCloseTo(1);
  expect(edge!.y + edge!.height).toBeCloseTo(1);
  const many = [0.05, 0.35, 0.65, 0.95].map((y) => found(0.5, y, 0.3));
  expect(zoomRegions(many, many.map((d) => ({ ...d, box: { ...d.box, x: 0.05 } })), portrait, 640)).toHaveLength(3);
});

test('merges tiny duplicates but keeps neighbouring objects apart', () => {
  const ball = { x: 0.5, y: 0.5, width: 0.01, height: 0.006 };
  expect(sameObject(ball, { ...ball, x: 0.5025, y: 0.5005 }, 0.5625)).toBe(true);
  expect(sameObject(ball, { ...ball, x: 0.515 }, 0.5625)).toBe(false);
  expect(sameObject(ball, { x: 0.45, y: 0.45, width: 0.1, height: 0.1 }, 0.5625)).toBe(false);
});

const frames = Array.from({ length: 10 }, (_, i) => ({ frameIndex: i, timestampMs: i * 33 }));

test('says why each raw box was used or not, without changing it', () => {
  const results = new Map<number, FrameResult>(
    frames.map((f, i) => [
      f.frameIndex,
      {
        ...f,
        status: 'ok',
        error: null,
        latencyMs: 40,
        detections: [found(0.2 + i * 0.05, 0.3 + i * 0.03, 0.7, `ball-${i}`), found(0.8, 0.8, 0.9, `logo-${i}`)],
      },
    ]),
  );
  // A logo must be seen for long enough to count as fixed.
  const long = Array.from({ length: 30 }, (_, i) => ({ frameIndex: i, timestampMs: i * 33 }));
  long.slice(10).forEach((f) =>
    results.set(f.frameIndex, { ...f, status: 'ok', error: null, latencyMs: 40, detections: [found(0.8, 0.8, 0.9, `logo-${f.frameIndex}`)] }),
  );
  const annotations = new Map([[3, { frameIndex: 3, timestampMs: 99, boxes: [], rejected: ['ball-3'], noBall: false }]]);
  const input: DeliveryInput = { frames: long, results, annotations, aspect: 0.5625, view: 'side' };
  const verdicts = explain(input, analyseDelivery(input));
  expect(verdicts(2).map((v) => [v.detection.id, v.status])).toEqual([
    ['logo-2', 'removed'],
    ['ball-2', 'chosen'],
  ]);
  expect(verdicts(2)[0]!.reason).toContain('one spot');
  expect(verdicts(3).find((v) => v.detection.id === 'ball-3')!.reason).toBe('you rejected it');
  expect(results.get(3)!.detections).toHaveLength(2);
});

test('scores box overlap, false positives per frame and time per frame', () => {
  const box = { x: 0.5, y: 0.5, width: 0.02, height: 0.02 };
  expect(boxIou(box, box)).toBeCloseTo(1);
  expect(boxIou(box, { ...box, x: 0.51 })).toBeCloseTo(1 / 3);
  const run = {
    modelId: 'm',
    modelName: 'm',
    appVersion: 'x',
    grid: 1,
    createdAt: 0,
    releaseMs: null,
    frames: [
      { frameIndex: 0, candidates: [], tracked: { ...box, x: 0.51 }, state: 'confirmed', ms: 100 },
      { frameIndex: 1, candidates: [], tracked: box, state: 'confirmed', ms: 300 },
    ],
  } satisfies SavedRun;
  const truths = new Map([
    [0, { frameIndex: 0, boxes: [box] }],
    [1, { frameIndex: 1, boxes: [] }],
  ]);
  const r = rates(score(run, 'tracking', truths, [0, 1], 0.3, 0.5625));
  expect(r.iou).toBeCloseTo(1 / 3);
  expect(r.falsePerFrame).toBe(0.5);
  expect(r.msPerFrame).toBe(200);
  expect(rates(emptyCounts()).iou).toBeNull();
});
