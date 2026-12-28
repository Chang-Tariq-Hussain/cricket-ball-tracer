import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH, radius, spacing } from '@/theme/tokens';

import { AppText } from './AppText';

interface Props {
  label: string;
  /** For screen readers, when the visible label repeats on the screen. */
  accessibilityLabel?: string;
  onPress: () => void;
  icon?: keyof typeof Ionicons.glyphMap;
  variant?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  busy?: boolean;
}

export function Button({ label, accessibilityLabel, onPress, icon, variant = 'primary', disabled, busy }: Props) {
  const { colors } = useTheme();
  const primary = variant === 'primary';
  const color = primary ? colors.onAccent : variant === 'danger' ? colors.danger : colors.text;
  const inactive = disabled || busy;

  const content = (
    <View style={styles.content}>
      {busy ? <ActivityIndicator color={color} /> : icon ? <Ionicons name={icon} size={20} color={color} /> : null}
      <AppText variant="heading" accessibilityRole="text" style={{ color }}>
        {label}
      </AppText>
    </View>
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!inactive, busy: !!busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [styles.base, { opacity: inactive ? 0.5 : pressed ? 0.8 : 1 }]}
    >
      {primary ? (
        <LinearGradient colors={[colors.blue, colors.green]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.fill}>
          {content}
        </LinearGradient>
      ) : (
        <View style={[styles.fill, styles.outlined, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          {content}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: radius.md, overflow: 'hidden' },
  fill: { minHeight: MIN_TOUCH + 4, justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  outlined: { borderWidth: 1, borderRadius: radius.md },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
});
