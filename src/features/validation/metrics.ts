/**
 * Scores answers against the user's own labels. Pure functions: nothing here
 * reads a model's opinion of itself, and unlabelled frames are never counted.
 */
import type { BallState } from '@/features/tracking/delivery';
import { distance, toSpace } from '@/features/tracking/space';
import type { BoundingBox } from '@/types/detection';

export interface RunCandidate {
  box: BoundingBox;
  confidence: number;
  /** Beside somebody's knee or ankle, where shoes are. */
  nearLeg?: boolean;
  /** From the zoomed-in second search. */
  focused?: boolean;
}

/** What the app said about one frame, without seeing any label. */
export interface RunFrame {
  frameIndex: number;
  candidates: RunCandidate[];
  /** The tracked ball; null when lost or only predicted. */
  tracked: BoundingBox | null;
  state: BallState;
  /** Ball detection time for this frame on the phone; absent in older runs. */
  ms?: number;
}

/** A frozen copy of one detection run, kept so later runs cannot overwrite it. */
export interface SavedRun {
  /** Retrained models often keep the same file name, so the import is identified too. */
  modelId: string;
  modelName: string;
  appVersion: string;
  grid: number;
  focused?: boolean;
  zoom?: boolean;
  /** Tracking was told the pitch or release the user marked. */
  guided?: boolean;
  createdAt: number;
  frames: RunFrame[];
  releaseMs: number | null;
}

export const runKey = (run: Pick<SavedRun, 'modelId' | 'modelName' | 'appVersion' | 'grid' | 'focused' | 'zoom' | 'guided'>) =>
  `${run.modelName} #${run.modelId.slice(-4)} · app ${run.appVersion}${run.grid > 1 ? ` · ${run.grid}×${run.grid} tiles` : ''}` +
  (run.zoom ? ' · closer look' : '') +
  (run.focused ? ' · zoomed search' : '') +
  (run.guided ? ' · with your corrections' : '');

/** A labelled ball smaller than this share of the frame height counts as small. */
const SMALL = 0.02;

export type Method = 'plain' | 'tracking';

export const METHOD_LABELS: Record<Method, string> = { plain: 'Detector alone', tracking: 'With tracking' };

/** The user's answer for one frame; no boxes means "no ball in this frame". */
export interface Truth {
  frameIndex: number;
  boxes: BoundingBox[];
}

export interface Counts {
  frames: number;
  ballFrames: number;
  tp: number;
  fp: number;
  fn: number;
  /** False positives on frames the user marked as having no ball. */
  fpNoBall: number;
  fpNearLeg: number;
  /** False positives on a spot that is proposed again and again, such as a logo. */
  fpFixed: number;
  smallFrames: number;
  smallTp: number;
  /** Ball frames where the detector proposed no box on the ball at all. */
  notProposed: number;
  /** The ball was among the candidates, but another object was chosen. */
  wrongPick: number;
  /** The ball was among the candidates, but nothing was reported. */
  dropped: number;
  /** Neighbouring frames that both show the ball, and how many of those were found in both. */
  pairs: number;
  keptPairs: number;
  interruptions: number;
  /** Neighbouring ball frames where a correct find was followed by another object. */
  switches: number;
  /** Times it was found again after being missed. */
  recoveries: number;
  longestStretch: number;
  /** Box overlap (IoU) summed over correct finds. */
  iouSum: number;
  /** Detection time summed over the frames that recorded it. */
  msSum: number;
  msFrames: number;
}

export const emptyCounts = (): Counts => ({
  frames: 0,
  ballFrames: 0,
  tp: 0,
  fp: 0,
  fn: 0,
  fpNoBall: 0,
  fpNearLeg: 0,
  fpFixed: 0,
  smallFrames: 0,
  smallTp: 0,
  notProposed: 0,
  wrongPick: 0,
  dropped: 0,
  pairs: 0,
  keptPairs: 0,
  interruptions: 0,
  switches: 0,
  recoveries: 0,
  longestStretch: 0,
  iouSum: 0,
  msSum: 0,
  msFrames: 0,
});

