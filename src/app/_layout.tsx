import { Ionicons } from '@expo/vector-icons';
import { DarkTheme, DefaultTheme, router, Stack, ThemeProvider as NavigationTheme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Pressable } from 'react-native';

import { DraftProvider } from '@/features/video-import/DraftContext';
import { AppServicesProvider } from '@/services/AppServices';
import { useTheme } from '@/theme/ThemeProvider';
import { MIN_TOUCH } from '@/theme/tokens';

function SettingsButton() {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Settings"
      onPress={() => router.push('/settings')}
      style={{ width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' }}
    >
      <Ionicons name="settings-outline" size={22} color={colors.text} />
    </Pressable>
  );
}

function Navigator() {
  const { scheme, colors } = useTheme();
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  return (
    <NavigationTheme
      value={{
        ...base,
        colors: { ...base.colors, background: colors.background, card: colors.background, text: colors.text, primary: colors.blue, border: colors.border },
      }}
    >
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ animation: 'slide_from_right', headerShadowVisible: false }}>
        <Stack.Screen name="index" options={{ title: 'Dashboard', headerRight: () => <SettingsButton /> }} />
        <Stack.Screen name="import" options={{ title: 'Import video' }} />
        <Stack.Screen name="preview" options={{ title: 'Preview' }} />
        <Stack.Screen name="prepare" options={{ title: 'Prepare analysis' }} />
        <Stack.Screen name="project/[id]" options={{ title: 'Project' }} />
        <Stack.Screen name="frames/[id]" options={{ title: 'Frame Explorer' }} />
        <Stack.Screen name="detect/[id]" options={{ title: 'Ball detection' }} />
        <Stack.Screen name="validate/[id]" options={{ title: 'Validation' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
      </Stack>
    </NavigationTheme>
  );
}

export default function RootLayout() {
  return (
    <AppServicesProvider>
      <DraftProvider>
        <Navigator />
      </DraftProvider>
    </AppServicesProvider>
  );
}
