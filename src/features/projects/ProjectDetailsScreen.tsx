import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, StyleSheet } from 'react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, InfoRow, Screen } from '@/components/Layout';
import { ErrorState, LoadingState } from '@/components/StateViews';
import { Thumbnail } from '@/components/Thumbnail';
import { VideoPanel } from '@/features/video-preview/VideoPanel';
import { useServices } from '@/services/AppServices';
import { useTheme } from '@/theme/ThemeProvider';
import { ANGLE_LABELS, BALL_LABELS, STATUS_LABELS, type Project } from '@/types/project';
import { formatBytes, formatDate, formatDimensions, formatFrameRate, formatTime } from '@/utils/format';

export function ProjectDetailsScreen() {
  const { id, created } = useLocalSearchParams<{ id: string; created?: string }>();
  const { projects, jobs, detection } = useServices();
  const { colors } = useTheme();
  // undefined = loading, null = not found
  const [project, setProject] = useState<Project | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    projects.find(id).then(setProject, () => setFailed(true));
  }, [projects, id]);
  useFocusEffect(load);

  if (failed) return <ErrorState title="Could not open project" message="Please try again." onRetry={load} />;
  if (project === undefined) return <LoadingState label="Opening project…" />;
  if (project === null) return <ErrorState title="Project not found" message="It may have been deleted." />;

  const remove = async () => {
    setDeleting(true);
    try {
      await detection.cancel(project.id); // Stop writing before the folder goes.
      await jobs.cancel(project.id);
      await projects.delete(project.id);
      router.dismissAll();
    } catch {
      setDeleting(false);
      Alert.alert('Delete failed', 'The project could not be deleted. Please try again.');
    }
  };

  const confirmDelete = () =>
    Alert.alert('Delete project?', 'This removes the project and the app’s copy of the video. Your gallery is not changed.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: remove },
    ]);

  return (
    <Screen footer={<Button label="Delete project" icon="trash-outline" variant="danger" busy={deleting} onPress={confirmDelete} />}>
      {created ? (
        <Card style={{ borderColor: colors.green }}>
          <AppText variant="heading" tone="green">
            Project saved
          </AppText>
          <AppText tone="muted">
            No analysis has been run yet. Extract frames, then detect or label the ball.
          </AppText>
        </Card>
      ) : null}

      <AppText variant="title">{project.projectName}</AppText>

      {showVideo ? (
        <VideoPanel uri={project.sourceVideoUri} width={project.videoWidth} height={project.videoHeight} duration={project.videoDuration} />
      ) : (
        <>
          <Thumbnail uri={project.thumbnailUri} style={styles.thumb} />
          <Button label="Play video" icon="play" variant="secondary" onPress={() => setShowVideo(true)} />
        </>
      )}

      <Button
        label="Explore frames"
        icon="film-outline"
        onPress={() => router.push({ pathname: '/frames/[id]', params: { id: project.id } })}
      />

      <Button
        label="Detect and label the ball"
        icon="scan-outline"
        variant="secondary"
        onPress={() => router.push({ pathname: '/detect/[id]', params: { id: project.id } })}
      />

      <Card>
        <InfoRow label="Status" value={STATUS_LABELS[project.status]} />
        <InfoRow label="Ball type" value={BALL_LABELS[project.ballType]} />
        <InfoRow label="Camera angle" value={ANGLE_LABELS[project.cameraAngle]} />
        <InfoRow label="Duration" value={formatTime(project.videoDuration)} />
        <InfoRow label="Dimensions" value={formatDimensions(project.videoWidth, project.videoHeight)} />
        <InfoRow label="Frame rate" value={formatFrameRate(project.frameRate)} />
        <InfoRow label="File size" value={formatBytes(project.fileSize)} />
        <InfoRow label="Imported" value={formatDate(project.createdAt)} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  thumb: { width: '100%', aspectRatio: 16 / 9 },
});
