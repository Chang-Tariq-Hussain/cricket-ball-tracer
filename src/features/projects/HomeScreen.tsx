import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, Screen } from '@/components/Layout';
import { EmptyState, ErrorState, LoadingState } from '@/components/StateViews';
import { Thumbnail } from '@/components/Thumbnail';
import { useServices } from '@/services/AppServices';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { BALL_LABELS, type Project } from '@/types/project';
import { formatDate, formatTime } from '@/utils/format';

export function HomeScreen() {
  const { projects } = useServices();
  const { colors } = useTheme();
  const [items, setItems] = useState<Project[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    projects.list().then(setItems, () => setFailed(true));
  }, [projects]);
  useFocusEffect(load);

  if (failed) return <ErrorState title="Could not load projects" message="Your videos are still on this device." onRetry={load} />;
  if (!items) return <LoadingState label="Loading projects…" />;

  return (
    <Screen>
      <Card>
        <View style={styles.brand}>
          <LinearGradient colors={[colors.blue, colors.green]} style={styles.logo}>
            <Ionicons name="baseball" size={34} color={colors.onAccent} />
          </LinearGradient>
          <View style={styles.flex}>
            <AppText variant="title">Cricket Ball Tracer</AppText>
            <AppText tone="muted">Your videos stay on this device.</AppText>
          </View>
        </View>
        <Button label="New Analysis" icon="add" onPress={() => router.push('/import')} />
      </Card>

      <AppText variant="heading">Recent Projects</AppText>
      {items.length === 0 ? (
        <EmptyState title="No projects yet" message="Tap New Analysis to import your first bowling video." />
      ) : (
        items.map((project) => (
          <Pressable
            key={project.id}
            accessibilityRole="button"
            accessibilityLabel={`Open ${project.projectName}`}
            onPress={() => router.push({ pathname: '/project/[id]', params: { id: project.id } })}
          >
            <Card style={styles.item}>
              <Thumbnail uri={project.thumbnailUri} style={styles.thumb} />
              <View style={styles.flex}>
                <AppText variant="heading" numberOfLines={1}>
                  {project.projectName}
                </AppText>
                <AppText variant="caption" tone="blue">
                  {BALL_LABELS[project.ballType]}
                </AppText>
                <AppText variant="caption" tone="muted">
                  {formatDate(project.createdAt)} · {formatTime(project.videoDuration)}
                </AppText>
              </View>
              <Ionicons name="chevron-forward" size={20} color={colors.textMuted} />
            </Card>
          </Pressable>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.sm },
  logo: { width: 60, height: 60, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  item: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  thumb: { width: 76, height: 76 },
});
