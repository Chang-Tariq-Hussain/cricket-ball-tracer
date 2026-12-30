/** What can be said about a tracked delivery: its bounce and its speed. */
import type { Delivery } from '@/features/tracking/delivery';
import { median, type CameraView, type Point } from '@/features/tracking/space';

import { findBounce, predictBounce, type Bounce, type Sighted } from './bounce';
import { pitchFrom, type Calibration } from './pitch';
import { estimateSpeed, type Speed } from './speed';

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
}

export interface Flight {
  bounce: Bounce | null;
  speed: Speed;
}

export function analyseFlight(input: FlightInput): Flight {
  const { delivery, times, camera, aspect, view, calibration, calibrationAt, playback, markedReleaseMs } = input;
  const releaseMs = markedReleaseMs ?? delivery.release?.timeMs ?? null;
  // The first tracked path at or after release is the delivery.
  const path = delivery.tracks
    .filter((t) => releaseMs === null || t.points[t.points.length - 1]!.timeMs > releaseMs)
    .sort((a, b) => a.points[0]!.timeMs - b.points[0]!.timeMs)[0];
  const sighted: (Sighted & { size: number })[] = (path?.points ?? [])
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

  const speed = estimateSpeed({
    calibration: calibrationAt >= 0 ? calibration : null,
    aspect,
    offset: { x: -fixed.x, y: -fixed.y },
    releaseMs: markedReleaseMs,
    bounce,
    playback,
    frameMs: median(times.slice(1, 60).map((t, i) => t - times[i]!)),
    ballSize: median(sighted.map((p) => p.size)),
  });
  // Back to where it is in its own frame, for drawing.
  if (bounce) {
    const moved = camera[bounce.frame]!;
    bounce = { ...bounce, at: { x: bounce.at.x + moved.x, y: bounce.at.y + moved.y } };
  }
  return { bounce, speed };
}
