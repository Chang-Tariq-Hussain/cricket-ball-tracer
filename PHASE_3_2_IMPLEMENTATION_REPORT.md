# Phase 3.2 implementation report: dataset preparation and small-ball search (v1.7.0)

(The earlier validation work, also numbered 3.2, is in `PHASE_3_2_VALIDATION_REPORT.md`.)

## Summary

The tools to label, export, augment and compare are ready, plus an experimental second search after release.
**No model was trained and nothing here is shown to improve detection.** I have none of your videos or your model file.

| Feature | State |
|---|---|
| Camera view and ball type per video, release point, label queue, export manifest | Implemented |
| Augmentation script, dataset readiness warnings, per-view and per-ball evaluation | Implemented, not used on real data |
| Zoomed search after release; view-aware tracking | Experimental |
| Better batter's-end detection; side and elevated views | Needs your labelled footage |

## 1. Current model audit

- YOLOX-Nano, float32, 640 x 640 input. The app keeps boxes from 5% confidence.
- The `.tflite` on the phone only runs. It **is** retrainable from the PyTorch checkpoint your Colab run saved in
  Google Drive (`cricket-ball-training/cricket_nano/best_ckpt.pth`), using `ml/`.
- As trained by `train_kaggle_colab.ipynb`, it has one class, "cricket ball", with no colour. Reported validation
  AP 46.17 on the same Kaggle data; test results were never shared.
- Ball size: a 1080 x 1920 frame is shrunk to a third to fit 640, so a 15-pixel ball arrives about 5 pixels wide.
  Whether this is why batter's-end footage does worse is a likely explanation, not a tested one. From that end the
  ball is farthest, so smallest, at release.

## 2. Dataset audit

The repository holds no images or labels. The Kaggle set (about 1778 images, from YouTube according to its creator,
with no camera-view information) is downloaded in Colab. Your footage is on your phone.

## 3. Dataset preparation workflow

Frame extraction (any range, every frame or sampled) and box drawing, adjusting and "No ball" already existed.
Added: camera view (bowler's end, batter's end, side, elevated, unknown), ball type, release point, **Next frame to
label** (every frame from 5 before to 30 after the marked release, every tenth elsewhere), and `manifest.csv` in the
export (video, view, ball, frame, time, visible, release frame and point, box). Labels stay in YOLO format with the
existing classes: white balls "white-ball", red "red-ball", yellow tennis "tennis-ball". Testing-only videos are not
exported. A fix: validation exports now carry the video's id in file names, so splits cannot mix one video's frames.

## 4. Augmentation

`ml/augment.py`: brightness, contrast, exposure, motion blur and defocus limited by ball size, scaling and shifting,
tilt up to 5 degrees, small colour change, JPEG compression. Boxes move with the ball; crops that leave a sliver are
refused. Only training images are copied, and copies are named `__augN` and listed. Background replacement was not
done: pasted balls or backgrounds can easily mislead. It cannot stand in for another camera position.

## 5. Small-object detection

- Existing: optional 2 x 2 or 3 x 3 tiling on every frame.
- New, **Search closer after release**: for up to 1.5 s after release, frames where the ball is missing or unsure are
  searched again in a square around the expected position (30% of frame height, widening to 60% while unseen). With
  Original-size frames the ball gets about 3 times more pixels than on the whole frame. Finds are added to the
  whole-frame ones, never replace them, and the tracker decides.
- Risks: more false positives from enlarged crops; a wrong release or path sends the crop to the wrong place. The
  added boxes have no motion measurement, which counts as neutral.
- Higher input resolution was not tried: it means retraining or reconverting and a slower model, unmeasured.
  Confidence thresholds were not changed.

## 6. Release point

Marking the release frame now allows a tap on the release point. It widens into a search hint and is not treated as
the ball's centre.

## 7. Camera views

One shared model. The view you state picks tracking limits (either end counts as front-on); "Unknown" keeps the
project's angle. Nothing is classified automatically.

## 8. Training feasibility and Android compatibility

Not ready to judge: no own labels yet. `dataset.py prepare` warns below 300 of your own ball boxes or 3 videos each
from bowler's and batter's end. These limits are my judgement. Training runs in free Colab, never on your computer or
phone. The conversion step and model format are unchanged; a retrained model imports the same way, and the old file
remains your fallback (keep a copy; the app holds one model).

## 9. Test results

| Kind | Result |
|---|---|
| App tests (build computer) | 90 of 90 passed |
| ML script tests | 16 of 16 passed |
| Android build and emulator tests (GitHub Actions run 52472752492, commit 52c5e9e) | Passed, including the new crop search on an emulator with a general test model |
| Real footage, phone speed and memory, model comparison | **Not done** |

## 10. Known limitations

Zoomed search is untested on real balls. It needs a release or some tracked ball first. It adds time for each frame
searched. Per-view scores need several labelled videos per view to mean much. Augmented training has not been run.

## 11. Preparing your own videos

1. Film or choose clips from the bowler's and batter's ends; one delivery each. Several matches and grounds help.
2. Import, then extract **Every frame** at **Original** size.
3. Set **Camera is at** and **Ball in this video**. Mark the release frame and tap the release point.
4. Use **Next frame to label** until done: box the ball or tap **No ball in this frame**.
5. Keep at least one video from each end as **Testing only**, and never train on it.
6. **Export training data**, zip the folder, and add it in the Kaggle notebook's upload cell.

To compare: run detection and open the validation report (this is "global"). Then tap **Search closer after release**
and open it again: both runs are scored on the same labels. For a retrained model, import it and run again.

## 12. Next phase

Label about 3 deliveries from each end plus one test video from each, and run both comparisons before training.
