import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, InfoRow, Screen } from '@/components/Layout';
import { Thumbnail } from '@/components/Thumbnail';
import { useTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';
import { formatBytes, formatDimensions, formatTime, UNKNOWN } from '@/utils/format';

import { useDraft } from './DraftContext';
import { importVideo, type ImportStage } from './importVideo';
import { VideoImportError } from './validation';

const STAGE_TEXT: Record<ImportStage, string> = {
  selecting: 'Choose a video. Large files take a moment to copy.',
  reading: 'Checking the video and creating a thumbnail…',
};

export function ImportScreen() {
  const { draft, setDraft } = useDraft();
  const { colors } = useTheme();
  const [stage, setStage] = useState<ImportStage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const choose = async () => {
    setError(null);
    try {
      const next = await importVideo(setStage);
      if (next) setDraft(next);
    } catch (cause) {
      if (mounted.current) {
        setError(
          cause instanceof VideoImportError
            ? cause.message
            : 'The video could not be imported. Check that your device has enough free space, then try again.',
        );
      }
    } finally {
      if (mounted.current) setStage(null);
    }
  };

  return (
    <Screen
      footer={
        <>
          {draft && !stage ? <Button label="Preview video" icon="play" onPress={() => router.push('/preview')} /> : null}
          <Button
            label={draft ? 'Choose a different video' : 'Choose from gallery'}
            icon="images-outline"
            variant={draft ? 'secondary' : 'primary'}
            busy={stage !== null}
            onPress={choose}
          />
        </>
      }
    >
      <AppText tone="muted">Import a video of a bowling delivery. MP4, MOV, 3GP, MKV and WebM work on most devices.</AppText>

      {stage ? (
        <View style={styles.progress} accessibilityLiveRegion="polite">
          <ActivityIndicator size="large" color={colors.blue} />
          <AppText center>{STAGE_TEXT[stage]}</AppText>
        </View>
      ) : null}

      {error ? (
        <Card style={{ borderColor: colors.danger }}>
          <AppText tone="danger" accessibilityRole="alert">
            {error}
          </AppText>
        </Card>
      ) : null}

      {draft && !stage ? (
        <Card>
          <AppText variant="heading" tone="green">
            Video ready
          </AppText>
          <Thumbnail uri={draft.thumbnailUri} style={styles.thumb} />
          <InfoRow label="File name" value={draft.fileName ?? UNKNOWN} />
          <InfoRow label="Type" value={draft.mimeType ?? draft.extension.toUpperCase()} />
          <InfoRow label="Duration" value={formatTime(draft.videoDuration)} />
          <InfoRow label="Dimensions" value={formatDimensions(draft.videoWidth, draft.videoHeight)} />
          <InfoRow label="File size" value={formatBytes(draft.fileSize)} />
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  progress: { alignItems: 'center', gap: spacing.md, padding: spacing.lg },
  thumb: { width: '100%', aspectRatio: 16 / 9 },
});
