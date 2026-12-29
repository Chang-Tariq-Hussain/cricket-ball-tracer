# Phase 3.2 implementation report: validation on real footage

## Summary

The app can now score itself against your hand labels, keep a scenario checklist and record speed on your phone.
**No labelled real footage exists yet, so there are no real-world accuracy figures**, and detection rules were not changed.

## 1. Existing implementation audited

Labelling (draw, adjust, accept, reject, no ball, export) already existed and kept labels apart from model results.
Gaps: a new model wiped earlier results, so two models could not be compared; the only comparison showed found, missed,
false, precision and recall; there was no release mark, checklist or performance record.

## 2. Features implemented

- A saved copy of each finished run (made without seeing labels), so later runs cannot overwrite it.
- Validation screen: precision, recall, F1, false positives and negatives, continuity, interruptions, wrong picks,
  balls the detector never proposed, release-time error, false positives near knees or feet, with explanations.
- Comparison of detector alone, tracking, and other saved runs on identical labelled frames, for one video or all.
- "Ball leaves the hand in this frame", "AI only / With my corrections" paths, green dots for your labels,
  "Next frame to check".
- "Testing only" videos are left out of exported training data.
- 13-item scenario checklist. Pass or Fail needs at least 10 labelled frames of the open video.
- Performance record per "Detect all frames": total and per-frame time, ball and pose time, peak memory seen between
  frames, failures, longest stall of the app's script thread, device name, emulator warning.
- Export folder: report.md, data.json, labelled images and labels. Nothing is uploaded.

## 3. Files changed

New: `src/features/validation/`, `src/app/validate/[id].tsx`, `tests/validation.test.ts`.
Changed: detection screen, job manager, export, tracking drawing, `Button`, the Android ball-detector module
(memory, pose time). Removed: `src/features/tracking/evaluate.ts` (replaced by `validation/metrics.ts`).

## 4. to 7. Test results

| Kind | Result |
|---|---|
| Automated (Jest, build computer) | 70 of 70 passed |
| Synthetic | Metric calculations checked on made-up frames; not accuracy |
| Android build and emulator | See the GitHub Actions run for this commit |
| Physical phone | Not measured |
| Real footage | Owner's screenshots of v1.4.0 show the batter labelled as bowler; no labelled frames, so no metrics |

## 8. Scenarios not yet tested

All 13.

## 9. Remaining problems

Bowler identification is wrong on the owner's footage (addressed in Phase 3.1.1). Ball-detector errors cannot be
ranked until frames are labelled; "never proposed" will show whether retraining is needed. Tracking runs on the
script thread, so a very long video may pause the screen briefly. Labels made by accepting the app's boxes lean
towards its positions.

## 10. Testing on your phone

1. Import one delivery, extract Every frame, import your model, Detect all frames.
2. Label the ball on every frame of the delivery, or mark No ball. Mark the release frame.
3. Open validation report. Judge scenarios. Export validation data.

## 11. Next phase

Label several deliveries the model was not trained on, then improve whatever the metrics show is weakest.
