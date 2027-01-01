import { Directory, File, Paths } from 'expo-file-system';

import { readJson, writeJson } from '@/services/storage/json';
import type { FrameAnnotation, FrameResult, Grid } from '@/types/detection';

export interface DetectionRun {
  modelId: string;
  grid: Grid;
  /** Bumped when stored results gain information, so old runs are redone. */
  version: number;
  /** The zoomed-in second search has added candidates. */
  focused?: boolean;
  /** Each frame also got the automatic closer look. */
  zoom?: boolean;
}

function folder(projectId: string, name: 'detections' | 'annotations'): Directory {
  if (!/^[a-z0-9-]+$/.test(projectId)) throw new Error(`Invalid project id: ${projectId}`);
  return new Directory(Paths.document, 'projects', projectId, name);
}

const files = (directory: Directory, pattern: RegExp) =>
  directory.exists
    ? directory
        .list()
        .filter((entry): entry is File => entry instanceof File && pattern.test(entry.name))
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];

/**
 * Model output goes in detections/, the user's labels in annotations/. Both are
 * keyed by source frame number, so extracting frames again does not lose them.
 */
export const detectionStorage = {
  run: (projectId: string) => readJson<DetectionRun>(new File(folder(projectId, 'detections'), 'run.json')),

  /** Drops earlier results, never annotations. */
  async startRun(projectId: string, run: DetectionRun): Promise<void> {
    await this.removeResults(projectId);
    const directory = folder(projectId, 'detections');
    directory.create({ intermediates: true });
    await writeJson(directory, 'run.json', run);
  },

  async markFocused(projectId: string): Promise<void> {
    const run = await this.run(projectId);
    if (run) await writeJson(folder(projectId, 'detections'), 'run.json', { ...run, focused: true });
  },

  async append(projectId: string, results: FrameResult[]): Promise<void> {
    const directory = folder(projectId, 'detections');
    const number = String(files(directory, /^chunk-\d+\.json$/).length).padStart(6, '0');
    await writeJson(directory, `chunk-${number}.json`, results);
  },

  /** The latest result for each frame wins. */
  async results(projectId: string): Promise<Map<number, FrameResult>> {
    const found = new Map<number, FrameResult>();
    for (const file of files(folder(projectId, 'detections'), /^chunk-\d+\.json$/)) {
      for (const result of (await readJson<FrameResult[]>(file)) ?? []) found.set(result.frameIndex, result);
    }
    return found;
  },

  async removeResults(projectId: string): Promise<void> {
    const directory = folder(projectId, 'detections');
    if (directory.exists) directory.delete();
  },

  async annotations(projectId: string): Promise<Map<number, FrameAnnotation>> {
    const found = new Map<number, FrameAnnotation>();
    for (const file of files(folder(projectId, 'annotations'), /^f\d+\.json$/)) {
      const annotation = await readJson<FrameAnnotation>(file);
      if (annotation) found.set(annotation.frameIndex, annotation);
    }
    return found;
  },

  async saveAnnotation(projectId: string, annotation: FrameAnnotation): Promise<void> {
    const directory = folder(projectId, 'annotations');
    directory.create({ intermediates: true, idempotent: true });
    const name = `f${annotation.frameIndex}.json`;
    if (annotation.boxes.length === 0 && annotation.rejected.length === 0 && !annotation.noBall) {
      const file = new File(directory, name);
      if (file.exists) file.delete();
      return;
    }
    await writeJson(directory, name, annotation);
  },
};
