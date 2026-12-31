/**
 * The pitch as the user marked it, and the mapping between the picture and
 * metres on the ground. Nothing here finds a pitch by itself.
 *
 * Ground coordinates: x across the pitch (0 = bowler's left edge), y along it
 * (0 = the bowler's end stumps, length = the batter's end stumps).
 */
import { distance, toSpace, type Point } from '@/features/tracking/space';

export const PITCH_WIDTH_M = 3.05;
/** The popping crease is 4 ft in front of the stumps. */
export const CREASE_M = 1.22;
const YARD = 0.9144;
export const LENGTHS = [
  { value: 0, label: 'Not known' },
  ...[22, 20, 18, 16, 15].map((yards) => ({ value: yards, label: `${yards} yd` })),
];
export const lengthMetres = (yards: number) => yards * YARD;

/** Order the corners are tapped in. */
export const CORNERS = [
  'Bowler’s end, left side of the pitch',
  'Bowler’s end, right side of the pitch',
  'Batter’s end, right side of the pitch',
  'Batter’s end, left side of the pitch',
] as const;

export interface Calibration {
  /** The frame the corners were tapped on. */
  frameIndex: number;
  /** 0..1 of the frame, in the order of CORNERS. Perspective makes them uneven. */
  corners: Point[];
  /** Stump-to-stump length in yards; 0 when the user does not know it. */
  lengthYards: number;
}

/** True when the four points go round a convex shape big enough to measure from. */
export function usable(corners: Point[]): boolean {
  if (corners.length !== 4) return false;
  const turns = corners.map((a, i) => {
    const b = corners[(i + 1) % 4]!;
    const c = corners[(i + 2) % 4]!;
    return (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
  });
  const area = Math.abs(
    corners.reduce((sum, a, i) => sum + a.x * corners[(i + 1) % 4]!.y - corners[(i + 1) % 4]!.x * a.y, 0) / 2,
  );
  return area > 0.002 && (turns.every((t) => t > 0) || turns.every((t) => t < 0));
}

/** Gaussian elimination with partial pivoting; null when there is no single answer. */
export function solve(matrix: number[][], values: number[]): number[] | null {
  const rows = matrix.map((row, i) => [...row, values[i]!]);
  const n = values.length;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(rows[r]![col]!) > Math.abs(rows[pivot]![col]!)) pivot = r;
    if (Math.abs(rows[pivot]![col]!) < 1e-12) return null;
    [rows[col], rows[pivot]] = [rows[pivot]!, rows[col]!];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = rows[r]![col]! / rows[col]![col]!;
      for (let c = col; c <= n; c++) rows[r]![c]! -= factor * rows[col]![c]!;
    }
  }
  return rows.map((row, i) => row[n]! / row[i]!);
}

/** The projective map taking the four `from` points to the four `to` points. */
function projection(from: Point[], to: Point[]): ((p: Point) => Point | null) | null {
  const matrix: number[][] = [];
  const values: number[] = [];
  from.forEach((p, i) => {
    const q = to[i]!;
    matrix.push([p.x, p.y, 1, 0, 0, 0, -q.x * p.x, -q.x * p.y], [0, 0, 0, p.x, p.y, 1, -q.y * p.x, -q.y * p.y]);
    values.push(q.x, q.y);
  });
  const h = solve(matrix, values);
  if (!h) return null;
  const [a, b, c, d, e, f, g, k] = h as [number, number, number, number, number, number, number, number];
  // The sign of the divisor over the marked points; beyond the horizon it flips.
  const side = Math.sign(g * from[0]!.x + k * from[0]!.y + 1);
  return (p) => {
    const w = g * p.x + k * p.y + 1;
    return w * side > 1e-6 ? { x: (a * p.x + b * p.y + c) / w, y: (d * p.x + e * p.y + f) / w } : null;
  };
}

export interface Pitch {
  lengthM: number;
  /** False when the length was assumed; distances are then not to be trusted. */
  lengthKnown: boolean;
  /** Picture position (frame heights) to metres on the ground, and back. */
  toGround(p: Point): Point | null;
  toPicture(g: Point): Point | null;
}

