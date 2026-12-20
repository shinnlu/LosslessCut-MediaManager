// eslint-disable-next-line import-js/no-extraneous-dependencies
import { describe, expect, test } from 'vitest';

import { addSegmentColorIndex, createSegment } from '../segments';
import { getLibrarySegmentsToSave, getOpenFileMediaId, isInitialSegmentOnly, toLibrarySegments } from './librarySave';

const segment = (props: Parameters<typeof createSegment>[0]) => addSegmentColorIndex(createSegment(props), 0);
const initialSegment = () => segment({ initial: true });
const goal = () => segment({ start: 1, end: 2, name: 'Goal', tags: { '#goal': '' } });
const goalLibrarySegment = { start: 1, end: 2, name: 'Goal', tags: { '#goal': '' } };

describe('isInitialSegmentOnly', () => {
  test('no segments, or the selected initial segment', () => {
    expect(isInitialSegmentOnly([])).toBe(true);
    expect(isInitialSegmentOnly([initialSegment()])).toBe(true);
  });

  test('a deselected initial segment or real segments', () => {
    expect(isInitialSegmentOnly([segment({ initial: true, selected: false })])).toBe(false);
    expect(isInitialSegmentOnly([goal()])).toBe(false);
  });
});

test('toLibrarySegments keeps times, name and tags', () => {
  expect(toLibrarySegments([goal(), segment({ start: 3 })])).toStrictEqual([
    goalLibrarySegment,
    { start: 3, end: undefined, name: '', tags: {} },
  ]);
});

test('getOpenFileMediaId only uses the record of the open file', () => {
  expect(getOpenFileMediaId({ mediaId: 1, filePath: '/a.mp4' }, '/a.mp4')).toBe(1);
  // Another file is being opened, the record still belongs to the previous one
  expect(getOpenFileMediaId({ mediaId: 1, filePath: '/a.mp4' }, '/b.mp4')).toBeUndefined();
  expect(getOpenFileMediaId(undefined, '/a.mp4')).toBeUndefined();
});

describe('getLibrarySegmentsToSave', () => {
  test('nothing to save for files that are not in the library', () => {
    expect(getLibrarySegmentsToSave({ mediaId: undefined, cutSegments: [goal()], lastSave: undefined })).toBeUndefined();
  });

  test('saves the segments', () => {
    expect(getLibrarySegmentsToSave({ mediaId: 1, cutSegments: [goal()], lastSave: undefined })).toStrictEqual([goalLibrarySegment]);
  });

  test('does not clear the library when a file was just opened', () => {
    // The editor starts with the initial segment, before the library's segments are loaded
    expect(getLibrarySegmentsToSave({ mediaId: 1, cutSegments: [initialSegment()], lastSave: undefined })).toBeUndefined();
    expect(getLibrarySegmentsToSave({ mediaId: 1, cutSegments: [], lastSave: { mediaId: 2, segments: [goalLibrarySegment] } })).toBeUndefined();
  });

  test('clears the library when the user removed all segments', () => {
    expect(getLibrarySegmentsToSave({ mediaId: 1, cutSegments: [initialSegment()], lastSave: { mediaId: 1, segments: [goalLibrarySegment] } })).toStrictEqual([]);
  });

  test('skips unchanged segments', () => {
    expect(getLibrarySegmentsToSave({ mediaId: 1, cutSegments: [goal()], lastSave: { mediaId: 1, segments: [goalLibrarySegment] } })).toBeUndefined();
    // The same segments, but for another file
    expect(getLibrarySegmentsToSave({ mediaId: 2, cutSegments: [goal()], lastSave: { mediaId: 1, segments: [goalLibrarySegment] } })).toStrictEqual([goalLibrarySegment]);
  });
});
