import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Chips } from '@/components/Chips';
import { Card, InfoRow } from '@/components/Layout';
import { spacing } from '@/theme/tokens';
import type { ExtractionOptions, Sampling } from '@/types/frames';
import { formatBytes, formatTimestamp } from '@/utils/format';

import { MAX_FRAMES, type ExtractionPlan } from './frameExtractionService';

const MODES = [
  { value: 'every', label: 'Every frame' },
  { value: 'rate', label: 'Frames per second' },
  { value: 'interval', label: 'Time interval' },
] as const;
const RATES = [5, 10, 15, 30].map((value) => ({ value, label: `${value} FPS` }));
const INTERVALS = [50, 100, 250, 500, 1000].map((value) => ({ value, label: `${value} ms` }));
const SIZES = [
  { value: 720, label: '720 px' },
  { value: 1280, label: '1280 px' },
  { value: 1920, label: '1920 px' },
  { value: 0, label: 'Original' },
];

interface Props {
  makePlan: (options: ExtractionOptions) => ExtractionPlan;
  /** Current position of the video preview, in milliseconds. */
  position: () => number;
  onStart: (options: ExtractionOptions) => void;
  disabled: boolean;
}

export function ExtractionSetup({ makePlan, position, onStart, disabled }: Props) {
  const [mode, setMode] = useState<Sampling['mode']>('every');
  const [rate, setRate] = useState(10);
  const [interval, setIntervalMs] = useState(100);
  const [size, setSize] = useState(1920);
  const [startMs, setStart] = useState(0);
  const [endMs, setEnd] = useState<number | null>(null);

  const sampling: Sampling =
    mode === 'every' ? { mode } : mode === 'rate' ? { mode, framesPerSecond: rate } : { mode, intervalMs: interval };
  const options: ExtractionOptions = { sampling, startMs, endMs, maxDimension: size };
  const plan = makePlan(options);
  const count = plan.job.targets.length;

  return (
    <Card>
      <AppText variant="heading">Extract frames</AppText>

      <AppText tone="muted">Move the video to a point, then mark it.</AppText>
      <View style={styles.row}>
        <View style={styles.flex}>
          <Button
            label="Set start"
            variant="secondary"
            onPress={() => {
              const at = position();
              setStart(at);
              if (endMs !== null && endMs <= at) setEnd(null);
            }}
          />
        </View>
        <View style={styles.flex}>
          <Button
            label="Set end"
            variant="secondary"
            onPress={() => {
              const at = position();
              setEnd(at);
              if (at <= startMs) setStart(0);
            }}
          />
        </View>
      </View>
      <InfoRow label="Range" value={`${formatTimestamp(startMs)} to ${endMs === null ? 'end of video' : formatTimestamp(endMs)}`} />
      {startMs > 0 || endMs !== null ? (
        <Button
          label="Use whole video"
          variant="secondary"
          onPress={() => {
            setStart(0);
            setEnd(null);
          }}
        />
      ) : null}

      <Chips label="Sampling" options={MODES} value={mode} onChange={setMode} />
      {mode === 'rate' ? <Chips label="Sampling rate" options={RATES} value={rate} onChange={setRate} /> : null}
      {mode === 'interval' ? <Chips label="Interval" options={INTERVALS} value={interval} onChange={setIntervalMs} /> : null}
      <Chips label="Frame size (longest side)" options={SIZES} value={size} onChange={setSize} />

      <InfoRow label="Frames to extract" value={`${count} of ${plan.job.sourceFrameCount}`} />
      <InfoRow label="Space needed, at most about" value={formatBytes(plan.estimatedBytes)} />
      {count > MAX_FRAMES ? (
        <AppText tone="danger">Over the {MAX_FRAMES} frame limit. Shorten the range or sample fewer.</AppText>
      ) : null}
      <Button label="Start extraction" icon="play" disabled={disabled || count === 0 || count > MAX_FRAMES} onPress={() => onStart(options)} />
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
});
