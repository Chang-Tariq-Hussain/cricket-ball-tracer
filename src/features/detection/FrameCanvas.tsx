import { useRef, useState, type ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import type { BoundingBox, Size } from '@/types/detection';

import { boxBetween, contain, moveBox, toImage, type Point } from './geometry';

const DRAFT_COLOR = '#FFD60A';
const BOWLER_COLOR = '#FF9F0A';
const PERSON_COLOR = '#BF5AF2';
const ZOOMS = [1, 2, 4, 8];

export interface Overlay {
  key: string;
  box: BoundingBox;
  label: string;
  /** 'predicted' was not seen by the model and is drawn dashed. */
  kind: 'model' | 'label' | 'predicted' | 'bowler' | 'person';
}

/** Positions are 0..1 of the frame; a ring's radius is a share of the frame height. */
export type Mark =
  | { type: 'dot'; key: string; x: number; y: number; color: string; hollow?: boolean }
  | { type: 'line'; key: string; from: { x: number; y: number }; to: { x: number; y: number }; color: string }
  | { type: 'ring'; key: string; x: number; y: number; radius: number; color: string; solid?: boolean };

interface Props {
  uri: string;
  size: Size;
  overlays: Overlay[];
  marks?: Mark[];
  /** A box not yet confirmed. While there is one, dragging anywhere moves it. */
  draft?: BoundingBox | null;
  onMove?: (box: BoundingBox) => void;
  /** When set, dragging draws a new box instead of moving the picture. */
  onDraw?: (box: BoundingBox) => void;
  /** When set, a tap (not a drag) reports the touched point of the picture, 0..1. */
  onTap?: (at: Point) => void;
  /** Height of the picture area; the frame keeps its shape inside it. */
  height: number;
  /** Controls placed under the picture, given the zoom so it can sit among them. */
  renderBar: (zoom: number, nextZoom: () => void) => ReactNode;
}

/** A frame with boxes over it, zoomable so a small ball can be boxed accurately. */
export function FrameCanvas({ uri, size, overlays, marks = [], draft = null, onMove, onDraw, onTap, height, renderBar }: Props) {
  const { colors } = useTheme();
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [view, setView] = useState({ width: 0, height: 0 });
  const [sketch, setSketch] = useState<BoundingBox | null>(null);
  // Several move events can arrive before the next render.
  const moving = useRef<BoundingBox | null>(null);
  const start = useRef<Point>({ x: 0, y: 0 });
  const last = useRef<Point>({ x: 0, y: 0 });
  const first = useRef<Point>({ x: 0, y: 0 });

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
        style={[styles.frame, { height }]}
        onLayout={(event) => setView(event.nativeEvent.layout)}
        onStartShouldSetResponder={() => !!draft || !!onDraw || !!onTap || zoom > 1}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(event) => {
          const { locationX, locationY, pageX, pageY } = event.nativeEvent;
          // The children ignore touches, so location is relative to this view.
          start.current = { x: locationX, y: locationY };
          last.current = { x: pageX, y: pageY };
          first.current = { x: pageX, y: pageY };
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
        onResponderRelease={(event) => {
          const { locationX, locationY, pageX, pageY } = event.nativeEvent;
          if (onTap && Math.hypot(pageX - first.current.x, pageY - first.current.y) < 10) {
            onTap(toImage({ x: locationX, y: locationY }, view, size, zoom, offset));
          }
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
          {marks.map((mark) => {
            const px = (p: Point) => ({ x: rect.left + p.x * rect.width, y: rect.top + p.y * rect.height });
            if (mark.type === 'line') {
              const from = px(mark.from);
              const to = px(mark.to);
              const length = Math.hypot(to.x - from.x, to.y - from.y);
              return (
                <View
                  key={mark.key}
                  testID="mark-line"
                  style={{
                    position: 'absolute',
                    left: (from.x + to.x) / 2 - length / 2,
                    top: (from.y + to.y) / 2 - 1 / zoom,
                    width: length,
                    height: 2 / zoom,
                    backgroundColor: mark.color,
                    transform: [{ rotate: `${Math.atan2(to.y - from.y, to.x - from.x)}rad` }],
                  }}
                />
              );
            }
            const at = px(mark);
            const radius = mark.type === 'ring' ? mark.radius * rect.height : 3 / zoom;
            const hollow = mark.type === 'ring' || mark.hollow;
            return (
              <View
                key={mark.key}
                testID={`mark-${mark.type}`}
                style={{
                  position: 'absolute',
                  left: at.x - radius,
                  top: at.y - radius,
                  width: radius * 2,
                  height: radius * 2,
                  borderRadius: radius,
                  borderWidth: hollow ? 1.5 / zoom : 0,
                  borderStyle: mark.type === 'ring' && !mark.solid ? 'dashed' : 'solid',
                  borderColor: mark.color,
                  backgroundColor: hollow ? 'transparent' : mark.color,
                }}
              />
            );
          })}
          {boxes.map(({ key, box, label, kind }) => {
            const border = 2 / zoom;
            const color =
              kind === 'model' || kind === 'predicted'
                ? colors.blue
                : kind === 'label'
                  ? colors.green
                  : kind === 'bowler'
                    ? BOWLER_COLOR
                    : kind === 'person'
                      ? PERSON_COLOR
                      : DRAFT_COLOR;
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
                  borderStyle: kind === 'predicted' ? 'dashed' : 'solid',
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
      {renderBar(zoom, () => {
        const next = ZOOMS[(ZOOMS.indexOf(zoom) + 1) % ZOOMS.length]!;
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
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  frame: { width: '100%', backgroundColor: '#000', borderRadius: radius.md, overflow: 'hidden' },
  tag: { position: 'absolute', left: 0, width: 160, backgroundColor: 'rgba(0,0,0,0.6)' },
});
