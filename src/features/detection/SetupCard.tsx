import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Chips, Toggles } from '@/components/Chips';
import { Card, InfoRow } from '@/components/Layout';
import type { Flight } from '@/features/scene/flight';
import { calibrationError, LENGTHS } from '@/features/scene/pitch';
import { STATUS_WORDS, type Check } from '@/features/session/checks';
import { NEEDS_CALIBRATION, PLAYBACK } from '@/features/scene/speed';
import type { Delivery } from '@/features/tracking/delivery';
import { BOUNCE_LABELS, type Show } from '@/features/tracking/drawing';
import type { VideoMeta } from '@/features/validation/validationStorage';
import { VIEWS } from '@/features/validation/videoInfo';

const TOGGLES: { value: keyof Show; label: string }[] = [
  { value: 'pitch', label: 'Pitch lines' },
  { value: 'bowler', label: 'Bowler' },
  { value: 'trail', label: 'Ball trail' },
  { value: 'predicted', label: 'Predictions' },
  { value: 'bounce', label: 'Bounce' },
];
interface Props {
  meta: VideoMeta;
  onChange: (next: VideoMeta) => void;
  show: Show;
  onShow: (next: Show) => void;
  times: { frameIndex: number; width: number; height: number }[];
  delivery: Delivery | null;
  flight: Flight | null;
  hasResults: boolean;
  checks: Check[];
  /** Show a frame by its position, to go back and correct a step. */
  onGo: (index: number) => void;
  onExport: () => void;
  exporting: boolean;
}

const VERDICTS = [
  { value: 'unchecked', label: 'Not checked' },
  { value: 'yes', label: 'Right' },
  { value: 'no', label: 'Wrong' },
] as const;

/** The steps for one video, what each found, and what to draw. */
export function SetupCard({ meta, onChange, show, onShow, times, delivery, flight, hasResults, checks, onGo, onExport, exporting }: Props) {
  const bounce = flight?.bounce ?? null;
  const speed = flight?.speed;
  const markedAt = times.findIndex((f) => f.frameIndex === meta.bounceFrame);
  const off = bounce && markedAt >= 0 ? Math.abs(bounce.frame - markedAt) : null;
  const pitchAt = times.findIndex((f) => f.frameIndex === meta.pitch?.frameIndex);
  const releaseAt = times.findIndex((f) => f.frameIndex === meta.releaseFrame);
  const rough = meta.pitch && times[0] ? calibrationError(meta.pitch, times[0].width / times[0].height) : null;
  const trailAt = delivery?.path[0]?.frame ?? -1;
  const verdict = (label: string, value: VideoMeta['bowlerVerdict'], set: (next: VideoMeta['bowlerVerdict']) => void) => (
    <Chips label={label} options={VERDICTS} value={value ?? 'unchecked'} onChange={(next) => set(next === 'unchecked' ? null : next)} />
  );
  return (
    <Card>
      <AppText variant="heading">Delivery setup</AppText>
      <InfoRow label="1. Video" value={`${times.length} frames ready`} />
      <Chips label="2. Camera is at" options={VIEWS} value={meta.view} onChange={(view) => onChange({ ...meta, view })} />
      <InfoRow label="3. Pitch" value={meta.pitch ? 'Marked by you' : 'Not marked'} />
      {meta.pitch ? (
        <>
          <Chips
            label="Pitch length, stumps to stumps"
            options={LENGTHS}
            value={meta.pitch.lengthYards}
            onChange={(lengthYards) => onChange({ ...meta, pitch: meta.pitch && { ...meta.pitch, lengthYards } })}
          />
          {rough === null ? null : (
            <AppText tone="muted">{`A slightly misplaced tap would move a point near the batter by up to ${rough.toFixed(1)} m.`}</AppText>
          )}
          {pitchAt >= 0 ? <Button label="Go to the pitch frame" variant="secondary" onPress={() => onGo(pitchAt)} /> : null}
        </>
      ) : null}
      <InfoRow
        label="4. Bowler"
        value={meta.bowlerPicks.length ? 'Chosen by you' : delivery?.bowler ? 'Found automatically' : 'Choose under the picture'}
      />
      {delivery?.bowler && !meta.bowlerPicks.length
        ? verdict('Is this the bowler?', meta.bowlerVerdict, (bowlerVerdict) => onChange({ ...meta, bowlerVerdict }))
        : null}
      <InfoRow
        label="5. Release"
        value={meta.releaseFrame === null ? 'Not marked' : meta.releasePoint ? 'Frame and point marked' : 'Frame marked'}
      />
      {releaseAt >= 0 ? <Button label="Go to the release frame" variant="secondary" onPress={() => onGo(releaseAt)} /> : null}
      {meta.releaseFrame === null && delivery?.release
        ? verdict('Is the estimated release right?', meta.releaseVerdict, (releaseVerdict) => onChange({ ...meta, releaseVerdict }))
        : null}
      <InfoRow label="6. Tracking" value={hasResults ? 'Done' : 'Press “Detect all frames”'} />
      <InfoRow label="7. Trail" value={!delivery?.path.length ? 'No ball path yet' : delivery.pathUncertain ? 'Uncertain: check it' : 'Check it on the picture'} />
      {trailAt >= 0 ? <Button label="Go to the start of the trail" variant="secondary" onPress={() => onGo(trailAt)} /> : null}
      <InfoRow label="8. Bounce" value={bounce ? BOUNCE_LABELS[bounce.status] : 'No bounce found'} />
      {bounce ? <Button label="Go to the bounce" variant="secondary" onPress={() => onGo(bounce.frame)} /> : null}
      {bounce?.ground ? (
        <AppText tone="muted">
          {`Roughly ${Math.max(0, bounce.ground.fromBatter).toFixed(1)} m in front of the batter’s stumps. An estimate from your corners.`}
        </AppText>
      ) : null}
      {off === null ? null : <AppText tone="muted">{`${off} frame(s) from the bounce you marked.`}</AppText>}
      <Chips label="Video speed (slow motion changes the answer)" options={PLAYBACK} value={meta.playback} onChange={(playback) => onChange({ ...meta, playback })} />
      <AppText variant="heading">
        {speed?.available ? `9. About ${speed.kmh} km/h (estimate)` : '9. Ball speed'}
      </AppText>
      <AppText tone="muted">
        {speed?.available
          ? `Likely between ${speed.low} and ${speed.high} km/h. Average from release to bounce, not the speed out of the hand, and not the bowler’s run-up.`
          : (speed?.reason ?? (meta.pitch ? 'Speed unavailable – detect the ball first.' : NEEDS_CALIBRATION))}
      </AppText>
      {flight?.requirements
        .filter((r) => !r.met)
        .map((r) => (
          <AppText key={r.label} tone="muted">{`Still needed: ${r.label.toLowerCase()}.`}</AppText>
        ))}
      {checks.length ? (
        <>
          <AppText variant="heading">This delivery</AppText>
          {checks.map((c) => (
            <AppText key={c.label} tone={c.status === 'confirmed' || c.status === 'corrected' ? 'default' : 'muted'}>
              {`${c.label}: ${STATUS_WORDS[c.status]}. ${c.detail}`}
            </AppText>
          ))}
          <Button label="Export delivery record" variant="secondary" disabled={exporting} onPress={onExport} />
        </>
      ) : null}
      <Toggles label="Show on the picture" options={TOGGLES} value={show} onChange={onShow} />
    </Card>
  );
}
