/** Puts pose, release and ball tracking together into one answer per frame. */
import { continuations, pathBetween, pathAhead } from './path';
import { inside, pitchFrom, playArea, target, type Calibration } from '@/features/scene/pitch';
import type { BoundingBox, FrameAnnotation, FrameResult } from '@/types/detection';

import { BODY, findBowler, point, torsoLength, type Arm, type Bowler, type Identification, type Pick, type Sighting } from './bowler';
import { distance, toSpace, type CameraView, type Point } from './space';
import { track, type Candidate, type FrameContext, type Release, type ScenePrior, type Track } from './tracker';

/** How long after the last sighting a position is still guessed. */
const PREDICT_AHEAD_MS = 105;

export type BallState = 'confirmed' | 'predicted' | 'uncertain' | 'lost';

export interface Ball {
  state: BallState;
  /** 0..1 of the frame; null when lost. A predicted box was not seen by the model. */
  box: BoundingBox | null;
  detectionId: string | null;
  confidence: number | null;
  manual: boolean;
  /** Seen again after frames where it was missing. */
  reacquired?: boolean;
}

export interface ReleaseEstimate extends Release {
  /** 'user': marked by hand. 'ball': seen leaving the hand. 'arm': only the arm suggests it. */
  source: 'user' | 'ball' | 'arm';
}

export interface Delivery {
  balls: Ball[];
  bowler: Bowler | null;
  identification: Identification;
  people: Sighting[][];
  /** Nothing the model saw before this time is tracked; null when the release is not trusted. */
  gateMs: number | null;
  release: ReleaseEstimate | null;
  tracks: Track[];
  /** The sightings of the delivery itself, in time order. */
  path: Candidate[];
  pathUncertain: boolean;
  /** Paths after release that do not follow on from the delivery, and so are not shown as the ball. */
  setAside: Track[];
}

export interface DeliveryInput {
  frames: { frameIndex: number; timestampMs: number }[];
  results: ReadonlyMap<number, FrameResult>;
  annotations?: ReadonlyMap<number, FrameAnnotation>;
  /** Frame width / height. */
  aspect: number;
  view: CameraView;
  /** The bowler as chosen by the user; overrides the automatic choice. */
  picks?: Pick[];
  arm?: Arm | 'auto';
  /** Source frame number the user marked as the release. */
  releaseFrame?: number | null;
  /** Where the user says the release happened, 0..1; used only with releaseFrame. */
  releasePoint?: { x: number; y: number } | null;
  /** The pitch as marked by the user; a hint for choosing between paths. */
  calibration?: Calibration | null;
}

type Only<T, K extends keyof T> = { [P in K]: T[P] };

/** The hand is highest at about release, so allow this much before it. */
const BEFORE_TOP_MS = 100;

const LOST: Ball = { state: 'lost', box: null, detectionId: null, confidence: null, manual: false };

