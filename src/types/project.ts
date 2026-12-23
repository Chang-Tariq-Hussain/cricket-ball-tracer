export const BALL_TYPES = ['tennis', 'hard'] as const;
export type BallType = (typeof BALL_TYPES)[number];

export const CAMERA_ANGLES = ['side', 'front', 'other'] as const;
export type CameraAngle = (typeof CAMERA_ANGLES)[number];

export type ProjectStatus = 'awaiting-detection' | 'frames-ready';

export interface VideoMetadata {
  videoDuration: number | null; // seconds
  videoWidth: number | null; // display pixels (rotation applied)
  videoHeight: number | null;
  frameRate: number | null;
  fileSize: number | null; // bytes
}

export interface Project extends VideoMetadata {
  id: string;
  projectName: string;
  /** Stored relative to the app document directory; absolute once read through ProjectService. */
  sourceVideoUri: string;
  thumbnailUri: string | null;
  ballType: BallType;
  cameraAngle: CameraAngle;
  createdAt: number; // epoch ms
  updatedAt: number;
  status: ProjectStatus;
}

/** A video that has been imported but not yet saved as a project. Lives in the cache directory. */
export interface VideoDraft extends VideoMetadata {
  videoUri: string;
  thumbnailUri: string | null;
  fileName: string | null;
  extension: string;
  mimeType: string | null;
}

export const BALL_LABELS: Record<BallType, string> = {
  tennis: 'Tennis ball',
  hard: 'Hard cricket ball',
};

export const ANGLE_LABELS: Record<CameraAngle, string> = {
  side: 'Side view',
  front: 'Front view',
  other: 'Other / Unknown',
};

export const STATUS_LABELS: Record<ProjectStatus, string> = {
  'awaiting-detection': 'Awaiting frame extraction',
  'frames-ready': 'Frames extracted, awaiting ball detection',
};
