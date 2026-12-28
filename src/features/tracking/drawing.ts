/** Turns a delivery analysis into what is drawn over one frame. */
import type { Mark, Overlay } from '@/features/detection/FrameCanvas';
import { BALL_CLASS_LABELS, type FrameResult, type Person } from '@/types/detection';

import { BODY } from './bowler';
import type { Ball, Delivery } from './delivery';

const BOWLER = '#FF9F0A';
const RELEASE = '#FF453A';
const BALL = '#64D2FF';
const PERSON = '#BF5AF2';
const LABEL = '#30D158';
export const TRAIL = 20;

export const STATE_LABELS: Record<Ball['state'], string> = {
  confirmed: 'Confirmed: seen and follows the path',
  predicted: 'Predicted: a guess, not seen',
  uncertain: 'Uncertain: check this one',
  lost: 'Lost: no ball tracked',
};

const percent = (v: number) => `${Math.round(v * 100)}%`;

const armLines = (person: Person, arm: 'left' | 'right', key: string): Mark[] => {
  const joints =
    arm === 'left'
      ? [BODY.leftShoulder, BODY.leftElbow, BODY.leftWrist]
      : [BODY.rightShoulder, BODY.rightElbow, BODY.rightWrist];
  const [s, e, w] = joints.map((i) => person.keypoints[i]!);
  return [
    { type: 'line', key: `${key}-upper`, from: s!, to: e!, color: BOWLER },
    { type: 'line', key: `${key}-fore`, from: e!, to: w!, color: BOWLER },
  ];
};

const bodyDots = (person: Person, key: string, color: string): Mark[] =>
  person.keypoints.flatMap((k, i) =>
    // Eyes and ears add nothing here.
    k.score >= 0.2 && (i === 0 || i > 4) ? [{ type: 'dot' as const, key: `${key}-${i}`, x: k.x, y: k.y, color }] : [],
  );

/** Everyone in this frame with the number that follows them through the video. */
export function personBoxes(delivery: Delivery, index: number): Overlay[] {
  return delivery.people.flatMap((track, n) =>
    track.filter((s) => s.frame === index).map((s) => ({ key: `who-${n}`, box: s.person.box, kind: 'person' as const, label: `Person ${n + 1}` })),
  );
}

export function drawDelivery(
  delivery: Delivery,
  index: number,
  timeMs: number,
  result: FrameResult | undefined,
  debug: boolean,
  aspect: number,
): { overlays: Overlay[]; marks: Mark[] } {
  const overlays: Overlay[] = [];
  const marks: Mark[] = [];
  const ball = delivery.balls[index];

  if (debug) {
    for (const d of result?.detections ?? []) {
      const motion = d.motion === undefined ? '' : ` m${percent(d.motion)}`;
      overlays.push({ key: d.id, box: d.box, kind: 'model', label: `${percent(d.confidence)}${motion}` });
    }
    result?.people?.forEach((person, n) => marks.push(...bodyDots(person, `person-${n}`, PERSON)));
    overlays.push(...personBoxes(delivery, index).filter((o) => o.box !== delivery.bowler?.sightings.get(index)?.box));
  }

  // The path so far: filled where seen, hollow where guessed.
  for (let i = Math.max(0, index - TRAIL); i <= index; i++) {
    const seen = delivery.balls[i];
    if (!seen?.box) continue;
    marks.push({
      type: 'dot',
      key: `trail-${i}`,
      x: seen.box.x + seen.box.width / 2,
      y: seen.box.y + seen.box.height / 2,
      color: BALL,
      hollow: seen.state === 'predicted',
    });
  }
  // A ball the user marked is already drawn as their label.
  if (ball?.box && !ball.manual && !debug) {
    overlays.push({
      key: 'ball',
      box: ball.box,
      kind: ball.state === 'predicted' ? 'predicted' : 'model',
      label:
        ball.state === 'predicted'
          ? 'Predicted'
          : `${BALL_CLASS_LABELS['cricket-ball']} ${percent(ball.confidence ?? 0)}${ball.state === 'uncertain' ? ' ?' : ''}`,
    });
  }

  const bowler = delivery.bowler;
  const person = bowler?.sightings.get(index);
  if (bowler && person) {
    overlays.push({ key: 'bowler', box: person.box, kind: 'bowler', label: bowler.manual ? 'Bowler (your choice)' : 'Bowler' });
    marks.push(...bodyDots(person, 'bowler', BOWLER), ...armLines(person, bowler.arm, 'arm'));
  }
  const release = delivery.release;
  if (release && Math.abs(timeMs - release.timeMs) <= 300) {
    marks.push({ type: 'ring', key: 'release', x: release.at.x / aspect, y: release.at.y, radius: release.radius, color: RELEASE });
  }
  return { overlays, marks };
}

/** Dots where the user marked the ball, over the same stretch as the app's path. */
export function labelTrail(labels: ({ x: number; y: number; width: number; height: number } | null)[], index: number): Mark[] {
  return labels.slice(Math.max(0, index - TRAIL), index + 1).flatMap((box, i) =>
    box ? [{ type: 'dot' as const, key: `mine-${i}`, x: box.x + box.width / 2, y: box.y + box.height / 2, color: LABEL }] : [],
  );
}
