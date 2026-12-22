import { validateVideo } from '@/features/video-import/validation';
import { defaultProjectName, formatBytes, formatDimensions, formatFrameRate, formatTime, UNKNOWN } from '@/utils/format';

test.each([
  [{ type: 'video', mimeType: 'video/mp4', fileName: 'a.mp4' }, 'mp4'],
  [{ type: 'video', mimeType: 'video/quicktime' }, 'mov'],
  [{ mimeType: 'video/x-matroska', fileName: 'a.MKV' }, 'mkv'],
  [{ fileName: 'clip.3gp' }, '3gp'],
])('accepts %j', (asset, extension) => {
  expect(validateVideo(asset)).toBe(extension);
});

test.each([
  [{ type: 'image', mimeType: 'image/jpeg' }],
  [{ mimeType: 'application/pdf', fileName: 'fake.mp4' }],
  [{ mimeType: 'video/x-unknown', fileName: 'a.xyz' }],
  [{ mimeType: 'video/mp4', fileSize: 0 }],
  [{}],
])('rejects %j', (asset) => {
  expect(() => validateVideo(asset)).toThrow(/video/i);
});

test('formats metadata, including missing values', () => {
  expect(formatTime(75.9)).toBe('1:15');
  expect(formatTime(3725)).toBe('1:02:05');
  expect(formatTime(null)).toBe('--:--');
  expect(formatBytes(512)).toBe('512 B');
  expect(formatBytes(1.5 * 1024 ** 3)).toBe('1.5 GB');
  expect(formatBytes(null)).toBe(UNKNOWN);
  expect(formatDimensions(1920, null)).toBe(UNKNOWN);
  expect(formatFrameRate(29.97003)).toBe('29.97 fps');
  expect(formatFrameRate(null)).toBe(UNKNOWN);
  expect(defaultProjectName('yorker.mp4', 0)).toBe('yorker');
  expect(defaultProjectName('1000023456.mp4', 0)).toMatch(/^Delivery, /);
});
