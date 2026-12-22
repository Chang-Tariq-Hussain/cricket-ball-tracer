import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { createVideoPlayer, type VideoPlayer } from 'expo-video';

import { VideoImportError } from '@/features/video-import/validation';

export interface ProbeResult {
  duration: number | null;
  frameRate: number | null;
  thumbnailUri: string | null;
}

const LOAD_TIMEOUT_MS = 20_000;
const UNPLAYABLE = 'This device cannot play that video. It may be damaged or use an unsupported codec.';

function waitUntilReady(player: VideoPlayer): Promise<void> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let subscription: { remove(): void } | undefined;
    const finish = (error?: Error) => {
      clearTimeout(timer);
      subscription?.remove();
      if (error) reject(error);
      else resolve();
    };
    const check = (status: VideoPlayer['status']) => {
      if (status === 'readyToPlay') finish();
      else if (status === 'error') finish(new VideoImportError(UNPLAYABLE));
    };
    subscription = player.addListener('statusChange', ({ status }) => check(status));
    timer = setTimeout(() => finish(new VideoImportError(UNPLAYABLE)), LOAD_TIMEOUT_MS);
    check(player.status);
  });
}

async function createThumbnail(player: VideoPlayer, duration: number): Promise<string | null> {
  try {
    const [frame] = await player.generateThumbnailsAsync([Math.min(1, duration / 2)], { maxWidth: 640 });
    if (!frame) return null;
    const context = ImageManipulator.manipulate(frame);
    const image = await context.renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
    context.release();
    image.release();
    frame.release();
    return saved.uri;
  } catch {
    return null; // The video still plays; the UI shows a fallback icon.
  }
}

/** Confirms the device can open the video and reads what the picker does not provide. */
export async function probeVideo(uri: string): Promise<ProbeResult> {
  const player = createVideoPlayer(uri);
  try {
    await waitUntilReady(player);
    const tracks = player.availableVideoTracks;
    if (tracks.length > 0 && !tracks.some((track) => track.isSupported)) {
      throw new VideoImportError(UNPLAYABLE);
    }
    const duration = player.duration > 0 ? player.duration : null;
    const frameRate = tracks.find((track) => track.frameRate && track.frameRate > 0)?.frameRate ?? null;
    return { duration, frameRate, thumbnailUri: await createThumbnail(player, duration ?? 0) };
  } finally {
    player.release();
  }
}
