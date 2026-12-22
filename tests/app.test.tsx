/**
 * Drives the real routes, screens, services and SQL. Android-native modules
 * (picker, video player, image manipulator, file system, expo-sqlite) are faked.
 */
import * as ImagePicker from 'expo-image-picker';
import { renderRouter, screen } from 'expo-router/testing-library';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import RootLayout from '@/app/_layout';
import Home from '@/app/index';
import Import from '@/app/import';
import Prepare from '@/app/prepare';
import Preview from '@/app/preview';
import Project from '@/app/project/[id]';
import Settings from '@/app/settings';

import { nodeDatabase } from './support/nodeDatabase';

let mockDb: ReturnType<typeof nodeDatabase>;
let mockDisk: ReturnType<typeof import('./support/fakeFiles').fakeFiles>;
let mockPlayerStatus: 'readyToPlay' | 'error';

jest.mock('expo-sqlite', () => ({ openDatabaseAsync: async () => mockDb }));
jest.mock('@/services/storage/expoProjectFiles', () => ({
  expoProjectFiles: new Proxy({}, { get: (_, key) => mockDisk.files[key as keyof typeof mockDisk.files] }),
}));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: () => ({
      release() {},
      renderAsync: async () => ({ release() {}, saveAsync: async () => ({ uri: 'file:///cache/ImageManipulator/t.jpg' }) }),
    }),
  },
}));
jest.mock('expo-video', () => {
  const player = () => ({
    status: mockPlayerStatus,
    duration: 6,
    playing: false,
    availableVideoTracks: [{ isSupported: true, frameRate: 30 }],
    addListener: () => ({ remove() {} }),
    generateThumbnailsAsync: async () => [{ release() {} }],
    play() {},
    pause() {},
    replay() {},
    release() {},
  });
  return { createVideoPlayer: player, useVideoPlayer: () => jest.requireActual('react').useState(player)[0], VideoView: () => null };
});

const routes = {
  _layout: RootLayout,
  index: Home,
  import: Import,
  preview: Preview,
  prepare: Prepare,
  'project/[id]': Project,
  settings: Settings,
};

const picker = jest.mocked(ImagePicker.launchImageLibraryAsync);
const press = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.press(await screen.findByRole('button', { name }));
  });
};
const choose = async (name: string) => {
  await act(async () => {
    fireEvent.press(await screen.findByRole('radio', { name }));
  });
};
const start = async () => {
  await act(async () => {
    await renderRouter(routes, { initialUrl: '/' });
  });
};
function pick(asset: Partial<ImagePicker.ImagePickerAsset>) {
  const uri = 'file:///cache/ImagePicker/v.mp4';
  // Files appear when the user picks, after startup cleanup has already run.
  picker.mockImplementation(async () => {
    mockDisk.paths.add(uri).add('file:///cache/ImageManipulator/t.jpg');
    return { canceled: false, assets: [{ uri, width: 720, height: 1280, type: 'video', ...asset }] };
  });
}

beforeEach(() => {
  mockDb = nodeDatabase();
  mockDisk = jest.requireActual('./support/fakeFiles').fakeFiles();
  mockPlayerStatus = 'readyToPlay';
  picker.mockReset();
});

test('import, preview, prepare, save, restart, reopen, delete', async () => {
  pick({ mimeType: 'video/mp4', fileName: 'outswinger.mp4', fileSize: 2 * 1024 * 1024, duration: 6000 });
  await start();
  expect(await screen.findByText('No projects yet')).toBeTruthy();

  await press('New Analysis');
  await press('Choose from gallery');
  expect(await screen.findByText('Video ready')).toBeTruthy();
  expect(picker).toHaveBeenCalledWith(expect.objectContaining({ mediaTypes: ['videos'] }));

  await press('Preview video');
  expect(await screen.findByText('30 fps')).toBeTruthy();
  expect(screen.getByText('720 × 1280')).toBeTruthy();
  expect(screen.getByText('2.0 MB')).toBeTruthy();

  await press('Continue to Analysis');
  expect((await screen.findByRole('button', { name: 'Start Analysis' })).props.accessibilityState.disabled).toBe(true);
  await choose('Hard cricket ball');
  await choose('Front view');
  await press('Start Analysis');

  expect(await screen.findByText('Project saved')).toBeTruthy();
  expect(screen.getByText(/Automatic ball detection is coming/)).toBeTruthy();
  expect(screen.getByText('Hard cricket ball')).toBeTruthy();

  // Restart: unmount everything and start again on the same database and files.
  await act(async () => {
    await screen.unmount();
  });
  await start();
  await press('Open outswinger');
  expect(await screen.findByText('Awaiting ball detection')).toBeTruthy();

  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await press('Delete project');
  await act(async () => {
    alert.mock.calls[0]![2]!.find((b) => b.style === 'destructive')!.onPress!();
  });
  expect(await screen.findByText('No projects yet')).toBeTruthy();
  expect([...mockDisk.paths]).toEqual([]);
});

test('an unsupported file shows a message and is discarded', async () => {
  pick({ type: 'image', mimeType: 'image/png' });
  await start();
  await press('New Analysis');
  await press('Choose from gallery');
  expect(await screen.findByText(/not a video/)).toBeTruthy();
  expect(mockDisk.paths.has('file:///cache/ImagePicker/v.mp4')).toBe(false);
  expect(screen.queryByRole('button', { name: 'Preview video' })).toBeNull();
});

test('a video the device cannot decode is rejected', async () => {
  pick({ mimeType: 'video/mp4' });
  mockPlayerStatus = 'error';
  await start();
  await press('New Analysis');
  await press('Choose from gallery');
  expect(await screen.findByText(/cannot play that video/)).toBeTruthy();
});

test('cancelling the gallery changes nothing', async () => {
  picker.mockResolvedValue({ canceled: true, assets: null });
  await start();
  await press('New Analysis');
  await press('Choose from gallery');
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole('button', { name: 'Choose from gallery' })).toBeTruthy();
});

test('theme choice applies and is saved', async () => {
  await start();
  await press('Settings');
  expect((await screen.findByRole('radio', { name: 'Dark' })).props.accessibilityState.checked).toBe(true);
  await choose('Light');
  expect(screen.getByRole('radio', { name: 'Light' }).props.accessibilityState.checked).toBe(true);
  await waitFor(async () =>
    expect(await mockDb.getFirstAsync('SELECT value FROM settings WHERE key = ?', ['theme'])).toEqual({ value: 'light' }),
  );
});
