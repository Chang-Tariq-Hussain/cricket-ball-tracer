# Frame review layout fix (v1.9.1)

## Root cause

The detection screen was one long scrolling page. Inside one card came the picture (up to 420 points tall), path and
ball-colour choices, the draw button, pitch, release and bounce buttons, and only then "Previous frame" and "Next
frame". The controls added in phases 3.3 and 3.4 made the gap larger. On a phone the picture and the frame buttons
could not be on screen together.

## Before and after

**Before (top to bottom, all scrolling):** Model, All frames, then picture, about ten controls, Previous/Next,
timeline, frame number, timestamp, status.

**After:**

```
 ┌ pinned, does not scroll ─────────────────┐
 │ picture                                  │
 │ Frame 12 of 90   00:00.367   Model 62%   │
 │ status, or what to tap while marking     │
 │ timeline                                 │
 │ Previous · Draw box · Zoom 1× · Next     │
 └──────────────────────────────────────────┘
   scrolls underneath: tools for this frame,
   model, detection, delivery setup, validation, labels
```

- While placing a box, the bar shows Discard, Zoom, Confirm, and the frame cannot change.
- The zoom row became one button that cycles 1×, 2×, 4×, 8×.
- Instructions for marking corners, release point, bowler and boxes show under the picture.
- Before the first detection run, the Model and All frames cards come first, so "Detect all frames" is near the top.
- The picture's height depends on the screen and the measured height of the controls. It keeps its shape and is
  letterboxed, never cropped.
- The pinned panel and the list are side by side, not one scroll view inside another.
- When less than 400 points of height are available (split screen), the panel scrolls with the page.

Two related faults fixed: stepping to another frame now restarts a half-marked pitch or bowler tap, which could
previously be saved against the wrong frame; and "Go to…" buttons can no longer move away from an unconfirmed box.

## Files changed

- New: `features/detection/FrameReview.tsx`, `features/detection/reviewLayout.ts`, `tests/review.test.tsx`.
- Changed: `DetectionScreen.tsx`, `FrameCanvas.tsx`, `components/Layout.tsx`, `tests/app.test.tsx`, `app.json`.

Detection, tracking, calibration, validation and export code is unchanged.

## Testing

`npm test`: 118 of 118 pass. Type check passes. The Android JavaScript bundle exports.

| Checked | How |
|---|---|
| 320×568, 360×640, 360×780, 412×915, 800×1280, portrait and wide video | Height calculation: picture, controls and 80 points of tools fit |
| Very short window | Falls back to scrolling |
| Light and dark | Panel renders with each palette and its buttons work |
| Panel is outside the scrolling list; a label stays with its frame; marking restarts on frame change | Screen test |

These are calculations and simulated screen tests. **I have not seen the layout on a phone or emulator**, so spacing,
look and touch comfort still need your eyes. Overlays follow the selected frame through the same code as before.

## Build

GitHub Actions run 52915672453 (commit `d5fc0a0`): APK build and emulator tests both succeeded. The APK artifact is
`cricket-ball-tracer-apk`. The emulator tests cover the native code and do not look at this screen.

## Remaining limitations

- A portrait video on a small phone is narrow, because its height is limited. Use Zoom.
- Box nudge and size buttons are just under the panel; on small phones you may scroll a little to reach all of them.
- With very large system text, the picture gets smaller.
- The Frame Explorer screen was not changed.
