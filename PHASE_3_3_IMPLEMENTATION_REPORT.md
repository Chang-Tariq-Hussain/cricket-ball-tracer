# Phase 3.3 implementation report: pitch, bounce and speed (v1.8.0)

## Summary

You can now mark the pitch by tapping its four corners. The app uses it to choose between ball paths, draws it on
the picture, looks for the bounce, and estimates speed when it has enough to go on.

**None of this has been tried on your real footage.** It is tested against a simulated camera, which proves the
geometry, not how well it works on your videos. The ball detector model is unchanged, so it will not find balls
it missed before.

| Feature | State |
|---|---|
| Marking the pitch by hand, moving corners, drawing it on every frame | Implemented |
| Pitch and release used to choose between ball paths | Experimental |
| Bounce: observed, uncertain, or predicted (side view only) | Experimental |
| Average speed from release to bounce, as a range | Experimental, untested against a real measurement |
| "Found again after being lost", switch and recovery counts | Implemented |
| Setup list and show/hide toggles | Implemented |
| Finding the pitch automatically | Pending |
| Separate detector search per stage of flight; Kalman filter; optical flow | Pending |
| Better detection from the batter's end | Pending: needs your labelled footage |

## 1. What existed before

Detection runs on each whole frame (YOLOX-Nano), with pose for the bowler. Tracking is worked out afterwards over
the whole video: it removes things that never move, links candidates with a constant-velocity rule that allows one
bounce, scores each path, and keeps the best paths that do not overlap in time. Frame times are the video's own,
so uneven frame rates were already handled. There was no notion of a pitch.

## 2. Pitch detection

I tried two simple methods on your six screenshots: growing a region by colour, and looking for straight lines.
The colour method selected 45–55% of the frame (the whole ground, since it looks like the pitch). The line method
found only a few segments, mostly creases near the camera plus false lines on on-screen labels. Neither gave the
pitch boundary. These were screenshots with app overlays, from one video, so this is a small test. It was enough
to build marking by hand first and not ship an automatic guess.

## 3. Calibration

- Tap the four points where the bowling creases meet the pitch edges: bowler's left, bowler's right, batter's
  right, batter's left. Corners that do not go round a shape are refused.
- The app maps picture positions to ground metres from those points. Width is taken as 3.05 m. You choose the
  length (22, 20, 18, 16, 15 yd or "Not known"). No speed or distance is given when it is not known.
- Stored per video. The lines follow camera shift. **Zooming or rotating the camera is not followed**; mark the
  pitch on a frame near the delivery.

## 4. Camera view and direction

The view choice stays (bowler's end, batter's end, side, elevated, unknown). With a marked pitch, the direction a
delivery should set off comes from the pitch itself, so nothing assumes left-to-right or top-to-bottom. Without a
pitch, behaviour is as in v1.7.0.

## 5. Bowler and release

Unchanged: your bowler choice overrides, and a wrong bowler does not stop tracking. The release frame and point
buttons moved under the picture. Speed uses only the release frame you mark, not an estimated one.

## 6. Tracking

- A path mostly outside the area over the pitch counts for less (down to 0.4×). A path setting off towards the
  batter counts for a little more (up to 1.3×), the opposite way less (down to 0.7×). Nothing is discarded for
  either reason.
- A ball seen again after a gap is labelled as found again. Predicted positions stay drawn as hollow and dashed.
- Not changed: the path is still built by the same linking rule. The trail can still be made of separate paths one
  after another, so it can still move to a different object later in the video. I did not add a Kalman filter or
  optical flow: without labelled footage I could not show that either helps.

## 7. Bounce

The bounce is a sharp upward change in the ball's own path, using only frames where it was seen.

- **Observed:** sightings on both sides of the turn, at most one frame missing at it. On a marked pitch it gives a
  rough distance from the batter's stumps.
- **Uncertain:** the turn happened while the ball was out of sight. No distance.
- **Predicted:** side view with a marked pitch only, before the ball lands.

A bat hit that sends the ball steeply up without turning it much sideways could be mistaken for a bounce.
"Ball bounces in this frame" records the truth so you can see how many frames the app was off.

## 8. Speed

