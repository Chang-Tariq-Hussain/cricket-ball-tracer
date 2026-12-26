/** Puts pose, release and ball tracking together into one answer per frame. */
import type { BoundingBox, FrameAnnotation, FrameResult } from '@/types/detection';

import { BODY, findBowler, point, torsoLength, type Bowler } from './bowler';
import { distance, toSpace, type CameraView, type Point } from './space';
import { track, type Candidate, type FrameContext, type Release, type Track } from './tracker';

/** Frames after the last sighting for which a position is still guessed. */
const PREDICT_AHEAD = 3;

export type BallState = 'confirmed' | 'predicted' | 'uncertain' | 'lost';

export interface Ball {
  state: BallState;
  /** 0..1 of the frame; null when lost. A predicted box was not seen by the model. */
  box: BoundingBox | null;
  detectionId: string | null;
  confidence: number | null;
  manual: boolean;
}

export interface ReleaseEstimate extends Release {
  /** 'ball': the ball was seen leaving the hand. 'arm': only the arm's position suggests it. */
  source: 'ball' | 'arm';
}

export interface Delivery {
  balls: Ball[];
  bowler: Bowler | null;
  release: ReleaseEstimate | null;
  tracks: Track[];
}

export interface DeliveryInput {
  frames: { frameIndex: number; timestampMs: number }[];
  results: ReadonlyMap<number, FrameResult>;
  annotations?: ReadonlyMap<number, FrameAnnotation>;
  /** Frame width / height. */
  aspect: number;
  view: CameraView;
}

const LOST: Ball = { state: 'lost', box: null, detectionId: null, confidence: null, manual: false };

/** The user's labels replace the model's candidates on the frames they cover. */
function candidatesFor({ frames, results, annotations, aspect }: DeliveryInput): Candidate[] {
  return frames.flatMap(({ frameIndex, timestampMs }, frame): Candidate[] => {
    const label = annotations?.get(frameIndex);
    if (label?.noBall) return [];
    const of = (box: BoundingBox, id: string, score: number) => ({
      frame,
      timeMs: timestampMs,
      id,
      at: toSpace({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, aspect),
      size: (box.width * aspect + box.height) / 2,
      score,
    });
    if (label?.boxes.length) {
      return label.boxes.map((b, i) => ({ ...of(b.box, `user-${frameIndex}-${i}`, 1), manual: true }));
    }
    return (results.get(frameIndex)?.detections ?? [])
      .filter((d) => !label?.rejected.includes(d.id))
      .map((d) => ({ ...of(d.box, d.id, d.confidence), motion: d.motion }));
  });
}

function contextFor({ frames, results, aspect }: DeliveryInput): FrameContext[] {
  let camera: Point = { x: 0, y: 0 };
  return frames.map(({ frameIndex }) => {
    const result = results.get(frameIndex);
    camera = { x: camera.x + (result?.shift?.x ?? 0) * aspect, y: camera.y + (result?.shift?.y ?? 0) };
    const legs = (result?.people ?? []).flatMap((person) => {
      const torso = torsoLength(person, aspect);
      return [BODY.leftKnee, BODY.rightKnee, BODY.leftAnkle, BODY.rightAnkle].flatMap((i) => {
        const at = point(person, i, aspect);
        return at ? [{ at, torso }] : [];
      });
    });
    return { camera, legs };
  });
}

export function analyseDelivery(input: DeliveryInput): Delivery {
  const { frames, results, annotations, aspect, view } = input;
  const bowler = findBowler(
    frames.map((f) => ({ timeMs: f.timestampMs, people: results.get(f.frameIndex)?.people ?? [] })),
    aspect,
  );
  // Where the hand was at the top of the swing: a place to favour, never a limit.
  const fromArm: Release | null = bowler && {
    timeMs: bowler.top.timeMs,
    at: bowler.top.wrist,
    radius: bowler.top.torso * 0.6,
  };
  const tracks = track(candidatesFor(input), contextFor(input), view, fromArm);

  let release: ReleaseEstimate | null = fromArm && { ...fromArm, source: 'arm' };
  if (bowler && fromArm) {
    // Better evidence: the first tracked sighting clear of the hand, near the swing.
    for (const t of tracks) {
      const near = t.points.filter((p) => p.timeMs >= fromArm.timeMs - 200 && p.timeMs <= fromArm.timeMs + 400);
      const starts = near.find((p) => distance(p.at, fromArm.at) <= bowler.top.torso * 2);
      if (starts) {
        release = { timeMs: starts.timeMs, at: starts.at, radius: bowler.top.torso * 0.4, source: 'ball' };
        break;
      }
    }
  }

  const balls: Ball[] = frames.map(() => LOST);
  const boxAt = (p: Point, size: number): BoundingBox => ({
    x: (p.x - size / 2) / aspect,
    y: p.y - size / 2,
    width: size / aspect,
    height: size,
  });
  const guess = (frame: number, at: Point, size: number) => {
    if (balls[frame]!.state !== 'lost' || annotations?.get(frames[frame]!.frameIndex)?.noBall) return;
    balls[frame] = { ...LOST, state: 'predicted', box: boxAt(at, size) };
  };
  for (const t of tracks) {
    t.points.forEach((p, i) => {
      balls[p.frame] = {
        state: t.uncertain ? 'uncertain' : 'confirmed',
        box: boxAt(p.at, p.size),
        detectionId: p.id,
        confidence: p.manual ? null : p.score,
        manual: !!p.manual,
      };
      const next = t.points[i + 1];
      if (!next) return;
      for (let f = p.frame + 1; f < next.frame; f++) {
        const share = (frames[f]!.timestampMs - p.timeMs) / (next.timeMs - p.timeMs || 1);
        guess(f, { x: p.at.x + (next.at.x - p.at.x) * share, y: p.at.y + (next.at.y - p.at.y) * share }, p.size);
      }
    });
  }
  // Extrapolate a little past the end of each track, after all sightings are placed.
  for (const t of tracks) {
    const [before, last] = [t.points[t.points.length - 2], t.points[t.points.length - 1]!];
    if (!before || t.uncertain) continue;
    for (let f = last.frame + 1; f <= last.frame + PREDICT_AHEAD && f < frames.length; f++) {
      const ratio = (frames[f]!.timestampMs - last.timeMs) / (last.timeMs - before.timeMs || 1);
      const at = { x: last.at.x + (last.at.x - before.at.x) * ratio, y: last.at.y + (last.at.y - before.at.y) * ratio };
      if (at.x < 0 || at.x > aspect || at.y < 0 || at.y > 1) break;
      guess(f, at, last.size);
    }
  }
  return { balls, bowler, release, tracks };
}
