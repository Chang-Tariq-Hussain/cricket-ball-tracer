/**
 * Data contracts for later phases. Nothing in Phase 1 produces these values.
 * Coordinates are normalised to 0..1 of the displayed frame, so a Skia overlay
 * can scale them to any view size.
 */
export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface BallDetection {
  frameIndex: number;
  timestampMs: number;
  center: NormalizedPoint;
  radius: number; // fraction of frame width
  confidence: number; // 0..1
}

export interface TrajectoryPoint extends NormalizedPoint {
  frameIndex: number;
  timestampMs: number;
  /** True when the tracker filled a gap rather than observing the ball. */
  interpolated: boolean;
}

export interface Trajectory {
  projectId: string;
  points: readonly TrajectoryPoint[];
}

/** Phase 3 will store these per frame, beside the frame records. */
export interface BoundingBox {
  /** Normalised 0..1, top-left origin. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export type DetectedObjectClass = 'cricket-ball';

export interface FrameDetections {
  frameId: string;
  objects: { boundingBox: BoundingBox; confidence: number; objectClass: DetectedObjectClass }[];
}
