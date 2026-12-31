/** The picture with everything needed to step through frames, kept together. */
import { Ionicons } from '@expo/vector-icons';
import { useState, type ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { SeekBar } from '@/features/video-preview/SeekBar';
import { useTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH, radius, spacing } from '@/theme/tokens';

import { FrameCanvas } from './FrameCanvas';
import { pictureHeight } from './reviewLayout';

interface Props {
  pinned: boolean;
  space: { width: number; height: number };
  index: number;
  count: number;
  time: string;
  status: string | null;
  confidence: string | null;
  /** What to do on the picture while marking something; replaces the status. */
  instruction: string | null;
  /** A box is waiting to be confirmed, so the frame cannot change. */
  editing: boolean;
  drawing: boolean;
  onGo: (index: number) => void;
  onDraw: () => void;
  onConfirm: () => void;
  onDiscard: () => void;
  canvas: Omit<ComponentProps<typeof FrameCanvas>, 'height' | 'renderBar'>;
}

function BarButton({
  icon,
  text,
  label,
  onPress,
  disabled,
  strong,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  text: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  strong?: boolean;
}) {
  const { colors } = useTheme();
  const color = strong ? colors.green : colors.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        { borderColor: strong ? colors.green : colors.border, backgroundColor: colors.surface, opacity: disabled ? 0.4 : pressed ? 0.7 : 1 },
      ]}
    >
      <Ionicons name={icon} size={22} color={color} />
      <AppText variant="caption" numberOfLines={1} style={{ color }}>
        {text}
      </AppText>
    </Pressable>
  );
}

export function FrameReview(props: Props) {
  const { pinned, space, index, count, time, status, confidence, instruction, editing, drawing, onGo, canvas } = props;
  const { colors } = useTheme();
  // Measured, so large text shrinks the picture and does not push the buttons off.
  const [controls, setControls] = useState(160);
  const picture = pictureHeight(space, controls, canvas.size.width / canvas.size.height);

  return (
    <View
      testID="frame-review"
      style={[styles.panel, { borderBottomColor: colors.border, backgroundColor: colors.background }, pinned ? null : styles.inline]}
    >
      <FrameCanvas
        {...canvas}
        height={picture}
        renderBar={(zoom, nextZoom) => (
          <View
            testID="frame-controls"
            style={styles.controls}
            onLayout={(event) => {
              const height = Math.round(event.nativeEvent.layout.height);
              // Only ever grows, so the picture does not change size from one frame to the next.
              if (height > controls) setControls(height);
            }}
          >
            <View style={styles.info}>
              <AppText style={styles.strong}>{`Frame ${index + 1} of ${count}`}</AppText>
              <AppText tone="muted">{time}</AppText>
              {confidence && !instruction ? <AppText tone="muted">{`Model ${confidence}`}</AppText> : null}
            </View>
            {instruction ? (
              <AppText tone="green" variant="caption" numberOfLines={3}>
                {instruction}
              </AppText>
            ) : status ? (
              <AppText variant="caption" numberOfLines={2}>
                {status}
              </AppText>
            ) : null}
            {editing ? <View style={styles.slider} /> : null}
            {count > 1 && !editing ? (
              <SeekBar
                label="Frame timeline"
                position={index}
                duration={count - 1}
                onSeek={(value) => onGo(Math.round(value))}
                describe={(value) => `Frame ${Math.round(value) + 1} of ${count}`}
              />
            ) : null}
            <View style={styles.row}>
              {editing ? (
                <BarButton icon="close" text="Discard" label="Discard box" onPress={props.onDiscard} />
              ) : (
                <BarButton icon="chevron-back" text="Previous" label="Previous frame" disabled={index === 0} onPress={() => onGo(index - 1)} />
              )}
              {editing ? null : (
                <BarButton
                  icon={drawing ? 'close' : 'scan-outline'}
                  text={drawing ? 'Stop' : 'Draw box'}
                  label={drawing ? 'Stop drawing' : 'Draw a ball box'}
                  onPress={props.onDraw}
                />
              )}
              <BarButton icon="search" text={`Zoom ${zoom}×`} label={`Zoom ${zoom}×`} onPress={nextZoom} />
              {editing ? (
                <BarButton icon="checkmark" text="Confirm" label="Confirm box" strong onPress={props.onConfirm} />
              ) : (
                <BarButton icon="chevron-forward" text="Next" label="Next frame" disabled={index === count - 1} onPress={() => onGo(index + 1)} />
              )}
            </View>
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: spacing.sm, paddingTop: spacing.xs, paddingBottom: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, width: '100%', maxWidth: 640, alignSelf: 'center' },
  inline: { paddingHorizontal: 0, borderBottomWidth: 0 },
  controls: { gap: spacing.xs },
  info: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.md },
  strong: { fontWeight: '700' },
  slider: { height: MIN_TOUCH },
  row: { flexDirection: 'row', gap: spacing.sm },
  button: { flex: 1, minHeight: MIN_TOUCH + 4, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: radius.md },
});
