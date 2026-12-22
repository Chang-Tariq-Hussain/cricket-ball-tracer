import { Redirect, router } from 'expo-router';
import { useRef, useState } from 'react';

import { AppText } from '@/components/AppText';
import { Button } from '@/components/Button';
import { Card, Screen } from '@/components/Layout';
import { OptionGroup } from '@/components/OptionGroup';
import { useDraft } from '@/features/video-import/DraftContext';
import { VideoPanel } from '@/features/video-preview/VideoPanel';
import { useServices } from '@/services/AppServices';
import { ANGLE_LABELS, BALL_LABELS, BALL_TYPES, CAMERA_ANGLES, type BallType, type CameraAngle } from '@/types/project';

export function PrepareScreen() {
  const { draft, consumeDraft } = useDraft();
  const { projects } = useServices();
  const [ballType, setBallType] = useState<BallType | null>(null);
  const [cameraAngle, setCameraAngle] = useState<CameraAngle | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = useRef(false); // Blocks a double tap before the button re-renders.

  // The draft is consumed on success, just before this screen is dismissed.
  if (!draft) return saving ? null : <Redirect href="/" />;

  const start = async () => {
    if (locked.current || !ballType || !cameraAngle) return;
    locked.current = true;
    setSaving(true);
    setError(null);
    try {
      const project = await projects.create({ draft, ballType, cameraAngle });
      consumeDraft();
      router.dismissAll();
      router.push({ pathname: '/project/[id]', params: { id: project.id, created: '1' } });
    } catch {
      setError('The project could not be saved. Check that your device has free space, then try again.');
      setSaving(false);
      locked.current = false;
    }
  };

  return (
    <Screen
      footer={
        <>
          {!ballType || !cameraAngle ? (
            <AppText variant="caption" tone="muted" center>
              Choose a ball type and camera angle to continue.
            </AppText>
          ) : null}
          <Button label="Start Analysis" icon="analytics-outline" busy={saving} disabled={!ballType || !cameraAngle} onPress={start} />
        </>
      }
    >
      <VideoPanel uri={draft.videoUri} width={draft.videoWidth} height={draft.videoHeight} duration={draft.videoDuration} />
      <OptionGroup label="Ball type" options={BALL_TYPES} labels={BALL_LABELS} value={ballType} onChange={setBallType} />
      <OptionGroup label="Camera angle" options={CAMERA_ANGLES} labels={ANGLE_LABELS} value={cameraAngle} onChange={setCameraAngle} />
      {error ? (
        <Card>
          <AppText tone="danger" accessibilityRole="alert">
            {error}
          </AppText>
        </Card>
      ) : null}
    </Screen>
  );
}
