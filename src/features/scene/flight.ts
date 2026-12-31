/** What can be said about a tracked delivery: its bounce and its speed. */
import type { Delivery } from '@/features/tracking/delivery';
import { distance, median, type CameraView, type Point } from '@/features/tracking/space';

import { findBounce, predictBounce, type Bounce, type Sighted } from './bounce';
import { pitchFrom, type Calibration } from './pitch';
import { estimateSpeed, requirements, type Requirement, type Speed, type SpeedInput } from './speed';

export interface FlightInput {
  delivery: Delivery;
  times: number[];
  /** Summed camera movement per frame, frame heights. */
  camera: Point[];
  aspect: number;
  view: CameraView;
  calibration: Calibration | null;
  /** Position of the calibration frame in the list; -1 when it is no longer extracted. */
  calibrationAt: number;
  playback: number;
  /** Time of the frame the user marked as the release; only that is accurate enough to time from. */
  markedReleaseMs: number | null;
  /** Every candidate by frame position, in frame heights; used to doubt a late release mark. */
  candidates?: Point[][];
}

/** Carries the start of the path back to before the release and looks for the ball there. */
function inFlightBefore(path: Delivery['path'], candidates: Point[][], releaseMs: number): boolean {
  const first = path.filter((p) => p.timeMs >= releaseMs).slice(0, 4);
  const a = first[0];
  const b = first[first.length - 1];
  if (!a || !b || a === b || a.timeMs - releaseMs > 100) return false;
  const per = { x: (b.at.x - a.at.x) / (b.frame - a.frame), y: (b.at.y - a.at.y) / (b.frame - a.frame) };
  let found = 0;
  for (let back = 1; back <= 4; back++) {
    const at = { x: a.at.x - per.x * back, y: a.at.y - per.y * back };
    const reach = Math.max(0.008, 0.3 * Math.hypot(per.x, per.y));
    if (candidates[a.frame - back]?.some((c) => distance(c, at) <= reach)) found++;
  }
  return found >= 2;
}

export interface Flight {
  bounce: Bounce | null;
  speed: Speed;
  requirements: Requirement[];
}

export function analyseFlight(input: FlightInput): Flight {
  const { delivery, times, camera, aspect, view, calibration, calibrationAt, playback, markedReleaseMs } = input;
  const releaseMs = markedReleaseMs ?? delivery.release?.timeMs ?? null;
  const sighted: (Sighted & { size: number })[] = delivery.path
    .filter((p) => releaseMs === null || p.timeMs >= releaseMs)
    .map((p) => ({
      frame: p.frame,
      timeMs: p.timeMs,
      size: p.size,
      at: { x: p.at.x - camera[p.frame]!.x, y: p.at.y - camera[p.frame]!.y },
    }));

  // Positions are compared with the camera removed, so the pitch is placed the same way.
  const fixed = calibration && calibrationAt >= 0 ? camera[calibrationAt]! : { x: 0, y: 0 };
  const pitch = calibration ? pitchFrom(calibration, aspect, { x: -fixed.x, y: -fixed.y }) : null;
  let bounce = findBounce(sighted, pitch) ?? (pitch && view === 'side' ? predictBounce(sighted, pitch) : null);

  const speedInput: SpeedInput = {
    calibration: calibrationAt >= 0 ? calibration : null,
    aspect,
    offset: { x: -fixed.x, y: -fixed.y },
    releaseMs: markedReleaseMs,
    bounce,
    playback,
    frameMs: median(times.slice(1).map((t, i) => t - times[i]!)),
    ballSize: median(sighted.map((p) => p.size)),
    pathUncertain: delivery.pathUncertain,
    seenMs: sighted.map((p) => p.timeMs),
    releaseLooksLate: markedReleaseMs !== null && inFlightBefore(delivery.path, input.candidates ?? [], markedReleaseMs),
  };
  const speed = estimateSpeed(speedInput);
  // Back to where it is in its own frame, for drawing.
  if (bounce) {
    const moved = camera[bounce.frame]!;
    bounce = { ...bounce, at: { x: bounce.at.x + moved.x, y: bounce.at.y + moved.y } };
  }
  return { bounce, speed, requirements: requirements(speedInput) };
}
