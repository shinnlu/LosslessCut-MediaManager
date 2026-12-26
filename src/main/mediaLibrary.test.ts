import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
// eslint-disable-next-line import-js/no-extraneous-dependencies
import { test, expect, beforeEach, afterEach, describe } from 'vitest';

import { createMediaLibrary } from './mediaLibrary.js';
import type { MediaLibrary } from './mediaLibrary.js';

let dir: string;
let library: MediaLibrary;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'llc-media-library-'));
  library = createMediaLibrary(':memory:');
});

afterEach(async () => {
  library.close();
  await rm(dir, { recursive: true, force: true });
});

async function makeFile(name: string, content: string) {
  const path = join(dir, name);
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, content);
  return path;
}

describe('resolveMedia', () => {
  test('adds a new file, then finds it unchanged', async () => {
    const path = await makeFile('a.mp4', 'video a');
    const first = await library.resolveMedia(path);
    expect(first.status).toBe('new');
    expect(first.media.path).toBe(path);

    const second = await library.resolveMedia(path);
    expect(second.status).toBe('unchanged');
    expect(second.media.id).toBe(first.media.id);
  });

  test('recognizes a moved file by its fingerprint and keeps its segments', async () => {
    const oldPath = await makeFile('a.mp4', 'video a');
    const { media } = await library.resolveMedia(oldPath);
    library.replaceSegments(media.id, [{ start: 1, end: 2, name: 'Goal', tags: { '#goal': '' } }]);

    const newPath = join(dir, 'sub', 'renamed.mp4');
    await mkdir(join(dir, 'sub'));
    await rename(oldPath, newPath);

    const moved = await library.resolveMedia(newPath);
    expect(moved.status).toBe('moved');
    expect(moved.media.id).toBe(media.id);
    expect(moved.media.path).toBe(newPath);
    expect(library.getSegments(media.id)).toStrictEqual([{ start: 1, end: 2, name: 'Goal', tags: { '#goal': '' } }]);
    expect(library.getMediaByPath(oldPath)).toBeUndefined();
  });

  test('a copy shares the record but does not take over the path', async () => {
    const path = await makeFile('a.mp4', 'video a');
    const copyPath = await makeFile('copy.mp4', 'video a');
    const { media } = await library.resolveMedia(path);
    const copy = await library.resolveMedia(copyPath);
    expect(copy.status).toBe('duplicate');
    expect(copy.media.id).toBe(media.id);
    expect(copy.media.path).toBe(path);
  });

  test('a changed file at the same path keeps its record', async () => {
    const path = await makeFile('a.mp4', 'video a');
    const { media } = await library.resolveMedia(path);
    await writeFile(path, 'video a, edited');
    const updated = await library.resolveMedia(path);
    expect(updated.status).toBe('updated');
    expect(updated.media.id).toBe(media.id);
    expect(updated.media.fingerprint).not.toBe(media.fingerprint);
  });
});

describe('segments, tags and search', () => {
  async function setup() {
    const pathA = await makeFile('a.mp4', 'video a');
    const pathB = await makeFile('b.mp4', 'video b');
    const { media: a } = await library.resolveMedia(pathA);
    const { media: b } = await library.resolveMedia(pathB);
    library.replaceSegments(a.id, [
      { start: 0, end: 1, name: 'Kickoff', tags: {} },
      { start: 5, end: 8, name: 'First goal', tags: { '#goal': '', '#replay': '', group: 'x' } },
    ]);
    library.replaceSegments(b.id, [
      { start: 3, end: 4, name: '', tags: { '#Goal': '' } },
      { start: 10, name: 'Marker', tags: { '#funny': '' } },
    ]);
    return { a, b, pathA, pathB };
  }

  test('listTags counts segments, case-insensitively', async () => {
    await setup();
    expect(library.listTags()).toStrictEqual([
      { name: 'goal', count: 2 },
      { name: 'funny', count: 1 },
      { name: 'replay', count: 1 },
    ]);
  });

  test('search by tags (all / any) and text', async () => {
    const { pathA, pathB } = await setup();

    const all = library.searchSegments({ tags: ['goal', 'replay'], mode: 'all' });
    expect(all.map((r) => [r.mediaPath, r.segmentIndex])).toStrictEqual([[pathA, 1]]);
    expect(all[0]!.tags).toStrictEqual(['goal', 'replay']);

    const any = library.searchSegments({ tags: ['GOAL', 'funny'], mode: 'any' });
    expect(any.map((r) => [r.mediaPath, r.segmentIndex])).toStrictEqual([[pathA, 1], [pathB, 0], [pathB, 1]]);
    expect(any[2]!.end).toBeUndefined();

    expect(library.searchSegments({ text: 'kick' }).map((r) => r.name)).toStrictEqual(['Kickoff']);
    expect(library.searchSegments({ text: 'b.mp4' }).map((r) => r.segmentIndex)).toStrictEqual([0, 1]);
    expect(library.searchSegments({ text: '100%' })).toStrictEqual([]);
  });

  test('replacing segments removes tags that are no longer used', async () => {
    const { b } = await setup();
    library.replaceSegments(b.id, []);
    expect(library.listTags().map((t) => t.name)).toStrictEqual(['goal', 'replay']);
  });

  test('getMediaSummaries', async () => {
    const { pathA, pathB } = await setup();
    const summaries = library.getMediaSummaries([pathA, pathB, join(dir, 'unknown.mp4')]);
    expect(summaries.map(({ path, segmentCount, tagCount, tags }) => ({ path, segmentCount, tagCount, tags })).toSorted((x, y) => x.path.localeCompare(y.path))).toStrictEqual([
      { path: pathA, segmentCount: 2, tagCount: 2, tags: ['goal', 'replay'] },
      { path: pathB, segmentCount: 2, tagCount: 2, tags: ['funny', 'goal'] },
    ]);
  });

  test('marks results of missing files, and finds them again', async () => {
    const { pathA, a } = await setup();
    const newPath = join(dir, 'moved', 'a.mp4');
    await mkdir(join(dir, 'moved'));
    await rename(pathA, newPath);
    const other = await makeFile('moved/other.mp4', 'video c');

    expect(library.searchSegments({ tags: ['replay'] })[0]!.missing).toBe(true);
    expect(library.getMissingMedia().map((m) => m.id)).toStrictEqual([a.id]);

    const { relocated, numMissing } = await library.relocateMissingMedia([other, newPath]);
    expect(relocated).toStrictEqual([{ mediaId: a.id, oldPath: pathA, newPath }]);
    expect(numMissing).toBe(0);

    const [result] = library.searchSegments({ tags: ['replay'] });
    expect(result!.missing).toBe(false);
    expect(result!.mediaPath).toBe(newPath);
  });
});

