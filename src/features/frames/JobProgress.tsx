import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, InfoRow } from '@/components/Layout';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { formatTime } from '@/utils/format';

import type { JobSnapshot, JobStatus } from './processingJobManager';

const TITLES: Record<JobStatus, string> = {
  idle: '',
  preparing: 'Reading frame timestamps…',
  running: 'Extracting frames',
  pausing: 'Pausing…',
  paused: 'Paused',
  completed: 'Extraction complete',
  failed: 'Extraction failed',
};

interface Props {
  job: JobSnapshot;
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void;
}

export function JobProgress({ job, onPause, onResume, onCancel }: Props) {
  const { colors } = useTheme();
  const percent = job.total > 0 ? Math.floor(((job.saved + job.failed) / job.total) * 100) : null;
  const active = job.status === 'preparing' || job.status === 'running' || job.status === 'pausing';

  return (
    <Card>
      <AppText variant="heading" accessibilityLiveRegion="polite">
        {TITLES[job.status]}
      </AppText>
      {percent === null ? (
        active ? <ActivityIndicator color={colors.blue} /> : null
      ) : (
        <>
          <View
            style={[styles.track, { backgroundColor: colors.border }]}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: percent }}
          >
            <View style={[styles.fill, { width: `${percent}%`, backgroundColor: colors.green }]} />
          </View>
          <InfoRow label="Completed" value={`${percent}%`} />
          <InfoRow label="Frames extracted" value={`${job.saved} of ${job.total}`} />
          <InfoRow label="Processing time" value={formatTime(job.elapsedMs / 1000)} />
          {active && job.framesPerSecond ? <InfoRow label="Extraction rate" value={`${job.framesPerSecond.toFixed(1)} frames/s`} /> : null}
          {active && job.remainingMs !== null ? <InfoRow label="Time remaining, about" value={formatTime(job.remainingMs / 1000)} /> : null}
        </>
      )}
      {job.error ? (
        <AppText tone="danger" accessibilityRole="alert">
          {job.error}
        </AppText>
      ) : null}

      {job.status === 'preparing' || job.status === 'running' ? (
        <Button label="Pause" icon="pause" variant="secondary" onPress={onPause} />
      ) : null}
      {job.status === 'paused' ? <Button label="Resume" icon="play" onPress={onResume} /> : null}
      {job.status === 'failed' ? <Button label="Retry" icon="refresh" onPress={onResume} /> : null}
      {job.status !== 'completed' ? <Button label="Cancel extraction" variant="danger" onPress={onCancel} /> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  track: { height: 8, borderRadius: radius.pill, overflow: 'hidden', marginVertical: spacing.xs },
  fill: { height: 8 },
});
