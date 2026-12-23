# Phase 3 implementation report: ball detection

## Summary

The app can run a LiteRT ball detection model on extracted frames, show the results, let you correct them, and export your labels for training. **There is no cricket ball model yet, so the app cannot currently find a cricket ball.** The goal of running an actual cricket ball model on Android is not met.

| Part | State |
|---|---|
| Android inference | Runs on an Android 14 x86_64 emulator with a general-purpose COCO model (test only) |
| Cricket ball model | **Missing** |
| Labelled cricket data | **Missing** |
| Accuracy (precision, recall) | **Not measured**; there is nothing to measure it on |
| Speed and memory on a phone | **Not measured** |
| Physical phone | Not tried with Phase 3 |

## What was searched for

No usable, licensed cricket ball model or dataset was found on GitHub: the repositories inspected had label files without images, videos without usable labels, only a notebook, or no licence. Model hosting sites such as Hugging Face and Roboflow could not be reached from the build environment, so usable data may exist there. It was not evaluated.

## Model choice and evaluation

**Chosen: YOLOX-Nano** (Apache 2.0).

**Rejected: Ultralytics YOLOv8 / 11 / 26.** AGPL-3.0, which by Ultralytics' terms also covers models you train. Using them means releasing the whole app under AGPL or buying a licence. They were not downloaded or measured. Other small detectors (NanoDet, EfficientDet-Lite) were not evaluated.

YOLOX-Nano converted to LiteRT with `litert-torch`. Measured with COCO weights on a 2-thread Xeon server, **not a phone**, with one sample photo (dog, bicycle, truck):

| Variant | File | Inference | Peak memory increase | Largest difference from PyTorch |
|---|---|---|---|---|
| float32, 416 | 3.97 MB | 11.6 ms | 28 MB | 0.002 |
| int8 dynamic, 416 | 1.37 MB | 21.8 ms | 22 MB | not compared |
| float32, 640 | 3.99 MB | 28.8 ms | 50 MB | 0.0016 |
| int8 dynamic, 640 | 1.39 MB | 50.9 ms | 44 MB | not compared |

Memory is the increase in the Python process's peak, so it is only a rough guide. Int8 gave sensible detections with somewhat different scores, was about a third of the size and was slower on this CPU. Float32 is used. These numbers say nothing about cricket balls.

A conversion bug worth remembering: YOLOX sets BatchNorm `eps=1e-3` outside the model class. Loading without it still runs and matches its own PyTorch copy, but labels objects wrongly. `ml/convert.py` sets it.

## Architecture

| Responsibility | Where |
|---|---|
| BallDetectionService (model import, inference, coordinates) | `src/features/detection/ballDetectionService.ts` |
| Batch: pause, resume, cancel, retry | `detectionJobManager.ts` |
| Results and labels | `detectionStorage.ts`, `annotations.ts` |
| Preview, review and labelling | `DetectionScreen.tsx`, `FrameCanvas.tsx` |
| Training data export | `exportDataset.ts` |
| Native inference | `modules/ball-detector` (Kotlin, LiteRT 1.4.2, CPU) |
| Training and tools | `ml/` |

- **Threading and memory.** One background thread; one interpreter with reused buffers; one frame decoded at a time and recycled. The model is released when the app goes to the background.
- **Coordinates.** The model sees each frame scaled to fit, placed top-left and padded. Boxes are mapped back and stored as 0 to 1 of the upright frame. Centres are also given in original video pixels.
- **Small balls.** Optional 2×2 or 3×3 overlapping tiles give a distant ball more pixels, at 5 or 10 model runs per frame instead of 1. Whether this helps has not been measured.
- **Cancellation.** Checked between frames; a running frame finishes first.
- **Storage.** `projects/<id>/detections/` holds model output; `projects/<id>/annotations/` holds your labels. Both are keyed by source frame number, so they survive re-extraction and are deleted with the project.
- **Model safety.** Only models with 1 or 3 classes and the expected tensor shapes are accepted, so a general model cannot be mistaken for a ball detector.

## Tests

- Jest: coordinates, labels, export, model checks, pause/resume/retry/cancel, and a screen flow from labelling to reject. The native module is faked here.
- Kotlin unit tests: decoding, overlap suppression, tiling.
- Android emulator: real LiteRT inference compared with Python reference boxes, and rejection of a non-model file.
- Python: letterbox, decoding, metrics, label validation, splitting.
- `ml/`: conversion, evaluation and the training experiment's data loading and one loss step were run on a tiny synthetic set on CPU.

**Not tested:** the Colab notebook itself and GPU training; the file and folder pickers, box drawing by touch, and export to phone storage (faked or untested); behaviour on real cricket footage (clear, blurred, distant, lighting, backgrounds, false positives).

## What is missing, and how to get it

1. **Footage.** Record many bowling videos: different grounds, light, backgrounds, ball colours, and some with no ball.
2. **Labels.** Label them in the app. A first trial needs at least 3 videos; a useful model will likely need thousands of labelled frames.
3. **Training.** Run the Colab notebook.
4. **Evaluation.** Run `evaluate.py` on videos kept out of training, then time it on the phone (the app shows milliseconds per frame).

## Limitations

- CPU only; no GPU or NPU delegate.
- No tracking between frames: each frame is judged alone, which is hard for a motion-blurred ball.
- Detection stops when the app is in the background.
- Android only.
- Known test-runner issue, present since Phase 2: on some runs Jest passes every test but does not exit, because of the theme screen test. The cause is not known. Cloud builds have completed normally; locally, `npx jest --forceExit` works around it.
