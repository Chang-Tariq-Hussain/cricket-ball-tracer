# Phase 2 implementation report: video processing and frame extraction

## Summary

Frames can be extracted from a project's video, stepped through with their original timestamps, and managed on the device. The Kotlin decoder passes its tests on an Android 14 emulator. **Nothing in Phase 2 has been tried on a physical phone**, where hardware decoders, speed and memory behave differently.

## Architecture

| Responsibility | Where |
|---|---|
| VideoMetadataService | `src/features/frames/videoMetadataService.ts` |
| FrameSamplingService | `frameSamplingService.ts` |
| FrameStorageService | `frameStorageService.ts` (contract), `expoFrameStorage.ts` |
| FrameExtractionService | `frameExtractionService.ts` |
| FrameNavigationService | `frameNavigationService.ts` |
| ProcessingJobManager | `processingJobManager.ts` |
| Native decoder | `modules/frame-extractor` (Kotlin) |

The app pulls frames from the decoder in batches of 10. Pausing means not asking for the next batch. Each batch is written to disk before the next is requested.

## Extraction method

`MediaExtractor` reads every sample's presentation time without decoding, then sorts them into display order. `MediaCodec` decodes forward from the keyframe before the first wanted frame. Wanted frames are converted from YUV to RGB in Kotlin (with rotation and optional downscaling) and saved as JPEG, quality 92. One decoded frame is held at a time, and all decoding runs on one thread.

## Timestamp accuracy

Timestamps are the file's own presentation times, shown relative to the first frame. No frame rate is assumed. Emulator tests match constant and variable-rate clips to within 0.1 ms.

A slow-motion file is reported as it is stored. If the camera app stretched the timeline, timestamps are **playback time, not real capture time**. Speed estimation will need the true capture rate from the user or the file.

## Sampling

Every frame; 5, 10, 15 or 30 FPS; a fixed interval (50 ms to 1 s); each with an optional start and end. Sampling takes the first real frame at or after each instant and never creates or retimes a frame.

## Storage and recovery

- `documents/projects/<id>/frames/`: `job.json`, one `chunk-NNNNNN.json` per batch, and the JPEGs. No frame rows in SQLite; the project table only records the status.
- Saved inside the project rather than the cache, so Android cannot remove them. Deleted with the project or by **Delete extracted frames**. The source video is never touched.
- After a pause, crash or restart, **Resume** decodes only what is missing.
- A new extraction needs the estimated space plus 200 MB before old frames are replaced, and stops if free space falls below 200 MB.
- Limit: 3000 frames per extraction.

## Supported formats

Containers and codecs the phone's own extractor and decoder handle. Tested: H.264 in MP4 at 640×360, 720p, 1080p and 4K, with 30 and 60 fps, variable rate and 90° rotation.

Not tested: HEVC, VP9, MOV, MKV, WebM, real slow-motion recordings. 10-bit HDR is likely to be rejected or to show dull colours; record with HDR off.

## Files

- Added: `modules/frame-extractor/`, `src/features/frames/`, `src/app/frames/[id].tsx`, `src/types/frames.ts`, `src/services/video/nativeFrameExtractor.ts`, `src/components/Chips.tsx`, `tests/frames.test.ts`, two test fakes
- Changed: app services, project repository and service, project details, video panel, seek bar, layout, types, formatting, `app.json` (version 1.1.0), CI workflow, README, screen-flow tests
- Dependency added: `expo-keep-awake` (keeps the screen on while extracting)

The `FrameExtractor`, `BallDetector` and related interfaces from Phase 1 in `VideoProcessingService.ts` are still unimplemented. The Phase 2 services replace the old `FrameExtractor` shape; reconcile it in Phase 3.

## Test results

- 41 JavaScript tests pass, TypeScript strict check passes. Native modules and the file system are faked.
- 9 instrumented tests pass on an Android 14 x86_64 emulator, plus JVM tests of the colour and rotation code.

| # | Requirement | How it was tested |
|---|---|---|
| 1, 2 | Extraction, timestamps | Emulator |
| 3 | Navigation | JavaScript |
| 4, 5 | Interval and range sampling | JavaScript |
| 6, 7 | Pause, resume, cancel | JavaScript; emulator for partial files |
| 8 | Invalid video | Emulator and JavaScript |
| 9, 13 | Recovery and restart | JavaScript |
| 10 | Cleanup | JavaScript |
| 11 | Large video | 3000-frame simulated job; tiny 4K clip on emulator. **No long real video** |
| 12 | Variable frame rate | Emulator and JavaScript |
| 14 | Memory and responsiveness | Batch size only. **Not measured** |

## Performance limitations

Colour conversion runs on the CPU in Kotlin, so large frame sizes will be slow; no phone timings exist yet. Starting a job reads the whole file once to collect timestamps.

## Known issues

- Not checked on a phone: layout, zoom and drag, seek accuracy of the preview, hardware decoders, speed.
- "Show this moment in video" depends on the player's seek accuracy and may be a few frames off. The extracted frame is the reference.
- Extraction pauses when the app goes to the background.
- One extraction per project is kept.

## Phone checklist

1. Extract every frame from a 1080p, 30 fps clip. Note the frames per second shown.
2. Repeat with a 60 fps, a slow-motion and a 4K clip.
3. Check that portrait frames are upright and colours match the video.
4. Pause, close the app, reopen and resume.
5. Zoom to 8× and drag to find the ball. Note whether it is clear enough to see.

## Recommended Phase 3

First collect frames from real tennis and hard-ball videos, since item 5 decides the input size the detector needs. Then run a small YOLO-style model with LiteRT in Kotlin on the saved frames, store results as `FrameDetections` beside the chunks, and measure accuracy on labelled clips before tracking.
