import { useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';

import { Chips } from '@/components/Chips';
import { radius, spacing } from '@/theme/tokens';

const ZOOM = [1, 2, 4, 8].map((value) => ({ value, label: `${value}×` }));

/** Zoom with the buttons, then drag to move. */
export function ZoomableImage({ uri, width, height }: { uri: string; width: number; height: number }) {
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [box, setBox] = useState({ width: 0, height: 0 });
  const last = useRef({ x: 0, y: 0 });

  const limit = (value: number, size: number, scale: number) => {
    const room = (size * (scale - 1)) / 2;
    return Math.min(room, Math.max(-room, value));
  };

  return (
    <View style={styles.wrap}>
      <View
        style={[styles.frame, { aspectRatio: width && height ? width / height : 16 / 9 }]}
        onLayout={(event) => setBox(event.nativeEvent.layout)}
        onStartShouldSetResponder={() => zoom > 1}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(event) => {
          last.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
        }}
        onResponderMove={(event) => {
          const { pageX, pageY } = event.nativeEvent;
          const dx = pageX - last.current.x;
          const dy = pageY - last.current.y;
          last.current = { x: pageX, y: pageY };
          setOffset((o) => ({ x: limit(o.x + dx, box.width, zoom), y: limit(o.y + dy, box.height, zoom) }));
        }}
      >
        <Image
          source={{ uri }}
          accessibilityLabel="Extracted frame"
          resizeMode="contain"
          resizeMethod="scale"
          fadeDuration={0}
          style={[StyleSheet.absoluteFill, { transform: [{ translateX: offset.x }, { translateY: offset.y }, { scale: zoom }] }]}
        />
      </View>
      <Chips
        label="Zoom"
        options={ZOOM}
        value={zoom}
        onChange={(next) => {
          setZoom(next);
          setOffset((o) => ({ x: limit(o.x, box.width, next), y: limit(o.y, box.height, next) }));
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  frame: { width: '100%', maxHeight: 420, backgroundColor: '#000', borderRadius: radius.md, overflow: 'hidden' },
});
