import { Text, type TextProps } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { type } from '@/theme/tokens';

interface Props extends TextProps {
  variant?: keyof typeof type;
  tone?: 'default' | 'muted' | 'blue' | 'green' | 'danger';
  center?: boolean;
}

export function AppText({ variant = 'body', tone = 'default', center, style, ...rest }: Props) {
  const { colors } = useTheme();
  const color = { default: colors.text, muted: colors.textMuted, blue: colors.blue, green: colors.green, danger: colors.danger }[tone];
  return (
    <Text
      accessibilityRole={variant === 'title' || variant === 'heading' ? 'header' : undefined}
      {...rest}
      style={[type[variant], { color }, center && { textAlign: 'center' }, style]}
    />
  );
}
