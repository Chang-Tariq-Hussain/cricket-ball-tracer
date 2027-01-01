/** Pure edits of a frame's labels. None of them touch model results. */
import type { BoundingBox, Detection, FrameAnnotation, FrameTag, LabelClass } from '@/types/detection';

export const emptyAnnotation = (frameIndex: number, timestampMs: number): FrameAnnotation => ({
  frameIndex,
  timestampMs,
  boxes: [],
  rejected: [],
  noBall: false,
});

export function addBox(a: FrameAnnotation, box: BoundingBox, ballClass: LabelClass, detectionId: string | null = null): FrameAnnotation {
  return { ...a, noBall: false, boxes: [...a.boxes, { box, ballClass, detectionId }] };
}

export function accept(a: FrameAnnotation, detection: Detection, fallback: LabelClass): FrameAnnotation {
  const ballClass = detection.ballClass === 'cricket-ball' ? fallback : detection.ballClass;
  const cleared = undo(a, detection.id);
  return addBox(cleared, detection.box, ballClass, detection.id);
}

export function reject(a: FrameAnnotation, detectionId: string): FrameAnnotation {
  const cleared = undo(a, detectionId);
  return { ...cleared, rejected: [...cleared.rejected, detectionId] };
}

/** Forgets the decision about one model detection. */
export function undo(a: FrameAnnotation, detectionId: string): FrameAnnotation {
  return {
    ...a,
    boxes: a.boxes.filter((b) => b.detectionId !== detectionId),
    rejected: a.rejected.filter((id) => id !== detectionId),
  };
}

/** Moves or recolours a confirmed box. */
export const replaceBox = (a: FrameAnnotation, index: number, box: BoundingBox, ballClass: LabelClass): FrameAnnotation => ({
  ...a,
  boxes: a.boxes.map((b, i) => (i === index ? { ...b, box, ballClass } : b)),
});

export const removeBox = (a: FrameAnnotation, index: number): FrameAnnotation => ({
  ...a,
  boxes: a.boxes.filter((_, i) => i !== index),
});

export const markNoBall = (a: FrameAnnotation): FrameAnnotation => ({ ...a, boxes: [], noBall: true, tags: [] });

export const toggleTag = (a: FrameAnnotation, tag: FrameTag): FrameAnnotation => {
  const tags = a.tags ?? [];
  return { ...a, tags: tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag] };
};

/** Whether this frame can be used as training data. Rejecting alone does not say where the ball is. */
export const isLabelled = (a: FrameAnnotation) => a.noBall || a.boxes.length > 0;
