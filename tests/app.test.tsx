/**
 * Drives the real routes, screens, services and SQL. Android-native modules
 * (picker, video player, image manipulator, file system, expo-sqlite) are faked.
 */
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { renderRouter, screen } from 'expo-router/testing-library';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';

import RootLayout from '@/app/_layout';
import Detect from '@/app/detect/[id]';
import Frames from '@/app/frames/[id]';
import Validate from '@/app/validate/[id]';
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

jest.mock('expo-file-system', () => jest.requireActual('./support/fakeFileSystem').fakeFileSystem());
jest.mock('expo-keep-awake', () => ({ activateKeepAwakeAsync: async () => {}, deactivateKeepAwake: async () => {} }));
jest.mock('@/services/video/nativeFrameExtractor', () => ({
  nativeFrameExtractor: jest.requireActual('./support/fakeExtractor').fakeExtractor([0, 33333, 66667, 100000, 133333]).extractor,
}));
jest.mock('@/services/detector/nativeBallDetector', () => ({
  nativeBallDetector: jest.requireActual('./support/fakeDetector').fakeDetector().detector,
}));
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
  'frames/[id]': Frames,
  'detect/[id]': Detect,
  'validate/[id]': Validate,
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
  jest.restoreAllMocks();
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
  expect(screen.getByText(/No analysis has been run yet/)).toBeTruthy();
  expect(screen.getByText('Hard cricket ball')).toBeTruthy();

  // Restart: unmount everything and start again on the same database and files.
  await act(async () => {
    await screen.unmount();
  });
  await start();
  await press('Open outswinger');
  expect(await screen.findByText('Awaiting frame extraction')).toBeTruthy();

  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await press('Delete project');
  await act(async () => {
    alert.mock.calls[0]![2]!.find((b) => b.style === 'destructive')!.onPress!();
  });
  expect(await screen.findByText('No projects yet')).toBeTruthy();
  expect([...mockDisk.paths]).toEqual([]);
});

test('extract frames, step through them, keep them over a restart, delete them', async () => {
  pick({ mimeType: 'video/mp4', fileName: 'bouncer.mp4' });
  await start();
  await press('New Analysis');
  await press('Choose from gallery');
  await press('Preview video');
  await press('Continue to Analysis');
  await choose('Tennis ball');
  await choose('Side view');
  await press('Start Analysis');

  await press('Explore frames');
  expect(await screen.findByText('5 of 5')).toBeTruthy();
  await press('Start extraction');
  expect(await screen.findByText('1 of 5')).toBeTruthy();
  expect(screen.getByText('0.000 s')).toBeTruthy();
  await press('Next frame');
  expect(screen.getByText('2 of 5')).toBeTruthy();
  expect(screen.getByText('0.033 s')).toBeTruthy();
  await press('Previous frame');
  expect(screen.getByText('1 of 5')).toBeTruthy();
  const status = async () => (await mockDb.getFirstAsync<{ status: string }>('SELECT status FROM projects', []))!.status;
  expect(await status()).toBe('frames-ready');

  await act(async () => {
    await screen.unmount();
  });
  await start();
  await press('Open bouncer');
  await press('Explore frames');
  expect(await screen.findByText('1 of 5')).toBeTruthy();

  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await press('Delete extracted frames');
  await act(async () => {
    alert.mock.calls[0]![2]!.find((b) => b.style === 'destructive')!.onPress!();
  });
  await waitFor(() => expect(screen.queryByText('1 of 5')).toBeNull());
  expect(await status()).toBe('awaiting-detection');
});