/** `offset` moves the marked corners with the camera, in frame heights. */
export function pitchFrom(calibration: Calibration, aspect: number, offset: Point = { x: 0, y: 0 }): Pitch | null {
  if (!usable(calibration.corners)) return null;
  const lengthM = lengthMetres(calibration.lengthYards || 22);
  const picture = calibration.corners.map((c) => {
    const p = toSpace(c, aspect);
    return { x: p.x + offset.x, y: p.y + offset.y };
  });
  const ground = [
    { x: 0, y: 0 },
    { x: PITCH_WIDTH_M, y: 0 },
    { x: PITCH_WIDTH_M, y: lengthM },
    { x: 0, y: lengthM },
  ];
  const toGround = projection(picture, ground);
  const toPicture = projection(ground, picture);
  return toGround && toPicture ? { lengthM, lengthKnown: calibration.lengthYards > 0, toGround, toPicture } : null;
}

/** How far off a tapped corner may be, as a share of frame height. */
export const TAP = 0.006;

/** Metres a spot by the batter's crease moves when one corner is a small tap out: how rough the marking is. */
export function calibrationError(calibration: Calibration, aspect: number): number | null {
  const pitch = pitchFrom(calibration, aspect);
  const spot = { x: PITCH_WIDTH_M / 2, y: (pitch?.lengthM ?? 0) - CREASE_M };
  const at = pitch?.toPicture(spot);
  if (!at) return null;
  let worst = 0;
  for (let i = 0; i < 4; i++) {
    for (const [dx, dy] of [[TAP, 0], [-TAP, 0], [0, TAP], [0, -TAP]] as const) {
      const corners = calibration.corners.map((c, n) => (n === i ? { x: c.x + dx / aspect, y: c.y + dy } : c));
      const g = pitchFrom({ ...calibration, corners }, aspect)?.toGround(at);
      if (g) worst = Math.max(worst, Math.hypot(g.x - spot.x, g.y - spot.y));
    }
  }
  return worst;
}

/** Picture frame heights per metre of width at a spot on the ground. */
export function scaleAt(pitch: Pitch, g: Point): number {
  const a = pitch.toPicture({ x: g.x - 0.5, y: g.y });
  const b = pitch.toPicture({ x: g.x + 0.5, y: g.y });
  return a && b ? distance(a, b) : 0;
}

function hull(points: Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Point[]) =>
    list.reduce<Point[]>((out, p) => {
      while (out.length > 1 && cross(out[out.length - 2]!, out[out.length - 1]!, p) <= 0) out.pop();
      out.push(p);
      return out;
    }, []);
  return [...half(sorted).slice(0, -1), ...half(sorted.reverse()).slice(0, -1)];
}

export function inside(polygon: Point[], p: Point): boolean {
  let result = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) result = !result;
  }
  return result;
}

/**
 * Where a ball in play is likely to appear: over the pitch with a margin, up to
 * about 3 m high. It only weighs paths; nothing outside it is thrown away.
 */
export function playArea(pitch: Pitch): Point[] {
  const points: Point[] = [];
  for (const x of [-1.5, PITCH_WIDTH_M + 1.5]) {
    for (let step = 0; step <= 4; step++) {
      const g = { x, y: -1 + (step / 4) * (pitch.lengthM + 3) };
      const foot = pitch.toPicture(g);
      if (!foot) continue;
      points.push(foot, { x: foot.x, y: foot.y - 3 * scaleAt(pitch, g) });
    }
  }
  return hull(points);
}

/** About where a delivery is heading: the batter's stumps, a little off the ground. */
export function target(pitch: Pitch): Point | null {
  const g = { x: PITCH_WIDTH_M / 2, y: pitch.lengthM };
  const foot = pitch.toPicture(g);
  return foot && { x: foot.x, y: foot.y - 0.7 * scaleAt(pitch, g) };
}

export function pitchLines(pitch: Pitch): [Point, Point][] {
  const line = (a: Point, b: Point): [Point, Point][] => {
    const from = pitch.toPicture(a);
    const to = pitch.toPicture(b);
    return from && to ? [[from, to]] : [];
  };
  const across = (y: number) => line({ x: 0, y }, { x: PITCH_WIDTH_M, y });
  return [
    ...line({ x: 0, y: 0 }, { x: 0, y: pitch.lengthM }),
    ...line({ x: PITCH_WIDTH_M, y: 0 }, { x: PITCH_WIDTH_M, y: pitch.lengthM }),
    ...across(0),
    ...across(CREASE_M),
    ...across(pitch.lengthM - CREASE_M),
    ...across(pitch.lengthM),
  ];
}

export function stumps(pitch: Pitch): Point[] {
  return [0, pitch.lengthM].flatMap((y) => pitch.toPicture({ x: PITCH_WIDTH_M / 2, y }) ?? []);
}
