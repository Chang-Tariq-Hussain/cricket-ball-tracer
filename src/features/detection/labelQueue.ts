/**
 * Which frame to label next. Neighbouring frames are nearly the same picture, so
 * away from the release only every tenth is asked for; around it, every one.
 */
export const BEFORE_RELEASE = 5;
export const AFTER_RELEASE = 30;
export const SPACING = 10;

export function labelQueue(count: number, release: number | null): number[] {
  return Array.from({ length: count }, (_, i) => i).filter(
    (i) => (release !== null && i >= release - BEFORE_RELEASE && i <= release + AFTER_RELEASE) || i % SPACING === 0,
  );
}

/** The next unlabelled frame in the queue, looking forward first; -1 when done. */
export function nextToLabel(queue: number[], from: number, isDone: (i: number) => boolean): number {
  const open = queue.filter((i) => !isDone(i) && i !== from);
  return open.find((i) => i > from) ?? open[0] ?? -1;
}
