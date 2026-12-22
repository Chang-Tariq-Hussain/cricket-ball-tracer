# Cricket Ball Tracer

Offline-first Android app for importing cricket bowling videos. Phase 1 covers import, preview, project setup and project management. It does **not** detect or track the ball, or estimate speed.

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
src/features/    projects, video-import, video-preview, analysis-setup, settings
src/services/    database, storage, video (probe + future interfaces), AppServices
src/components/  shared UI
src/theme/       design tokens and theme
src/types/       project and trajectory types
src/utils/       formatting, ids
tests/           unit tests and screen-flow tests
```