/** Overlap of two boxes: shared area as a share of the area they cover together. */
export function boxIou(a: BoundingBox, b: BoundingBox): number {
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const height = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const union = a.width * a.height + b.width * b.height - width * height;
  return union > 0 ? (width * height) / union : 0;
}

/** A position counts if its centre is within one labelled-ball width of the label's centre. */
export function matches(said: BoundingBox, truth: BoundingBox[], aspect: number): boolean {
  const centre = (b: BoundingBox) => toSpace({ x: b.x + b.width / 2, y: b.y + b.height / 2 }, aspect);
  return truth.some((t) => distance(centre(t), centre(said)) <= Math.max(t.height, t.width * aspect, 0.02));
}

function answer(frame: RunFrame, method: Method, threshold: number): BoundingBox | null {
  if (method === 'tracking') return frame.tracked;
  // "Detector alone" means on the whole frame, without the zoomed-in search.
  let best: RunCandidate | null = null;
  for (const c of frame.candidates) {
    if (!c.focused && c.confidence >= threshold && (!best || c.confidence > best.confidence)) best = c;
  }
  return best?.box ?? null;
}

export type Outcome = 'found' | 'missed' | 'wrong' | 'false' | 'correct-empty';

export function outcome(frame: RunFrame, truth: Truth, method: Method, threshold: number, aspect: number): Outcome {
  const said = answer(frame, method, threshold);
  if (!truth.boxes.length) return said ? 'false' : 'correct-empty';
  if (!said) return 'missed';
  return matches(said, truth.boxes, aspect) ? 'found' : 'wrong';
}

/** `order` lists every extracted frame, so that neighbours are real neighbours. */
export function score(
  run: SavedRun,
  method: Method,
  truths: ReadonlyMap<number, Truth>,
  order: number[],
  threshold: number,
  aspect: number,
): Counts {
  const counts = emptyCounts();
  const frames = new Map(run.frames.map((f) => [f.frameIndex, f]));
  /** Whether the previous frame showed the ball, and whether it was found then. */
  let previous: boolean | null = null;
  let lost = false;
  let stretch = 0;
  for (const frameIndex of order) {
    const truth = truths.get(frameIndex);
    const frame = frames.get(frameIndex);
    if (!truth || !frame) {
      previous = null;
      stretch = 0;
      continue;
    }
    counts.frames++;
    if (frame.ms !== undefined) {
      counts.msSum += frame.ms;
      counts.msFrames++;
    }
    const result = outcome(frame, truth, method, threshold, aspect);
    const found = result === 'found';
    if (result === 'wrong' || result === 'false') {
      counts.fp++;
      const said = answer(frame, method, threshold)!;
      if (frame.candidates.some((c) => c.nearLeg && matches(c.box, [said], aspect))) counts.fpNearLeg++;
      const again = run.frames.filter((f) => f.candidates.some((c) => matches(c.box, [said], aspect))).length;
      if (run.frames.length >= 10 && again >= run.frames.length * 0.4) counts.fpFixed++;
      if (result === 'false') counts.fpNoBall++;
    }
    if (!truth.boxes.length) {
      previous = null;
      stretch = 0;
      continue;
    }
    counts.ballFrames++;
    const proposed = frame.candidates.some((c) => matches(c.box, truth.boxes, aspect));
    if (!proposed) counts.notProposed++;
    const small = truth.boxes.every((b) => Math.max(b.height, b.width * aspect) < SMALL);
    if (small) counts.smallFrames++;
    if (small && found) counts.smallTp++;
    if (found) {
      counts.tp++;
      const said = answer(frame, method, threshold)!;
      counts.iouSum += Math.max(...truth.boxes.map((b) => boxIou(said, b)));
    } else {
      counts.fn++;
      if (proposed) {
        if (result === 'wrong') counts.wrongPick++;
        else counts.dropped++;
      }
    }
    if (previous !== null) {
      counts.pairs++;
      if (previous && found) counts.keptPairs++;
      if (previous && !found) counts.interruptions++;
      if (previous && result === 'wrong') counts.switches++;
    }
    if (found && lost) counts.recoveries++;
    lost = !found && (lost || previous === true);
    stretch = found ? stretch + 1 : 0;
    counts.longestStretch = Math.max(counts.longestStretch, stretch);
    previous = found;
  }
  return counts;
}

