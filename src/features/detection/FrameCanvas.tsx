import { useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Chips } from '@/components/Chips';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import type { BoundingBox, Size } from '@/types/detection';

import { boxBetween, contain, moveBox, toImage, type Point } from './geometry';

const DRAFT_COLOR = '#FFD60A';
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
  /** A box not yet confirmed. While there is one, dragging anywhere moves it. */
  draft?: BoundingBox | null;
  onMove?: (box: BoundingBox) => void;
  /** When set, dragging draws a new box instead of moving the picture. */
  onDraw?: (box: BoundingBox) => void;
}

/** A frame with boxes over it, zoomable so a small ball can be boxed accurately. */
export function FrameCanvas({ uri, size, overlays, draft = null, onMove, onDraw }: Props) {
  const { colors } = useTheme();
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [view, setView] = useState({ width: 0, height: 0 });
  const [sketch, setSketch] = useState<BoundingBox | null>(null);
  // Several move events can arrive before the next render.
  const moving = useRef<BoundingBox | null>(null);
  const start = useRef<Point>({ x: 0, y: 0 });
  const last = useRef<Point>({ x: 0, y: 0 });

  const limit = (value: number, length: number, scale: number) => {
    const room = (length * (scale - 1)) / 2;
    return Math.min(room, Math.max(-room, value));
  };
  const rect = contain(view, size);
  const unconfirmed = sketch ?? draft;
  const boxes: { key: string; box: BoundingBox; label: string; kind: Overlay['kind'] | 'draft' }[] = unconfirmed
    ? [...overlays, { key: 'draft', box: unconfirmed, label: '', kind: 'draft' }]
    : overlays;

  return (
    <View style={styles.wrap}>
      <View
        testID="frame-canvas"
        style={[styles.frame, { aspectRatio: size.width && size.height ? size.width / size.height : 16 / 9 }]}
        onLayout={(event) => setView(event.nativeEvent.layout)}
        onStartShouldSetResponder={() => !!draft || !!onDraw || zoom > 1}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(event) => {
          const { locationX, locationY, pageX, pageY } = event.nativeEvent;
          // The children ignore touches, so location is relative to this view.
          start.current = { x: locationX, y: locationY };
          last.current = { x: pageX, y: pageY };
          moving.current = draft;
          return true; // Keeps the screen from scrolling while drawing.
        }}
        onResponderMove={(event) => {
          const { pageX, pageY, locationX, locationY } = event.nativeEvent;
          if (onDraw && !moving.current) {
            const at = { x: locationX, y: locationY };
            setSketch(boxBetween(toImage(start.current, view, size, zoom, offset), toImage(at, view, size, zoom, offset)));
            return;
          }
          const dx = pageX - last.current.x;
          const dy = pageY - last.current.y;
          last.current = { x: pageX, y: pageY };
          if (moving.current) {
            // Relative to the drag, so the finger does not have to cover the ball.
            if (rect.width) {
              moving.current = moveBox(moving.current, dx / zoom / rect.width, dy / zoom / rect.height);
              onMove?.(moving.current);
            }
            return;
          }
          setOffset((o) => ({ x: limit(o.x + dx, view.width, zoom), y: limit(o.y + dy, view.height, zoom) }));
        }}
        onResponderRelease={() => {
          // Ignore taps: a box must cover at least a couple of pixels.
          if (sketch && sketch.width * size.width >= 2 && sketch.height * size.height >= 2) onDraw?.(sketch);
          setSketch(null);
          moving.current = null;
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
          {boxes.map(({ key, box, label, kind }) => {
            const border = 2 / zoom;
            const color = kind === 'model' ? colors.blue : kind === 'label' ? colors.green : DRAFT_COLOR;
            return (
              <View
                key={key}
                testID={`box-${kind}`}
                // The border sits outside the box, so it never hides the edge of the ball.
                style={{
                  position: 'absolute',
                  left: rect.left + box.x * rect.width - border,
                  top: rect.top + box.y * rect.height - border,
                  width: box.width * rect.width + 2 * border,
                  height: box.height * rect.height + 2 * border,
                  borderWidth: border,
                  borderColor: color,
                }}
              >
              {label ? (
                <AppText
                  numberOfLines={1}
                  style={[styles.tag, { color, fontSize: 12 / zoom, top: -18 / zoom }]}
                >
                  {label}
                </AppText>
              ) : null}
              </View>
            );
          })}
        </View>
      </View>
      <Chips
        label="Zoom"
        options={ZOOM}
        value={zoom}
        onChange={(next) => {
          setZoom(next);
          // Zooming while placing a box keeps the box in view.
          setOffset((o) =>
            draft
              ? {
                  x: limit((view.width / 2 - rect.left - (draft.x + draft.width / 2) * rect.width) * next, view.width, next),
                  y: limit((view.height / 2 - rect.top - (draft.y + draft.height / 2) * rect.height) * next, view.height, next),
                }
              : { x: limit(o.x, view.width, next), y: limit(o.y, view.height, next) },
          );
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
