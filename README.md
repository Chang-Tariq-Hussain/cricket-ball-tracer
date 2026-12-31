# Cricket Ball Tracer

Offline-first Android app for importing cricket bowling videos. It covers import, preview, project management, frame extraction, on-device ball detection and ball labelling (Phase 3). **No cricket ball model is included**: until you train and import one, the app cannot find balls by itself. It follows the ball across frames but does not estimate speed.

## Requirements

- Node.js 22.13 or newer
- For a local build: Android Studio with its bundled JDK and Android SDK, plus an Android phone with USB debugging (or an emulator)

Expo SDK 58, React Native 0.88. Expo Go is not supported; use a development build.

## Run on a phone

```bash
npm install
npm run android   # generates android/, builds, installs and starts Metro
```

After the first install, `npm start` is enough unless native dependencies or `app.json` change.

A debug build loads its JavaScript from your computer. To get an app that runs on the phone by itself, and to check offline use:

```bash
npx expo run:android --variant release
```

This release build is signed with the debug key. It is for testing only, not for distribution.

### Cloud build instead

With a free Expo account: `npx eas-cli build -p android --profile preview`. This uploads the **source code** to Expo's servers (never user videos). The free tier has limits.

## Checks

```bash
npm run typecheck
npm test
```

## Layout

```
src/app/         routes (one line each)
src/features/    projects, video-import, video-preview, analysis-setup, frames, detection, settings
src/services/    database, storage, video, detector (native contract), AppServices
src/components/  shared UI
src/theme/       design tokens and theme
src/types/       project and trajectory types
src/utils/       formatting, ids
modules/         Kotlin: frame-extractor (decoder), ball-detector (LiteRT)
ml/              training, conversion, dataset and evaluation tools (Python)
tests/           unit tests and screen-flow tests
```

## Frame Explorer

Open a project, then **Explore frames**. Mark a start and end in the video (optional), choose every frame, a frame rate or a time interval, choose a frame size, and start. One extraction runs at a time and can be paused, resumed or cancelled. Moving the app to the background pauses it.

Frames are JPEGs in the project's folder. They are deleted with the project, or with **Delete extracted frames**.

## Ball detection

Open a project, extract frames (choose **Original** size for labelling), then **Detect and label the ball**.

1. **Label.** Zoom in, **Draw a ball box**, drag it into place (or nudge and resize it), then **Confirm box**; or mark **No ball in this frame**. Labels are stored apart from model output.
2. **Export training data** to a folder on the phone.
3. **Train** with [`ml/train_colab.ipynb`](ml/train_colab.ipynb) on Google Colab's free GPU.
4. **Import model file**, then detect one frame or all frames, and accept or reject what it finds.

### Tracking

Extract **Every frame**, then **Detect all frames**. The app estimates who is bowling and where the ball was released, and follows the candidate that moves like a ball. **Show all candidates** shows everything it considered. **Compare on your labels** measures it against frames you marked. The pose model (MoveNet MultiPose, Apache 2.0) is downloaded during the build. See [the Phase 3.1 report](PHASE_3_1_IMPLEMENTATION_REPORT.md) for limits: it has not been tested on real footage.

### Pitch, bounce and speed (experimental)

`src/features/scene/` holds the pitch the user marks (four taps), the bounce finder and the speed estimate. The
marked pitch only helps choose between ball paths; it never discards a ball. Speed is shown only with a marked
pitch and length, a marked release frame, an observed bounce and the video speed. Nothing finds the pitch
automatically. Tested against a simulated camera only; see `PHASE_3_3_IMPLEMENTATION_REPORT.md`.

### Delivery session

`src/features/session/` runs one analysis for the screen, the checks and the exported delivery record: once without
anything the user said (`ai`) and once with it (`corrected`). Stored detections and labels are never rewritten.

### Model format

A `.tflite` file with float32 input `[1, S, S, 3]` (RGB, 0 to 255) and float32 output `[1, N, 5 + C]`, where C is 3 (tennis, red, white) or 1. Exact preprocessing is in [`ml/contract.py`](ml/contract.py). Other class counts are refused.

### Dataset and tools

```bash
pip install -r ml/requirements.txt
python ml/dataset.py validate EXPORT_FOLDER [MORE...]
python ml/dataset.py prepare EXPORT_FOLDER [MORE...] --out datasets/cricket
python ml/convert.py --yolox ../YOLOX --checkpoint best_ckpt.pth --out cricket-ball.tflite
python ml/evaluate.py --model cricket-ball.tflite --data datasets/cricket --split test
python -m pytest ml/tests
```

To train from the public Kaggle ball dataset instead, open [`ml/train_kaggle_colab.ipynb`](ml/train_kaggle_colab.ipynb). It produces a one-class "cricket ball" model. See the notebook about that dataset's image rights.

The annotation format is described at the top of [`ml/dataset.py`](ml/dataset.py).

## Native changes

Both folders in `modules/` are picked up by Expo autolinking. Anyone with an older installed build must install a new one, because this adds native code.

## Builds and native tests

`.github/workflows/android-apk.yml` builds an arm64 release APK, and separately runs the native tests on an x86_64 emulator, for pushes to `main` and `phase-*` branches. Locally, with an Android SDK and a device:

```bash
npx expo prebuild --platform android
cd android && ./gradlew :frame-extractor:testDebugUnitTest :frame-extractor:connectedDebugAndroidTest :ball-detector:testDebugUnitTest :ball-detector:connectedDebugAndroidTest
```
