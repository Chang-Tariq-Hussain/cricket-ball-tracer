/** Maps touches on the zoomable frame view to positions on the frame. */
import type { BoundingBox, Size } from '@/types/detection';

export interface Point {
  x: number;
  y: number;
}

/** Where an image sits inside a view when scaled to fit. */
export function contain(view: Size, image: Size) {
  const scale = Math.min(view.width / image.width, view.height / image.height) || 0;
  const width = image.width * scale;
  const height = image.height * scale;
  return { left: (view.width - width) / 2, top: (view.height - height) / 2, width, height };
}

/** The view is scaled about its centre by `zoom`, then moved by `offset`. */
export function toImage(touch: Point, view: Size, image: Size, zoom: number, offset: Point): Point {
  const rect = contain(view, image);
  const x = (touch.x - view.width / 2 - offset.x) / zoom + view.width / 2;
  const y = (touch.y - view.height / 2 - offset.y) / zoom + view.height / 2;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return { x: clamp((x - rect.left) / rect.width || 0), y: clamp((y - rect.top) / rect.height || 0) };
}

export function boxBetween(a: Point, b: Point): BoundingBox {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Shifts a box, keeping all of it on the frame. */
export function moveBox(box: BoundingBox, dx: number, dy: number): BoundingBox {
  return { ...box, x: within(box.x + dx, 0, 1 - box.width), y: within(box.y + dy, 0, 1 - box.height) };
}

/** Grows or shrinks a box about its centre; `min` is the smallest size allowed. */
export function resizeBox(box: BoundingBox, dw: number, dh: number, min: Size): BoundingBox {
  const width = within(box.width + dw, min.width, 1);
  const height = within(box.height + dh, min.height, 1);
  return moveBox({ x: box.x, y: box.y, width, height }, (box.width - width) / 2, (box.height - height) / 2);
}
