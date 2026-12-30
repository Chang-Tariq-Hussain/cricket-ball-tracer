/**
 * Average ball speed from release to bounce, using the marked pitch and the
 * video's own frame times. One camera cannot measure the release position, so
 * it is assumed to be by the popping crease at head height, and the answer is a
 * range. It reads the tracking result and never changes it.
 */
import type { Point } from '@/features/tracking/space';

import type { Bounce } from './bounce';
import { CREASE_M, PITCH_WIDTH_M, pitchFrom, type Calibration } from './pitch';

/** How many times slower than real life the video plays. */
export const PLAYBACK = [
  { value: 0, label: 'Not said' },
  { value: 1, label: 'Normal' },
  { value: 2, label: '2× slow' },
  { value: 4, label: '4× slow' },
  { value: 8, label: '8× slow' },
];

/** Metres from the bowler's stumps, height, and how far from the middle: each a middle value and a spread. */
const RELEASE = { along: [CREASE_M, 0.8], height: [2, 0.4], across: [0, 0.7] } as const;
/** How far off a tapped corner may be, as a share of frame height. */
const TAP = 0.006;
const MAX_SPREAD = 0.4;

export type Speed =
  | { available: true; kmh: number; low: number; high: number }
  | { available: false; reason: string };

export const NEEDS_CALIBRATION = 'Speed unavailable – camera calibration required.';
const unavailable = (reason: string): Speed => ({ available: false, reason });

export interface SpeedInput {
  calibration: Calibration | null;
  aspect: number;
  /** Camera movement between the calibration frame and the bounce, frame heights. */
  offset: Point;
  /** Only a release the user marked is accurate enough to time from. */
  releaseMs: number | null;
  bounce: Bounce | null;
  playback: number;
  /** Time between the extracted frames around the delivery. */
  frameMs: number;
  /** Width of the ball at the bounce, frame heights. */
  ballSize: number;
}

export function estimateSpeed(input: SpeedInput): Speed {
  const { calibration, aspect, offset, releaseMs, bounce, playback, frameMs, ballSize } = input;
  if (!calibration || !calibration.lengthYards || !pitchFrom(calibration, aspect)) return unavailable(NEEDS_CALIBRATION);
  if (releaseMs === null) return unavailable('Speed unavailable – mark the frame where the ball leaves the hand.');
  if (!bounce || bounce.status !== 'observed') return unavailable('Speed unavailable – no bounce was seen clearly enough.');
  if (!playback) return unavailable('Speed unavailable – say whether the video is slowed down.');

  // Every corner nudged each way, and the bounce anywhere within the ball and a frame.
  const calibrations: Calibration[] = [calibration];
  for (let i = 0; i < 4; i++) {
    for (const [dx, dy] of [[TAP, 0], [-TAP, 0], [0, TAP], [0, -TAP]] as const) {
      const corners = calibration.corners.map((c, n) => (n === i ? { x: c.x + dx / aspect, y: c.y + dy } : c));
      calibrations.push({ ...calibration, corners });
    }
  }
  const off = ballSize / 2;
  const spots = [[0, 0], [off, 0], [-off, 0], [0, off], [0, -off]].map(([dx, dy]) => ({ x: bounce.at.x + dx!, y: bounce.at.y + dy! }));

  const releases = [-1, 0, 1].flatMap((a) =>
    [-1, 0, 1].flatMap((h) =>
      [-1, 0, 1].map((x) => ({
        along: RELEASE.along[0] + a * RELEASE.along[1],
        height: RELEASE.height[0] + h * RELEASE.height[1],
        across: PITCH_WIDTH_M / 2 + x * RELEASE.across[1],
      })),
    ),
  );
  // A delivery bounces on the pitch; from the side, how far across is otherwise barely measurable.
  const onPitch = (g: Point) => ({ x: Math.min(PITCH_WIDTH_M, Math.max(0, g.x)), y: g.y });
  const lengths = (ground: Point) => releases.map((r) => Math.hypot(ground.x - r.across, ground.y - r.along, r.height));
  let shortest = Infinity;
  let longest = 0;
  for (const c of calibrations) {
    const pitch = pitchFrom(c, aspect, offset);
    for (const spot of spots) {
      const ground = pitch?.toGround(spot);
      if (!ground) return unavailable('Speed unavailable – the bounce cannot be placed on the marked pitch.');
      const all = lengths(onPitch(ground));
      shortest = Math.min(shortest, ...all);
      longest = Math.max(longest, ...all);
    }
  }
  const middle = onPitch(pitchFrom(calibration, aspect, offset)!.toGround(bounce.at)!);
  const distanceM = Math.hypot(middle.x - PITCH_WIDTH_M / 2, middle.y - RELEASE.along[0], RELEASE.height[0]);
  const seconds = (bounce.timeMs - releaseMs) / 1000 / playback;
  const slack = frameMs / 1000 / playback;
  if (seconds <= slack) return unavailable('Speed unavailable – release and bounce are too close in time.');
  const kmh = (distanceM / seconds) * 3.6;
  const low = (shortest / (seconds + slack)) * 3.6;
  const high = (longest / (seconds - slack)) * 3.6;
  if (kmh < 30 || kmh > 180) {
    return unavailable('Speed unavailable – the result is not believable; check the pitch corners, release frame and video speed.');
  }
  if ((high - low) / kmh > MAX_SPREAD) {
    return unavailable(`Speed unavailable – too uncertain (somewhere from ${Math.round(low)} to ${Math.round(high)} km/h).`);
  }
  return { available: true, kmh: Math.round(kmh), low: Math.round(low), high: Math.round(high) };
}
