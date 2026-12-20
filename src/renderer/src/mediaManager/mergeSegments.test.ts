// eslint-disable-next-line import-js/no-extraneous-dependencies
import { test, expect } from 'vitest';

import type { FFprobeStream } from '../../../common/ffprobe';
import { findIncompatibleSources, getChapterName, getCutSegmentArgs, getMergeChapters } from './mergeSegments';

const video = (props: Partial<FFprobeStream>) => ({ codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, pix_fmt: 'yuv420p', r_frame_rate: '30/1', ...props }) as FFprobeStream;
const audio = (props: Partial<FFprobeStream>) => ({ codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2, ...props }) as FFprobeStream;

test('findIncompatibleSources', () => {
  const sources = [
    { path: 'a.mp4', streams: [video({}), audio({})] },
    // Cover art is ignored
    { path: 'b.mp4', streams: [video({ codec_name: 'mjpeg', disposition: { attached_pic: 1 } as FFprobeStream['disposition'] }), video({}), audio({})] },
    { path: 'c.mp4', streams: [video({ width: 1280, height: 720 }), audio({})] },
    { path: 'd.mp4', streams: [video({})] },
  ];
  const result = findIncompatibleSources(sources);
  expect(result.map((r) => [r.path, r.differences.map((d) => d.kind)])).toStrictEqual([
    ['c.mp4', ['video']],
    ['d.mp4', ['audio']],
  ]);
  expect(findIncompatibleSources([])).toStrictEqual([]);
});

test('getCutSegmentArgs', () => {
  expect(getCutSegmentArgs({ item: { mediaPath: 'in.mp4', start: 1.5, end: 4, name: '', tags: [] }, outPath: 'out.mp4' })).toStrictEqual([
    '-hide_banner', '-ss', '1.5', '-i', 'in.mp4', '-t', '2.5', '-map', '0:V?', '-map', '0:a?', '-c', 'copy', '-avoid_negative_ts', 'make_zero', '-y', 'out.mp4',
  ]);
});

test('getChapterName', () => {
  expect(getChapterName({ mediaPath: 'a', start: 0, end: 1, name: 'Goal', tags: ['x'] }, 'file')).toBe('Goal');
  expect(getChapterName({ mediaPath: 'a', start: 0, end: 1, name: '', tags: ['goal', 'funny'] }, 'file')).toBe('#goal #funny');
  expect(getChapterName({ mediaPath: 'a', start: 0, end: 1, name: '', tags: [] }, 'file')).toBe('file');
});

test('getMergeChapters', () => {
  expect(getMergeChapters([{ name: 'a', duration: 2 }, { name: 'b', duration: 3.5 }])).toStrictEqual([
    { start: 0, end: 2, name: 'a' },
    { start: 2, end: 5.5, name: 'b' },
  ]);
});
