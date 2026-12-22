import type { ProjectFiles } from '@/services/storage/projectFiles';

/** In-memory stand-in: a set of file paths. */
export function fakeFiles(initial: string[] = []) {
  const paths = new Set(initial);
  const move = (from: string, to: string) => {
    if (!paths.delete(from)) throw new Error(`missing file ${from}`);
    paths.add(to);
  };
  const ids = () => [...new Set([...paths].filter((p) => p.startsWith('projects/')).map((p) => p.split('/')[1]!))];
  const files: ProjectFiles = {
    adopt: async (source, id, name) => {
      move(source, `projects/${id}/${name}`);
      return `projects/${id}/${name}`;
    },
    restore: async (relative, original) => move(relative, original),
    resolve: (relative) => `file:///docs/${relative}`,
    removeProject: async (id) => {
      for (const p of paths) if (p.startsWith(`projects/${id}/`)) paths.delete(p);
    },
    listProjectIds: async () => ids(),
    usedBytes: async () => ids().length * 1024,
    freeBytes: () => 5 * 1024 ** 3,
    discardTemporary: (uri) => {
      if (uri?.startsWith('file:///cache/')) paths.delete(uri);
    },
    clearTemporary: () => {
      for (const p of paths) if (p.startsWith('file:///cache/')) paths.delete(p);
    },
  };
  return { files, paths };
}
