import { Directory } from 'expo-file-system';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Chips } from '@/components/Chips';
import { Card, InfoRow, Screen } from '@/components/Layout';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { detectionStorage } from '@/features/detection/detectionStorage';
import { useServices } from '@/services/AppServices';
import { spacing } from '@/theme/tokens';
import type { FrameAnnotation } from '@/types/detection';
import type { FrameRecord } from '@/types/frames';

import { breakdown, compareRuns, METHOD_LABELS, rates, runKey, type Row, type SavedRun, type VideoData } from './metrics';
import type { PerformanceRecord } from './performance';
import { exportValidation, METRIC_HELP, ms, percent, rowLines, type ReportData } from './report';
import { snapshot, truthsFrom } from './runs';
import { missingEvidence, SCENARIOS, type Evidence, type ScenarioId, type ScenarioResults, type Verdict } from './scenarios';
import { sessionInput } from '@/features/session/session';
import { validationStorage, type VideoMeta } from './validationStorage';
import { BALLS, trackingView, VIEWS } from './videoInfo';

const THRESHOLDS = [0.1, 0.2, 0.3, 0.5, 0.7].map((value) => ({ value, label: `${Math.round(value * 100)}%` }));
const SCOPES = [
  { value: 'one', label: 'This video' },
  { value: 'all', label: 'All videos' },
] as const;

interface Video extends VideoData {
  id: string;
  name: string;
  /** Null when there are no detection results to show for the video. */
  current: string | null;
  frames: FrameRecord[];
  annotations: FrameAnnotation[];
  meta: VideoMeta;
  trackingMs: number | null;
}

const message = (cause: unknown) => (cause instanceof Error && cause.message ? cause.message : 'Something went wrong.');

