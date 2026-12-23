# Cricket Ball Tracer

Offline-first Android app for importing cricket bowling videos. It covers import, preview, project management and frame extraction (Phase 2). It does **not** detect or track the ball, or estimate speed.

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
src/features/    projects, video-import, video-preview, analysis-setup, frames, settings
src/services/    database, storage, video (probe + future interfaces), AppServices
src/components/  shared UI
src/theme/       design tokens and theme
src/types/       project and trajectory types
src/utils/       formatting, ids
modules/         frame-extractor: the Kotlin decoder (local Expo module)
tests/           unit tests and screen-flow tests
```

## Frame Explorer

Open a project, then **Explore frames**. Mark a start and end in the video (optional), choose every frame, a frame rate or a time interval, choose a frame size, and start. One extraction runs at a time and can be paused, resumed or cancelled. Moving the app to the background pauses it.

Frames are JPEGs in the project's folder. They are deleted with the project, or with **Delete extracted frames**.

## Native changes

`modules/frame-extractor` is picked up by Expo autolinking; `app.json` needed no change. Anyone with an older installed build must install a new one, because this adds native code.

## Builds and native tests

`.github/workflows/android-apk.yml` builds an arm64 release APK, and separately runs the decoder tests on an x86_64 emulator, for pushes to `main` and `phase-*` branches. Locally, with an Android SDK and a device:

```bash
npx expo prebuild --platform android
cd android && ./gradlew :frame-extractor:testDebugUnitTest :frame-extractor:connectedDebugAndroidTest
```