describe('rootDir', () => {
  test('stores paths relative to rootDir, so the whole folder can be moved', async () => {
    const root = join(dir, 'root');
    const path = await makeFile(join('root', 'sub', 'a.mp4'), 'video a');
    const dbPath = join(dir, 'library.sqlite');

    const rootLibrary = createMediaLibrary(dbPath, { rootDir: root });
    const { media } = await rootLibrary.resolveMedia(path);
    expect(media.path).toBe(path);
    rootLibrary.replaceSegments(media.id, [{ start: 1, end: 2, name: 'Goal', tags: { '#goal': '' } }]);
    rootLibrary.close();

    const rawDb = new DatabaseSync(dbPath, { readOnly: true });
    const storedPath = (rawDb.prepare('SELECT path FROM media').get() as { path: string }).path;
    rawDb.close();
    expect(storedPath).toBe('sub/a.mp4');

    const movedRoot = join(dir, 'moved-root');
    await rename(root, movedRoot);
    const movedPath = join(movedRoot, 'sub', 'a.mp4');

    const movedLibrary = createMediaLibrary(dbPath, { rootDir: movedRoot });
    try {
      const resolved = await movedLibrary.resolveMedia(movedPath);
      expect(resolved.status).toBe('unchanged');
      expect(resolved.media.id).toBe(media.id);
      const [result] = movedLibrary.searchSegments({ tags: ['goal'] });
      expect(result?.mediaPath).toBe(movedPath);
      expect(result?.missing).toBe(false);
      expect(movedLibrary.getMediaSummaries([movedPath]).map(({ path: p }) => p)).toStrictEqual([movedPath]);
    } finally {
      movedLibrary.close();
    }
  });

  test('importFromLibrary copies only the files inside rootDir', async () => {
    const insidePath = await makeFile(join('root', 'a.mp4'), 'video a');
    const outsidePath = await makeFile('b.mp4', 'video b');
    const oldDbPath = join(dir, 'old.sqlite');

    const oldLibrary = createMediaLibrary(oldDbPath);
    const { media: inside } = await oldLibrary.resolveMedia(insidePath);
    oldLibrary.replaceSegments(inside.id, [{ start: 1, end: 2, name: 'Goal', tags: { '#goal': '' } }]);
    const { media: outside } = await oldLibrary.resolveMedia(outsidePath);
    oldLibrary.replaceSegments(outside.id, [{ start: 3, end: 4, name: 'Other', tags: { '#other': '' } }]);
    oldLibrary.close();

    const rootLibrary = createMediaLibrary(join(dir, 'root', 'library.sqlite'), { rootDir: join(dir, 'root') });
    try {
      expect(rootLibrary.importFromLibrary(oldDbPath)).toBe(1);
      const media = rootLibrary.getMediaByPath(insidePath);
      expect(media?.path).toBe(insidePath);
      expect(rootLibrary.getSegments(media!.id)).toStrictEqual([{ start: 1, end: 2, name: 'Goal', tags: { '#goal': '' } }]);
      expect(rootLibrary.listTags()).toStrictEqual([{ name: 'goal', count: 1 }]);
      expect(rootLibrary.getMediaByPath(outsidePath)).toBeUndefined();
      // Importing again doesn't duplicate anything
      expect(rootLibrary.importFromLibrary(oldDbPath)).toBe(0);
    } finally {
      rootLibrary.close();
    }
  });
});
