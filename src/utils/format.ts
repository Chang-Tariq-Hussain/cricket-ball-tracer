export const UNKNOWN = 'Not available';

export function formatTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '--:--';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return UNKNOWN;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

export function formatDimensions(width: number | null, height: number | null): string {
  return width && height ? `${width} × ${height}` : UNKNOWN;
}

export function formatFrameRate(fps: number | null): string {
  return fps && fps > 0 ? `${Number(fps.toFixed(2))} fps` : UNKNOWN;
}

export function formatDate(epochMs: number): string {
  return new Date(epochMs).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function defaultProjectName(fileName: string | null, now: number): string {
  const base = fileName?.replace(/\.[^.]+$/, '').trim();
  // Photo-picker names are often just a media id, which says nothing to the user.
  return base && !/^\d+$/.test(base) ? base.slice(0, 60) : `Delivery, ${formatDate(now)}`;
}

/** Millisecond precision, for frame timestamps. */
export function formatTimestamp(ms: number): string {
  return `${(ms / 1000).toFixed(3)} s`;
}