/** The user's labels replace the model's candidates on the frames they cover. */
export function candidatesFor({ frames, results, annotations, aspect }: DeliveryInput): Candidate[] {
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

export function contextFor({ frames, results, aspect }: Only<DeliveryInput, 'frames' | 'results' | 'aspect'>): FrameContext[] {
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

/** The marked pitch, moved along with the camera into every frame. */
function sceneFor({ frames, aspect, calibration }: DeliveryInput, context: FrameContext[]): ScenePrior | null {
  if (!calibration) return null;
  const at = frames.findIndex((f) => f.frameIndex === calibration.frameIndex);
  const pitch = at >= 0 ? pitchFrom(calibration, aspect) : null;
  if (!pitch) return null;
  const area = playArea(pitch);
  const goal = target(pitch);
  const moved = (frame: number) => ({
    x: context[frame]!.camera.x - context[at]!.camera.x,
    y: context[frame]!.camera.y - context[at]!.camera.y,
  });
  return {
    inPlay: (p, frame) => inside(area, { x: p.x - moved(frame).x, y: p.y - moved(frame).y }),
    heading: (release, frame) => goal && { x: goal.x + moved(frame).x - release.x, y: goal.y + moved(frame).y - release.y },
  };
}

/** The first tracked sighting near the bowling hand, around the swing. */
function ballLeaving(tracks: Track[], top: NonNullable<Bowler['top']>): ReleaseEstimate | null {
  for (const t of tracks) {
    const near = t.points.filter((p) => p.timeMs >= top.timeMs - BEFORE_TOP_MS && p.timeMs <= top.timeMs + 400);
    const starts = near.find((p) => distance(p.at, top.wrist) <= top.torso * 2);
    if (starts) return { timeMs: starts.timeMs, at: starts.at, radius: top.torso * 0.4, source: 'ball' };
  }
  return null;
}

export function analyseDelivery(input: DeliveryInput): Delivery {
  const { frames, results, annotations, aspect, view } = input;
  const { bowler, identification, people } = findBowler(
    frames.map((f) => {
      const result = results.get(f.frameIndex);
      return { timeMs: f.timestampMs, people: result?.people ?? [], shift: result?.shift };
    }),
    aspect,
    input.picks,
    input.arm,
  );
  const top = bowler?.top ?? null;
  // Where the hand was at the top of the swing: a place to favour, never a limit.
  const fromArm: Release | null = top && { timeMs: top.timeMs, at: top.wrist, radius: top.torso * 0.6 };

  const marked = frames.findIndex((f) => f.frameIndex === input.releaseFrame);
  const markedMs = marked >= 0 ? frames[marked]!.timestampMs : null;
  let markedRelease: Release | null = null;
  if (markedMs !== null) {
    const person = bowler?.sightings.get(marked);
    const hand = person && bowler && point(person, bowler.arm === 'left' ? BODY.leftWrist : BODY.rightWrist, aspect);
    // The user's point beats the pose; both are areas to favour, not the ball's position.
    markedRelease = input.releasePoint
      ? { timeMs: markedMs, at: toSpace(input.releasePoint, aspect), radius: 0.08 }
      : hand
        ? { timeMs: markedMs, at: hand, radius: torsoLength(person, aspect) * 0.6 }
        : null;
  }

  const candidates = candidatesFor(input);
  const context = contextFor(input);
  const after = (ms: number) => candidates.filter((c) => c.manual || c.timeMs >= ms);
  const scene = sceneFor(input, context);

  /*
   * The ball is only tracked from release on, when the release can be trusted:
   * marked by the user, from a bowler they chose, or from an automatic bowler
   * whose hand the ball was actually seen leaving. Otherwise the whole video is
   * searched, so a wrong or missing bowler never stops ball detection.
   */
  let gateMs: number | null = markedMs ?? (bowler?.manual && top ? top.timeMs - BEFORE_TOP_MS : null);
  let tracks = track(gateMs === null ? candidates : after(gateMs), context, view, markedRelease ?? fromArm, scene);
  if (gateMs === null && top && fromArm && ballLeaving(tracks, top)) {
    const later = track(after(top.timeMs - BEFORE_TOP_MS), context, view, fromArm, scene);
    if (later.length) {
      gateMs = top.timeMs - BEFORE_TOP_MS;
      tracks = later;
    }
  }

  let release: ReleaseEstimate | null = null;
  if (markedMs !== null) {
    const first = tracks.flatMap((t) => t.points).filter((p) => p.timeMs >= markedMs).sort((a, b) => a.timeMs - b.timeMs)[0];
    const at = markedRelease?.at ?? first?.at;
    if (at) release = { timeMs: markedMs, at, radius: markedRelease?.radius ?? 0.04, source: 'user' };
  } else if (top && fromArm) {
    release = ballLeaving(tracks, top) ?? { ...fromArm, source: 'arm' };
  }

  // Once the release is trusted, the ball cannot turn into something else mid-delivery.
  const trusted = release && release.source !== 'arm' ? release : null;
  const { path, pathUncertain, kept, setAside } = continuations(tracks, trusted);
  tracks = kept;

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
      for (let f = p.frame + 1; f < next.frame; f++) guess(f, pathBetween(t.points, i, frames[f]!.timestampMs), p.size);
    });
  }
  // Between two parts of the same delivery the ball was unseen, not gone.
  path.slice(1).forEach((next, i) => {
    const p = path[i]!;
    if (next.timeMs - p.timeMs > 500) return;
    for (let f = p.frame + 1; f < next.frame; f++) guess(f, pathBetween(path, i, frames[f]!.timestampMs), p.size);
  });
  // A box the user drew is the answer for its frame, whether or not it fits the path.
  for (const c of candidates) {
    if (!c.manual || balls[c.frame]!.manual) continue;
    balls[c.frame] = { state: 'confirmed', box: boxAt(c.at, c.size), detectionId: c.id, confidence: null, manual: true };
  }
  // Say when the ball has been picked up again after going missing.
  let seenBefore = false;
  let missing = 0;
  balls.forEach((ball, i) => {
    if (ball.state === 'confirmed' || ball.state === 'uncertain') {
      if (seenBefore && missing) balls[i] = { ...ball, reacquired: true };
      seenBefore = true;
      missing = 0;
    } else missing++;
  });
  // Extrapolate a little past the end of each track, after all sightings are placed.
  for (const t of tracks) {
    const last = t.points[t.points.length - 1]!;
    if (t.points.length < 2 || t.uncertain) continue;
    for (let f = last.frame + 1; f < frames.length; f++) {
      if (frames[f]!.timestampMs - last.timeMs > PREDICT_AHEAD_MS) break;
      const at = pathAhead(t.points, frames[f]!.timestampMs);
      if (at.x < 0 || at.x > aspect || at.y < 0 || at.y > 1) break;
      guess(f, at, last.size);
    }
  }
  return { balls, bowler, identification, people, gateMs, release, tracks, path, pathUncertain, setAside };
}
