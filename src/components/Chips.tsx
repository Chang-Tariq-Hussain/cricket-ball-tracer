import { Pressable, StyleSheet, View } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH, radius, spacing } from '@/theme/tokens';

import { AppText } from './AppText';

interface Props<T extends string | number> {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
}

/** A compact single-choice row. */
export function Chips<T extends string | number>({ label, options, value, onChange }: Props<T>) {
  const { colors } = useTheme();
  return (
    <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <AppText tone="muted">{label}</AppText>
      <View style={styles.row}>
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityLabel={option.label}
              accessibilityState={{ checked: selected }}
              onPress={() => onChange(option.value)}
              style={[styles.chip, { borderColor: selected ? colors.green : colors.border, backgroundColor: colors.surfaceAlt }]}
            >
              <AppText tone={selected ? 'green' : 'default'}>{option.label}</AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A row of on/off chips. */
export function Toggles<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: Record<T, boolean>;
  onChange: (next: Record<T, boolean>) => void;
}) {
  const { colors } = useTheme();
  return (
    <View style={styles.group}>
      <AppText tone="muted">{label}</AppText>
      <View style={styles.row}>
        {options.map((option) => (
          <Pressable
            key={option.value}
            accessibilityRole="switch"
            accessibilityLabel={option.label}
            accessibilityState={{ checked: value[option.value] }}
            onPress={() => onChange({ ...value, [option.value]: !value[option.value] })}
            style={[styles.chip, { borderColor: value[option.value] ? colors.green : colors.border, backgroundColor: colors.surfaceAlt }]}
          >
            <AppText tone={value[option.value] ? 'green' : 'muted'}>{option.label}</AppText>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: spacing.xs },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { minHeight: MIN_TOUCH, justifyContent: 'center', paddingHorizontal: spacing.md, borderWidth: 2, borderRadius: radius.pill },
});
