import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

import { AppText } from './AppText';
import { Button } from './Button';

export function LoadingState({ label }: { label: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.center, { backgroundColor: colors.background }]} accessibilityLiveRegion="polite">
      <ActivityIndicator size="large" color={colors.blue} />
      <AppText tone="muted" center>
        {label}
      </AppText>
    </View>
  );
}

export function EmptyState({ title, message }: { title: string; message: string }) {
  const { colors } = useTheme();
  return (
    <View style={styles.inline}>
      <Ionicons name="videocam-outline" size={40} color={colors.textMuted} />
      <AppText variant="heading" center>
        {title}
      </AppText>
      <AppText tone="muted" center>
        {message}
      </AppText>
    </View>
  );
}

export function ErrorState({ title, message, onRetry }: { title: string; message: string; onRetry?: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.center, { backgroundColor: colors.background }]} accessibilityRole="alert">
      <Ionicons name="alert-circle-outline" size={44} color={colors.danger} />
      <AppText variant="heading" center>
        {title}
      </AppText>
      <AppText tone="muted" center>
        {message}
      </AppText>
      {onRetry ? <Button label="Try again" variant="secondary" onPress={onRetry} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.lg },
  inline: { alignItems: 'center', gap: spacing.sm, padding: spacing.lg },
});
