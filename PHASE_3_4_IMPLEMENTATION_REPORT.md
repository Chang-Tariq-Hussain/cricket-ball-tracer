# Phase 3.4 implementation report: one delivery session, validation and reliability (v1.9.0)

## Summary

The parts now share one analysis per delivery, with your corrections kept apart from the app's own answer. The
trail is much less likely to jump to another object after release, and a briefly hidden ball is bridged better.
**Everything was tested on a simulated camera and in screen tests only. Nothing was run on real footage or a
physical phone.** The detector model is unchanged.

| Feature | State |
|---|---|
| Delivery session, AI and corrected answers side by side | Implemented, tested (simulated) |
| Delivery record export (JSON, no video) | Implemented, tested (screen test) |
| Per-delivery checks with Confirmed / Predicted / Manually corrected / Unavailable / Uncertain | Implemented, tested |
| Nine-step list with go-back buttons and bowler/release verdicts | Implemented, lightly tested |
| Not switching to another object after release | Implemented, tested (simulated) |
| Time-based gaps and predictions, curved gap filling | Implemented, tested (simulated) |
| Speed requirements list, late-release warning | Experimental |
| Bounce and speed | Experimental, never compared with a real measurement |
| Automatic pitch detection, 3D reconstruction, better detection | Pending |

## 1. Previous implementation audit

Read: the 3.3, 3.1 and 3.1.1 reports and the tracking, pitch, bounce, speed and search code. There is no 3.1.2
report. Found, including faults in my own 3.3 work:

1. The trail was stitched from separate paths, so another moving object could take over after release.
2. Gap tolerance, look-ahead and search widening counted frames, so they depended on frame rate.
3. Guesses between and after sightings were straight lines.
4. A box you drew far from the chosen path was ignored by the trail.
5. Speed could be given from a path marked uncertain, or with the release marked late.
6. Finds from the closer search stayed in use after the release it was planned from had changed.
7. The detection screen and validation screen built tracking input separately.

## 2. Unified analysis architecture

`features/session/session.ts` builds the input and runs tracking, bounce and speed. It is run twice: `ai` (model
and pose only; no pitch, release, bowler choice, labels or closer search) and `corrected` (with all of them). The
detection screen, checks and export use it; the validation screen's "with your corrections" run uses the same
input builder, without labels. Tracking, pitch, bounce and speed code is shared, not copied.

## 3. Delivery session data model

The exported record (`session/record.ts`) holds: video id, model, app version, camera choice, frame size, frame
timing (typical, shortest, longest, variable), slow-motion factor; for `ai` and `corrected` each: bowler and arm,
release time and point, per-frame ball state and position with detector confidence, whether the path is uncertain,
paths set aside, bounce, speed and its requirements; then your corrections (bowler, arm, release, bounce mark,
pitch and its roughness, verdicts, labels) and the checks.

It is worked out when needed from stored detections, labels and settings, not stored as a second copy. There is one
set of settings per video, so **one delivery per video** is supported properly.

## 4. Workflow improvements

"Delivery setup" now lists steps 1–9, with buttons to jump to the pitch, release, trail start and bounce frames.
You can mark an automatic bowler or release right or wrong; the verdict clears if you change either. Changing the
release recalculates everything and stops using the old closer-search finds, with a note to run it again.

## 5. Validation features