test('label a frame by hand, import a model, detect and reject', async () => {
  const { File, Paths, Directory } = jest.requireMock('expo-file-system');
  pick({ mimeType: 'video/mp4', fileName: 'yorker.mp4' });
  await start();
  await press('New Analysis');
  await press('Choose from gallery');
  await press('Preview video');
  await press('Continue to Analysis');
  await choose('Tennis ball');
  await choose('Side view');
  await press('Start Analysis');
  await press('Explore frames');
  await press('Start extraction');
  expect(await screen.findByText('1 of 5')).toBeTruthy();
  await act(async () => router.back());

  // Without a model, labelling still works.
  await press('Detect and label the ball');
  expect(await screen.findByText(/No cricket ball model yet/)).toBeTruthy();
  // Draw a box, drag it into place, then confirm it.
  await press('Draw a ball box');
  const canvas = screen.getByTestId('frame-canvas');
  const touch = (name: string, x: number, y: number) =>
    fireEvent(canvas, name, { nativeEvent: { locationX: x, locationY: y, pageX: x, pageY: y } });
  await fireEvent(canvas, 'layout', { nativeEvent: { layout: { width: 400, height: 225 } } });
  await touch('responderGrant', 100, 90);
  await touch('responderMove', 140, 130);
  await touch('responderRelease', 140, 130);
  expect(screen.getByTestId('box-draft')).toBeTruthy();
  expect(screen.queryByText('1 ball(s) labelled on this frame.')).toBeNull(); // Not saved yet.
  const left = () => screen.getByTestId('box-draft').props.style.left as number;
  const before = left();
  await touch('responderGrant', 200, 100);
  await touch('responderMove', 230, 100);
  await touch('responderRelease', 230, 100);
  expect(left() - before).toBeCloseTo(30);
  await press('Confirm box');
  expect(screen.getByText('1 ball(s) labelled on this frame.')).toBeTruthy();
  await press('Adjust box 1');
  await press('Discard box');
  await press('Remove box 1');

  await press('No ball in this frame');
  expect(screen.getByText('You marked this frame as having no ball.')).toBeTruthy();

  const model = new File(Paths.document, 'picked.tflite');
  model.write('model');
  File.picked = model;
  await press('Import model file');
  expect(await screen.findByText('Detect this frame')).toBeTruthy();
  await press('Next frame');
  expect(screen.getByText('Not run on this frame')).toBeTruthy();
  await press('Detect all frames');
  expect(await screen.findByText('5 of 5')).toBeTruthy();
  // The fake object never moves, so tracking rightly refuses it.
  expect(await screen.findByText('Lost: no ball tracked')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Accept 1' })).toBeNull();
  await press('Show all candidates');
  await press('Accept 1');
  expect(screen.getByText('1 ball(s) labelled on this frame.')).toBeTruthy();
  // The correction belongs to its frame: gone on the next one, back on return.
  const counter = () => screen.getByText(/^Frame \d of 5$/).props.children as string;
  const here = counter();
  await press('Next frame');
  expect(counter()).not.toBe(here);
  expect(screen.queryByText('1 ball(s) labelled on this frame.')).toBeNull();
  await press('Previous frame');
  expect(counter()).toBe(here);
  expect(screen.getByText('1 ball(s) labelled on this frame.')).toBeTruthy();
  await press('Undo 1');
  await press('Reject 1');
  expect(screen.getByText(/Rejected/)).toBeTruthy();
  expect(screen.getByText('This frame is not labelled.')).toBeTruthy();

  // Validation: scores from labels only, and no verdict without enough of them.
  await press('Ball leaves the hand in this frame');

  // Marking the pitch: four taps, in order round the pitch.
  expect(screen.getByText('Speed unavailable – camera calibration required.')).toBeTruthy();
  const tap = async (x: number, y: number) => {
    await touch('responderGrant', x, y);
    await touch('responderRelease', x, y);
  };
  await press('Mark the pitch corners');
  expect(screen.getByText(/Corner 1 of 4/)).toBeTruthy();
  for (const [x, y] of [[60, 120], [70, 180], [340, 180], [330, 120]] as const) await tap(x, y);
  expect(screen.getByText('Marked by you')).toBeTruthy();
  await choose('22 yd');
  expect(screen.getByText('Speed unavailable – no bounce was seen clearly enough.')).toBeTruthy();
  await choose('Normal');
  await press('Move a corner');
  await tap(65, 125);
  await press('Done moving corners');
  await fireEvent.press(screen.getByRole('switch', { name: 'Pitch lines' }));
  expect(screen.getByRole('switch', { name: 'Pitch lines' }).props.accessibilityState.checked).toBe(false);
  // The picture and its navigation are outside the scrolling part, so both stay in view.
  const insideScroll = (node: ReturnType<typeof screen.getByTestId>) => {
    for (let at = node.parent; at; at = at.parent) if (String(at.type).includes('ScrollView')) return true;
    return false;
  };
  expect(insideScroll(screen.getByTestId('frame-review'))).toBe(false);
  expect(insideScroll(screen.getByRole('button', { name: 'Draw a ball box' }))).toBe(false);
  expect(insideScroll(screen.getByRole('button', { name: 'Mark the pitch again' }))).toBe(true);

  // A label stays with its frame, and a half-marked pitch does not carry over to another.
  const where = () => screen.getByText(/^Frame \d of 5$/).props.children as string;
  const labelledHere = () => screen.queryByText('1 ball(s) labelled on this frame.') !== null;
  const start_ = where();
  const had = labelledHere();
  await press('Mark the pitch again');
  await tap(60, 120);
  expect(screen.getByText(/Corner 2 of 4/)).toBeTruthy();
  const forward = !screen.getByRole('button', { name: 'Next frame' }).props.accessibilityState.disabled;
  await press(forward ? 'Next frame' : 'Previous frame');
  expect(where()).not.toBe(start_);
  expect(screen.getByText(/Corner 1 of 4/)).toBeTruthy();
  await press(forward ? 'Previous frame' : 'Next frame');
  expect(where()).toBe(start_);
  expect(labelledHere()).toBe(had);
  await press('Cancel marking');
  expect(screen.getByText('Marked by you')).toBeTruthy();

  // The delivery summary and its export.
  expect(screen.getByText(/^Release: Manually corrected/)).toBeTruthy();
  const saved = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  (Directory as unknown as { picked: unknown }).picked = new Directory(Paths.document, 'out');
  (Directory as unknown as { picked: { create(o: object): void } }).picked.create({ intermediates: true, idempotent: true });
  await press('Export delivery record');
  await waitFor(() => expect(saved).toHaveBeenCalledWith('Delivery record saved', expect.any(String)));
  saved.mockRestore();
  await press('Remove pitch');
  expect(screen.getByText('Not marked')).toBeTruthy();
  await choose('AI only');
  await press('Open validation report');
  // Once as tracked blind, once with what was marked.
  expect((await screen.findAllByText(/Detector alone: found 0 of 0/)).length).toBeGreaterThan(0);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await press('Show checklist');
  await press('Pass: Red cricket ball');
  expect(alert).toHaveBeenLastCalledWith('Not enough to go on', expect.stringContaining('at least 10'));
  await press('Show detailed metrics');
  expect(screen.getAllByText('False positives').length).toBeGreaterThan(0);
  await press('Show timings');
  expect(screen.getByText('Test device')).toBeTruthy();
  alert.mockRestore();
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
