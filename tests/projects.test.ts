import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ProjectRepository } from '@/features/projects/projectRepository';
import { ProjectService } from '@/features/projects/projectService';
import { SettingsRepository } from '@/features/settings/settingsRepository';
import { migrate, type SqlDatabase } from '@/services/database/database';
import type { VideoDraft } from '@/types/project';

import { fakeFiles } from './support/fakeFiles';
import { nodeDatabase } from './support/nodeDatabase';

const draft: VideoDraft = {
  videoUri: 'file:///cache/ImagePicker/a.mp4',
  thumbnailUri: 'file:///cache/ImageManipulator/a.jpg',
  fileName: 'net session.mov',
  extension: 'mov',
  mimeType: 'video/quicktime',
  videoDuration: 7.5,
  videoWidth: 1080,
  videoHeight: 1920,
  frameRate: 59.94,
  fileSize: 3 * 1024 ** 3,
};

async function setup(db: SqlDatabase = nodeDatabase()) {
  await migrate(db);
  const disk = fakeFiles([draft.videoUri, draft.thumbnailUri!]);
  return { db, ...disk, service: new ProjectService(new ProjectRepository(db), disk.files) };
}

test('saves a project, moving (not copying) the video', async () => {
  const { service, paths } = await setup();
  const project = await service.create({ draft, ballType: 'tennis', cameraAngle: 'side' });

  expect(project).toMatchObject({ projectName: 'net session', fileSize: draft.fileSize, frameRate: 59.94, status: 'awaiting-detection' });
  expect(project.sourceVideoUri).toBe(`file:///docs/projects/${project.id}/source.mov`);
  expect(paths.has(draft.videoUri)).toBe(false);
  expect(paths.size).toBe(2);
  expect(await service.list()).toEqual([project]);
});

test('keeps unknown metadata as null', async () => {
  const { service } = await setup();
  const unknown = { videoDuration: null, videoWidth: null, videoHeight: null, frameRate: null, fileSize: null };
  const project = await service.create({ draft: { ...draft, ...unknown, thumbnailUri: null }, ballType: 'hard', cameraAngle: 'other' });
  expect(await service.find(project.id)).toMatchObject({ ...unknown, thumbnailUri: null });
});

test('projects and settings survive closing and reopening the database', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'cbt-'));
  const path = join(folder, 'app.db');
  const first = nodeDatabase(path);
  const { service } = await setup(first);
  const saved = await service.create({ draft, ballType: 'hard', cameraAngle: 'front' });
  await new SettingsRepository(first).setTheme('light');
  first.close();

  const second = nodeDatabase(path);
  const reopened = await setup(second); // migrate() must be safe to run again
  expect(await reopened.service.find(saved.id)).toEqual(saved);
  expect(await new SettingsRepository(second).getTheme()).toBe('light');
  second.close();
  rmSync(folder, { recursive: true });
});

test('a failed insert puts the draft back so the user can retry', async () => {
  const { db, service, paths } = await setup();
  await db.execAsync("CREATE TRIGGER refuse BEFORE INSERT ON projects BEGIN SELECT RAISE(ABORT, 'disk full'); END;");

  await expect(service.create({ draft, ballType: 'tennis', cameraAngle: 'side' })).rejects.toThrow('disk full');
  expect([...paths].sort()).toEqual([draft.thumbnailUri, draft.videoUri].sort());
});

test('delete removes the row and only that project’s files', async () => {
  const { service, paths, files } = await setup();
  const first = await service.create({ draft, ballType: 'tennis', cameraAngle: 'side' });
  paths.add(draft.videoUri);
  const second = await service.create({ draft: { ...draft, thumbnailUri: null }, ballType: 'hard', cameraAngle: 'side' });

  await service.delete(first.id);

  expect(await service.find(first.id)).toBeNull();
  expect((await service.list()).map((p) => p.id)).toEqual([second.id]);
  expect(await files.listProjectIds()).toEqual([second.id]);
});

test('startup cleanup removes orphaned folders and temporary files only', async () => {
  const { service, paths } = await setup();
  const kept = await service.create({ draft, ballType: 'tennis', cameraAngle: 'side' });
  paths.add('projects/orphan-1/source.mp4').add('file:///cache/ImagePicker/left.mp4');

  await service.cleanUp();

  expect([...paths].every((p) => p.startsWith(`projects/${kept.id}/`))).toBe(true);
  expect(paths.size).toBe(2);
});
