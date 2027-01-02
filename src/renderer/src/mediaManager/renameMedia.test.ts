// eslint-disable-next-line import-js/no-extraneous-dependencies
import { test, expect } from 'vitest';

import { getMediaMovePlan, getMediaRenamePlan, getVideoCode } from './renameMedia';


const toFiles = (names: string[]) => names.map((name) => ({ name, isMedia: /\.(mp4|mkv)$/i.test(name) }));
const plan = (videoName: string, newStem: string, names: string[]) => getMediaRenamePlan({ videoName, newStem, files: toFiles(names) });
const renames = (result: ReturnType<typeof plan>) => result.items.map(({ from, to }) => [from, to]);

test('getVideoCode', () => {
  expect(getVideoCode('ALD-123 出遊影片')).toBe('ALD-123');
  expect(getVideoCode('abcd-1234 x')).toBe('abcd-1234');
  expect(getVideoCode('ALD-123')).toBeUndefined();
  expect(getVideoCode('ALD-123出遊')).toBeUndefined();
  expect(getVideoCode('AL-123 x')).toBeUndefined();
  expect(getVideoCode('ALD-12345 x')).toBeUndefined();
});

test('renames the video, its images and its project file', () => {
  const result = plan('ALD-123 出遊影片.mp4', 'ALD-456 新名', ['ALD-123 出遊影片.mp4', 'ALD-123 出遊影片-1.jpg', 'ALD-123 出遊影片.jpg', 'ALD-123 出遊影片-proj.llc', 'notes.txt']);
  expect(renames(result)).toStrictEqual([
    ['ALD-123 出遊影片.mp4', 'ALD-456 新名.mp4'],
    ['ALD-123 出遊影片.jpg', 'ALD-456 新名-cover.jpg'],
    ['ALD-123 出遊影片-1.jpg', 'ALD-456 新名-1.jpg'],
    ['ALD-123 出遊影片-proj.llc', 'ALD-456 新名-proj.llc'],
  ]);
  expect(result.items.map((item) => item.kind)).toStrictEqual(['video', 'cover', 'image', 'other']);
  expect(result.conflicts.size).toBe(0);
  expect(result.otherVideos).toStrictEqual([]);
});

test('images are found by the code of the video', () => {
  const result = plan('ALD-123 出遊影片.mp4', 'ALD-123 新名', ['ALD-123 出遊影片.mp4', 'ald-123.JPG', 'ALD-123 封面-2.png', 'ALD-123-1.jpg', 'ALD-1234.jpg', 'XALD-123.jpg', 'ALD-123.srt']);
  expect(renames(result)).toStrictEqual([
    ['ALD-123 出遊影片.mp4', 'ALD-123 新名.mp4'],
    ['ald-123.JPG', 'ALD-123 新名-cover.JPG'],
    ['ALD-123-1.jpg', 'ALD-123 新名-1.jpg'],
    ['ALD-123 封面-2.png', 'ALD-123 新名-2.png'],
  ]);
});

test('keeps the cover when renamed again, and sorts numbers', () => {
  const result = plan('ALD-123 a.mp4', 'ALD-123 b', ['ALD-123 a.mp4', 'ALD-123 a-10.jpg', 'ALD-123 a-2.jpg', 'ALD-123 a-cover.jpg', 'ALD-123 a-1.jpg']);
  expect(renames(result)).toStrictEqual([
    ['ALD-123 a.mp4', 'ALD-123 b.mp4'],
    ['ALD-123 a-cover.jpg', 'ALD-123 b-cover.jpg'],
    ['ALD-123 a-1.jpg', 'ALD-123 b-1.jpg'],
    ['ALD-123 a-2.jpg', 'ALD-123 b-2.jpg'],
    ['ALD-123 a-10.jpg', 'ALD-123 b-3.jpg'],
  ]);
});

