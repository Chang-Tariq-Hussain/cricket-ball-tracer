# Phase 1 implementation report (22 December 2026)

## Summary

The Phase 1 code is written and passes type checking, automated tests and an Android JavaScript bundle export. **The release APK builds in GitHub Actions (arm64), but it has not been run on a device.** The original build environment had no Android SDK. Phase 1 is not complete until the device checks below pass.

## Files

There was no existing code. The project started from Expo's SDK 58 default template; its sample screens, components, assets and docs were removed.

- `src/app/`: root layout and six routes
- `src/features/`: screens, project service and repository, import logic, video panel, settings
- `src/services/`: database and migrations, file storage, video probe, future processing interfaces, service provider
- `src/components/`, `src/theme/`, `src/types/`, `src/utils/`
- `tests/`: three suites and two fakes
- Rewritten: `package.json`, `app.json`, `README.md`, app icons. Modified: `tsconfig.json`. Added: `eas.json`, `.github/workflows/android-apk.yml`

## Architecture decisions

- **Video storage.** `expo-image-picker` copies the chosen video into the app cache. Saving a project *moves* that copy into `documents/projects/<id>/`, so the app keeps one copy and does not depend on a content URI that may stop working. The gallery original is untouched.
- **Relative paths** are stored in SQLite and resolved when read.
- **Failure safety.** A failed save moves the draft back. Delete removes the database row first. Startup removes orphaned project folders and temporary files.
- **Decode check at import.** The video must load in the player before it is accepted; frame rate and thumbnail are read at the same time.
- **Database** uses versioned, append-only migrations.
- **Android auto-backup is off**, so videos are not copied to cloud backup. Consequence: uninstalling the app or changing phones loses projects.
- **No fake features.** `VideoProcessingService.ts` and `trajectory.ts` are types only.
- **Theme** defaults to Dark and is saved in SQLite.

## Dependencies added

expo-image-picker, expo-video, expo-file-system, expo-sqlite, expo-image-manipulator (saves the thumbnail), expo-linear-gradient, expo-asset and expo-font (icons), expo-dev-client, @expo/vector-icons, @shopify/react-native-skia (installed for later phases, not yet used; it adds to app size). Development: jest, jest-expo, @testing-library/react-native, test-renderer, type packages.

## Features implemented

Home dashboard with empty state; gallery import with format and decode validation; preview with play/pause, seek bar and metadata; ball type and camera angle selection; saved projects with details, playback and delete; settings for theme, speed unit, storage and version.

Import progress is shown as stages with a spinner, not a percentage: the picker does not report copy progress.

## Test results

21 automated tests in 3 suites pass. TypeScript strict check passes. `expo export` for Android and `expo prebuild` succeed. `expo-doctor` passes 18 of 20 checks; the other 2 need Expo servers that were unreachable.

Screen tests use the real screens and SQL (on Node's SQLite), with the picker, video player, image manipulator, file system and expo-sqlite **faked**.

| # | Requirement | Automated | On device |
|---|---|---|---|
| 1 | App starts | Passes with fakes | Not run |
| 2 | Navigation | Passes | Not run |
| 3 | Gallery opens | Picker call checked | Not run |
| 4 | Valid video selected | Passes with fakes | Not run |
| 5 | Unsupported files handled | Passes | Not run |
| 6 | Preview and playback | Screen renders; playback not tested | Not run |
| 7 | Metadata shown | Passes with sample values | Not run |
| 8 | Ball type selection | Passes | Not run |
| 9 | Projects saved | Passes | Not run |
| 10 | Survive restart | Passes (database reopened from disk) | Not run |
| 11 | Reopen and delete | Passes | Not run |
| 12 | Theme switching | Selection and saving pass; appearance not checked | Not run |
| 13 | No TypeScript errors | Passes | n/a |
| 14 | Android build | Release APK builds in GitHub Actions; development build not tried | Not run |

## Device checklist

1. Build and install (see README). Note any Gradle error in full.
2. Import a portrait 1080p clip, a landscape 4K clip, a slow-motion clip and a file over 1 GB. Check dimensions, duration, frame rate, size and thumbnail for each.
3. Play, pause and drag the seek bar. Replay from the end.
4. Save a project, force-close the app, reopen, and play it.
5. Delete it and check that "Used by projects" in Settings goes down.
6. Switch Dark, Light and System. Check a small screen and large system font size.
7. In a release build, repeat steps 2 to 4 in airplane mode.

## Known limitations

- Not yet run on an Android device; layout and native behaviour are unchecked.
- A very large video needs free space for the picker's copy and takes time to import.
- An unsaved import is lost if the app is closed or Android stops it.
- No project renaming.
- `expo-file-system` behaviour (move, folder size) is faked in tests.
- The release manifest keeps the `INTERNET` permission from the Expo template; the app's own code makes no network requests.

## Recommended next step

Run the device checklist and fix what it finds. Then start Phase 2, frame extraction: a Kotlin module using `MediaExtractor`/`MediaCodec` behind `FrameExtractor`, working with timestamps (phone video often has a variable frame rate) and tested on slow-motion footage.
