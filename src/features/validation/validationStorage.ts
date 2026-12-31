/** Saved runs, release marks and phone timings per video, and the scenario checklist. All local. */
import { Directory, File, Paths } from 'expo-file-system';

import { readJson, writeJson } from '@/services/storage/json';

import { runKey, type SavedRun } from './metrics';
import type { PerformanceRecord } from './performance';
import type { Calibration } from '@/features/scene/pitch';

import type { ScenarioResults } from './scenarios';
import type { BallKind, View } from './videoInfo';

export interface VideoMeta {
  /** The frame in which the ball leaves the hand, marked by the user. */
  releaseFrame: number | null;
  /** Kept out of training data, so it stays a fair test. */
  testOnly: boolean;
  /** Taps naming the bowler: source frame number and position, 0..1. Empty means automatic. */
  bowlerPicks: { frameIndex: number; x: number; y: number }[];
  bowlerArm: 'auto' | 'left' | 'right';
  /** Where the user says the ball left the hand, 0..1. A hint, not the ball's exact centre. */
  releasePoint: { x: number; y: number } | null;
  view: View;
  ball: BallKind;
  pitch: Calibration | null;
  /** How many times slower than life the video plays; 0 when not said. */
  playback: number;
  /** The frame where the user says the ball bounced, to check the estimate against. */
  bounceFrame: number | null;
  /** The release the closer search was planned from; its finds are ignored once that changes. */
  searched: { releaseFrame: number | null; releasePoint: { x: number; y: number } | null } | null;
  /** The user's own check of the bowler and release; reset when either changes. */
  bowlerVerdict: Verdict3;
  releaseVerdict: Verdict3;
}

export type Verdict3 = 'yes' | 'no' | null;

export const DEFAULT_META: VideoMeta = { releaseFrame: null, testOnly: false, bowlerPicks: [], bowlerArm: 'auto', releasePoint: null, view: 'unknown', ball: 'unknown', pitch: null, playback: 0, bounceFrame: null, searched: null, bowlerVerdict: null, releaseVerdict: null };

const MAX_RECORDS = 10;

function folder(projectId: string): Directory {
  if (!/^[a-z0-9-]+$/.test(projectId)) throw new Error(`Invalid project id: ${projectId}`);
  return new Directory(Paths.document, 'projects', projectId, 'validation');
}

async function save(directory: Directory, name: string, value: unknown): Promise<void> {
  directory.create({ intermediates: true, idempotent: true });
  await writeJson(directory, name, value);
}

const fileName = (key: string) => `run-${key.replace(/[^A-Za-z0-9.]+/g, '_')}.json`;

export const validationStorage = {
  async runs(projectId: string): Promise<SavedRun[]> {
    const directory = folder(projectId);
    if (!directory.exists) return [];
    const found: SavedRun[] = [];
    for (const entry of directory.list()) {
      if (!(entry instanceof File) || !/^run-.*\.json$/.test(entry.name)) continue;
      const run = await readJson<SavedRun>(entry);
      if (run) found.push(run);
    }
    return found.sort((a, b) => a.createdAt - b.createdAt);
  },

  /** Replaces only an earlier run of the same model, app version and tiling. */
  saveRun: (projectId: string, run: SavedRun) => save(folder(projectId), fileName(runKey(run)), run),

  async removeRun(projectId: string, key: string): Promise<void> {
    const file = new File(folder(projectId), fileName(key));
    if (file.exists) file.delete();
  },

  async meta(projectId: string): Promise<VideoMeta> {
    const saved = await readJson<VideoMeta>(new File(folder(projectId), 'meta.json'));
    return { ...DEFAULT_META, ...saved };
  },
  saveMeta: (projectId: string, meta: VideoMeta) => save(folder(projectId), 'meta.json', meta),

  async performance(projectId: string): Promise<PerformanceRecord[]> {
    return (await readJson<PerformanceRecord[]>(new File(folder(projectId), 'performance.json'))) ?? [];
  },
  async addPerformance(projectId: string, record: PerformanceRecord): Promise<void> {
    const all = [...(await this.performance(projectId)), record].slice(-MAX_RECORDS);
    await save(folder(projectId), 'performance.json', all);
  },

  async scenarios(): Promise<ScenarioResults> {
    return (await readJson<ScenarioResults>(new File(Paths.document, 'validation', 'scenarios.json'))) ?? {};
  },
  saveScenarios: (results: ScenarioResults) => save(new Directory(Paths.document, 'validation'), 'scenarios.json', results),
};
