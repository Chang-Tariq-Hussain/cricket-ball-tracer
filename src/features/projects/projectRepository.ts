import type { SqlDatabase } from '@/services/database/database';
import type { Project } from '@/types/project';

const COLUMNS = [
  'id',
  'projectName',
  'sourceVideoUri',
  'thumbnailUri',
  'ballType',
  'cameraAngle',
  'videoDuration',
  'videoWidth',
  'videoHeight',
  'frameRate',
  'fileSize',
  'createdAt',
  'updatedAt',
  'status',
] as const satisfies readonly (keyof Project)[];

export class ProjectRepository {
  constructor(private readonly db: SqlDatabase) {}

  async insert(project: Project): Promise<void> {
    await this.db.runAsync(
      `INSERT INTO projects (${COLUMNS.join(', ')}) VALUES (${COLUMNS.map(() => '?').join(', ')})`,
      COLUMNS.map((column) => project[column]),
    );
  }

  list(): Promise<Project[]> {
    return this.db.getAllAsync<Project>('SELECT * FROM projects ORDER BY createdAt DESC, id DESC', []);
  }

  find(id: string): Promise<Project | null> {
    return this.db.getFirstAsync<Project>('SELECT * FROM projects WHERE id = ?', [id]);
  }

  async setStatus(id: string, status: Project['status'], updatedAt: number): Promise<void> {
    await this.db.runAsync('UPDATE projects SET status = ?, updatedAt = ? WHERE id = ?', [status, updatedAt, id]);
  }

  async remove(id: string): Promise<void> {
    await this.db.runAsync('DELETE FROM projects WHERE id = ?', [id]);
  }
}
