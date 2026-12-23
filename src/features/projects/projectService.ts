import type { ProjectFiles } from '@/services/storage/projectFiles';
import type { BallType, CameraAngle, Project, VideoDraft } from '@/types/project';
import { createId } from '@/utils/id';
import { defaultProjectName } from '@/utils/format';

import type { ProjectRepository } from './projectRepository';

export interface NewProjectInput {
  draft: VideoDraft;
  ballType: BallType;
  cameraAngle: CameraAngle;
}

export class ProjectService {
  constructor(
    private readonly repository: ProjectRepository,
    private readonly files: ProjectFiles,
    private readonly now: () => number = Date.now,
  ) {}

  async create({ draft, ballType, cameraAngle }: NewProjectInput): Promise<Project> {
    const createdAt = this.now();
    const id = createId(createdAt);
    let videoPath: string | null = null;
    let thumbnailPath: string | null = null;

    try {
      videoPath = await this.files.adopt(draft.videoUri, id, `source.${draft.extension}`);
      if (draft.thumbnailUri) {
        // A missing thumbnail must not stop the user from saving the project.
        thumbnailPath = await this.files.adopt(draft.thumbnailUri, id, 'thumbnail.jpg').catch(() => null);
      }
      const project: Project = {
        id,
        projectName: defaultProjectName(draft.fileName, createdAt),
        sourceVideoUri: videoPath,
        thumbnailUri: thumbnailPath,
        ballType,
        cameraAngle,
        videoDuration: draft.videoDuration,
        videoWidth: draft.videoWidth,
        videoHeight: draft.videoHeight,
        frameRate: draft.frameRate,
        fileSize: draft.fileSize,
        createdAt,
        updatedAt: createdAt,
        status: 'awaiting-detection',
      };
      await this.repository.insert(project);
      return this.hydrate(project);
    } catch (error) {
      // Put the draft back so the user can retry. If that fails, keep the folder
      // rather than delete the only copy; startup cleanup removes it later.
      try {
        if (videoPath) await this.files.restore(videoPath, draft.videoUri);
        if (thumbnailPath && draft.thumbnailUri) await this.files.restore(thumbnailPath, draft.thumbnailUri);
        await this.files.removeProject(id);
      } catch {
        // The original error is the one worth reporting.
      }
      throw error;
    }
  }

  async list(): Promise<Project[]> {
    return (await this.repository.list()).map((project) => this.hydrate(project));
  }

  async find(id: string): Promise<Project | null> {
    const project = await this.repository.find(id);
    return project ? this.hydrate(project) : null;
  }

  setStatus(id: string, status: Project['status']): Promise<void> {
    return this.repository.setStatus(id, status, this.now());
  }

  /** Row first: an interrupted delete leaves an orphan folder, never a broken project. */
  async delete(id: string): Promise<void> {
    await this.repository.remove(id);
    await this.files.removeProject(id).catch(() => undefined);
  }

  /** Call once at startup, before any import. */
  async cleanUp(): Promise<void> {
    const known = new Set((await this.repository.list()).map((project) => project.id));
    for (const id of await this.files.listProjectIds()) {
      if (!known.has(id)) await this.files.removeProject(id);
    }
    this.files.clearTemporary();
  }

  private hydrate(project: Project): Project {
    return {
      ...project,
      sourceVideoUri: this.files.resolve(project.sourceVideoUri),
      thumbnailUri: project.thumbnailUri ? this.files.resolve(project.thumbnailUri) : null,
    };
  }
}
