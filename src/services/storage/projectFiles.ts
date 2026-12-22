/** Every file the app owns permanently lives under <documents>/projects/<id>/. */
export interface ProjectFiles {
  /** Moves (never duplicates) a cached file into the project folder. Returns the relative path. */
  adopt(sourceUri: string, projectId: string, name: string): Promise<string>;
  /** Puts an adopted file back, used when saving a project fails part-way. */
  restore(relativePath: string, originalUri: string): Promise<void>;
  resolve(relativePath: string): string;
  removeProject(projectId: string): Promise<void>;
  listProjectIds(): Promise<string[]>;
  /** Bytes used by all project folders. */
  usedBytes(): Promise<number>;
  freeBytes(): number | null;
  /** Deletes a temporary file; ignores anything outside the cache directory. */
  discardTemporary(uri: string | null): void;
  /** Removes picker and thumbnail leftovers from earlier sessions. */
  clearTemporary(): void;
}
