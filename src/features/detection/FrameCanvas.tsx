import { useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Chips } from '@/components/Chips';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import type { BoundingBox, Size } from '@/types/detection';

import { boxBetween, contain, toImage, type Point } from './geometry';

const ZOOM = [1, 2, 4, 8].map((value) => ({ value, label: `${value}×` }));

export interface Overlay {
  key: string;
  box: BoundingBox;
  label: string;
  kind: 'model' | 'label';
}

interface Props {
  uri: string;
  size: Size;
  overlays: Overlay[];
  /** When set, dragging draws a box instead of moving the picture. */
  onDraw?: (box: BoundingBox) => void;
}

/** A frame with boxes over it, zoomable so a small ball can be boxed accurately. */
export function FrameCanvas({ uri, size, overlays, onDraw }: Props) {
  const { colors } = useTheme();
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [view, setView] = useState({ width: 0, height: 0 });
  const [draft, setDraft] = useState<BoundingBox | null>(null);
  const start = useRef<Point>({ x: 0, y: 0 });
  const last = useRef<Point>({ x: 0, y: 0 });

  const limit = (value: number, length: number, scale: number) => {
    const room = (length * (scale - 1)) / 2;
    return Math.min(room, Math.max(-room, value));
  };
  const rect = contain(view, size);
  const boxes: (Overlay | { key: string; box: BoundingBox; label: ''; kind: 'label' })[] = draft
    ? [...overlays, { key: 'draft', box: draft, label: '', kind: 'label' }]
    : overlays;

  return (
    <View style={styles.wrap}>
      <View
        testID="frame-canvas"
        style={[styles.frame, { aspectRatio: size.width && size.height ? size.width / size.height : 16 / 9 }]}
        onLayout={(event) => setView(event.nativeEvent.layout)}
        onStartShouldSetResponder={() => !!onDraw || zoom > 1}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(event) => {
          const { locationX, locationY, pageX, pageY } = event.nativeEvent;
          // The children ignore touches, so location is relative to this view.
          start.current = { x: locationX, y: locationY };
          last.current = { x: pageX, y: pageY };
          return true; // Keeps the screen from scrolling while drawing.
        }}
        onResponderMove={(event) => {
          const { pageX, pageY, locationX, locationY } = event.nativeEvent;
          if (onDraw) {
            const at = { x: locationX, y: locationY };
            setDraft(boxBetween(toImage(start.current, view, size, zoom, offset), toImage(at, view, size, zoom, offset)));
            return;
          }
          const dx = pageX - last.current.x;
          const dy = pageY - last.current.y;
          last.current = { x: pageX, y: pageY };
          setOffset((o) => ({ x: limit(o.x + dx, view.width, zoom), y: limit(o.y + dy, view.height, zoom) }));
        }}
        onResponderRelease={() => {
          // Ignore taps: a box must cover at least a couple of pixels.
          if (draft && draft.width * size.width >= 2 && draft.height * size.height >= 2) onDraw?.(draft);
          setDraft(null);
        }}
      >
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { transform: [{ translateX: offset.x }, { translateY: offset.y }, { scale: zoom }] }]}
        >
          <Image
            source={{ uri }}
            accessibilityLabel="Extracted frame"
            resizeMode="contain"
            resizeMethod="scale"
            fadeDuration={0}
            style={StyleSheet.absoluteFill}
          />
          {boxes.map(({ key, box, label, kind }) => (
            <View
              key={key}
              testID={`box-${kind}`}
              style={{
                position: 'absolute',
                left: rect.left + box.x * rect.width,
                top: rect.top + box.y * rect.height,
                width: box.width * rect.width,
                height: box.height * rect.height,
                borderWidth: 2 / zoom,
                borderColor: kind === 'model' ? colors.blue : colors.green,
              }}
            >
              {label ? (
                <AppText
                  numberOfLines={1}
                  style={[styles.tag, { color: kind === 'model' ? colors.blue : colors.green, fontSize: 12 / zoom, top: -16 / zoom }]}
                >
                  {label}
                </AppText>
              ) : null}
            </View>
          ))}
        </View>
      </View>
      <Chips
        label="Zoom"
        options={ZOOM}
        value={zoom}
        onChange={(next) => {
          setZoom(next);
          setOffset((o) => ({ x: limit(o.x, view.width, next), y: limit(o.y, view.height, next) }));
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  frame: { width: '100%', maxHeight: 420, backgroundColor: '#000', borderRadius: radius.md, overflow: 'hidden' },
  tag: { position: 'absolute', left: 0, width: 160, backgroundColor: 'rgba(0,0,0,0.6)' },
});
