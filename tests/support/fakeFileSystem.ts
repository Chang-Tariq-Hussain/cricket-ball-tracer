/** The part of expo-file-system that frame storage uses, on a real temporary folder. */
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function fakeFileSystem() {
  const root = fs.mkdtempSync(join(tmpdir(), 'cbt-frames-'));
  const toPath = (parts: (string | { path: string })[]) => join(...parts.map((p) => (typeof p === 'string' ? p : p.path)));

  class Entry {
    path: string;
    constructor(...parts: (string | { path: string })[]) {
      this.path = toPath(parts);
    }
    get exists() {
      return fs.existsSync(this.path);
    }
    get name() {
      return this.path.split('/').pop()!;
    }
    get uri() {
      return `file://${this.path}`;
    }
    delete() {
      fs.rmSync(this.path, { recursive: true });
    }
  }
  class File extends Entry {
    create() {
      fs.writeFileSync(this.path, '', { flag: 'wx' });
    }
    write(text: string) {
      fs.writeFileSync(this.path, text);
    }
    async text() {
      return fs.readFileSync(this.path, 'utf8');
    }
    async move(to: File) {
      if (to.exists) throw new Error('destination exists');
      fs.renameSync(this.path, to.path);
    }
  }
  class Directory extends Entry {
    create() {
      fs.mkdirSync(this.path, { recursive: true });
    }
    list() {
      return fs.readdirSync(this.path, { withFileTypes: true }).map((e) =>
        e.isDirectory() ? new Directory(this.path, e.name) : new File(this.path, e.name),
      );
    }
  }
  return { File, Directory, Paths: { document: root, availableDiskSpace: 10 * 1024 ** 3 }, root };
}
