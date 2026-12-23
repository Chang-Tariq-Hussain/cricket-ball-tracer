import { useState } from 'react';
import { StyleSheet, View, type GestureResponderEvent } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH } from '@/theme/tokens';
import { formatTime } from '@/utils/format';

const STEP_SECONDS = 1;
const THUMB = 18;

interface Props {
  position: number;
  duration: number;
  onSeek: (seconds: number) => void;
  label?: string;
  /** Spoken value, when the bar does not measure seconds. */
  describe?: (value: number) => string;
}

export function SeekBar({ position, duration, onSeek, label = 'Seek', describe }: Props) {
  const { colors } = useTheme();
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState<number | null>(null);
  const shown = dragging ?? position;
  const fraction = duration > 0 ? Math.min(1, Math.max(0, shown / duration)) : 0;

  const timeAt = (event: GestureResponderEvent) =>
    width > 0 ? Math.min(1, Math.max(0, event.nativeEvent.locationX / width)) * duration : 0;

  return (
    <View
      style={styles.touch}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(event) => setDragging(timeAt(event))}
      onResponderMove={(event) => setDragging(timeAt(event))}
      onResponderRelease={(event) => {
        onSeek(timeAt(event));
        setDragging(null);
      }}
      onResponderTerminate={() => setDragging(null)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ text: describe ? describe(shown) : `${formatTime(shown)} of ${formatTime(duration)}` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(event) => {
        const delta = event.nativeEvent.actionName === 'increment' ? STEP_SECONDS : -STEP_SECONDS;
        onSeek(Math.min(duration, Math.max(0, position + delta)));
      }}
    >
      {/* Children ignore touches so locationX is always relative to the bar. */}
      <View pointerEvents="none" style={[styles.track, { backgroundColor: colors.border }]}>
        <View style={[styles.fill, { width: `${fraction * 100}%`, backgroundColor: colors.blue }]} />
      </View>
      <View pointerEvents="none" style={[styles.thumb, { left: Math.max(0, fraction * width - THUMB / 2), backgroundColor: colors.green }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  touch: { height: MIN_TOUCH, justifyContent: 'center' },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: 6 },
  thumb: { position: 'absolute', width: THUMB, height: THUMB, borderRadius: THUMB / 2 },
});
