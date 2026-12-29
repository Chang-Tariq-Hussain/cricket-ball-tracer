import { File, Directory } from 'expo-file-system';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Chips } from '@/components/Chips';
import { Card, InfoRow, Screen } from '@/components/Layout';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { clampPosition } from '@/features/frames/frameNavigationService';
import { analyseDelivery } from '@/features/tracking/delivery';
import { personAt } from '@/features/tracking/bowler';
import { drawDelivery, labelTrail, personBoxes, STATE_LABELS } from '@/features/tracking/drawing';
import { median } from '@/features/tracking/space';
import { matches } from '@/features/validation/metrics';
import { DEFAULT_META, validationStorage, type VideoMeta } from '@/features/validation/validationStorage';
import { BALLS, classFor, trackingView, VIEWS } from '@/features/validation/videoInfo';
import { SeekBar } from '@/features/video-preview/SeekBar';
import { useServices } from '@/services/AppServices';
import { spacing } from '@/theme/tokens';
import {
  BALL_CLASSES,
  BALL_CLASS_LABELS,
  type BoundingBox,
  type FrameAnnotation,
  type FrameResult,
  type Grid,
  type LabelClass,
  type ModelInfo,
  type Size,
} from '@/types/detection';
import type { FrameRecord } from '@/types/frames';
import type { Project } from '@/types/project';
import { formatBytes, formatTimestamp } from '@/utils/format';

import { accept, addBox, emptyAnnotation, isLabelled, markNoBall, reject, removeBox, replaceBox, undo } from './annotations';
import { detectionStorage } from './detectionStorage';
import { planSearch } from './focusedSearch';
import { labelQueue, nextToLabel } from './labelQueue';
import { exportDataset } from './exportDataset';
import { FrameCanvas, type Overlay } from './FrameCanvas';
import { moveBox, resizeBox } from './geometry';

const RELEASE_SOURCES = { user: 'marked by you', ball: 'from the ball', arm: 'from the arm only' };
const ARMS = [
  { value: 'auto', label: 'Auto' },
  { value: 'left', label: 'Left arm' },
  { value: 'right', label: 'Right arm' },
] as const;
const PATHS = [
  { value: 'corrected', label: 'With my corrections' },
  { value: 'ai', label: 'AI only' },
] as const;
const USES = [
  { value: 'train', label: 'Training or testing' },
  { value: 'test', label: 'Testing only' },
] as const;
const GRIDS: { value: Grid; label: string }[] = [
  { value: 1, label: 'Off' },
  { value: 2, label: '2 × 2 tiles' },
  { value: 3, label: '3 × 3 tiles' },
];
// Tape balls are labelled by the colour of the tape, so white and red come first.
const CLASS_OPTIONS = (['white-ball', 'red-ball', 'tennis-ball'] as const).map((value) => ({
  value,
  label: BALL_CLASS_LABELS[value],
}));
const NUDGES = [
  { label: 'Left', dx: -1, dy: 0 },
  { label: 'Up', dx: 0, dy: -1 },
  { label: 'Down', dx: 0, dy: 1 },
  { label: 'Right', dx: 1, dy: 0 },
];
const SIZES = [
  { label: 'Narrower', dw: -2, dh: 0 },
  { label: 'Wider', dw: 2, dh: 0 },
  { label: 'Shorter', dw: 0, dh: -2 },
  { label: 'Taller', dw: 0, dh: 2 },
];
const percent = (value: number) => `${Math.round(value * 100)}%`;
const message = (cause: unknown) => (cause instanceof Error && cause.message ? cause.message : 'Something went wrong.');

interface Loaded {
  project: Project;
  frames: FrameRecord[];
  video: Size;
}