export function add(a: Counts, b: Counts): Counts {
  const sum = { ...a };
  for (const key of Object.keys(sum) as (keyof Counts)[]) {
    sum[key] = key === 'longestStretch' ? Math.max(a[key], b[key]) : a[key] + b[key];
  }
  return sum;
}

const ratio = (part: number, whole: number) => (whole ? part / whole : null);

/** null means it cannot be worked out from these labels. */
export function rates(c: Counts) {
  return {
    precision: ratio(c.tp, c.tp + c.fp),
    recall: ratio(c.tp, c.tp + c.fn),
    f1: ratio(2 * c.tp, 2 * c.tp + c.fp + c.fn),
    continuity: ratio(c.keptPairs, c.pairs),
    iou: ratio(c.iouSum, c.tp),
    falsePerFrame: ratio(c.fp, c.frames),
    msPerFrame: ratio(c.msSum, c.msFrames),
  };
}

export interface VideoData {
  runs: SavedRun[];
  truths: ReadonlyMap<number, Truth>;
  order: number[];
  timesMs: ReadonlyMap<number, number>;
  releaseFrame: number | null;
  aspect: number;
  /** What the user said about the video, used to break the scores down. */
  view?: string;
  ball?: string;
}

export interface Row {
  key: string;
  method: Method;
  counts: Counts;
  videos: number;
  /** Estimated minus labelled release time, one per video where both exist. */
  releaseErrorsMs: number[];
  releaseNotEstimated: number;
}

/**
 * Every row is scored on exactly the same frames: the labelled ones that all
 * compared runs processed. Videos lacking one of the runs are left out.
 */
export function compareRuns(videos: VideoData[], keys: string[], threshold: number): Row[] {
  const rows: Row[] = keys.flatMap((key) =>
    (['plain', 'tracking'] as const).map((method) => ({
      key,
      method,
      counts: emptyCounts(),
      videos: 0,
      releaseErrorsMs: [],
      releaseNotEstimated: 0,
    })),
  );
  for (const video of videos) {
    const runs = keys.map((key) => video.runs.find((r) => runKey(r) === key));
    if (runs.some((r) => !r)) continue;
    const processed = runs.map((r) => new Set(r!.frames.map((f) => f.frameIndex)));
    const shared = new Map([...video.truths].filter(([index]) => processed.every((set) => set.has(index))));
    if (!shared.size) continue;
    const releaseMs = video.releaseFrame === null ? undefined : video.timesMs.get(video.releaseFrame);
    for (const row of rows) {
      const run = runs[keys.indexOf(row.key)]!;
      row.counts = add(row.counts, score(run, row.method, shared, video.order, threshold, video.aspect));
      row.videos++;
      // Only tracking estimates a release.
      if (row.method === 'tracking' && releaseMs !== undefined) {
        if (run.releaseMs === null) row.releaseNotEstimated++;
        else row.releaseErrorsMs.push(run.releaseMs - releaseMs);
      }
    }
  }
  return rows;
}

/** The same comparison done separately for each camera view or ball type. */
export function breakdown(videos: VideoData[], by: 'view' | 'ball', keys: string[], threshold: number) {
  const groups = [...new Set(videos.map((v) => v[by] ?? 'unknown'))].sort();
  return groups.flatMap((group) => {
    const rows = compareRuns(videos.filter((v) => (v[by] ?? 'unknown') === group), keys, threshold);
    return rows.filter((r) => r.counts.frames).map((row) => ({ group, row }));
  });
}