Eight checks per delivery: bowler, release (with how far off the app's own estimate was), ball after release
(share of frames confirmed), interruptions, wrong object (only from your labels, against the unaided answer),
followed to the bounce, bounce, and speed measurement. A prediction is never counted as confirmed.

## 6. Trajectory and bounce improvements

- After a release you mark, or one where the ball is seen leaving the hand, the path from the hand is the delivery.
  Another path in the next 1.5 s is used only if it can be the same ball; otherwise it is set aside.
- Unseen gaps and the short look-ahead use times and a curve; around a turn, a straight line.
- The bounce may now show as a slowed fall, as it does towards or away from the camera.
- The closer search widens with time unseen and with speed. The main detection pass still covers the whole frame.
- A path is allowed up to 175 ms unseen before it is closed.

**Trade-off:** if the real ball reappears somewhere unexpected (for example, after a long gap with a bounce in it),
it may be set aside. Draw a box on it to force it back.

## 7. Speed estimation readiness

Speed needs all of: pitch marked with length; release frame marked; nothing already in flight before it; bounce
observed; video speed stated; frames at most 45 ms apart; the ball seen soon after release and at least 3 times
before the bounce; a path not marked uncertain. The screen lists whatever is missing.

**3D reconstruction is not possible** from this footage: one camera, unknown lens and position, and only the flat
ground is calibrated. Release height and position are therefore assumed. For accurate speed you would need one of:
two synchronised cameras; or a calibrated camera with a measured release point; and, to check any method, speed-gun
readings for the same deliveries.

## 8. Files changed

- New: `features/session/` (`session.ts`, `checks.ts`, `record.ts`), `features/tracking/path.ts`,
  `tests/session.test.ts`.
- Changed: `tracker.ts`, `delivery.ts`, `drawing.ts`, `focusedSearch.ts`, `scene/` (bounce, flight, pitch, speed),
  `DetectionScreen.tsx`, `SetupCard.tsx`, validation (`ValidationScreen.tsx`, `runs.ts`, `metrics.ts`,
  `validationStorage.ts`), `app.test.tsx`, `app.json`, README.

## 9. Automated tests and actual results

`npm test`: 109 of 109 pass. Type check passes. The Android JavaScript bundle exports.

### Synthetic comparison: v1.8.0 against this version

30 runs per case (side and both ends, 30 and 60 fps, five random seeds). "Found" is the share of visible ball
frames tracked correctly up to just after the bounce; "wrong" counts frames showing something else.

| Case | Found, old → new | Wrong, old → new | Bounce right of 30 | Speed shown / off by >15% |
|---|---|---|---|---|
| Clean | 99.4 → 99.4% | 0 → 0 | 30 → 30 | 30/0 → 30/0 |
| Crowd-like false candidates | 96.2 → 97.3% | 19 → 17 | 28 → **27** | 28/0 → **26**/0 |
| 20% of sightings missing | 100 → 100% | 0 → 0 | 21 → 21 | 21/0 → 21/0 |
| Ball hidden 5 frames | 85.7 → 95.9% | 0 → 0 | 20 → 30 | 20/0 → 25/0 |
| Second moving object later | 99.4 → 99.4% | 0 → 0 | 30 → 30 | 30/0 → 30/0 |
| Second object, ball lost early | 98.3 → 98.3% | **735 → 0** | 0 → 0 | 0 → 0 |
| Uneven frame times | 100 → 100% | 0 → 0 | 25 → 25 | 25/0 → 25/0 |
| Release marked 3 frames late | 99.4 → 99.4% | 0 → 0 | 30 → 30 | 25/10 → **5/5** |
| Pitch marked badly | 99.4 → 99.4% | 0 → 0 | 20 → 20 | 0 → 0 |
| No pitch marked, false candidates | 96.7 → **96.6%** | 13 → 12 | 30 → **29**, plus 1 false | 0 → 0 |

Worse in places: with many false candidates one bounce fewer was found, and without a pitch one false "observed"
bounce appeared. A late release mark is usually caught now, but the 5 speeds still shown in that case were all off
by more than 15%. Check the release frame carefully.

Not simulated: ball colour, size-dependent detection, motion blur and real crowds. These decide what the detector
finds, which this phase did not change.

## 10. Real-world footage results

None. The repository's test videos are generated clips for frame extraction, not cricket, and I have only still
screenshots from you. Bowler's-end and batter's-end accuracy on real footage are unmeasured.

## 11. Android build and performance

Build result: see below.

No new model or video decoding. On the build computer the 600 analyses of the comparison took 5.0 s before and
6.8 s now (about a third slower). The screen now runs the analysis twice (unaided and corrected), still on the
JavaScript thread, so a long video may pause briefly after detection or after a correction. Phone time and memory
were not measured.

## 12. Known limitations

- One delivery per video for corrections, checks and the record.
- The delivery path needs a trusted release; without one nothing is set aside.
- Bounce can be mistaken for a sharp hit off the bat.
- Pitch is marked by hand and does not follow zoom or rotation.
- Speed has never been compared with a speed gun.

## 13. Testing on your phone

1. Install the new APK and open a bowler's-end video with "Every frame" extracted, one delivery per video.
2. "Detect all frames".
3. Under the picture: mark the pitch corners, then the release frame and point.
4. Under "Delivery setup": camera position, pitch length, video speed. Read "This delivery".
5. Step through the trail. Draw a box wherever it is wrong.
6. Press "Export delivery record" and send me that file with a screenshot or two. It has no video in it.
7. Repeat with one batter's-end video.

## 14. Recommended next phase

Before more speed work: collect delivery records and labels from a few real videos at both ends, fix what they
show, and retrain the detector. Then speed, ideally with some speed-gun readings.

## Build

GitHub Actions run 52907131280 (commit `cce8b98`): APK build and emulator tests both succeeded. The APK artifact is
`cricket-ball-tracer-apk`. The emulator tests cover the native code, not the new screens.
