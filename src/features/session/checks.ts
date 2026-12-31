/** How far one delivery can be trusted, item by item. A guess is never counted as an answer. */
import { matches } from '@/features/validation/metrics';
import type { VideoMeta } from '@/features/validation/validationStorage';

import type { Analysed, SessionSource } from './session';

export type Status = 'confirmed' | 'predicted' | 'corrected' | 'uncertain' | 'unavailable';

export const STATUS_WORDS: Record<Status, string> = {
  confirmed: 'Confirmed',
  predicted: 'Predicted',
  corrected: 'Manually corrected',
  uncertain: 'Uncertain',
  unavailable: 'Unavailable',
};

export interface Check {
  label: string;
  status: Status;
  detail: string;
}

/** Without a bounce, the delivery is taken to last this long after release. */
const FLIGHT_MS = 1000;

export function deliveryChecks(source: SessionSource, corrected: Analysed, ai: Analysed): Check[] {
  const { frames, meta, annotations } = source;
  const { delivery, flight } = corrected;
  const check = (label: string, status: Status, detail: string): Check => ({ label, status, detail });
  const judged = (verdict: VideoMeta['bowlerVerdict']): Status => (verdict === 'yes' ? 'confirmed' : 'uncertain');

  const chosen = meta.bowlerPicks.length > 0;
  const bowler = !delivery.bowler
    ? check('Bowler', 'unavailable', 'Nobody identified. Choose the bowler under the picture.')
    : chosen
      ? check('Bowler', 'corrected', 'Chosen by you.')
      : check(
          'Bowler',
          judged(meta.bowlerVerdict),
          meta.bowlerVerdict === 'no' ? 'You said this is wrong: choose the bowler.' : meta.bowlerVerdict ? 'Checked by you.' : 'Found automatically, not checked.',
        );

  const release = delivery.release;
  const marked = frames.find((f) => f.frameIndex === meta.releaseFrame);
  const estimate = ai.delivery.release;
  const releaseCheck = marked
    ? check(
        'Release',
        'corrected',
        estimate
          ? `Marked by you. The app on its own was ${Math.round(Math.abs(estimate.timeMs - marked.timestampMs))} ms ${estimate.timeMs < marked.timestampMs ? 'early' : 'late'}.`
          : 'Marked by you. The app on its own found none.',
      )
    : release
      ? check('Release', judged(meta.releaseVerdict), meta.releaseVerdict === 'yes' ? 'The app’s estimate, checked by you.' : 'The app’s estimate. Mark the frame to correct it.')
      : check('Release', 'unavailable', 'Not established. Mark the frame where the ball leaves the hand.');

  const from = release?.timeMs ?? null;
  if (from === null) {
    return [bowler, releaseCheck, check('Ball after release', 'unavailable', 'Needs a release.')];
  }
  const to = flight.bounce && flight.bounce.status !== 'predicted' ? flight.bounce.timeMs : from + FLIGHT_MS;
  const window = frames.flatMap((f, i) => (f.timestampMs >= from && f.timestampMs <= to ? [i] : []));
  const balls = window.map((i) => delivery.balls[i]!);
  const seen = balls.filter((b) => b.state === 'confirmed' && !b.manual).length;
  const unsure = balls.filter((b) => b.state === 'uncertain').length;
  const guessed = balls.filter((b) => b.state === 'predicted').length;
  const boxed = balls.filter((b) => b.manual).length;
  const share = window.length ? Math.round((100 * seen) / window.length) : 0;
  const coverage = check(
    'Ball after release',
    seen ? (delivery.pathUncertain ? 'uncertain' : 'confirmed') : boxed ? 'corrected' : 'unavailable',
    `Confirmed in ${seen} of ${window.length} frames (${share}%); ${unsure} uncertain, ${guessed} predicted, ${boxed} boxed by you.`,
  );

  // Gaps between the first and last sighting on the delivery's path.
  const held = balls.map((b) => b.state === 'confirmed' || b.state === 'uncertain');
  const inner = held.slice(held.indexOf(true), held.lastIndexOf(true) + 1);
  const breaks = inner.filter((h, i) => !h && inner[i - 1]).length;
  const interruptions = !held.includes(true)
    ? check('Interruptions', 'unavailable', 'No ball tracked.')
    : check('Interruptions', 'confirmed', `${breaks} gap(s) in the tracked ball.`);

  // Only the unaided answer is compared with labels: the other one is built from them.
  const labelled = window.filter((i) => annotations.get(frames[i]!.frameIndex)?.boxes.length || annotations.get(frames[i]!.frameIndex)?.noBall);
  let right = 0;
  let wrong = 0;
  for (const i of labelled) {
    const said = ai.delivery.balls[i]!;
    if (!said.box || said.state === 'predicted') continue;
    const truth = annotations.get(frames[i]!.frameIndex)!.boxes.map((b) => b.box);
    if (truth.length && matches(said.box, truth, corrected.input.aspect)) right++;
    else wrong++;
  }
  const aside = delivery.setAside.length ? ` ${delivery.setAside.length} other path(s) set aside.` : '';
  const switching = labelled.length
    ? check('Wrong object', 'confirmed', `On your ${labelled.length} labelled frame(s), unaided: ${right} right, ${wrong} on something else.${aside}`)
    : check('Wrong object', 'unavailable', `Label frames of this delivery to measure it.${aside}`);

  const bounce = flight.bounce;
  const near = bounce && delivery.path.some((p) => Math.abs(p.timeMs - bounce.timeMs) <= 100);
  const towards = check(
    'Followed to the bounce',
    bounce?.status === 'observed' && near ? 'confirmed' : bounce ? 'uncertain' : 'unavailable',
    bounce?.status === 'observed' ? 'Sightings on both sides of the bounce.' : bounce ? 'The bounce itself was not seen.' : 'No bounce found.',
  );
  const observed = check(
    'Bounce',
    bounce?.status === 'observed' ? 'confirmed' : bounce?.status === 'predicted' ? 'predicted' : bounce ? 'uncertain' : 'unavailable',
    bounce?.status === 'observed' ? 'Observed in the path.' : bounce?.status === 'predicted' ? 'Predicted only.' : bounce ? 'Turned while out of sight.' : 'None observed.',
  );
  const met = flight.requirements.filter((r) => r.met).length;
  const speed = check(
    'Speed measurement',
    flight.speed.available ? 'uncertain' : 'unavailable',
    flight.speed.available
      ? `All ${met} requirements met; still an estimate, never checked against a speed gun.`
      : `${met} of ${flight.requirements.length} requirements met.`,
  );
  return [bowler, releaseCheck, coverage, interruptions, switching, towards, observed, speed];
}
