/** The part of expo-file-system that frame storage uses, on a real temporary folder. */
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function fakeFileSystem() {
  const root = fs.mkdtempSync(join(tmpdir(), 'cbt-frames-'));
  const toPath = (parts: (string | { path: string })[]) => join(...parts.map((p) => (typeof p === 'string' ? p.replace(/^file:\/\//, '') : p.path)));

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
    write(data: string | Uint8Array) {
      fs.writeFileSync(this.path, data);
    }
    get size() {
      return fs.statSync(this.path).size;
    }
    async bytes() {
      return new Uint8Array(fs.readFileSync(this.path));
    }
    async copy(to: File) {
      fs.copyFileSync(this.path, to.path, fs.constants.COPYFILE_EXCL);
    }
    /** Set by a test to say what the user chooses in the file picker. */
    static picked: File | null = null;
    static async pickFileAsync() {
      return File.picked ? { canceled: false, result: File.picked } : { canceled: true, result: null };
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
    static picked: Directory | null = null;
    static async pickDirectoryAsync() {
      if (!Directory.picked) throw new Error('cancelled');
      return Directory.picked;
    }
    createDirectory(name: string) {
      const child = new Directory(this.path, name);
      fs.mkdirSync(child.path);
      return child;
    }
    createFile(name: string) {
      const child = new File(this.path, name);
      child.create();
      return child;
    }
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
