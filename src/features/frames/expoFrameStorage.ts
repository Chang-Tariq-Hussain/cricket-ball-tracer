import { Directory, File, Paths } from 'expo-file-system';

import type { ExtractionJob } from '@/types/frames';

import { mergeChunks, type FrameStorageService, type StoredChunk } from './frameStorageService';

function folder(projectId: string): Directory {
  if (!/^[a-z0-9-]+$/.test(projectId)) throw new Error(`Invalid project id: ${projectId}`);
  // Inside the project folder, so deleting the project deletes its frames.
  return new Directory(Paths.document, 'projects', projectId, 'frames');
}

const chunkFiles = (directory: Directory) =>
  directory
    .list()
    .filter((entry): entry is File => entry instanceof File && /^chunk-\d+\.json$/.test(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name));

/** Write then rename, so an interrupted write never leaves half a file in place. */
async function writeJson(directory: Directory, name: string, value: unknown): Promise<void> {
  const temporary = new File(directory, `${name}.tmp`);
  if (temporary.exists) temporary.delete();
  temporary.create();
  temporary.write(JSON.stringify(value));
  await temporary.move(new File(directory, name));
}

export const expoFrameStorage: FrameStorageService = {
  directoryUri: (projectId) => folder(projectId).uri,

  async load(projectId) {
    const directory = folder(projectId);
    const header = new File(directory, 'job.json');
    if (!directory.exists || !header.exists) return null;
    try {
      const job = JSON.parse(await header.text()) as ExtractionJob;
      const chunks = await Promise.all(chunkFiles(directory).map(async (f) => JSON.parse(await f.text()) as StoredChunk));
      return { job, ...mergeChunks(chunks, (name) => new File(directory, name).uri) };
    } catch {
      return null; // Unreadable data is treated as absent; extracting again replaces it.
    }
  },

  async create(job) {
    const directory = folder(job.projectId);
    if (directory.exists) directory.delete();
    directory.create({ intermediates: true });
    await writeJson(directory, 'job.json', job);
  },

  async append(projectId, chunk) {
    const directory = folder(projectId);
    const number = String(chunkFiles(directory).length).padStart(6, '0');
    await writeJson(directory, `chunk-${number}.json`, chunk);
  },

  async remove(projectId) {
    const directory = folder(projectId);
    if (directory.exists) directory.delete();
  },

  freeBytes: () => Paths.availableDiskSpace ?? null,
};
