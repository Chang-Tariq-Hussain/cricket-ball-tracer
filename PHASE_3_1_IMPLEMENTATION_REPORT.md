# Phase 3.1 implementation report: bowler-aware ball tracking

## Summary

The app now looks at body pose and at movement across frames before deciding which candidate is the ball, instead of judging each frame alone.

**It has not been tested on any real bowling video.** The rules are tested on made-up sequences, and the Android code on an emulator. Whether it fixes your shoe and logo errors is not known yet. Use **Compare on your labels** to find out.

| Item | State |
|---|---|
| Pose model, camera shift, motion on Android | Runs on an Android 14 x86_64 emulator; a person was found in a sample photo |
| Bowler, arm, release, tracking rules | Pass tests on synthetic sequences |
| Accuracy on real footage, release reliability | **Not measured** |
| Speed and memory on a phone | **Not measured** |

## Previous design and its weaknesses

Each frame went to YOLOX-Nano on its own, and the most confident box was effectively the answer. Nothing used time, people or camera movement, so a white shoe or a round logo that looked more like the training balls than the real ball did would win, and the answer could jump between objects. The model was trained on the Kaggle images (reportedly taken from YouTube); validation AP 46.17 on that same data.

## New design

1. **Candidates** (unchanged detector): every box scoring at least 0.05, up to 20 a frame.
2. **Scene** (`modules/ball-detector`): body pose for up to six people, how far the picture shifted since the last frame, and how much each candidate's pixels changed after allowing for that shift.
3. **Bowler** (`tracking/bowler.ts`): people are linked across frames. The bowler is the one whose fairly straight arm moves fast with the hand above the shoulder, after being below it. Size and position are not used. If nobody does this, none is named.
4. **Tracking** (`tracking/tracker.ts`): candidates that stay on one background spot are dropped. The rest are linked into paths across the whole video, allowing missed frames and a bounce. Each path is scored on length, detector confidence, smoothness, distance travelled, pixel change and whether it starts near the bowling hand. A path that moves with someone's knee or ankle is penalised or dropped.
5. **Release** (`tracking/delivery.ts`): from the top of the arm swing, replaced by the first tracked sighting near the hand when there is one. The screen says which.
6. **States:** confirmed, predicted (a guess, never counted as a detection), uncertain and lost.

The search is never limited to the release region; being near it only adds to a path's score. Front-on videos use smaller movement limits, because a ball coming at the camera barely moves across the picture.

## Technology choices

- **Pose: MoveNet MultiPose Lightning** (Apache 2.0). Made for several people, includes ankles, and runs on the LiteRT engine already in the app. Run at 384 px on every frame.
- **MediaPipe Pose** was not used: it adds a second native library, and its pose model is documented for one person.
- **YOLO Pose** was not used: AGPL licence.
- **Motion:** a whole-picture shift plus frame difference, instead of optical flow, which would need OpenCV.
- **No Kalman filter:** the whole video is available, so paths are built with constant-velocity prediction and compared afterwards.
- No pose options were benchmarked. The choice rests on the points above, and running pose less often than every frame was not tried.

## Model and dataset changes

The ball model is unchanged and was not retrained. The pose model is downloaded when the app is built; the APK download grew from 24.2 MB to 33.0 MB. The Kaggle notebook now accepts your own exported labels, which is the main way to teach the detector about shoes and logos on your grounds.

## Manual correction

Accept or reject a candidate (**Show all candidates** lists them), draw and adjust a box, or mark no ball. Tracking is recalculated at once around your labels. Labels stay in separate files and leave the phone only if you export them.

## Before and after

Only on a synthetic delivery built to contain the reported failure (a high-scoring shoe and logo, and a weak ball missing for two frames), at 30% confidence:

| | Found | Missed | False |
|---|---|---|---|
| Most confident box per frame | 0 | 17 | 36 |
| With tracking | 17 | 0 | 0 |

This shows the rules do what they were written to do. **It is not an accuracy measurement.** Other synthetic tests cover: no ball present, camera shake, a front-on ball, and user corrections.

Of the requested scenarios (ball colours, partial hiding, blur, similar backgrounds, low resolution, side and front recordings, real shoes and logos), **none has been tested on real footage**. Tracking continuity and false-positive rate on real video are unknown.

## Performance

Not measured on a phone. The app shows detection time per frame; pose time is recorded per frame but not shown, and pose adds to the total time of a run. Analysing 900 synthetic frames with 10 candidates each took 2.8 s on the build computer, and would likely be slower on a phone. Work runs off the UI thread, one frame image at a time, and models are released in the background.

## Limitations

- Needs consecutive frames: extract **Every frame**.
- If the detector gives the ball no box at all, tracking cannot find it. It can only choose among candidates.
- Pose may miss small, distant, turned or overlapping people. A wrong or missing bowler removes the release hint.
- A ball that stays beside a knee or ankle for most of its path could be rejected; a shoe moving in a way unlike the ankle point could be accepted.
- Camera shift handles shake and panning, not zoom or rotation.
- One ball at a time; very slow or very short paths are ignored.
- The thresholds were chosen by judgement, not fitted to data.

## Recommendations for Phase 4

1. Record and label deliveries, run the comparison, and tune the thresholds on those results.
2. Retrain with your own footage, especially frames where the detector was fooled.
3. Measure run time on the phone; run pose on fewer frames if it is too slow.
4. Then fit the path (pitching point, line) and only later estimate speed.
