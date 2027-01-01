import { File, type Directory } from 'expo-file-system';

import type { FrameStorageService } from '@/features/frames/frameStorageService';
import { validationStorage, type VideoMeta } from '@/features/validation/validationStorage';
import { BALL_CLASSES, type FrameAnnotation } from '@/types/detection';

import { isLabelled } from './annotations';
import { detectionStorage } from './detectionStorage';

/** One line per ball: class, centre x, centre y, width, height (0..1). Empty means no ball. */
export function labelText(annotation: FrameAnnotation): string {
  return annotation.boxes
    .map(({ box, ballClass }) =>
      [
        BALL_CLASSES.indexOf(ballClass),
        ...[box.x + box.width / 2, box.y + box.height / 2, box.width, box.height].map((v) => v.toFixed(6)),
      ].join(' '),
    )
    .join('\n');
}

export const MANIFEST_HEADER =
  'image,video,view,ball,frame,time_ms,visible,release_frame,release_x,release_y,class,cx,cy,w,h,tags,wrong_boxes';

/** One row per labelled ball, or one row saying there is none. */
export function manifestRows(name: string, video: string, meta: VideoMeta, annotation: FrameAnnotation): string[] {
  const start = [
    `${name}.jpg`,
    video,
    meta.view,
    meta.ball,
    annotation.frameIndex,
    Math.round(annotation.timestampMs),
    annotation.boxes.length ? 1 : 0,
    meta.releaseFrame ?? '',
    meta.releasePoint?.x.toFixed(6) ?? '',
    meta.releasePoint?.y.toFixed(6) ?? '',
  ].join(',');
  // How hard the frame is, and how many of the model's boxes on it were rejected.
  const end = `${(annotation.tags ?? []).join(';')},${annotation.rejected.length}`;
  if (!annotation.boxes.length) return [`${start},,,,,,${end}`];
  return labelText(annotation)
    .split('\n')
    .map((line) => `${start},${line.split(' ').join(',')},${end}`);
}

export interface ExportSummary {
  images: number;
  /** Labelled frames whose image is no longer extracted. */
  missing: number;
  /** Videos left out because they are kept for testing. */
  testVideos: number;
}

/**
 * Writes every labelled frame of the given projects in the layout ml/dataset.py
 * reads. Names start with the project id, so splits keep each video together.
 */
export async function exportDataset(
  projectIds: string[],
  frames: FrameStorageService,
  destination: Directory,
  stamp: number,
): Promise<ExportSummary> {
  const root = destination.createDirectory(`cricket-labels-${stamp}`);
  const images = root.createDirectory('images');
  const labels = root.createDirectory('labels');
  const summary: ExportSummary = { images: 0, missing: 0, testVideos: 0 };
  const manifest = [MANIFEST_HEADER];
  for (const id of projectIds) {
    const annotations = [...(await detectionStorage.annotations(id)).values()].filter(isLabelled);
    if (annotations.length === 0) continue;
    const meta = await validationStorage.meta(id);
    if (meta.testOnly) {
      summary.testVideos++;
      continue;
    }
    const state = await frames.load(id);
    const byIndex = new Map(state?.frames.map((f) => [f.frameIndex, f]));
    for (const annotation of annotations) {
      const uri = byIndex.get(annotation.frameIndex)?.localUri;
      if (!uri) {
        summary.missing++;
        continue;
      }
      const name = `${id}__f${annotation.frameIndex}`;
      images.createFile(`${name}.jpg`, 'image/jpeg').write(await new File(uri).bytes());
      labels.createFile(`${name}.txt`, 'text/plain').write(labelText(annotation));
      manifest.push(...manifestRows(name, id, meta, annotation));
      summary.images++;
    }
  }
  root.createFile('manifest.csv', 'text/csv').write(`${manifest.join('\n')}\n`);
  return summary;
}
