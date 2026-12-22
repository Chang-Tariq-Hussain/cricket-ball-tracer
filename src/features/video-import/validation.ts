/** Containers Android's media stack commonly handles. The codec is checked by actually decoding. */
const EXTENSION_BY_MIME: Record<string, string> = {
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/3gpp': '3gp',
  'video/x-matroska': 'mkv',
  'video/webm': 'webm',
  'video/mp2t': 'ts',
  'video/avi': 'avi',
  'video/x-msvideo': 'avi',
};

const EXTENSIONS = ['mp4', 'm4v', 'mov', '3gp', 'mkv', 'webm', 'ts', 'avi'];

export class VideoImportError extends Error {}

export interface PickedFile {
  type?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
}

/** Returns the extension to store the file under, or throws a message fit to show the user. */
export function validateVideo(asset: PickedFile): string {
  if (asset.type && asset.type !== 'video') {
    throw new VideoImportError('That file is not a video. Choose a video of a bowling delivery.');
  }
  if (asset.fileSize === 0) {
    throw new VideoImportError('That video file is empty.');
  }
  const mime = asset.mimeType?.toLowerCase();
  const fromName = asset.fileName?.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  const extension =
    (mime ? EXTENSION_BY_MIME[mime] : undefined) ??
    (fromName && EXTENSIONS.includes(fromName) ? fromName : undefined);
  if (mime && !mime.startsWith('video/')) {
    throw new VideoImportError('That file is not a video.');
  }
  if (!extension) {
    throw new VideoImportError('This video format is not supported. Try an MP4 or MOV file.');
  }
  return extension;
}
