/**
 * The delivery as one document: what the app said on its own, what it says with
 * your corrections, and the corrections themselves, kept apart. It holds no
 * video or pictures. This is what a later speed phase would read.
 */
import { calibrationError } from '@/features/scene/pitch';
import { explain } from '@/features/tracking/explain';
import { APP_VERSION } from '@/features/validation/runs';

import { deliveryChecks } from './checks';
import { analyseSession, timing, type Analysed, type SessionSource } from './session';

function positions(source: SessionSource, { delivery, input }: Analysed) {
  return source.frames.map((f, i) => {
    const b = delivery.balls[i]!;
    return {
      frameIndex: f.frameIndex,
      timeMs: f.timestampMs,
      state: b.manual ? 'corrected' : b.state === 'lost' ? 'unavailable' : b.state,
      // Centre, 0..1 of the frame.
      x: b.box ? b.box.x + b.box.width / 2 : null,
      y: b.box ? b.box.y + b.box.height / 2 : null,
      widthShare: b.box ? b.box.width : null,
      detectorConfidence: b.confidence,
      candidates: input.results.get(f.frameIndex)?.detections.length ?? 0,
    };
  });
}

/** The model's own boxes, untouched, each with why it was used or not. */
function detections(source: SessionSource, { delivery, input }: Analysed) {
  const verdicts = explain(input, delivery);
  return source.frames.flatMap((f, i) =>
    verdicts(i).map(({ detection, status, reason }) => ({
      frameIndex: f.frameIndex,
      box: detection.box,
      confidence: detection.confidence,
      closerLook: !!(detection.zoomed || detection.focused),
      status,
      reason,
    })),
  );
}

function analysis(source: SessionSource, made: Analysed) {
  const { delivery, flight, input } = made;
  const release = delivery.release;
  return {
    bowler: delivery.bowler ? { arm: delivery.bowler.arm, chosenByUser: delivery.bowler.manual } : null,
    release: release
      ? { timeMs: release.timeMs, x: release.at.x / input.aspect, y: release.at.y, source: release.source }
      : null,
    trackingUncertain: delivery.pathUncertain,
    pathsSetAside: delivery.setAside.length,
    ball: positions(source, made),
    detections: detections(source, made),
    bounce: flight.bounce
      ? { status: flight.bounce.status, timeMs: flight.bounce.timeMs, x: flight.bounce.at.x / input.aspect, y: flight.bounce.at.y, ground: flight.bounce.ground }
      : null,
    speed: flight.speed,
    speedRequirements: flight.requirements.map(({ label, met }) => ({ label, met })),
  };
}

export function deliveryRecord(
  source: SessionSource,
  video: { id: string; modelName: string | null; cameraView: string },
  createdAt: number,
) {
  const ai = analyseSession(source, 'ai');
  const corrected = analyseSession(source, 'corrected');
  if (!ai || !corrected) return null;
  const { meta, frames, annotations } = source;
  const pitch = meta.pitch;
  return {
    format: 1,
    createdAt,
    appVersion: APP_VERSION,
    videoId: video.id,
    model: video.modelName,
    camera: { chosen: video.cameraView, trackedAs: source.view },
    frameSize: frames[0] && { width: frames[0].width, height: frames[0].height },
    timing: { ...timing(frames), playbackSlowdown: meta.playback || null },
    ai: analysis(source, ai),
    corrected: analysis(source, corrected),
    corrections: {
      bowlerPicks: meta.bowlerPicks,
      bowlingArm: meta.bowlerArm,
      releaseFrame: meta.releaseFrame,
      releasePoint: meta.releasePoint,
      bounceFrame: meta.bounceFrame,
      pitch,
      pitchRoughnessM: pitch ? calibrationError(pitch, corrected.input.aspect) : null,
      bowlerVerdict: meta.bowlerVerdict,
      releaseVerdict: meta.releaseVerdict,
      labels: [...annotations.values()].filter((a) => a.boxes.length || a.noBall || a.rejected.length),
    },
    checks: deliveryChecks(source, corrected, ai),
  };
}

export type DeliveryRecord = NonNullable<ReturnType<typeof deliveryRecord>>;
