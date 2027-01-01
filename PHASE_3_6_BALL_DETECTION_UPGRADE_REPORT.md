# Phase 3.6: cricket ball detection upgrade (v1.10.0)

**Bottom line:** the app can now look at small and unsure balls with about 3× more pixels, and shows why each
box was used or rejected. **Whether this finds more real balls has not been measured.** The trained weights and
labelled footage needed to measure it are not in the repository.

## 1. Audit of the existing detector

| Item | What is there |
|---|---|
| Model | YOLOX-Nano, 640×640, float32, LiteRT, CPU, one class `cricket-ball` |
| Source | Trained by the owner in Colab from `ml/train_kaggle_colab.ipynb` |
| Training data | Kaggle `kushagra3204` set: 1778 images taken from YouTube videos |
| Reported score | Best validation AP 46.17, on the same dataset (the owner's report, not re-run here) |
| Preprocessing | RGB from the app, converted to BGR inside the model; letterbox, pad 114. Matches training |
| Boxes | objectness × class, stored from 5%, overlap merging (IoU 0.45), at most 20 per frame |
| Frames | Decoded to JPEG (quality 92); default longer side was 1280 |
| Tiles | Optional 2×2 or 3×3, off by default |
| Second search | Manual button, after release only |
| Tracking | Separate step over all frames (fixed spots, legs, movement, release, pitch) |
| Memory | One model, reused buffers, one frame decoded at a time |

## 2. Root causes, in order of likely importance

1. **Training data does not look like the owner's videos** (likely, not proven). Broadcast-style YouTube frames,
   not tape balls filmed by phone at night or from the bowler's end. No hard examples from this footage.
2. **Too few pixels.** A 1080×1920 video was extracted at 1280 and then shrunk to 640 for the model: a ball
   10 pixels wide in the video reached the model about 3 pixels wide. This is arithmetic, not a measurement of misses.
3. **Duplicate and cut-off boxes.** Overlap-only merging keeps two tiny boxes a pixel or two apart, and tiles
   could report half a ball.
4. **No way to see why** a box was chosen or ignored, which made failures hard to diagnose.

The model architecture was not replaced: nothing here shows it is the limit.

## 3. What changed

- **Closer look (new, on by default).** After the whole frame, up to 3 crops of about 640 frame pixels around
  unsure candidates (under 60%) and around the previous frame's candidates. All crops share one image decode.
  If it fails, the whole-frame result is kept. A switch turns it off.
- **Default extraction size 1920** (720, 1280 and Original remain). Only affects new extractions.
- **Duplicate merging:** also by near-equal centres and containment, for similar-sized boxes.
- **Cut-off boxes** at inner tile or crop edges are dropped.
- **Debug view:** counts of model boxes and boxes after filtering, tracked position, comparison with your box,
  and a reason under each candidate (chosen, kept, removed).
- **Delivery JSON:** raw boxes with their verdicts, beside the tracked/predicted positions and your corrections.
  Stored model output is never edited by tracking or by you.
- **Validation report:** box overlap (IoU), false positives per frame, detection time per frame; still split by
  camera view and ball type. Runs with the closer look are labelled "closer look".
- **Labelling:** optional tags Blurred, Partly hidden, Busy background; the export also records how many model
  boxes you rejected on the frame. Small balls are measured from box size.
- **Training tools:** `evaluate.py --zoom` repeats the app's closer look on your computer or Colab, and reports
  false positives per image, IoU and scores per tag. Both notebooks run it with and without.

Release-point and temporal logic (brief §4, §5) was already added in Phases 3.1 to 3.4 and is unchanged.

Main files: `src/features/detection/zoom.ts`, `ballDetectionService.ts`, `detectionJobManager.ts`,
`DetectionScreen.tsx`, `src/features/tracking/explain.ts`, `src/features/validation/metrics.ts`,
`modules/ball-detector/.../Detections.kt`, `DetectorEngine.kt`, `ml/contract.py`, `ml/evaluate.py`.

## 4. Before and after

| Measure | Before | After |
|---|---|---|
| Precision, recall, F1, IoU, false positives on real video | not measured | not measured |
| Bowler's end / batter's end | not measured | not measured |
| Time per frame on a phone | not measured here | not measured |

**Cost of the closer look:** up to 3 extra model runs on a frame, so ball detection can take up to 4× as long on
frames with unsure boxes (pose time is unchanged). Memory: no second model; one extra decode of the same frame.
Turn it off on a slow phone.

## 5. Training feasibility

Retraining is possible with the existing Colab notebook, but there are no labelled frames from your footage yet,
so there is no basis to claim it will help. First collect: at least 300 ball boxes, at least 3 videos from each
camera end, plus no-ball frames. Whole videos are kept in one split. No synthetic or invented labels were added.
Fine-tuning from your current weights is the sensible first experiment.

## 6. Tests

| Kind | Result |
|---|---|
| App tests (automated, fake detector) | 123 passed |
| TypeScript check | passed |
| ML tool tests | 17 passed |
| Android build and emulator tests | passed (GitHub Actions run 53119029690: APK build and emulator tests) |
| Synthetic accuracy comparison | not run (a fake model cannot show detection quality) |
| Real video | not run |
| Physical phone | not run |

## 7. Limitations

- The closer look only helps where there is already a weak box, now or on the previous frame. A ball the model
  never sees at all still needs tiles, the manual "Search closer after release", or a better model.
- It can also raise the score of a wrong object. Compare runs on your labels before trusting it.
- The 60% and 15% limits and 3 crops are reasonable starting values, not tuned.
- Scores from different models and settings are only comparable on the same labelled frames.

## 8. Next real-footage test

1. Install the APK. Use one bowler's-end and one batter's-end video you did **not** train on.
2. Extract **Every frame** at **1920 px**.
3. Import your model. Set the closer look **Off**, then **Detect all frames**.
4. Label the ball (or "No ball") on every frame from just before release to the end. Add tags where they apply.
5. Open the validation report once, so the run is there. Go back, set the closer look **On**, and detect again.
6. Open the validation report: compare the two runs (recall, false positives per frame, IoU, time per frame),
   separately for each camera end.
7. On missed frames, tap **Show all candidates** and read the reasons. "Model put no box on your ball" means
   more training data is needed; "removed" or "kept" on the real ball means the filtering needs work.
8. Export the validation folder and the training data, and share them for the next round.
