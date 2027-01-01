/** Plain-text validation report and the local export of everything behind it. */
import { File, type Directory } from 'expo-file-system';

import { labelText } from '@/features/detection/exportDataset';
import type { FrameAnnotation } from '@/types/detection';
import type { FrameRecord } from '@/types/frames';

import { METHOD_LABELS, rates, type Row, type SavedRun } from './metrics';
import type { PerformanceRecord } from './performance';
import { APP_VERSION } from './runs';
import { SCENARIOS, type ScenarioResults } from './scenarios';
import type { VideoMeta } from './validationStorage';

export const percent = (value: number | null) => (value === null ? 'n/a' : `${Math.round(value * 100)}%`);
export const ms = (value: number | null) => (value === null ? 'not measured' : `${Math.round(value)} ms`);

export const METRIC_HELP = [
  ['Precision', 'Of the positions the app reported, the share that were really the ball.'],
  ['Recall', 'Of the frames where you marked a ball, the share where the app found it (the detection rate).'],
  ['Box overlap (IoU)', 'How closely a correct box fits yours. 100% is an exact fit.'],
  ['F1', 'One number balancing precision and recall. 100% is perfect.'],
  ['False positives', 'Positions reported that are not the ball.'],
  ['False negatives', 'Frames with a ball where it was not found.'],
  ['Continuity', 'Of neighbouring frames that both show the ball, the share found in both.'],
  ['Interruptions', 'Times the ball was found and then lost while still visible.'],
  ['Wrong pick', 'The detector did see the ball, but something else was chosen.'],
  ['Never proposed', 'The detector put no box on the ball, so tracking could not choose it. Needs better training.'],
  ['Release error', 'Difference between the estimated release time and the frame you marked. Plus is late.'],
  ['A match', 'The reported centre is within about one ball width of your box’s centre.'],
] as const;

export function releaseText(row: Row): string | null {
  if (row.method !== 'tracking' || !(row.releaseErrorsMs.length + row.releaseNotEstimated)) return null;
  const errors = row.releaseErrorsMs.map((e) => `${e > 0 ? '+' : ''}${Math.round(e)} ms`).join(', ');
  const none = row.releaseNotEstimated ? `not estimated in ${row.releaseNotEstimated} video(s)` : '';
  return [errors, none].filter(Boolean).join('; ');
}

export function rowLines(row: Row): [string, string][] {
  const c = row.counts;
  const r = rates(c);
  const release = releaseText(row);
  return [
    ['Precision', percent(r.precision)],
    ['Recall', percent(r.recall)],
    ['F1', percent(r.f1)],
    ['Correct finds', `${c.tp} of ${c.ballFrames}`],
    ['False positives', `${c.fp} (${c.fpNoBall} with no ball, ${c.fpNearLeg} near knees or feet, ${c.fpFixed} on a fixed spot)`],
    ['False positives per frame', r.falsePerFrame === null ? 'n/a' : r.falsePerFrame.toFixed(2)],
    ['Box overlap (IoU) of correct finds', percent(r.iou)],
    ['Detection time per frame', ms(r.msPerFrame)],
    ['Small balls found', `${c.smallTp} of ${c.smallFrames}`],
    ['False negatives', String(c.fn)],
    ['Continuity', percent(r.continuity)],
    ['Interruptions', String(c.interruptions)],
    ['Switches to another object', String(c.switches)],
    ['Found again after a loss', String(c.recoveries)],
    ['Longest unbroken stretch', `${c.longestStretch} frame(s)`],
    ['Wrong pick', String(c.wrongPick)],
    ['Seen but not reported', String(c.dropped)],
    ['Never proposed', `${c.notProposed} of ${c.ballFrames}`],
    ...(release ? ([['Release error', release]] as [string, string][]) : []),
  ];
}

export interface ReportData {
  video: string;
  date: number;
  threshold: number;
  totalFrames: number;
  labelledFrames: number;
  rows: Row[];
  scenarios: ScenarioResults;
  performance: PerformanceRecord[];
  trackingMs: number | null;
  /** Scores by camera view and ball type, across all videos. */
  groups?: { title: string; row: Row }[];
}