test('an image without a suffix becomes the cover', () => {
  const result = plan('ALD-123 a.mp4', 'ALD-123 a', ['ALD-123 a.mp4', 'ALD-123 a-cover.jpg', 'ALD-123 a.jpg']);
  expect(renames(result)).toStrictEqual([
    ['ALD-123 a.jpg', 'ALD-123 a-cover.jpg'],
    ['ALD-123 a-cover.jpg', 'ALD-123 a-1.jpg'],
  ]);
  // Taken only by a file that is renamed too
  expect(result.conflicts.size).toBe(0);
});

test('without a code, files are found by the name of the video', () => {
  const result = plan('holiday.mp4', 'trip', ['holiday.mp4', 'holiday.jpg', 'holiday-1.jpg', 'holidays.jpg', 'holiday.srt']);
  expect(renames(result)).toStrictEqual([
    ['holiday.mp4', 'trip.mp4'],
    ['holiday.jpg', 'trip-cover.jpg'],
    ['holiday-1.jpg', 'trip-1.jpg'],
    ['holiday.srt', 'trip.srt'],
  ]);
});

test('other videos are not renamed, and are reported if they have the same code', () => {
  const result = plan('ALD-123 a.mp4', 'ALD-123 b', ['ALD-123 a.mp4', 'ALD-123 a-2.mp4', 'ALD-123 c.mkv', 'ALD-124 d.mp4']);
  expect(renames(result)).toStrictEqual([['ALD-123 a.mp4', 'ALD-123 b.mp4']]);
  expect(result.otherVideos).toStrictEqual(['ALD-123 a-2.mp4', 'ALD-123 c.mkv']);
});

test('reports new names that are taken', () => {
  const result = plan('ALD-123 a.mp4', 'ALD-123 b', ['ALD-123 a.mp4', 'ALD-123 a.jpg', 'ald-123 B-cover.jpg']);
  // ald-123 B-cover.jpg is an image of the video too, so it's renamed and the names are free
  expect(result.conflicts.size).toBe(0);

  const result2 = plan('ALD-123 a.mp4', 'ALD-124 b', ['ALD-123 a.mp4', 'ALD-123 a.jpg', 'ALD-124 b.mp4']);
  expect([...result2.conflicts]).toStrictEqual(['ALD-124 b.mp4']);
});

test('only changing the case is not a conflict', () => {
  const result = plan('ald-123 a.mp4', 'ALD-123 a', ['ald-123 a.mp4']);
  expect(renames(result)).toStrictEqual([['ald-123 a.mp4', 'ALD-123 a.mp4']]);
  expect(result.conflicts.size).toBe(0);
});

test('moves the video with its images and project file', () => {
  const result = getMediaMovePlan({
    videoName: 'ALD-123 出遊影片.mp4',
    files: toFiles(['ALD-123 出遊影片.mp4', 'ALD-123 出遊影片-1.jpg', 'ALD-123 出遊影片-cover.jpg', 'ALD-123 出遊影片-proj.llc', 'ALD-123 other.mp4', 'ALD-124 x.jpg']),
    destFileNames: [],
  });
  expect(result.items).toStrictEqual([
    { name: 'ALD-123 出遊影片.mp4', kind: 'video' },
    { name: 'ALD-123 出遊影片-cover.jpg', kind: 'cover' },
    { name: 'ALD-123 出遊影片-1.jpg', kind: 'image' },
    { name: 'ALD-123 出遊影片-proj.llc', kind: 'other' },
  ]);
  expect(result.conflicts.size).toBe(0);
  expect(result.otherVideos).toStrictEqual(['ALD-123 other.mp4']);
});

test('reports names that are taken in the destination folder', () => {
  const result = getMediaMovePlan({ videoName: 'ALD-123 a.mp4', files: toFiles(['ALD-123 a.mp4', 'ALD-123 a-cover.jpg']), destFileNames: ['ald-123 A-COVER.jpg', 'other.jpg'] });
  expect([...result.conflicts]).toStrictEqual(['ALD-123 a-cover.jpg']);
});
