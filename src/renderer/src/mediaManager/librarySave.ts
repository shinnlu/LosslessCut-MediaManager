import isEqual from 'lodash/isEqual';

import type { LibrarySegment } from '../../../main/mediaLibrary';
import type { StateSegment } from '../types';
import { getSegmentTags } from '../segments';


// The rules for saving the editor's segments to the media library ("Media manager"), used by useSegmentsAutoSave.
// Kept here (without React or Electron) so that they can be tested.

// No segments, or only the initial segment that a file gets when it's opened (and that the user hasn't deselected)
export const isInitialSegmentOnly = (cutSegments: StateSegment[]) => cutSegments.length === 0 || (cutSegments[0]?.initial === true && cutSegments[0].selected);

export const toLibrarySegments = (cutSegments: StateSegment[]): LibrarySegment[] => cutSegments.map((segment) => ({
  start: segment.start,
  end: segment.end,
  name: segment.name,
  tags: getSegmentTags(segment),
}));

// The library record of the open file. The record can belong to the previous file for a moment while another file is being opened
export const getOpenFileMediaId = (mediaLibraryMedia: { mediaId: number, filePath: string } | undefined, filePath: string | undefined) => (
  mediaLibraryMedia != null && mediaLibraryMedia.filePath === filePath ? mediaLibraryMedia.mediaId : undefined
);

export interface LibrarySave {
  mediaId: number,
  segments: LibrarySegment[],
}

// The segments to save to the library, or undefined if nothing needs to be saved
export function getLibrarySegmentsToSave({ mediaId, cutSegments, lastSave }: {
  mediaId: number | undefined,
  cutSegments: StateSegment[],
  // What was last saved to the library in this session
  lastSave: LibrarySave | undefined,
}): LibrarySegment[] | undefined {
  // The file isn't in the library
  if (mediaId == null) return undefined;

  let segments: LibrarySegment[];
  if (isInitialSegmentOnly(cutSegments)) {
    // Only clear the library's segments when the user has removed all segments, not when the file was just opened
    // (the file has segments in the library, but they haven't been loaded into the editor yet)
    if (lastSave?.mediaId !== mediaId) return undefined;
    segments = [];
  } else {
    segments = toLibrarySegments(cutSegments);
  }

  if (lastSave?.mediaId === mediaId && isEqual(lastSave.segments, segments)) return undefined;
  return segments;
}