Distance from an assumed release position (1.22 m in front of the bowler's stumps ± 0.8 m, 2 m high ± 0.4 m) to
the observed bounce, divided by the time between them. It is the **average** to the bounce, so lower than the
speed out of the hand, and separate from run-up speed.

It is shown only with all of: pitch marked with a length, release frame marked, bounce observed, video speed
stated (normal or 2×/4×/8× slow), a believable result (30–180 km/h), and a range no wider than 40% of the value.
The range allows for the release position, one frame of timing, and small errors in your taps. Otherwise it says
why it is unavailable. Frames extracted far apart will usually make it unavailable.

## 9. Files changed

- New: `src/features/scene/` (`pitch.ts`, `bounce.ts`, `speed.ts`, `flight.ts`),
  `src/features/detection/SetupCard.tsx`, `tests/scene.test.ts`, `tests/support/camera.ts`.
- Changed: tracking (`tracker.ts`, `delivery.ts`, `drawing.ts`), detection screen and canvas, `Chips.tsx`,
  validation (`metrics.ts`, `report.ts`, `runs.ts`, `ValidationScreen.tsx`, `validationStorage.ts`), `app.json`,
  README.

When a pitch or release is marked, the validation report now also scores a second run "with your pitch and
release", beside the blind one, so you can see on your labels whether marking helps or hurts. That run is not
scored for release error.

## 10. Tests and results

`npm test`: 102 of 102 pass. Type check passes. The Android JavaScript bundle exports.

### Synthetic results (simulated camera, not real video)

| Check | Result |
|---|---|
| Bounce seen, side and both ends, 30 fps | Within 1 frame; ground distance within 1.2 m |
| Speed at 100 km/h, 60 fps: side / bowler's end | 102 (87–117) / 104 (90–120); truth 101 |
| Speed at 70 km/h, 60 fps: side / bowler's end | Withheld (56–88) / 74 (62–86); truth 71 |
| Batter's end, 60 fps, 70 and 100 km/h | Bounce only "uncertain", so no speed |
| 4× slow motion, side view | Within 6 km/h of truth |
| Badly marked corners; release marked 2 frames late | Ball still tracked |
| A brighter object crossing outside the pitch | Ball kept |

The simulation has a clean ball in every visible frame, no crowd of false candidates and no camera shake. Real
footage will do worse. Ball colour, partial pitch visibility and several players are not covered by these new
tests.

### Real footage results

None. I have none of your videos. Precision, recall, continuity, bounce error and speed error on real video are
not measured.

## 11. Android build and performance

Build result: see section 14.

The new work is arithmetic on already detected positions; no new model and no extra video decoding. On the build
computer, a simulated 552-frame video with 8 false candidates per frame took 76 ms to track without a pitch,
83 ms with one, and 3–6 ms for bounce and speed. Phone times will differ and were not measured. It runs on the
screen's own thread, as tracking already did.

## 12. Limitations

- Pitch must be marked by hand, from a camera that does not zoom or turn much.
- Corners that are close together in the picture (far end, or a side view across the pitch) make distances rough.
- Lens distortion is ignored.
- From the batter's end the bounce is harder to confirm, so speed will often be unavailable there.
- Speed has never been compared with a speed gun.

## 13. Testing on your phone

1. Install the new APK. Open a video whose frames were extracted with "Every frame".
2. Press "Detect all frames".
3. Go to a frame where the creases are clear. Press "Mark the pitch corners" and tap the four points (zoom helps).
4. Go to the frame where the ball leaves the hand. Press "Ball leaves the hand in this frame".
5. In "Delivery setup", choose the camera position, pitch length and video speed.
6. Step through the delivery. Check the white pitch lines, the trail and the yellow bounce ring.
7. Press "Ball bounces in this frame" on the real bounce and compare.
8. Please send a screenshot of anything wrong.

## 14. Build

GitHub Actions run 52695743916 (commit `d9d8547`): the APK build and the emulator tests both succeeded. The APK
artifact is `cricket-ball-tracer-apk`. The emulator tests cover the native code; they do not try the new pitch
screens, and nothing was run on a physical phone.

## Next phase

Label a few deliveries from each end plus one test video per end, then retrain. That is what improves finding
the ball; this phase only makes better use of what is found.
