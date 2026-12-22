import { Directory, File, Paths } from 'expo-file-system';

import type { ProjectFiles } from './projectFiles';

const root = () => new Directory(Paths.document, 'projects');

// Cache folders that expo-image-picker and expo-image-manipulator write into.
const TEMPORARY_FOLDERS = ['ImagePicker', 'ImageManipulator'];

function assertSafeId(id: string): void {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`Invalid project id: ${id}`);
}

export const expoProjectFiles: ProjectFiles = {
  async adopt(sourceUri, projectId, name) {
    assertSafeId(projectId);
    const folder = new Directory(root(), projectId);
    folder.create({ intermediates: true, idempotent: true });
    await new File(sourceUri).move(new File(folder, name));
    return `projects/${projectId}/${name}`;
  },

  async restore(relativePath, originalUri) {
    await new File(Paths.document, relativePath).move(new File(originalUri));
  },

  resolve(relativePath) {
    return new File(Paths.document, relativePath).uri;
  },

  async removeProject(projectId) {
    assertSafeId(projectId);
    const folder = new Directory(root(), projectId);
    if (folder.exists) folder.delete();
  },

  async listProjectIds() {
    const folder = root();
    if (!folder.exists) return [];
    return folder
      .list()
      .filter((entry) => entry instanceof Directory)
      .map((entry) => entry.name);
  },

  async usedBytes() {
    const folder = root();
    return folder.exists ? (folder.size ?? 0) : 0;
  },

  freeBytes() {
    return Paths.availableDiskSpace ?? null;
  },

  discardTemporary(uri) {
    if (!uri || !uri.startsWith(Paths.cache.uri)) return;
    const file = new File(uri);
    if (file.exists) file.delete();
  },

  clearTemporary() {
    for (const name of TEMPORARY_FOLDERS) {
      const folder = new Directory(Paths.cache, name);
      if (folder.exists) folder.delete();
    }
  },
};
