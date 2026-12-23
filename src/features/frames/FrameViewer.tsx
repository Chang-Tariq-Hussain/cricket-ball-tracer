import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, InfoRow } from '@/components/Layout';
import { SeekBar } from '@/features/video-preview/SeekBar';
import { spacing } from '@/theme/tokens';
import type { FrameRecord } from '@/types/frames';
import { formatDimensions, formatTimestamp } from '@/utils/format';

import { clampPosition } from './frameNavigationService';
import { ZoomableImage } from './ZoomableImage';

interface Props {
  frames: FrameRecord[];
  position: number;
  onMove: (position: number) => void;
  onShowInVideo: (timestampMs: number) => void;
}

export function FrameViewer({ frames, position, onMove, onShowInVideo }: Props) {
  const index = clampPosition(position, frames.length);
  const frame = frames[index];
  if (!frame) return null;
  const go = (next: number) => onMove(clampPosition(next, frames.length));

  return (
    <Card>
      {frame.localUri ? (
        <ZoomableImage uri={frame.localUri} width={frame.width} height={frame.height} />
      ) : (
        <AppText tone="danger">This frame could not be decoded.</AppText>
      )}
      <View style={styles.row}>
        <View style={styles.flex}>
          <Button label="Previous frame" variant="secondary" disabled={index === 0} onPress={() => go(index - 1)} />
        </View>
        <View style={styles.flex}>
          <Button label="Next frame" variant="secondary" disabled={index === frames.length - 1} onPress={() => go(index + 1)} />
        </View>
      </View>
      {frames.length > 1 ? (
        <SeekBar
          label="Frame timeline"
          position={index}
          duration={frames.length - 1}
          onSeek={go}
          describe={(value) => `Frame ${clampPosition(value, frames.length) + 1} of ${frames.length}`}
        />
      ) : null}
      <InfoRow label="Extracted frame" value={`${index + 1} of ${frames.length}`} />
      <InfoRow label="Timestamp" value={formatTimestamp(frame.timestampMs)} />
      <InfoRow label="Source frame number" value={String(frame.frameIndex + 1)} />
      <InfoRow label="Size" value={formatDimensions(frame.width, frame.height)} />
      <Button label="Show this moment in video" variant="secondary" onPress={() => onShowInVideo(frame.timestampMs)} />
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
});
