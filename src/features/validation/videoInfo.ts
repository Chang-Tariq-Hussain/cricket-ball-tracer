/** What the user says about a video. Nothing here is guessed from the pictures. */
import type { CameraView } from '@/features/tracking/space';
import type { LabelClass } from '@/types/detection';

export const VIEWS = [
  { value: 'unknown', label: 'Unknown' },
  { value: 'bowler-end', label: 'Bowler’s end' },
  { value: 'batter-end', label: 'Batter’s end' },
  { value: 'side', label: 'Side' },
  { value: 'elevated', label: 'Elevated' },
] as const;
export type View = (typeof VIEWS)[number]['value'];

export const BALLS = [
  { value: 'unknown', label: 'Not said' },
  { value: 'white-tennis', label: 'White tennis' },
  { value: 'yellow-tennis', label: 'Yellow tennis' },
  { value: 'red-hard', label: 'Red cricket' },
  { value: 'white-hard', label: 'White cricket' },
  { value: 'white-tape', label: 'White tape' },
  { value: 'red-tape', label: 'Red tape' },
] as const;
export type BallKind = (typeof BALLS)[number]['value'];

/** The model's classes go by colour; "tennis-ball" means the yellow-green one. */
export function classFor(ball: BallKind): LabelClass | null {
  if (ball === 'unknown') return null;
  if (ball === 'yellow-tennis') return 'tennis-ball';
  return ball.startsWith('red') ? 'red-ball' : 'white-ball';
}

/** From either end the ball moves mostly towards or away from the camera. */
export function trackingView(view: View, projectAngle: CameraView): CameraView {
  if (view === 'bowler-end' || view === 'batter-end') return 'front';
  if (view === 'side') return 'side';
  if (view === 'elevated') return 'other';
  return projectAngle;
}
