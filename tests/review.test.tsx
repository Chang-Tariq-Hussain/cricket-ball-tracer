/** The pinned frame panel: how it shares a phone screen, and that its buttons work in both themes. */
import { fireEvent, render, screen } from '@testing-library/react-native';

import { FrameReview } from '@/features/detection/FrameReview';
import { canPin, MIN_PICTURE, pictureHeight, reviewSpace, TOOLS_PEEK } from '@/features/detection/reviewLayout';
import { palettes } from '@/theme/tokens';

let mockScheme: 'light' | 'dark' = 'dark';
jest.mock('@/theme/ThemeProvider', () => ({
  useTheme: () => ({ scheme: mockScheme, colors: jest.requireActual('@/theme/tokens').palettes[mockScheme] }),
}));

const INSETS = { top: 24, bottom: 48 };
const PHONES = [
  { width: 320, height: 568 },
  { width: 360, height: 640 },
  { width: 360, height: 780 },
  { width: 412, height: 915 },
  { width: 800, height: 1280 },
];

test.each(PHONES)('picture, controls and some tools fit a $width × $height screen', (phone) => {
  expect(canPin(phone.height, INSETS)).toBe(true);
  const space = reviewSpace(phone, INSETS);
  for (const aspect of [9 / 16, 16 / 9, 4 / 3]) {
    for (const controls of [160, 200]) {
      const picture = pictureHeight(space, controls, aspect);
      expect(picture).toBeGreaterThanOrEqual(MIN_PICTURE);
      expect(picture + controls + TOOLS_PEEK).toBeLessThanOrEqual(space.height);
      // A wide video takes no more height than it can use.
      expect(picture).toBeLessThanOrEqual(Math.max(MIN_PICTURE, Math.round(space.width / aspect)));
    }
  }
});

test('a very short window scrolls the panel with the page instead', () => {
  expect(canPin(420, INSETS)).toBe(false);
});

const panel = (over: Partial<React.ComponentProps<typeof FrameReview>> = {}) => (
  <FrameReview
    pinned
    space={reviewSpace(PHONES[1]!, INSETS)}
    index={1}
    count={5}
    time="00:00.033"
    status="Confirmed: seen and follows the path"
    confidence="62%"
    instruction={null}
    editing={false}
    drawing={false}
    onGo={() => {}}
    onDraw={() => {}}
    onConfirm={() => {}}
    onDiscard={() => {}}
    canvas={{ uri: 'file:///f.jpg', size: { width: 1080, height: 1920 }, overlays: [] }}
    {...over}
  />
);

test.each(['light', 'dark'] as const)('%s theme: position, steps and zoom', async (scheme) => {
  mockScheme = scheme;
  const onGo = jest.fn();
  await render(panel({ onGo }));
  expect(screen.getByText('Frame 2 of 5')).toBeTruthy();
  expect(screen.getByText('00:00.033')).toBeTruthy();
  expect(screen.getByText('Model 62%')).toBeTruthy();
  expect(screen.getByTestId('frame-review')).toHaveStyle({ backgroundColor: palettes[scheme].background });
  await fireEvent.press(screen.getByRole('button', { name: 'Previous frame' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Next frame' }));
  expect(onGo.mock.calls).toEqual([[0], [2]]);
  await fireEvent.press(screen.getByRole('button', { name: 'Zoom 1×' }));
  expect(screen.getByRole('button', { name: 'Zoom 2×' })).toBeTruthy();
});

test('while a box is being placed the frame cannot change, and confirming is beside the picture', async () => {
  await render(panel({ editing: true, instruction: 'Drag the picture to move the yellow box, then confirm.' }));
  expect(screen.queryByRole('button', { name: 'Next frame' })).toBeNull();
  expect(screen.queryByLabelText('Frame timeline')).toBeNull();
  expect(screen.getByRole('button', { name: 'Confirm box' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Discard box' })).toBeTruthy();
});