export function DetectionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { projects, frames: storage, extraction, detector, detection, settings } = useServices();
  const job = useSyncExternalStore(detection.subscribe, detection.getSnapshot);

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [model, setModel] = useState<ModelInfo | null>(null);
  const [results, setResults] = useState(new Map<number, FrameResult>());
  const [annotations, setAnnotations] = useState(new Map<number, FrameAnnotation>());
  const [position, setPosition] = useState(0);
  const [path, setPath] = useState<'corrected' | 'ai'>('corrected');
  const [meta, setMeta] = useState<VideoMeta>(DEFAULT_META);
  /** Choosing the bowler: null when not choosing, else the tapped point waiting to be confirmed. */
  const [pointing, setPointing] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const [picking, setPicking] = useState<{ at: { x: number; y: number } | null } | null>(null);
  const [grid, setGrid] = useState<Grid>(1);
  const [ballClass, setBallClass] = useState<LabelClass>('white-ball');
  const [drawing, setDrawing] = useState(false);
  /** A box being placed; it is saved only when confirmed. */
  const [draft, setDraft] = useState<{ box: BoundingBox; replaces: number | null } | null>(null);
  const [debug, setDebug] = useState(false);
  const [working, setWorking] = useState<'import' | 'frame' | 'export' | 'focus' | null>(null);

  const mine = job.projectId === id ? job : null;
  const running = mine?.status === 'running' || mine?.status === 'pausing';

  useEffect(() => {
    let current = true;
    (async () => {
      const project = await projects.find(id);
      if (!project) throw new Error('This project no longer exists.');
      const [state, video, info, savedMeta, savedGrid, labels] = await Promise.all([
        storage.load(id),
        extraction.readVideo(project.sourceVideoUri),
        detector.model(),
        validationStorage.meta(id),
        settings.getGrid(),
        detectionStorage.annotations(id),
      ]);
      if (!current) return;
      setModel(info);
      setMeta(savedMeta);
      setGrid(savedGrid);
      setAnnotations(labels);
      // Carry on with the colour last used in this video.
      const used = [...labels.values()].flatMap((a) => a.boxes).pop()?.ballClass;
      setBallClass(used ?? classFor(savedMeta.ball) ?? (project.ballType === 'hard' ? 'red-ball' : 'white-ball'));
      setLoaded({ project, frames: (state?.frames ?? []).filter((f) => f.localUri), video });
    })().catch((cause: unknown) => current && setError(message(cause)));
    return () => {
      current = false;
    };
  }, [id, projects, storage, extraction, detector, settings]);

  const reload = useCallback(() => detectionStorage.results(id).then(setResults, () => undefined), [id]);
  // Re-read saved results after each batch and whenever the job changes state.
  const progressKey = mine ? `${mine.status}:${Math.floor((mine.done + mine.failed) / 5)}` : 'none';
  useEffect(() => {
    reload();
  }, [reload, progressKey]);

  useEffect(() => {
    if (!running) return;
    activateKeepAwakeAsync('detection').catch(() => undefined);
    return () => {
      deactivateKeepAwake('detection').catch(() => undefined);
    };
  }, [running]);

  const trackingInput = useMemo(() => {
    const first = loaded?.frames[0];
    return loaded && first
      ? {
          frames: loaded.frames,
          results,
          annotations: path === 'ai' ? undefined : annotations,
          aspect: first.width / first.height,
          view: trackingView(meta.view, loaded.project.cameraAngle),
          // "AI only" leaves out everything the user told the app.
          ...(path === 'ai'
            ? {}
            : {
                picks: meta.bowlerPicks.flatMap((p) => {
                  const at = loaded.frames.findIndex((f) => f.frameIndex === p.frameIndex);
                  return at < 0 ? [] : [{ frame: at, x: p.x, y: p.y }];
                }),
                arm: meta.bowlerArm,
                releaseFrame: meta.releaseFrame,
                releasePoint: meta.releasePoint,
              }),
        }
      : null;
  }, [loaded, results, annotations, path, meta]);
  // Worked out once a batch run stops, not after every few frames of it.
  const delivery = useMemo(() => (trackingInput && !running ? analyseDelivery(trackingInput) : null), [trackingInput, running]);

  if (error) return <ErrorState title="Detection unavailable" message={error} />;
  if (!loaded) return <LoadingState label="Opening frames…" />;
  const { frames, video, project } = loaded;

  if (frames.length === 0) {
    return (
      <Screen>
        <AppText>Extract frames from this video first. For labelling, choose the “Original” size so the ball stays sharp.</AppText>
        <Button label="Go to Frame Explorer" onPress={() => router.replace({ pathname: '/frames/[id]', params: { id } })} />
      </Screen>
    );
  }

  const index = clampPosition(position, frames.length);
  const frame = frames[index]!;
  const result = results.get(frame.frameIndex);
  const annotation = annotations.get(frame.frameIndex) ?? emptyAnnotation(frame.frameIndex, frame.timestampMs);
  const labelledCount = [...annotations.values()].filter(isLabelled).length;
  const go = (next: number) => setPosition(clampPosition(next, frames.length));
  const ball = delivery?.balls[index];
  const nextWithBall = delivery?.balls.findIndex((b, i) => i > index && (b.state === 'confirmed' || b.state === 'uncertain')) ?? -1;
  /** Frames worth a look: unsure, lost in the middle of the path, or disagreeing with a label. */
  const needsLook = (i: number) => {
    const tracked = delivery?.balls[i];
    if (!delivery || !tracked) return false;
    const label = annotations.get(frames[i]!.frameIndex);
    const aspect = frames[i]!.width / frames[i]!.height;
    if (path === 'ai' && label?.noBall) return tracked.state !== 'lost' && tracked.state !== 'predicted';
    if (path === 'ai' && label?.boxes.length) {
      return !(tracked.box && tracked.state !== 'predicted' && matches(tracked.box, label.boxes.map((b) => b.box), aspect));
    }
    if (tracked.state === 'uncertain' || tracked.state === 'predicted') return true;
    const seen = (b: { state: string }) => b.state === 'confirmed' || b.state === 'uncertain';
    return tracked.state === 'lost' && delivery.balls.slice(0, i).some(seen) && delivery.balls.slice(i + 1).some(seen);
  };
  const nextToCheck = frames.findIndex((_, i) => i > index && needsLook(i));
  const sparse = median(frames.slice(1, 40).map((f, i) => f.timestampMs - frames[i]!.timestampMs)) > 45;
  // Normal view offers only the tracked ball; debugging offers every candidate.
  const listed = debug
    ? [...(result?.detections ?? [])].sort((a, b) => b.confidence - a.confidence).slice(0, 10)
    : (result?.detections ?? []).filter((d) => d.id === ball?.detectionId);

  const save = (next: FrameAnnotation) => {
    setAnnotations((all) => new Map(all).set(next.frameIndex, next));
    detectionStorage.saveAnnotation(id, next).catch((cause: unknown) => Alert.alert('Label not saved', message(cause)));
  };

  const attempt = async (kind: NonNullable<typeof working>, title: string, action: () => Promise<void>) => {
    setWorking(kind);
    try {
      await action();
    } catch (cause) {
      Alert.alert(title, message(cause));
    } finally {
      setWorking(null);
    }
  };

  const input = { projectId: id, frames, video, grid, view: project.cameraAngle };

  const importModel = () =>
    attempt('import', 'Model not imported', async () => {
      const picked = await File.pickFileAsync();
      if (picked.canceled) return;
      setModel(await detector.importModel(picked.result, picked.result.name));
    });

  const removeModel = () =>
    attempt('import', 'Model not removed', async () => {
      await detector.removeModel();
      setModel(null);
    });

  const detectFrame = () =>
    attempt('frame', 'Detection failed', async () => {
      await detection.detectOne(input, frame);
      await reload();
    });

  const aspect = frame.width / frame.height;
  const plan = delivery && !running ? planSearch(delivery, frames.map((f) => f.timestampMs), aspect) : [];
  const searchCloser = () =>
    attempt('focus', 'Closer search failed', async () => {
      const done = await detection.focus(input, plan);
      await reload();
      setFocused(`${done.added} new candidate(s) from ${done.crops} frame(s) in ${(done.ms / 1000).toFixed(1)} s`);
    });

  const exportLabels = () =>
    attempt('export', 'Export failed', async () => {
      const destination = await Directory.pickDirectoryAsync().catch(() => null);
      if (!destination) return;
      const all = await projects.list();
      const summary = await exportDataset(all.map((p) => p.id), storage, destination, Date.now());
      const missing = summary.missing ? ` ${summary.missing} skipped because their frames are no longer extracted.` : '';
      const kept = summary.testVideos ? ` ${summary.testVideos} testing-only video(s) left out.` : '';
      Alert.alert('Export finished', `${summary.images} labelled frame(s) saved.${missing}${kept}`);
    });

  const editing = draft !== null;
  const move = (dx: number, dy: number) =>
    draft && setDraft({ ...draft, box: moveBox(draft.box, dx / frame.width, dy / frame.height) });
  const resize = (dw: number, dh: number) =>
    draft &&
    setDraft({
      ...draft,
      box: resizeBox(draft.box, dw / frame.width, dh / frame.height, { width: 2 / frame.width, height: 2 / frame.height }),
    });
  const confirm = () => {
    if (!draft) return;
    save(
      draft.replaces === null
        ? addBox(annotation, draft.box, ballClass)
        : replaceBox(annotation, draft.replaces, draft.box, ballClass),
    );
    setDraft(null);
  };

  const drawn = delivery
    ? drawDelivery(delivery, index, frame.timestampMs, result, debug, frame.width / frame.height)
    : { overlays: [], marks: [] };
  const myTrail = labelTrail(
    frames.map((f) => annotations.get(f.frameIndex)?.boxes[0]?.box ?? null),
    index,
  );
  const saveMeta = (next: VideoMeta) => {
    setMeta(next);
    validationStorage.saveMeta(id, next).catch((cause: unknown) => Alert.alert('Not saved', message(cause)));
  };
  const tapped = picking?.at ? personAt(result?.people ?? [], picking.at.x, picking.at.y) : null;
  const choosing: Overlay[] =
    picking && delivery
      ? personBoxes(delivery, index).map((o) => (o.box === tapped?.box ? { ...o, kind: 'draft' as never, label: 'Bowler?' } : o))
      : [];
  const confirmBowler = () => {
    if (!picking?.at) return;
    const pick = { frameIndex: frame.frameIndex, ...picking.at };
    saveMeta({ ...meta, bowlerPicks: [...meta.bowlerPicks.filter((p) => p.frameIndex !== frame.frameIndex), pick] });
    setPath('corrected');
    setPicking(null);
  };
  const bowlerText = !delivery
    ? ''
    : delivery.bowler
      ? `${delivery.bowler.arm === 'left' ? 'Left' : 'Right'} arm, ${delivery.bowler.manual ? 'chosen by you' : 'found automatically'}`
      : delivery.identification === 'uncertain'
        ? 'Uncertain: choose the bowler'
        : 'Not identified: choose the bowler';
  const releaseAt = frames.findIndex((f) => f.frameIndex === meta.releaseFrame);
  const queue = labelQueue(frames.length, releaseAt < 0 ? null : releaseAt);
  const labelled = (i: number) => {
    const a = annotations.get(frames[i]!.frameIndex);
    return !!a && isLabelled(a);
  };
  const labelNext = nextToLabel(queue, index, labelled);
  const queueDone = queue.filter(labelled).length;
  const marked = meta.releaseFrame === frame.frameIndex;
  const overlays: Overlay[] = picking ? choosing : [
    ...drawn.overlays.filter((o) => !annotation.boxes.some((b) => b.detectionId === o.key)),
    ...annotation.boxes
      .map((b, i) => ({ key: `label-${i}`, box: b.box, kind: 'label' as const, label: BALL_CLASS_LABELS[b.ballClass] }))
      .filter((_, i) => i !== draft?.replaces),
  ];

  const status = !result
    ? 'Not run on this frame'
    : result.status === 'failed'
      ? `Failed: ${result.error}`
      : ball && delivery?.gateMs != null && frame.timestampMs < delivery.gateMs && !ball.box
        ? 'Before release: the ball is not tracked yet'
        : ball
          ? STATE_LABELS[ball.state]
        : 'Tracking is worked out when detection stops';
  return (
    <Screen>
      <Card>
        <AppText variant="heading">Model</AppText>
        {model ? (
          <>
            <InfoRow label="File" value={model.name} />
            <InfoRow label="Detects" value={model.classes.map((c) => BALL_CLASS_LABELS[c]).join(', ')} />
            <InfoRow label="Input size" value={`${model.inputSize} × ${model.inputSize}`} />
            <InfoRow label="File size" value={formatBytes(model.sizeBytes)} />
          </>
        ) : (
          <AppText tone="muted">
            No cricket ball model yet. You can label frames by hand now, export them, train a model, then import it here.
          </AppText>
        )}
        <Button
          label={model ? 'Replace model file' : 'Import model file'}
          variant="secondary"
          busy={working === 'import'}
          disabled={detection.busy || working !== null}
          onPress={importModel}
        />
        {model ? <Button label="Remove model" variant="secondary" disabled={detection.busy || working !== null} onPress={removeModel} /> : null}
      </Card>

      {model ? (
        <Card>
          <AppText variant="heading">All frames</AppText>
          <Chips
            label="Small-ball tiling (slower)"
            options={GRIDS}
            value={grid}
            onChange={(next) => {
              if (running) return;
              setGrid(next);
              settings.setGrid(next).catch(() => undefined);
            }}
          />
          {mine && mine.status !== 'idle' ? (
            <>
              <InfoRow label="Detection" value={mine.status} />
              <InfoRow label="Frames done" value={`${mine.done} of ${mine.total}`} />
              {mine.failed ? <InfoRow label="Failed" value={String(mine.failed)} /> : null}
              {mine.msPerFrame ? <InfoRow label="Time per frame on this phone" value={`${Math.round(mine.msPerFrame)} ms`} /> : null}
              {mine.error ? <AppText tone="danger">{mine.error}</AppText> : null}
            </>
          ) : null}
          {running ? (
            <Button label="Pause detection" variant="secondary" onPress={() => detection.pause()} />
          ) : (
            <Button
              label={mine?.status === 'paused' ? 'Resume detection' : mine?.status === 'failed' ? 'Retry failed frames' : 'Detect all frames'}
              disabled={detection.busy || working !== null}
              onPress={() => detection.run(input)}
            />
          )}
          {results.size && !running ? (
            <>
              <Button
                label="Search closer after release"
                variant="secondary"
                busy={working === 'focus'}
                disabled={detection.busy || working !== null || plan.length === 0}
                onPress={searchCloser}
              />
              <AppText tone="muted">
                {plan.length
                  ? `Experimental. Looks again, enlarged, at ${plan.length} frame(s) where the ball is missing or unsure.`
                  : 'Needs a release or some tracked ball to know where to look.'}
              </AppText>
              {focused ? <AppText>{focused}</AppText> : null}
            </>
          ) : null}
          {results.size || running ? (
            <Button
              label="Cancel and clear results"
              variant="danger"
              disabled={working !== null}
              onPress={() => detection.cancel(id).then(reload)}
            />
          ) : null}
        </Card>
      ) : null}

      <Card>
        <FrameCanvas
          uri={frame.localUri!}
          size={frame}
          overlays={overlays}
          marks={
            picking
              ? []
              : [
                  ...drawn.marks,
                  ...myTrail,
                  ...(marked && meta.releasePoint
                    ? [{ type: 'ring' as const, key: 'my-release', ...meta.releasePoint, radius: 0.03, color: '#30D158' }]
                    : []),
                ]
          }
          onTap={
            picking
              ? (at) => setPicking({ at })
              : pointing
                ? (at) => {
                    saveMeta({ ...meta, releasePoint: at });
                    setPointing(false);
                  }
                : undefined
          }
          draft={draft?.box}
          onMove={(box) => setDraft((d) => d && { ...d, box })}
          onDraw={
            drawing
              ? (box) => {
                  setDraft({ box, replaces: null });
                  setDrawing(false);
                }
              : undefined
          }
        />
        {delivery && results.size ? (
          <Chips label="Path shown (blue: app, green: your labels)" options={PATHS} value={path} onChange={setPath} />
        ) : null}
        <Chips label="Ball colour (tape ball: white or red)" options={CLASS_OPTIONS} value={ballClass} onChange={setBallClass} />
        {draft ? (
          <>
            <AppText tone="green">Drag anywhere on the picture to move the yellow box. Confirm when it fits the ball.</AppText>
            <View style={styles.row}>
              {NUDGES.map((n) => (
                <View key={n.label} style={styles.flex}>
                  <Button label={n.label} variant="secondary" onPress={() => move(n.dx, n.dy)} />
                </View>
              ))}
            </View>
            {[SIZES.slice(0, 2), SIZES.slice(2)].map((pair) => (
              <View key={pair[0]!.label} style={styles.row}>
                {pair.map((change) => (
                  <View key={change.label} style={styles.flex}>
                    <Button label={change.label} variant="secondary" onPress={() => resize(change.dw, change.dh)} />
                  </View>
                ))}
              </View>
            ))}
            <Button label="Confirm box" onPress={confirm} />
            <Button label="Discard box" variant="secondary" onPress={() => setDraft(null)} />
          </>
        ) : (
          <>
            <Button label={drawing ? 'Stop drawing' : 'Draw a ball box'} onPress={() => setDrawing(!drawing)} />
            {drawing ? <AppText tone="green">Drag across the ball. You can move and resize the box before confirming.</AppText> : null}
          </>
        )}
        <View style={styles.row}>
          <View style={styles.flex}>
            <Button label="Previous frame" variant="secondary" disabled={editing || index === 0} onPress={() => go(index - 1)} />
          </View>
          <View style={styles.flex}>
            <Button label="Next frame" variant="secondary" disabled={editing || index === frames.length - 1} onPress={() => go(index + 1)} />
          </View>
        </View>
        {frames.length > 1 && !editing ? (
          <SeekBar
            label="Frame timeline"
            position={index}
            duration={frames.length - 1}
            onSeek={go}
            describe={(value) => `Frame ${clampPosition(value, frames.length) + 1} of ${frames.length}`}
          />
        ) : null}
        <InfoRow label="Frame" value={`${index + 1} of ${frames.length}`} />
        <InfoRow label="Timestamp" value={formatTimestamp(frame.timestampMs)} />
        {model ? (
          <>
            <AppText>{status}</AppText>
            {delivery && results.size ? (
              <>
                <InfoRow label="Bowler" value={bowlerText} />
                <InfoRow
                  label="Release"
                  value={
                    delivery.release
                      ? `about ${formatTimestamp(delivery.release.timeMs)}, ${RELEASE_SOURCES[delivery.release.source]}`
                      : 'Not established'
                  }
                />
              </>
            ) : null}
            {delivery && results.size ? (
              picking ? (
                <>
                  <AppText tone="green">
                    {tapped ? 'Confirm if the highlighted person is the bowler. The choice applies from this frame on.' : 'Tap the bowler in the picture.'}
                  </AppText>
                  {tapped ? <Button label="Confirm bowler" onPress={confirmBowler} /> : null}
                  <Button label="Cancel choosing" variant="secondary" onPress={() => setPicking(null)} />
                </>
              ) : (
                <>
                  <Button
                    label="Choose the bowler"
                    variant="secondary"
                    disabled={editing || !result?.people?.length}
                    onPress={() => {
                      setDrawing(false);
                      setPicking({ at: null });
                    }}
                  />
                  {meta.bowlerPicks.length ? (
                    <>
                      <Chips label="Bowling arm" options={ARMS} value={meta.bowlerArm} onChange={(bowlerArm) => saveMeta({ ...meta, bowlerArm })} />
                      <Button
                        label="Clear my bowler choice"
                        variant="secondary"
                        onPress={() => saveMeta({ ...meta, bowlerPicks: [], bowlerArm: 'auto' })}
                      />
                    </>
                  ) : null}
                  {delivery.gateMs === null ? (
                    <AppText tone="muted">
                      The release is not certain, so the ball is searched for in every frame. Choose the bowler, or mark the release
                      frame below, to start the trail at release.
                    </AppText>
                  ) : null}
                </>
              )
            ) : null}
            {sparse ? <AppText tone="danger">These frames are far apart. For tracking, extract “Every frame” again.</AppText> : null}
            {result?.sceneError ? <AppText tone="danger">Body pose failed on this frame: {result.sceneError}</AppText> : null}
            <Button
              label="Detect this frame"
              variant="secondary"
              busy={working === 'frame'}
              disabled={detection.busy || working !== null}
              onPress={detectFrame}
            />
            {nextWithBall >= 0 && !editing ? <Button label="Next frame with a ball" variant="secondary" onPress={() => go(nextWithBall)} /> : null}
            {nextToCheck >= 0 && !editing ? <Button label="Next frame to check" variant="secondary" onPress={() => go(nextToCheck)} /> : null}
            <Button label={debug ? 'Hide debug view' : 'Show all candidates'} variant="secondary" onPress={() => setDebug(!debug)} />
            {annotation.rejected.length && !debug ? (
              <Button label="Undo rejections on this frame" variant="secondary" onPress={() => save({ ...annotation, rejected: [] })} />
            ) : null}
          </>
        ) : null}
        {(editing ? [] : listed).map((d, n) => {
          const decision = annotation.boxes.some((b) => b.detectionId === d.id)
            ? 'Accepted'
            : annotation.rejected.includes(d.id)
              ? 'Rejected'
              : null;
          return (
            <View key={d.id} style={styles.detection}>
              <AppText>
                {`${n + 1}. ${BALL_CLASS_LABELS[d.ballClass]} ${percent(d.confidence)} at x ${Math.round(d.centerX)}, y ${Math.round(d.centerY)}`}
                {decision ? ` · ${decision}` : ''}
              </AppText>
              <View style={styles.row}>
                {decision ? (
                  <View style={styles.flex}>
                    <Button label={`Undo ${n + 1}`} variant="secondary" onPress={() => save(undo(annotation, d.id))} />
                  </View>
                ) : (
                  <>
                    <View style={styles.flex}>
                      <Button label={`Accept ${n + 1}`} variant="secondary" onPress={() => save(accept(annotation, d, ballClass))} />
                    </View>
                    <View style={styles.flex}>
                      <Button label={`Reject ${n + 1}`} variant="secondary" onPress={() => save(reject(annotation, d.id))} />
                    </View>
                  </>
                )}
              </View>
            </View>
          );
        })}
      </Card>

      <Card>
        <AppText variant="heading">Validation</AppText>
        <AppText tone="muted">How well the app does against your labels, the test checklist and speed on this phone.</AppText>
        <Button
          label="Open validation report"
          variant="secondary"
          disabled={running}
          onPress={() => router.push({ pathname: '/validate/[id]', params: { id } })}
        />
        <Button
          label={meta.releaseFrame === frame.frameIndex ? 'Unmark release frame' : 'Ball leaves the hand in this frame'}
          variant="secondary"
          onPress={() => {
            setPointing(false);
            saveMeta({ ...meta, releaseFrame: marked ? null : frame.frameIndex, releasePoint: null });
          }}
        />
        {marked ? (
          <>
            <Button
              label={pointing ? 'Cancel release point' : 'Tap the release point'}
              variant="secondary"
              onPress={() => {
                setDrawing(false);
                setPointing(!pointing);
              }}
            />
            <AppText tone="muted">
              {pointing
                ? 'Tap the picture where the ball leaves the hand.'
                : 'Optional. A rough tap is enough; it guides the search and is not treated as the ball.'}
            </AppText>
          </>
        ) : null}
        <Chips label="Camera is at" options={VIEWS} value={meta.view} onChange={(view) => saveMeta({ ...meta, view })} />
        <Chips
          label="Ball in this video"
          options={BALLS}
          value={meta.ball}
          onChange={(ball) => {
            saveMeta({ ...meta, ball });
            setBallClass(classFor(ball) ?? ballClass);
          }}
        />
        <Chips
          label="Use this video for"
          options={USES}
          value={meta.testOnly ? 'test' : 'train'}
          onChange={(use) => saveMeta({ ...meta, testOnly: use === 'test' })}
        />
        {meta.testOnly ? <AppText tone="muted">Left out of exported training data, so it stays a fair test.</AppText> : null}
      </Card>

      <Card>
        <AppText variant="heading">Your labels</AppText>
        <AppText tone="muted">
          {annotation.noBall
            ? 'You marked this frame as having no ball.'
            : annotation.boxes.length
              ? `${annotation.boxes.length} ball(s) labelled on this frame.`
              : 'This frame is not labelled.'}
        </AppText>
        {editing ? null : (
          <>
            <Button label="No ball in this frame" variant="secondary" onPress={() => save(markNoBall(annotation))} />
            {annotation.boxes.map((b, i) => (
              <View key={i} style={styles.row}>
                <View style={styles.flex}>
                  <Button
                    label={`Adjust box ${i + 1}`}
                    variant="secondary"
                    onPress={() => {
                      setDrawing(false);
                      setBallClass(b.ballClass);
                      setDraft({ box: b.box, replaces: i });
                    }}
                  />
                </View>
                <View style={styles.flex}>
                  <Button label={`Remove box ${i + 1}`} variant="secondary" onPress={() => save(removeBox(annotation, i))} />
                </View>
              </View>
            ))}
            {isLabelled(annotation) || annotation.rejected.length ? (
              <Button label="Clear this frame’s labels" variant="secondary" onPress={() => save(emptyAnnotation(frame.frameIndex, frame.timestampMs))} />
            ) : null}
          </>
        )}
        <InfoRow label="Suggested frames labelled" value={`${queueDone} of ${queue.length}`} />
        {labelNext >= 0 && !editing ? <Button label="Next frame to label" variant="secondary" onPress={() => go(labelNext)} /> : null}
        <AppText tone="muted">
          Suggested: every frame just around the release you marked, and every tenth frame elsewhere.
        </AppText>
        <InfoRow label="Labelled frames in this video" value={String(labelledCount)} />
        <Button
          label="Export training data"
          variant="secondary"
          busy={working === 'export'}
          disabled={working !== null}
          onPress={exportLabels}
        />
        <AppText tone="muted">Exports labelled frames from all your videos ({project.projectName} included) to a folder you choose.</AppText>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
  detection: { gap: spacing.xs },
});
