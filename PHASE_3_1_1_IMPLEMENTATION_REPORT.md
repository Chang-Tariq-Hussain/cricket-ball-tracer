# Phase 3.1.1 implementation report: bowler identification

## Summary

The app now names a bowler only when one person both comes in and takes an arm over the shoulder; otherwise it says
"Uncertain" and you can tap the bowler. The ball trail starts at release when the release can be trusted.
**Not yet run on your footage.** I only have screenshots of it, not the video.

## Root cause (from your screenshots and the code)

The box sat on the batter. The old rule looked for the fastest straight arm with the hand above the shoulder, using
a single pair of frames, with speed measured in torso lengths. A small, distant person has a short torso and blurry
pose points, so a few pixels of jitter counted as a very fast arm. Nothing required a run-up, the arm staying up, or
the hands being apart, and the app always named its best guess.
This is the most likely cause; I could not replay your video to confirm it.

## Existing architecture inspected (ball path, unchanged)

Candidates: YOLOX-Nano boxes of 5% confidence or more. Selection: `tracker.ts` drops fixed spots, joins candidates
into paths and scores them. Trail: the last 20 tracked positions. Bowler influence: a score bonus for paths starting
near the bowling hand, and the release estimate. The model, tracker, colours, zoom and ball labelling are unchanged.

## Changes

- `bowler.ts`: rewritten. Separate steps for following people and naming the bowler.
  - Arm: hand goes from below the shoulder to at least half a torso above it, stays there, arm nearly straight, hand
    positions smoothed, both wrists clear, hands not together (bat grip). Left and right are tried.
  - Run-up: moved or changed size by at least 0.35 body heights in the 1.5 s before.
  - A second candidate within 75% of the first, or an arm without a run-up, gives "Uncertain".
- Identity: each person is matched frame to frame by where they were heading, size, and camera shift; gaps up to 0.6 s.
  Clothing is not looked at, so colour cannot favour anyone, but also cannot tell two people apart.
- Manual choice: **Choose the bowler**, tap, **Confirm bowler**. Applies from that frame on (the first choice also
  before it). Choose again further on if the identity drifts; **Clear** to start over. Bowling arm can be forced.
  Saved per video, separate from ball labels.
- Release: your marked release frame first; else the first tracked ball near the hand; else the top of the arm swing.
- Trail start: candidates before release are ignored if you marked the release, chose a bowler with a visible arm
  swing, or an automatic bowler's hand was seen releasing the ball. Otherwise the whole video is searched as before.
  Balls you label yourself are always kept. After release the search covers the whole picture.
- Also: `delivery.ts`, `drawing.ts`, `FrameCanvas.tsx` (tap), `DetectionScreen.tsx`, `validationStorage.ts`. The app
  version is 1.6.0. `npm test` now uses 8 workers because the runner froze with fewer on the build computer.

## Before and after (synthetic poses only, not footage)

| Case | Old | New |
|---|---|---|
| Bowler with batter, keeper, umpire, jittery figure (side, front, behind; both arms) | wrong person, 5 of 5 | bowler, 5 of 5 |
| No bowler present; batter only; jittery figure only | named someone, 3 of 3 | nobody, 3 of 3 |

These poses were written to reproduce the suspected fault, so they show the rule does what was intended, not how
accurate it is. Also tested: entering and leaving, short disappearance, people crossing, tap override, release gating.
Tests: 84 of 84 passed. No labelled footage exists.

## Ball detection and trail

Existing tracking tests pass. With no trusted bowler, the states match a run with no people at all. The trail does
change where release is trusted: earlier positions are no longer shown. That is intended. A wrong marked frame or a
wrong manual choice can hide real ball positions.

## Performance

No change to the Android models. Pose still runs on every frame: skipping frames risks missing the arm swing and
was not tried. The extra rules are small calculations; phone speed is not measured.

## Limitations

- A video that starts at the moment of release has no run-up, so you will be asked to choose.
- A batter or fielder who moves a lot and swings one arm over could still be chosen; tap the right person.
- If pose loses the bowler (partly out of the picture, hidden, bent low), there may be no swing to time the release.
- People who cross closely can swap numbers.
- Thresholds were chosen by judgement.
- "Show all candidates" still lists boxes before release; it is a debug view of the raw detector.
- Manual choices are left out of validation scores, which measure the automatic result.

## Testing on your phone

1. Install version 1.6.0 and open the same video. Stored detection results are reused; no need to run again.
2. Tap **Hide debug view** if the purple and percent boxes are showing.
3. Check the Bowler line. If uncertain or wrong: **Choose the bowler**, tap the blue player, **Confirm bowler**.
4. If the trail starts early, go to the frame where the ball leaves the hand and tap
   **Ball leaves the hand in this frame**.
