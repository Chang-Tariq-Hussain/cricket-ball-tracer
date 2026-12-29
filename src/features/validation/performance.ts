/** Timings of one batch run on the device it ran on. */
export interface PerformanceRecord {
  /** 'focused' is the zoomed-in second search; otherwise a whole-frame run. */
  kind?: 'focused';
  date: number;
  device: string;
  /** Emulator timings say nothing about a phone. */
  emulator: boolean;
  frames: number;
  failures: number;
  totalMs: number;
  /** Averages per successful frame; null when not measured. */
  perFrameMs: number | null;
  detectMs: number | null;
  poseMs: number | null;
  sceneMs: number | null;
  /** Highest app memory seen between frames; short peaks inside a frame can be missed. */
  peakMemoryMb: number | null;
  /** Longest time the app's script thread was unable to respond. */
  longestStallMs: number;
}

const TICK = 200;

/** Measures how late a regular timer fires, a sign of how responsive the app stays. */
export function watchStalls(now: () => number = Date.now): () => number {
  let last = now();
  let worst = 0;
  const check = () => {
    const at = now();
    worst = Math.max(worst, at - last - TICK);
    last = at;
  };
  const timer = setInterval(check, TICK);
  return () => {
    check();
    clearInterval(timer);
    return Math.round(worst);
  };
}

export const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
