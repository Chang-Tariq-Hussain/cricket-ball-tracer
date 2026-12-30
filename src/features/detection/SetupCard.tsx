import { AppText } from '@/components/AppText';
import { Chips, Toggles } from '@/components/Chips';
import { Card, InfoRow } from '@/components/Layout';
import type { Flight } from '@/features/scene/flight';
import { LENGTHS } from '@/features/scene/pitch';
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
  times: { frameIndex: number }[];
  delivery: Delivery | null;
  flight: Flight | null;
  hasResults: boolean;
}

/** The steps for one video, what each found, and what to draw. */
export function SetupCard({ meta, onChange, show, onShow, times, delivery, flight, hasResults }: Props) {
  const bounce = flight?.bounce ?? null;
  const speed = flight?.speed;
  const markedAt = times.findIndex((f) => f.frameIndex === meta.bounceFrame);
  const off = bounce && markedAt >= 0 ? Math.abs(bounce.frame - markedAt) : null;
  return (
    <Card>
      <AppText variant="heading">Delivery setup</AppText>
      <Chips label="1. Camera is at" options={VIEWS} value={meta.view} onChange={(view) => onChange({ ...meta, view })} />
      <InfoRow
        label="2. Bowler"
        value={meta.bowlerPicks.length ? 'Chosen by you' : delivery?.bowler ? 'Found automatically' : 'Choose under the picture'}
      />
      <InfoRow label="3. Pitch" value={meta.pitch ? 'Marked by you' : 'Not marked'} />
      {meta.pitch ? (
        <Chips
          label="Pitch length, stumps to stumps"
          options={LENGTHS}
          value={meta.pitch.lengthYards}
          onChange={(lengthYards) => onChange({ ...meta, pitch: meta.pitch && { ...meta.pitch, lengthYards } })}
        />
      ) : null}
      <InfoRow
        label="4. Release"
        value={meta.releaseFrame === null ? 'Not marked' : meta.releasePoint ? 'Frame and point marked' : 'Frame marked'}
      />
      <InfoRow label="5. Tracking" value={hasResults ? 'Done: check the trail' : 'Press “Detect all frames”'} />
      <InfoRow label="6. Bounce" value={bounce ? BOUNCE_LABELS[bounce.status] : 'No bounce found'} />
      {bounce?.ground ? (
        <AppText tone="muted">
          {`Roughly ${Math.max(0, bounce.ground.fromBatter).toFixed(1)} m in front of the batter’s stumps. An estimate from your corners.`}
        </AppText>
      ) : null}
      {off === null ? null : <AppText tone="muted">{`${off} frame(s) from the bounce you marked.`}</AppText>}
      <Chips label="Video speed (slow motion changes the answer)" options={PLAYBACK} value={meta.playback} onChange={(playback) => onChange({ ...meta, playback })} />
      <AppText variant="heading">
        {speed?.available ? `7. About ${speed.kmh} km/h (estimate)` : '7. Ball speed'}
      </AppText>
      <AppText tone="muted">
        {speed?.available
          ? `Likely between ${speed.low} and ${speed.high} km/h. Average from release to bounce, not the speed out of the hand, and not the bowler’s run-up.`
          : (speed?.reason ?? (meta.pitch ? 'Speed unavailable – detect the ball first.' : NEEDS_CALIBRATION))}
      </AppText>
      <Toggles label="Show on the picture" options={TOGGLES} value={show} onChange={onShow} />
    </Card>
  );
}
