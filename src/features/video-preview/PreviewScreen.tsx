import { Redirect, router } from 'expo-router';

import { Button } from '@/components/Button';
import { Card, InfoRow, Screen } from '@/components/Layout';
import { useDraft } from '@/features/video-import/DraftContext';
import { formatBytes, formatDimensions, formatFrameRate, formatTime } from '@/utils/format';

import { VideoPanel } from './VideoPanel';

export function PreviewScreen() {
  const { draft } = useDraft();
  if (!draft) return <Redirect href="/" />;

  return (
    <Screen footer={<Button label="Continue to Analysis" icon="arrow-forward" onPress={() => router.push('/prepare')} />}>
      <VideoPanel uri={draft.videoUri} width={draft.videoWidth} height={draft.videoHeight} duration={draft.videoDuration} />
      <Card>
        <InfoRow label="Duration" value={formatTime(draft.videoDuration)} />
        <InfoRow label="Dimensions" value={formatDimensions(draft.videoWidth, draft.videoHeight)} />
        <InfoRow label="Frame rate" value={formatFrameRate(draft.frameRate)} />
        <InfoRow label="File size" value={formatBytes(draft.fileSize)} />
      </Card>
    </Screen>
  );
}
