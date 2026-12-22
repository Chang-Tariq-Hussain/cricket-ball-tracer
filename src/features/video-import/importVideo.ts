import * as ImagePicker from 'expo-image-picker';

import { expoProjectFiles } from '@/services/storage/expoProjectFiles';
import { probeVideo } from '@/services/video/videoProbe';
import type { VideoDraft } from '@/types/project';

import { validateVideo } from './validation';

export type ImportStage = 'selecting' | 'reading';

/**
 * Opens the system photo picker. On Android it needs no storage permission and
 * copies the chosen video into the app cache, so we never depend on a content URI.
 * Returns null if the user cancels.
 */
export async function importVideo(onStage: (stage: ImportStage) => void): Promise<VideoDraft | null> {
  onStage('selecting');
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'], allowsEditing: false });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return null;

  try {
    const extension = validateVideo(asset);
    onStage('reading');
    const probe = await probeVideo(asset.uri);
    return {
      videoUri: asset.uri,
      thumbnailUri: probe.thumbnailUri,
      fileName: asset.fileName ?? null,
      extension,
      mimeType: asset.mimeType ?? null,
      fileSize: asset.fileSize ?? null,
      // The picker reports milliseconds and rotation-corrected dimensions.
      videoDuration: probe.duration ?? (asset.duration ? asset.duration / 1000 : null),
      videoWidth: asset.width || null,
      videoHeight: asset.height || null,
      frameRate: probe.frameRate,
    };
  } catch (error) {
    expoProjectFiles.discardTemporary(asset.uri);
    throw error;
  }
}
