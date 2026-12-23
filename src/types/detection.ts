import type { BoundingBox } from '@/types/trajectory';

export type { BoundingBox };

/** Order matters: it is the class index in ml/contract.py and in exported labels. */
export const BALL_CLASSES = ['tennis-ball', 'red-ball', 'white-ball'] as const;
export type LabelClass = (typeof BALL_CLASSES)[number];
/** 'cricket-ball' is what a single-class model reports. */
export type BallClass = LabelClass | 'cricket-ball';

export const BALL_CLASS_LABELS: Record<BallClass, string> = {
  'tennis-ball': 'Tennis ball',
  'red-ball': 'Red ball',
  'white-ball': 'White ball',
  'cricket-ball': 'Cricket ball',
};

export interface Size {
  width: number;
  height: number;
}

export interface Detection {
  id: string;
  ballClass: BallClass;
  confidence: number;
  /** 0..1 of the upright frame, top-left origin. */
  box: BoundingBox;
  /** Pixels of the original video frame, after its rotation. */
  centerX: number;
  centerY: number;
  timestampMs: number;
}

/** What the model said about one frame. Never edited by the user. */
export interface FrameResult {
  frameIndex: number;
  timestampMs: number;
  status: 'ok' | 'failed';
  error: string | null;
  latencyMs: number;
  detections: Detection[];
}

/** What the user said about one frame. Stored apart from model output. */
export interface FrameAnnotation {
  frameIndex: number;
  timestampMs: number;
  boxes: { box: BoundingBox; ballClass: LabelClass; detectionId: string | null }[];
  rejected: string[];
  /** The user checked the frame and there is no ball in it. */
  noBall: boolean;
}

export interface ModelInfo {
  id: string;
  name: string;
  classes: readonly BallClass[];
  inputSize: number;
  sizeBytes: number;
}

/** Tiles per side; 1 runs the whole frame only. */
export type Grid = 1 | 2 | 3;
