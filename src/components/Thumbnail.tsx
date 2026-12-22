import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/theme/ThemeProvider';
import { radius } from '@/theme/tokens';

export function Thumbnail({ uri, style }: { uri: string | null; style?: StyleProp<ViewStyle> }) {
  const { colors } = useTheme();
  const [failedUri, setFailedUri] = useState<string | null>(null);
  return (
    <View style={[styles.box, { backgroundColor: colors.surfaceAlt }, style]}>
      {uri && uri !== failedUri ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => setFailedUri(uri)} accessibilityLabel="Video thumbnail" />
      ) : (
        <Ionicons name="film-outline" size={28} color={colors.textMuted} accessibilityLabel="No thumbnail" />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.md, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
});
