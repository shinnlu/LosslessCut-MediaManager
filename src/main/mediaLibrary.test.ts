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
      { name: 'goal', count: 2, categoryId: undefined },
      { name: 'funny', count: 1, categoryId: undefined },
      { name: 'replay', count: 1, categoryId: undefined },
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

  test('tag categories', async () => {
    const { a, b } = await setup();
    const activity = library.createTagCategory(' 活動類 ');
    const sharing = library.createTagCategory('Sharing');
    expect(library.createTagCategory('sharing')).toStrictEqual(sharing);
    expect(library.listTagCategories()).toStrictEqual([{ id: activity.id, name: '活動類' }, sharing]);

    library.reorderTagCategories([sharing.id, activity.id]);
    library.renameTagCategory(sharing.id, 'Shared');
    expect(library.listTagCategories().map(({ name }) => name)).toStrictEqual(['Shared', '活動類']);
    expect(() => library.renameTagCategory(sharing.id, '活動類')).toThrow('UNIQUE');

    const getCategories = () => Object.fromEntries(library.listTags().map(({ name, categoryId }) => [name, categoryId]));
    library.setTagCategory('GOAL', activity.id);
    library.setTagCategory('funny', sharing.id);
    // Not used by any segment yet
    library.setTagCategory('new', sharing.id);
    expect(getCategories()).toStrictEqual({ goal: activity.id, funny: sharing.id, new: sharing.id, replay: undefined });

    // Tags with a category are kept when they are no longer used
    library.replaceSegments(a.id, []);
    library.replaceSegments(b.id, []);
    expect(library.listTags().map(({ name, count }) => [name, count])).toStrictEqual([['funny', 0], ['goal', 0], ['new', 0]]);

    library.setTagCategory('new', null);
    library.deleteTagCategory(activity.id);
    expect(getCategories()).toStrictEqual({ funny: sharing.id });
  });

  test('deleting a category keeps the tags that are used', async () => {
    const { a } = await setup();
    const { id } = library.createTagCategory('x');
    library.setTagCategory('goal', id);
    library.deleteTagCategory(id);
    expect(library.listTags()[0]).toStrictEqual({ name: 'goal', count: 2, categoryId: undefined });
    expect(library.getSegments(a.id)[1]!.tags).toHaveProperty('#goal');
  });

  test('renameTag in all files', async () => {
    const { a, b, pathA, pathB } = await setup();
    const { id } = library.createTagCategory('x');
    library.setTagCategory('goal', id);

    await rm(pathB);
    expect(library.renameTag({ oldName: 'goal', newName: '進球' })).toStrictEqual({
      numSegments: 2,
      media: [{ mediaId: a.id, path: pathA, missing: false }, { mediaId: b.id, path: pathB, missing: true }],
    });
    expect(library.getSegments(a.id)[1]!.tags).toStrictEqual({ '#進球': '', '#replay': '', group: 'x' });
    expect(library.getSegments(b.id)[0]!.tags).toStrictEqual({ '#進球': '' });
    expect(library.listTags()[0]).toStrictEqual({ name: '進球', count: 2, categoryId: id });
    expect(library.searchSegments({ tags: ['goal'] })).toStrictEqual([]);
    expect(library.searchSegments({ tags: ['進球'] })).toHaveLength(2);

    expect(library.renameTag({ oldName: 'unknown', newName: 'y' })).toStrictEqual({ numSegments: 0, media: [] });
    expect(() => library.renameTag({ oldName: '進球', newName: 'a b' })).toThrow('Invalid tag name');
  });

  test('renameTag to a tag that exists merges them', async () => {
    const { a } = await setup();
    const { id } = library.createTagCategory('x');
    library.setTagCategory('goal', id);
    library.renameTag({ oldName: 'goal', newName: 'replay' });
    expect(library.getSegments(a.id)[1]!.tags).toStrictEqual({ '#replay': '', group: 'x' });
    // The category of the old tag is used if the other one has none
    expect(library.listTags()).toStrictEqual([
      { name: 'replay', count: 2, categoryId: id },
      { name: 'funny', count: 1, categoryId: undefined },
    ]);

    const { id: id2 } = library.createTagCategory('y');
    library.setTagCategory('funny', id2);
    library.renameTag({ oldName: 'replay', newName: 'funny' });
    expect(library.listTags()).toStrictEqual([{ name: 'funny', count: 3, categoryId: id2 }]);
  });

  test('renameTag can change only the case', async () => {
    const { b } = await setup();
    library.renameTag({ oldName: 'goal', newName: 'GOAL' });
    expect(library.getSegments(b.id)[0]!.tags).toStrictEqual({ '#GOAL': '' });
    expect(library.listTags()[0]).toMatchObject({ name: 'GOAL', count: 2 });
  });

  test('renameTag in one file', async () => {
    const { a, b, pathB } = await setup();
    const { id } = library.createTagCategory('x');
    library.setTagCategory('goal', id);
    expect(library.renameTag({ oldName: 'goal', newName: 'score', mediaId: b.id }).media.map(({ path }) => path)).toStrictEqual([pathB]);
    expect(library.getSegments(a.id)[1]!.tags).toHaveProperty('#goal');
    expect(library.getSegments(b.id)[0]!.tags).toStrictEqual({ '#score': '' });
    expect(library.listTags().find(({ name }) => name === 'goal')).toStrictEqual({ name: 'goal', count: 1, categoryId: id });
    expect(library.listTags().find(({ name }) => name === 'score')).toStrictEqual({ name: 'score', count: 1, categoryId: undefined });
  });

  describe('tags of whole files', () => {
    const search = (query: Parameters<MediaLibrary['searchSegments']>[0]) => library.searchSegments(query).map((r) => [r.mediaPath, r.segmentIndex]);

    test('add and remove', async () => {
      const { a, b, pathA } = await setup();
      library.addMediaTags(a.id, ['#Japan', 'GOAL', ' ', 'japan']);
      expect(library.getMediaTags(a.id)).toStrictEqual(['goal', 'Japan']);
      expect(library.getMediaTags(b.id)).toStrictEqual([]);
      expect(library.listTags().map(({ name, count }) => [name, count])).toStrictEqual([['goal', 3], ['funny', 1], ['Japan', 1], ['replay', 1]]);
      expect(library.getMediaSummaries([pathA])[0]).toMatchObject({ segmentCount: 2, tagCount: 4, tags: ['goal', 'replay'], mediaTags: ['goal', 'Japan'] });

      // Saving segments keeps them
      library.replaceSegments(a.id, []);
      expect(library.getMediaTags(a.id)).toStrictEqual(['goal', 'Japan']);

      library.removeMediaTag(a.id, 'JAPAN');
      expect(library.getMediaTags(a.id)).toStrictEqual(['goal']);
      expect(library.listTags().map(({ name }) => name)).not.toContain('Japan');
    });

    test('are kept when the file is moved', async () => {
      const { a, pathA } = await setup();
      library.addMediaTags(a.id, ['japan']);
      const newPath = join(dir, 'renamed.mp4');
      await rename(pathA, newPath);
      const { media } = await library.resolveMedia(newPath);
      expect(library.getMediaTags(media.id)).toStrictEqual(['japan']);
    });

    test('search', async () => {
      const { a, pathA, pathB } = await setup();
      library.addMediaTags(a.id, ['japan', '2026']);

      // Only the file, not each of its segments
      expect(library.searchSegments({ tags: ['Japan'] })).toStrictEqual([
        { mediaId: a.id, mediaPath: pathA, missing: false, segmentIndex: undefined, start: 0, end: undefined, name: '', tags: [], mediaTags: ['2026', 'japan'] },
      ]);
      expect(search({ tags: ['japan', '2026'] })).toStrictEqual([[pathA, undefined]]);
      // Segments also have the tags of their file
      expect(search({ tags: ['japan', 'goal'] })).toStrictEqual([[pathA, 1]]);
      expect(search({ tags: ['japan', 'funny'] })).toStrictEqual([]);
      expect(search({ tags: ['japan', 'unknown'] })).toStrictEqual([]);
      expect(search({ tags: ['japan', 'goal'], mode: 'any' })).toStrictEqual([[pathA, undefined], [pathA, 1], [pathB, 0]]);

      expect(search({ tags: ['japan'], text: 'a.mp4' })).toStrictEqual([[pathA, undefined]]);
      expect(search({ tags: ['japan'], text: 'b.mp4' })).toStrictEqual([]);
      // Only segments are found by text alone
      expect(search({ text: 'a.mp4' })).toStrictEqual([[pathA, 0], [pathA, 1]]);
    });

    test('rename in all files', async () => {
      const { a, b } = await setup();
      library.addMediaTags(a.id, ['japan']);
      library.addMediaTags(b.id, ['japan', 'nippon']);
      // No project files need to be changed
      expect(library.renameTag({ oldName: 'japan', newName: 'Japan' })).toStrictEqual({ numSegments: 0, media: [] });
      expect(library.getMediaTags(a.id)).toStrictEqual(['Japan']);

      library.renameTag({ oldName: 'japan', newName: 'nippon' });
      expect(library.getMediaTags(a.id)).toStrictEqual(['nippon']);
      expect(library.getMediaTags(b.id)).toStrictEqual(['nippon']);
    });

    test('rename in one file', async () => {
      const { a, b } = await setup();
      library.addMediaTags(a.id, ['japan']);
      library.addMediaTags(b.id, ['japan']);
      library.renameTag({ oldName: 'japan', newName: 'JAPAN', mediaId: a.id });
      expect(library.getMediaTags(a.id)).toStrictEqual(['japan']);
      library.renameTag({ oldName: 'japan', newName: 'tokyo', mediaId: a.id });
      expect(library.getMediaTags(a.id)).toStrictEqual(['tokyo']);
      expect(library.getMediaTags(b.id)).toStrictEqual(['japan']);
      // Doesn't add the new tag to files that didn't have the old one
      library.renameTag({ oldName: 'goal', newName: 'score', mediaId: a.id });
      expect(library.getMediaTags(a.id)).toStrictEqual(['tokyo']);
    });

    test('a database from before them is upgraded', async () => {
      const { pathA } = await setup();
      const dbPath = join(dir, 'library.sqlite');
      createMediaLibrary(dbPath).close();
      const db = new DatabaseSync(dbPath);
      db.exec('DROP TABLE media_tags; PRAGMA user_version = 2');
      db.close();

      const fileLibrary = createMediaLibrary(dbPath);
      try {
        const { media } = await fileLibrary.resolveMedia(pathA);
        fileLibrary.addMediaTags(media.id, ['japan']);
        expect(fileLibrary.getMediaTags(media.id)).toStrictEqual(['japan']);
      } finally {
        fileLibrary.close();
      }
    });
  });

  test('a database from before tag categories is upgraded', async () => {
    const { pathA } = await setup();
    const dbPath = join(dir, 'library.sqlite');
    let fileLibrary = createMediaLibrary(dbPath);
    const { media } = await fileLibrary.resolveMedia(pathA);
    fileLibrary.replaceSegments(media.id, [{ start: 0, end: 1, name: '', tags: { '#goal': '' } }]);
    fileLibrary.close();

    // Make it like version 1
    const db = new DatabaseSync(dbPath);
    db.exec('PRAGMA foreign_keys = OFF; ALTER TABLE tags DROP COLUMN category_id; DROP TABLE tag_categories; DROP TABLE media_tags; PRAGMA user_version = 1');
    db.close();

    fileLibrary = createMediaLibrary(dbPath);
    try {
      expect(fileLibrary.listTags()).toStrictEqual([{ name: 'goal', count: 1, categoryId: undefined }]);
      const { id } = fileLibrary.createTagCategory('x');
      fileLibrary.setTagCategory('goal', id);
      expect(fileLibrary.listTags()[0]!.categoryId).toBe(id);
    } finally {
      fileLibrary.close();
    }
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

  test('setMediaPath after renaming a file', async () => {
    const { pathA, a } = await setup();
    const newPath = join(dir, 'renamed.mp4');
    await rename(pathA, newPath);
    library.setMediaPath(a.id, newPath);
    expect(library.getMediaByPath(newPath)?.id).toBe(a.id);
    expect(library.getMediaByPath(pathA)).toBeUndefined();
  });
});

test('previewAutoPlay is kept, also in a database from before it existed', () => {
  const dbPath = join(dir, 'library.sqlite');
  createMediaLibrary(dbPath).close();
  const db = new DatabaseSync(dbPath);
  db.exec('DROP TABLE settings; PRAGMA user_version = 3');
  db.close();

  const upgraded = createMediaLibrary(dbPath);
  expect(upgraded.getPreviewAutoPlay()).toBe(true);
  upgraded.setPreviewAutoPlay(false);
  upgraded.close();

  const reopened = createMediaLibrary(dbPath);
  try {
    expect(reopened.getPreviewAutoPlay()).toBe(false);
    reopened.setPreviewAutoPlay(true);
    expect(reopened.getPreviewAutoPlay()).toBe(true);
  } finally {
    reopened.close();
  }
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
      expect(rootLibrary.listTags()).toStrictEqual([{ name: 'goal', count: 1, categoryId: undefined }]);
      expect(rootLibrary.getMediaByPath(outsidePath)).toBeUndefined();
      // Importing again doesn't duplicate anything
      expect(rootLibrary.importFromLibrary(oldDbPath)).toBe(0);
    } finally {
      rootLibrary.close();
    }
  });
});