export function ValidationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { projects, frames: storage, detector, settings } = useServices();
  const [videos, setVideos] = useState<Video[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [threshold, setThreshold] = useState(0.3);
  const [scope, setScope] = useState<'one' | 'all'>('one');
  const [scenarios, setScenarios] = useState<ScenarioResults>({});
  const [performance, setPerformance] = useState<PerformanceRecord[]>([]);
  const [open, setOpen] = useState<'details' | 'help' | 'scenarios' | 'performance' | null>(null);
  const [exporting, setExporting] = useState(false);

  /** Reads one video at a time; images are never loaded here. */
  const load = useCallback(async (): Promise<Video[]> => {
    const model = await detector.model();
    const found: Video[] = [];
    for (const project of await projects.list()) {
      const [annotations, meta, state] = await Promise.all([
        detectionStorage.annotations(project.id),
        validationStorage.meta(project.id),
        storage.load(project.id),
      ]);
      if (project.id !== id && !annotations.size) continue;
      const frames = (state?.frames ?? []).filter((f) => f.localUri);
      const [results, run] = await Promise.all([detectionStorage.results(project.id), detectionStorage.run(project.id)]);
      let current: string | null = null;
      let unsaved: SavedRun | null = null;
      let trackingMs: number | null = null;
      const first = frames[0];
      // Finished runs are saved as they end; this covers unfinished and older ones.
      if (first && results.size && run && model && model.id === run.modelId) {
        const started = Date.now();
        const made = snapshot(
          {
            frames,
            results,
            aspect: first.width / first.height,
            view: trackingView(meta.view, project.cameraAngle),
            focused: run.focused,
            modelId: model.id,
            modelName: model.name,
            grid: run.grid,
          },
          Date.now(),
        );
        trackingMs = Date.now() - started;
        current = runKey(made.run);
        // The same detections tracked again with the marked pitch and release, to compare.
        if ((meta.pitch || meta.releaseFrame !== null) && made.run.frames.length === frames.length) {
          const view = trackingView(meta.view, project.cameraAngle);
          // The same input the detection screen uses, without the labels it is scored against.
          const told = sessionInput({ frames, results, annotations: new Map(), meta, view }, 'corrected')!;
          const guided = snapshot(
            {
              frames,
              results: told.results,
              aspect: told.aspect,
              view,
              focused: run.focused,
              modelId: model.id,
              modelName: model.name,
              grid: run.grid,
              hints: {
                calibration: told.calibration,
                releaseFrame: told.releaseFrame,
                releasePoint: told.releasePoint,
                picks: told.picks,
                arm: told.arm,
              },
            },
            Date.now(),
          );
          await validationStorage.saveRun(project.id, guided.run);
        } else if (made.run.frames.length === frames.length) {
          // Nothing is marked any more, so an older comparison no longer applies.
          await validationStorage.removeRun(project.id, runKey({ ...made.run, guided: true }));
        }
        // A part-finished run must not replace a finished copy.
        if (made.run.frames.length === frames.length) await validationStorage.saveRun(project.id, made.run);
        else unsaved = made.run;
      }
      const saved = await validationStorage.runs(project.id);
      const runs = unsaved ? [...saved.filter((r) => runKey(r) !== runKey(unsaved)), unsaved] : saved;
      found.push({
        id: project.id,
        name: project.projectName,
        current,
        frames,
        annotations: [...annotations.values()],
        meta,
        trackingMs,
        runs,
        truths: truthsFrom(annotations),
        order: frames.map((f) => f.frameIndex),
        timesMs: new Map(frames.map((f) => [f.frameIndex, f.timestampMs])),
        releaseFrame: meta.releaseFrame,
        aspect: first ? first.width / first.height : 16 / 9,
        view: meta.view,
        ball: meta.ball,
      });
    }
    return found;
  }, [id, projects, storage, detector]);

  useEffect(() => {
    let active = true;
    (async () => {
      const [loaded, saved, records, checklist] = await Promise.all([
        load(),
        settings.getThreshold(),
        validationStorage.performance(id),
        validationStorage.scenarios(),
      ]);
      if (!active) return;
      setThreshold(saved);
      setPerformance(records);
      setScenarios(checklist);
      setVideos(loaded);
    })().catch((cause: unknown) => active && setError(message(cause)));
    return () => {
      active = false;
    };
  }, [id, load, settings]);

  if (error) return <ErrorState title="Validation unavailable" message={error} />;
  if (!videos) return <LoadingState label="Checking against your labels…" />;
  const video = videos.find((v) => v.id === id);
  if (!video) return <ErrorState title="Validation unavailable" message="This project no longer exists." />;

  const keys = video.runs.map(runKey);
  const rows = compareRuns(scope === 'one' ? [video] : videos, keys, threshold);
  const scored = rows.filter((r) => r.counts.frames);
  const allKeys = [...new Set(videos.flatMap((v) => v.runs.map(runKey)))];
  const title = (by: 'view' | 'ball', value: string) =>
    by === 'view'
      ? `View: ${VIEWS.find((v) => v.value === value)?.label ?? value}`
      : `Ball: ${BALLS.find((b) => b.value === value)?.label ?? value}`;
  // One run at a time, so a video missing another run is not dropped from its group.
  const groups = (['view', 'ball'] as const).flatMap((by) =>
    allKeys.flatMap((key) => breakdown(videos, by, [key], threshold).map(({ group, row }) => ({ title: title(by, group), row }))),
  );
  const labelled = video.truths.size;
  const ballFrames = [...video.truths.values()].filter((t) => t.boxes.length).length;

  const evidence = (): Evidence | null => {
    const key = video.current ?? keys[keys.length - 1];
    const row = key ? compareRuns([video], [key], threshold).find((r) => r.method === 'tracking') : undefined;
    if (!row?.counts.frames) return null;
    return {
      projectId: video.id,
      video: video.name,
      labelledFrames: row.counts.frames,
      ballFrames: row.counts.ballFrames,
      noBallFrames: row.counts.frames - row.counts.ballFrames,
      run: row.key,
      found: row.counts.tp,
      falsePositives: row.counts.fp,
      date: Date.now(),
    };
  };

  const judge = (scenario: ScenarioId, verdict: Verdict | null) => {
    const next = { ...scenarios };
    if (verdict === null) delete next[scenario];
    else {
      const proof = evidence();
      const problem = missingEvidence(scenario, proof);
      if (problem || !proof) {
        Alert.alert('Not enough to go on', problem ?? 'Run detection on this video first.');
        return;
      }
      next[scenario] = { verdict, evidence: proof };
    }
    setScenarios(next);
    validationStorage.saveScenarios(next).catch((cause: unknown) => Alert.alert('Not saved', message(cause)));
  };

  const report = (): ReportData => ({
    video: video.name,
    date: Date.now(),
    threshold,
    totalFrames: video.frames.length,
    labelledFrames: labelled,
    rows: compareRuns([video], keys, threshold),
    scenarios,
    performance,
    trackingMs: video.trackingMs,
    groups,
  });

  const exportAll = async () => {
    setExporting(true);
    try {
      const destination = await Directory.pickDirectoryAsync().catch(() => null);
      if (!destination) return;
      const data = report();
      const count = await exportValidation(destination, data, video, Date.now());
      Alert.alert('Export finished', `Report and ${count} labelled frame(s) saved.`);
    } catch (cause) {
      Alert.alert('Export failed', message(cause));
    } finally {
      setExporting(false);
    }
  };

  const forget = async (run: SavedRun) => {
    await validationStorage.removeRun(video.id, runKey(run));
    setVideos(videos.map((v) => (v === video ? { ...v, runs: v.runs.filter((r) => r !== run) } : v)));
  };

  const toggle = (section: NonNullable<typeof open>, title: string) => (
    <Button label={open === section ? `Hide ${title}` : `Show ${title}`} variant="secondary" onPress={() => setOpen(open === section ? null : section)} />
  );

  const summary = (row: Row) => {
    const r = rates(row.counts);
    return `found ${row.counts.tp} of ${row.counts.ballFrames}, false ${row.counts.fp}, precision ${percent(r.precision)}, recall ${percent(r.recall)}, F1 ${percent(r.f1)}`;
  };

  const last = performance[performance.length - 1];

  return (
    <Screen>
      <Card>
        <AppText variant="heading">Scores against your labels</AppText>
        <InfoRow label="Labelled frames" value={`${labelled} of ${video.frames.length}`} />
        <InfoRow label="With a ball / without" value={`${ballFrames} / ${labelled - ballFrames}`} />
        <Chips label="Videos" options={SCOPES} value={scope} onChange={setScope} />
        <Chips
          label="Detector alone: minimum confidence"
          options={THRESHOLDS}
          value={threshold}
          onChange={(next) => {
            setThreshold(next);
            settings.setThreshold(next).catch(() => undefined);
          }}
        />
        {scored.length ? (
          scored.map((row) => (
            <View key={`${row.key}-${row.method}`} style={styles.block}>
              <AppText>
                {METHOD_LABELS[row.method]}: {summary(row)}
              </AppText>
              <AppText tone="muted">
                {row.key} · {row.counts.frames} frame(s), {row.videos} video(s)
              </AppText>
            </View>
          ))
        ) : (
          <AppText tone="muted">No scores yet. Run detection, then label where the ball is, or that there is none.</AppText>
        )}
        {labelled > 0 && labelled < video.frames.length ? (
          <AppText tone="muted">
            Label every frame of the delivery, including ones the app missed, or the scores will look better than they are.
          </AppText>
        ) : null}
        <AppText tone="muted">A fair test needs videos the model was not trained on.</AppText>
        {scored.length ? toggle('details', 'detailed metrics') : null}
        {open === 'details'
          ? scored.map((row) => (
              <View key={`${row.key}-${row.method}`} style={styles.block}>
                <AppText variant="heading">{METHOD_LABELS[row.method]}</AppText>
                <AppText tone="muted">{row.key}</AppText>
                {rowLines(row).map(([name, value]) => (
                  <InfoRow key={name} label={name} value={value} />
                ))}
              </View>
            ))
          : null}
        {open === 'details'
          ? video.runs
              .filter((r) => runKey(r) !== video.current)
              .map((run) => (
                <Button key={runKey(run)} label={`Forget saved results: ${runKey(run)}`} variant="danger" onPress={() => forget(run)} />
              ))
          : null}
        {open === 'details' && groups.length ? (
          <View style={styles.block}>
            <AppText variant="heading">By camera view and ball, all videos</AppText>
            {groups.map(({ title: name, row }) => (
              <AppText key={`${name}-${row.key}-${row.method}`} tone="muted">
                {`${name} · ${METHOD_LABELS[row.method]} · ${row.key}: ${summary(row)}`}
              </AppText>
            ))}
          </View>
        ) : null}
        {toggle('help', 'what these mean')}
        {open === 'help' ? METRIC_HELP.map(([name, help]) => <AppText key={name}>{`${name}: ${help}`}</AppText>) : null}
      </Card>

      <Card>
        <AppText variant="heading">Scenario checklist</AppText>
        <InfoRow
          label="Tested"
          value={`${Object.keys(scenarios).length} of ${SCENARIOS.length} (${Object.values(scenarios).filter((s) => s.verdict === 'passed').length} passed)`}
        />
        {toggle('scenarios', 'checklist')}
        {open === 'scenarios' ? (
          <>
            <AppText tone="muted">A verdict is attached to the video that is open now, with its scores.</AppText>
            {SCENARIOS.map((scenario) => {
              const result = scenarios[scenario.id];
              return (
                <View key={scenario.id} style={styles.block}>
                  <AppText>{scenario.label}</AppText>
                  <AppText tone={result?.verdict === 'failed' ? 'danger' : result ? 'green' : 'muted'}>
                    {result
                      ? `${result.verdict === 'passed' ? 'Passed' : 'Failed'} on ${result.evidence.video}: found ${result.evidence.found} of ${result.evidence.ballFrames}, false ${result.evidence.falsePositives}`
                      : 'Not tested'}
                  </AppText>
                  <View style={styles.row}>
                    <View style={styles.flex}>
                      <Button label="Pass" accessibilityLabel={`Pass: ${scenario.label}`} variant="secondary" onPress={() => judge(scenario.id, 'passed')} />
                    </View>
                    <View style={styles.flex}>
                      <Button label="Fail" accessibilityLabel={`Fail: ${scenario.label}`} variant="secondary" onPress={() => judge(scenario.id, 'failed')} />
                    </View>
                    {result ? (
                      <View style={styles.flex}>
                        <Button label="Clear" accessibilityLabel={`Clear: ${scenario.label}`} variant="secondary" onPress={() => judge(scenario.id, null)} />
                      </View>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </>
        ) : null}
      </Card>

      <Card>
        <AppText variant="heading">Speed on this device</AppText>
        {last ? (
          <>
            {last.emulator ? <AppText tone="danger">Measured on an emulator, not a phone.</AppText> : null}
            <InfoRow label="Total processing time" value={`${(last.totalMs / 1000).toFixed(1)} s for ${last.frames} frame(s)`} />
            <InfoRow label="Failures" value={String(last.failures)} />
          </>
        ) : (
          <AppText tone="muted">Recorded when you tap “Detect all frames”.</AppText>
        )}
        {last ? toggle('performance', 'timings') : null}
        {last && open === 'performance' ? (
          <>
            <InfoRow label="Device" value={last.device} />
            <InfoRow label="Average per frame" value={ms(last.perFrameMs)} />
            <InfoRow label="Ball detection" value={ms(last.detectMs)} />
            <InfoRow label="Pose estimation" value={ms(last.poseMs)} />
            <InfoRow label="Pose and motion together" value={ms(last.sceneMs)} />
            <InfoRow label="Tracking (whole video, now)" value={ms(video.trackingMs)} />
            <InfoRow label="Peak memory seen" value={last.peakMemoryMb === null ? 'not measured' : `${Math.round(last.peakMemoryMb)} MB`} />
            <InfoRow label="Longest app stall" value={`${last.longestStallMs} ms`} />
          </>
        ) : null}
      </Card>

      <Card>
        <Button label="Export validation data" busy={exporting} disabled={exporting} onPress={exportAll} />
        <AppText tone="muted">Saves the report, labels, the app’s answers and the labelled pictures of this video to a folder you choose. Nothing is uploaded.</AppText>
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { gap: spacing.xs },
  row: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
});
