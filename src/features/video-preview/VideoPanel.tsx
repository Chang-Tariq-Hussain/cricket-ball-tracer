import { Ionicons } from '@expo/vector-icons';
import { useEvent, useEventListener } from 'expo';
import { useFocusEffect } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { useTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH, radius, spacing } from '@/theme/tokens';
import { formatTime } from '@/utils/format';

import { SeekBar } from './SeekBar';

interface Props {
  uri: string;
  width: number | null;
  height: number | null;
  duration: number | null;
  onPosition?: (seconds: number) => void;
  /** Jump here when the value changes. */
  seekRequest?: { seconds: number } | null;
}

export function VideoPanel({ uri, width, height, duration, onPosition, seekRequest }: Props) {
  const { colors } = useTheme();
  const window = useWindowDimensions();
  const [position, setPosition] = useState(0);
  const player = useVideoPlayer(uri, (created) => {
    created.timeUpdateEventInterval = 0.1;
  });
  const { isPlaying } = useEvent(player, 'playingChange', { isPlaying: player.playing });
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  const moveTo = (seconds: number) => {
    setPosition(seconds);
    onPosition?.(seconds);
  };
  useEventListener(player, 'timeUpdate', ({ currentTime }) => moveTo(currentTime));

  useEffect(() => {
    if (!seekRequest) return;
    player.pause();
    player.currentTime = seekRequest.seconds;
  }, [player, seekRequest]);

  // Stop playback when another screen covers this one.
  useFocusEffect(
    useCallback(
      () => () => {
        try {
          player.pause();
        } catch {
          // The player may already be released while the screen is closing.
        }
      },
      [player],
    ),
  );

  const total = duration ?? (player.duration > 0 ? player.duration : 0);
  const ratio = width && height ? width / height : 16 / 9;
  const failed = status === 'error';

  const toggle = () => {
    if (isPlaying) return player.pause();
    if (total && position >= total - 0.1) player.replay();
    player.play();
  };

  return (
    <View style={styles.wrap}>
      <View style={[styles.frame, { aspectRatio: ratio, maxHeight: window.height * 0.5 }]}>
        <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="contain" nativeControls={false} surfaceType="textureView" />
      </View>
      {failed ? (
        <AppText tone="danger" accessibilityRole="alert">
          This video could not be played. The file may be damaged or missing.
        </AppText>
      ) : (
        <View style={styles.controls}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isPlaying ? 'Pause' : 'Play'}
            onPress={toggle}
            style={[styles.play, { backgroundColor: colors.surfaceAlt }]}
          >
            <Ionicons name={isPlaying ? 'pause' : 'play'} size={24} color={colors.blue} />
          </Pressable>
          <View style={styles.timeline}>
            <SeekBar
              position={position}
              duration={total}
              onSeek={(seconds) => {
                player.currentTime = seconds;
                moveTo(seconds);
              }}
            />
            <AppText variant="caption" tone="muted">
              {formatTime(position)} / {formatTime(total || null)}
            </AppText>
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  frame: { width: '100%', backgroundColor: '#000', borderRadius: radius.md, overflow: 'hidden' },
  controls: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  play: { width: MIN_TOUCH + 4, height: MIN_TOUCH + 4, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  timeline: { flex: 1 },
});
