import type { LibrarySegment } from '../../../main/mediaLibrary';
import type { StateSegment } from '../types';
import { getSegmentTags } from '../segments';
import { isMediaFile } from './scanUnsupported';
import { join } from './path';

const { readdir, stat } = window.require('node:fs/promises');

export const toLibrarySegments = (cutSegments: StateSegment[]): LibrarySegment[] => cutSegments.map((segment) => ({
  start: segment.start,
  end: segment.end,
  name: segment.name,
  tags: getSegmentTags(segment),
}));

export interface DirEntryFile {
  path: string,
  name: string,
  size: number,
  mtimeMs: number,
  isMedia: boolean,
}

export interface DirListing {
  dirs: { path: string, name: string }[],
  files: DirEntryFile[],
}

const compareNames = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

// Lists one level of a folder. Hidden entries (starting with a dot) are left out.
export async function listDirectory(dirPath: string): Promise<DirListing> {
  const entries: { name: string, isDirectory: () => boolean, isFile: () => boolean }[] = await readdir(dirPath, { withFileTypes: true });
  const visible = entries.filter((entry) => !entry.name.startsWith('.'));

  const dirs = visible.filter((entry) => entry.isDirectory()).map((entry) => ({ name: entry.name, path: join(dirPath, entry.name) })).toSorted(compareNames);

  const files = (await Promise.all(visible.filter((entry) => entry.isFile()).map(async (entry): Promise<DirEntryFile | undefined> => {
    const path = join(dirPath, entry.name);
    try {
      const fileStat = await stat(path);
      return { path, name: entry.name, size: fileStat.size, mtimeMs: fileStat.mtimeMs, isMedia: isMediaFile(path) };
    } catch (err) {
      console.warn('Cannot stat file', path, err);
      return undefined;
    }
  }))).flatMap((file) => (file != null ? [file] : [])).toSorted(compareNames);

  return { dirs, files };
}

export async function isDirectory(path: string) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}
