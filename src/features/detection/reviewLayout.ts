/** How the screen's height is shared between the pinned frame and the scrolling tools. */

/** The navigation header above the screen body. */
const HEADER = 56;
/** Below this much room the panel would leave nothing to scroll, so it scrolls with the page. */
const MIN_PINNED = 400;
/** Always left for the tools under the panel. */
export const TOOLS_PEEK = 80;
export const MIN_PICTURE = 140;

export interface Insets {
  top: number;
  bottom: number;
}

export const reviewSpace = (window: { width: number; height: number }, insets: Insets) => ({
  width: Math.min(window.width, 640),
  height: window.height - insets.top - insets.bottom - HEADER,
});

export const canPin = (windowHeight: number, insets: Insets) => windowHeight - insets.top - insets.bottom - HEADER >= MIN_PINNED;

/**
 * As tall as the frame needs at full width, but no taller than leaves the
 * controls and a strip of the tools visible.
 */
export function pictureHeight(space: { width: number; height: number }, controls: number, aspect: number): number {
  const room = Math.min(space.height - controls - TOOLS_PEEK, space.height * 0.65);
  return Math.round(Math.max(MIN_PICTURE, Math.min(room, space.width / (aspect || 16 / 9))));
}