export function reportText(data: ReportData): string {
  const lines = [
    '# Cricket Ball Tracer validation',
    '',
    `Video: ${data.video}`,
    `Date: ${new Date(data.date).toISOString()}`,
    `App version: ${APP_VERSION}`,
    `Labelled frames: ${data.labelledFrames} of ${data.totalFrames}`,
    `Detector-alone minimum confidence: ${percent(data.threshold)}`,
    '',
    'Scores come only from hand-labelled frames. They describe these frames, not cricket videos in general,',
    'and are too high if the model was trained on the same video.',
    '',
    '## Results',
  ];
  if (!data.rows.some((r) => r.counts.frames)) lines.push('', 'No scores: no labelled frame has been processed.');
  for (const row of data.rows) {
    if (!row.counts.frames) continue;
    lines.push('', `### ${METHOD_LABELS[row.method]} (${row.key}), ${row.counts.frames} frames`);
    lines.push(...rowLines(row).map(([name, value]) => `- ${name}: ${value}`));
  }
  if (data.groups?.length) {
    lines.push('', '## By camera view and ball (all videos)', '');
    for (const { title, row } of data.groups) {
      const r = rates(row.counts);
      lines.push(
        `- ${title}, ${METHOD_LABELS[row.method]} (${row.key}): found ${row.counts.tp} of ${row.counts.ballFrames}, ` +
          `false ${row.counts.fp}, recall ${percent(r.recall)}, F1 ${percent(r.f1)}`,
      );
    }
  }
  lines.push('', '## Scenarios', '');
  for (const { id, label } of SCENARIOS) {
    const result = data.scenarios[id];
    lines.push(
      result
        ? `- ${label}: ${result.verdict} (${result.evidence.video}, ${result.evidence.labelledFrames} labelled frames, ` +
            `${result.evidence.found} of ${result.evidence.ballFrames} found, ${result.evidence.falsePositives} false, ${result.evidence.run})`
        : `- ${label}: not tested`,
    );
  }
  lines.push('', '## Device performance', '', `Tracking time: ${ms(data.trackingMs)}`);
  if (!data.performance.length) lines.push('No full detection run recorded.');
  for (const p of data.performance) {
    lines.push(
      `- ${p.kind === 'focused' ? 'Zoomed search on ' : ''}${p.device}${p.emulator ? ' (EMULATOR, not a phone)' : ''}: ${p.frames} frames in ${Math.round(p.totalMs / 1000)} s; ` +
        `per frame ${ms(p.perFrameMs)} (ball ${ms(p.detectMs)}, pose ${ms(p.poseMs)}, pose and motion ${ms(p.sceneMs)}); ` +
        `peak memory ${p.peakMemoryMb === null ? 'not measured' : `${Math.round(p.peakMemoryMb)} MB`}; ` +
        `failures ${p.failures}; longest stall ${p.longestStallMs} ms`,
    );
  }
  lines.push('', '## What the metrics mean', '', ...METRIC_HELP.map(([name, help]) => `- ${name}: ${help}`), '');
  return lines.join('\n');
}

/** Report, raw data, and the labelled images with their labels, one image in memory at a time. */
export async function exportValidation(
  destination: Directory,
  data: ReportData,
  detail: { id: string; runs: SavedRun[]; annotations: FrameAnnotation[]; meta: VideoMeta; frames: FrameRecord[] },
  stamp: number,
): Promise<number> {
  const root = destination.createDirectory(`cricket-validation-${stamp}`);
  root.createFile('report.md', 'text/markdown').write(reportText(data));
  root
    .createFile('data.json', 'application/json')
    .write(JSON.stringify({ report: data, runs: detail.runs, labels: detail.annotations, meta: detail.meta }));
  const images = root.createDirectory('images');
  const labels = root.createDirectory('labels');
  const byIndex = new Map(detail.frames.map((f) => [f.frameIndex, f]));
  let count = 0;
  for (const annotation of detail.annotations) {
    const uri = byIndex.get(annotation.frameIndex)?.localUri;
    if (!uri || !(annotation.noBall || annotation.boxes.length)) continue;
    images.createFile(`${detail.id}__f${annotation.frameIndex}.jpg`, 'image/jpeg').write(await new File(uri).bytes());
    labels.createFile(`${detail.id}__f${annotation.frameIndex}.txt`, 'text/plain').write(labelText(annotation));
    count++;
  }
  return count;
}
