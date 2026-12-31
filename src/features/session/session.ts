/**
 * One delivery, analysed one way. The screen, the saved record and the checks
 * all go through here: once without anything the user said ('ai'), and once
 * with it ('corrected'). Neither changes the stored detections or labels.
 */
import { analyseFlight, type Flight } from '@/features/scene/flight';
import { analyseDelivery, contextFor, type Delivery, type DeliveryInput } from '@/features/tracking/delivery';
import { median, toSpace, type CameraView, type Point } from '@/features/tracking/space';
import type { VideoMeta } from '@/features/validation/validationStorage';
import type { FrameAnnotation, FrameResult } from '@/types/detection';

export type Mode = 'ai' | 'corrected';

export interface SessionSource {
  frames: { frameIndex: number; timestampMs: number; width: number; height: number }[];
  results: ReadonlyMap<number, FrameResult>;
  annotations: ReadonlyMap<number, FrameAnnotation>;
  meta: VideoMeta;
  view: CameraView;
}

const same = (a: VideoMeta['releasePoint'], b: VideoMeta['releasePoint']) => a?.x === b?.x && a?.y === b?.y;

/** The closer search was planned from a release that has since been changed. */
export const searchIsStale = (meta: VideoMeta) =>
  !!meta.searched && (meta.searched.releaseFrame !== meta.releaseFrame || !same(meta.searched.releasePoint, meta.releasePoint));

function withoutFocused(results: ReadonlyMap<number, FrameResult>) {
  return new Map([...results].map(([i, r]) => [i, { ...r, detections: r.detections.filter((d) => !d.focused) }]));
}

export function sessionInput(source: SessionSource, mode: Mode): DeliveryInput | null {
  const { frames, meta, view } = source;
  const first = frames[0];
  if (!first) return null;
  const ai = mode === 'ai';
  return {
    frames,
    // The closer search looks where an earlier answer pointed, so it is not part of the unaided one.
    results: ai || searchIsStale(meta) ? withoutFocused(source.results) : source.results,
    aspect: first.width / first.height,
    view,
    ...(ai
      ? {}
      : {
          annotations: source.annotations,
          picks: meta.bowlerPicks.flatMap((p) => {
            const at = frames.findIndex((f) => f.frameIndex === p.frameIndex);
            return at < 0 ? [] : [{ frame: at, x: p.x, y: p.y }];
          }),
          arm: meta.bowlerArm,
          releaseFrame: meta.releaseFrame,
          releasePoint: meta.releasePoint,
          calibration: meta.pitch,
        }),
  };
}

export interface Analysed {
  input: DeliveryInput;
  delivery: Delivery;
  flight: Flight;
  /** Summed camera movement per frame, frame heights. */
  camera: Point[];
}

export function analyseSession(source: SessionSource, mode: Mode): Analysed | null {
  const input = sessionInput(source, mode);
  if (!input) return null;
  const { frames, meta } = source;
  const delivery = analyseDelivery(input);
  const camera = contextFor(input).map((c) => c.camera);
  const calibration = mode === 'ai' ? null : meta.pitch;
  const flight = analyseFlight({
    delivery,
    candidates: frames.map((f) =>
      (input.results.get(f.frameIndex)?.detections ?? []).map((d) =>
        toSpace({ x: d.box.x + d.box.width / 2, y: d.box.y + d.box.height / 2 }, input.aspect),
      ),
    ),
    times: frames.map((f) => f.timestampMs),
    camera,
    aspect: input.aspect,
    view: input.view,
    calibration,
    calibrationAt: frames.findIndex((f) => f.frameIndex === calibration?.frameIndex),
    playback: meta.playback,
    markedReleaseMs: mode === 'ai' ? null : (frames.find((f) => f.frameIndex === meta.releaseFrame)?.timestampMs ?? null),
  });
  return { input, delivery, flight, camera };
}

export function timing(frames: { timestampMs: number }[]) {
  const gaps = frames.slice(1).map((f, i) => f.timestampMs - frames[i]!.timestampMs);
  const typical = median(gaps);
  return {
    frames: frames.length,
    typicalMs: typical,
    shortestMs: gaps.length ? Math.min(...gaps) : 0,
    longestMs: gaps.length ? Math.max(...gaps) : 0,
    /** Uneven enough that frame counting would be wrong. */
    variable: gaps.some((g) => Math.abs(g - typical) > Math.max(3, typical * 0.2)),
  };
}
