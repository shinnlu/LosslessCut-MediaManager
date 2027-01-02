import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

import { getSimpleTags, isSameSimpleTag, normalizeSimpleTag, parseSimpleTagsInput, renameSimpleTag } from '../common/simpleTags.js';
import { computeFingerprint as defaultComputeFingerprint } from './fingerprint.js';


// The media library ("Media manager") keeps the segments and tags of media files in a database,
// so that they can be searched across all files, and so that a file is recognized (by its fingerprint) after it has been moved.
// With a rootDir, the paths of the files inside it are stored relative to it (with / as separator),
// so that the database still matches the files after the whole folder has been moved (e.g. a drive that got another letter).

const schemaVersion = 4;

export interface MediaRecord {
  id: number,
  fingerprint: string,
  size: number,
  // undefined if the file's location is unknown
  path: string | undefined,
  mtimeMs: number,
  addedAt: number,
  lastSeenAt: number,
}

export interface LibrarySegment {
  start: number,
  end?: number | undefined,
  name: string,
  tags: Record<string, string>,
}

export interface MediaSummary {
  mediaId: number,
  path: string,
  segmentCount: number,
  // How many times the file and its segments have been tagged (a segment with two tags counts twice)
  tagCount: number,
  // Tags of the file's segments
  tags: string[],
  // Tags of the whole file
  mediaTags: string[],
}

export interface LibraryTag {
  name: string,
  // How many segments and files have the tag. Tags with a category are kept when nothing has them anymore
  count: number,
  categoryId: number | undefined,
}

export interface TagCategory {
  id: number,
  name: string,
}

export interface RenameTagResult {
  numSegments: number,
  // The files with segments that had the tag (not files that only had it themselves, because that isn't stored in project files). missing: the file isn't at its stored path anymore
  media: { mediaId: number, path: string | undefined, missing: boolean }[],
}

export type TagSearchMode = 'all' | 'any';

export interface SearchQuery {
  tags?: string[] | undefined,
  mode?: TagSearchMode | undefined,
  text?: string | undefined,
  limit?: number | undefined,
}

export interface SearchResult {
  mediaId: number,
  mediaPath: string | undefined,
  missing: boolean,
  // undefined: the whole file was found by its own tags
  segmentIndex: number | undefined,
  start: number,
  end: number | undefined,
  name: string,
  // Tags of the segment (empty for a whole file)
  tags: string[],
  // Tags of the whole file
  mediaTags: string[],
}

// - unchanged: found by path, and the file looks unchanged
// - moved: found by fingerprint at another path, which doesn't exist anymore, so the path was updated
// - duplicate: found by fingerprint, but the file at the stored path also still exists (a copy). Both share the same record
// - updated: found by path, but the file content has changed, so the fingerprint was updated
// - new: not in the library before
export type ResolveStatus = 'unchanged' | 'moved' | 'duplicate' | 'updated' | 'new';

interface MediaRow {
  id: number,
  fingerprint: string,
  size: number,
  path: string | null,
  mtime_ms: number,
  added_at: number,
  last_seen_at: number,
}

const previewAutoPlayKey = 'previewAutoPlay';

// For LIKE '%...%' ESCAPE '\'
const escapeLike = (text: string) => text.replaceAll(/[%_\\]/g, (c) => `\\${c}`);

export function createMediaLibrary(dbPath: string, { rootDir, computeFingerprint = defaultComputeFingerprint, now = () => Date.now() }: {
  rootDir?: string | undefined,
  computeFingerprint?: (path: string) => Promise<string>,
  now?: () => number,
} = {}) {
  const db = new DatabaseSync(dbPath);

  // Files outside of rootDir keep their absolute path
  function toStoredPath(path: string) {
    if (rootDir == null) return path;
    const rel = relative(rootDir, path);
    if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return path;
    return rel.replaceAll(sep, '/');
  }
  const fromStoredPath = (path: string) => (rootDir == null || isAbsolute(path) ? path : join(rootDir, path));

  const mapMediaRow = (row: MediaRow): MediaRecord => ({
    id: row.id,
    fingerprint: row.fingerprint,
    size: row.size,
    path: row.path != null ? fromStoredPath(row.path) : undefined,
    mtimeMs: row.mtime_ms,
    addedAt: row.added_at,
    lastSeenAt: row.last_seen_at,
  });

  db.exec('PRAGMA foreign_keys = ON');
  if (dbPath !== ':memory:') db.exec('PRAGMA journal_mode = WAL');

  function transaction<T>(fn: () => T): T {
    db.exec('BEGIN');
    try {
      const ret = fn();
      db.exec('COMMIT');
      return ret;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function migrate() {
    const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
    if (version >= schemaVersion) return;

    transaction(() => {
      if (version < 1) {
        db.exec(`
          CREATE TABLE media (
            id INTEGER PRIMARY KEY,
            fingerprint TEXT NOT NULL UNIQUE,
            size INTEGER NOT NULL,
            path TEXT,
            mtime_ms INTEGER NOT NULL,
            added_at INTEGER NOT NULL,
            last_seen_at INTEGER NOT NULL
          );
          CREATE INDEX media_path ON media(path);

          CREATE TABLE segments (
            id INTEGER PRIMARY KEY,
            media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
            ord INTEGER NOT NULL,
            start REAL NOT NULL,
            "end" REAL,
            name TEXT NOT NULL,
            tags_json TEXT NOT NULL
          );
          CREATE INDEX segments_media_id ON segments(media_id);

          CREATE TABLE tags (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL UNIQUE COLLATE NOCASE
          );

          CREATE TABLE segment_tags (
            segment_id INTEGER NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
            tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
            PRIMARY KEY (segment_id, tag_id)
          );
          CREATE INDEX segment_tags_tag_id ON segment_tags(tag_id);
        `);
      }
      if (version < 2) {
        db.exec(`
          CREATE TABLE tag_categories (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL UNIQUE COLLATE NOCASE,
            ord INTEGER NOT NULL
          );
          ALTER TABLE tags ADD COLUMN category_id INTEGER REFERENCES tag_categories(id) ON DELETE SET NULL;
        `);
      }
      if (version < 3) {
        // Tags of whole files. Unlike the tags of segments, they are only kept here and not in project files
        db.exec(`
          CREATE TABLE media_tags (
            media_id INTEGER NOT NULL REFERENCES media(id) ON DELETE CASCADE,
            tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
            PRIMARY KEY (media_id, tag_id)
          );
          CREATE INDEX media_tags_tag_id ON media_tags(tag_id);
        `);
      }
      if (version < 4) {
        // State of the media manager that belongs to this library. Values are JSON
        db.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
      }
      // PRAGMA doesn't support parameters, and schemaVersion is a constant number
      // eslint-disable-next-line unicorn-js/no-unsafe-sqlite-interpolation
      db.exec(`PRAGMA user_version = ${schemaVersion}`);
    });
  }

  migrate();

  const getMediaRowByPath = (path: string) => db.prepare('SELECT * FROM media WHERE path = ?').get(toStoredPath(path)) as MediaRow | undefined;
  const getMediaRowByFingerprint = (fingerprint: string) => db.prepare('SELECT * FROM media WHERE fingerprint = ?').get(fingerprint) as MediaRow | undefined;
  const getMediaRowById = (id: number) => db.prepare('SELECT * FROM media WHERE id = ?').get(id) as MediaRow | undefined;

  function getMediaByPath(path: string) {
    const row = getMediaRowByPath(path);
    return row ? mapMediaRow(row) : undefined;
  }

  // A path belongs to only one record
  function setMediaPath(id: number, absPath: string) {
    const path = toStoredPath(absPath);
    db.prepare('UPDATE media SET path = NULL WHERE path = ? AND id != ?').run(path, id);
    db.prepare('UPDATE media SET path = ? WHERE id = ?').run(path, id);
  }

  // Finds the library record of a media file, adding it if it's new, and updating its path if it has been moved
  async function resolveMedia(path: string): Promise<{ media: MediaRecord, status: ResolveStatus }> {
    const fileStat = await stat(path);
    const { size } = fileStat;
    const mtimeMs = Math.round(fileStat.mtimeMs);
    const time = now();

    const byPath = getMediaRowByPath(path);
    if (byPath?.size === size && byPath.mtime_ms === mtimeMs) {
      db.prepare('UPDATE media SET last_seen_at = ? WHERE id = ?').run(time, byPath.id);
      return { media: mapMediaRow(getMediaRowById(byPath.id)!), status: 'unchanged' };
    }

    const fingerprint = await computeFingerprint(path);

    return transaction(() => {
      const byFingerprint = getMediaRowByFingerprint(fingerprint);

      if (byFingerprint != null) {
        if (byFingerprint.path != null && fromStoredPath(byFingerprint.path) === path) {
          db.prepare('UPDATE media SET mtime_ms = ?, last_seen_at = ? WHERE id = ?').run(mtimeMs, time, byFingerprint.id);
          return { media: mapMediaRow(getMediaRowById(byFingerprint.id)!), status: 'unchanged' as const };
        }
        // The same content exists at both places: a copy. Keep the original path, so the two don't keep taking over the record from each other
        if (byFingerprint.path != null && existsSync(fromStoredPath(byFingerprint.path))) {
          db.prepare('UPDATE media SET last_seen_at = ? WHERE id = ?').run(time, byFingerprint.id);
          return { media: mapMediaRow(getMediaRowById(byFingerprint.id)!), status: 'duplicate' as const };
        }
        setMediaPath(byFingerprint.id, path);
        db.prepare('UPDATE media SET mtime_ms = ?, last_seen_at = ? WHERE id = ?').run(mtimeMs, time, byFingerprint.id);
        return { media: mapMediaRow(getMediaRowById(byFingerprint.id)!), status: 'moved' as const };
      }

      if (byPath != null) {
        // Same path but the content has changed (e.g. the file was overwritten). Keep its segments, they most likely still apply
        db.prepare('UPDATE media SET fingerprint = ?, size = ?, mtime_ms = ?, last_seen_at = ? WHERE id = ?').run(fingerprint, size, mtimeMs, time, byPath.id);
        return { media: mapMediaRow(getMediaRowById(byPath.id)!), status: 'updated' as const };
      }

      const { lastInsertRowid } = db.prepare('INSERT INTO media (fingerprint, size, path, mtime_ms, added_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)').run(fingerprint, size, toStoredPath(path), mtimeMs, time, time);
      return { media: mapMediaRow(getMediaRowById(Number(lastInsertRowid))!), status: 'new' as const };
    });
  }

  function getSegments(mediaId: number): LibrarySegment[] {
    const rows = db.prepare('SELECT start, "end", name, tags_json FROM segments WHERE media_id = ? ORDER BY ord').all(mediaId) as { start: number, end: number | null, name: string, tags_json: string }[];
    return rows.map((row) => ({
      start: row.start,
      end: row.end ?? undefined,
      name: row.name,
      tags: JSON.parse(row.tags_json),
    }));
  }

  const getTagRow = (name: string) => db.prepare('SELECT id, name, category_id FROM tags WHERE name = ?').get(name) as { id: number, name: string, category_id: number | null } | undefined;

  // Adds the segment's simple tags to segment_tags. Must be called in a transaction
  function linkTags(segmentId: number | bigint, tags: Record<string, string> | undefined) {
    const insertTag = db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)');
    const insertSegmentTag = db.prepare('INSERT OR IGNORE INTO segment_tags (segment_id, tag_id) VALUES (?, ?)');
    for (const tagName of getSimpleTags(tags)) {
      insertTag.run(tagName);
      insertSegmentTag.run(segmentId, getTagRow(tagName)!.id);
    }
  }

  // Tags with a category are kept, so that they can still be chosen
  function removeUnusedTags() {
    db.exec('DELETE FROM tags WHERE category_id IS NULL AND id NOT IN (SELECT tag_id FROM segment_tags) AND id NOT IN (SELECT tag_id FROM media_tags)');
  }

  const parseTagsJson = (json: string) => (JSON.parse(json) as string[]).toSorted((a, b) => a.localeCompare(b));

  // Tags of the whole file
  function getMediaTags(mediaId: number) {
    const rows = db.prepare('SELECT t.name FROM media_tags mt JOIN tags t ON t.id = mt.tag_id WHERE mt.media_id = ?').all(mediaId) as { name: string }[];
    return rows.map(({ name }) => name).toSorted((a, b) => a.localeCompare(b));
  }

  function addMediaTags(mediaId: number, names: string[]) {
    transaction(() => {
      for (const nameIn of names) {
        const name = normalizeSimpleTag(nameIn);
        if (name == null) continue;
        db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(name);
        db.prepare('INSERT OR IGNORE INTO media_tags (media_id, tag_id) VALUES (?, ?)').run(mediaId, getTagRow(name)!.id);
      }
    });
  }

  function removeMediaTag(mediaId: number, name: string) {
    transaction(() => {
      db.prepare('DELETE FROM media_tags WHERE media_id = ? AND tag_id IN (SELECT id FROM tags WHERE name = ?)').run(mediaId, name);
      removeUnusedTags();
    });
  }

  // Must be called in a transaction
  function insertSegments(mediaId: number, segments: LibrarySegment[]) {
    const insertSegment = db.prepare('INSERT INTO segments (media_id, ord, start, "end", name, tags_json) VALUES (?, ?, ?, ?, ?, ?)');

    segments.forEach((segment, ord) => {
      const { lastInsertRowid: segmentId } = insertSegment.run(mediaId, ord, segment.start, segment.end ?? null, segment.name, JSON.stringify(segment.tags ?? {}));
      linkTags(segmentId, segment.tags);
    });
  }

  function replaceSegments(mediaId: number, segments: LibrarySegment[]) {
    transaction(() => {
      db.prepare('DELETE FROM segments WHERE media_id = ?').run(mediaId);
      insertSegments(mediaId, segments);
      removeUnusedTags();
    });
  }

  // Segment counts and tags of the files (that are in the library) among the given paths, e.g. the files of a folder
  function getMediaSummaries(paths: string[]): MediaSummary[] {
    const rows = db.prepare(`
      SELECT m.id AS media_id, m.path,
        (SELECT COUNT(*) FROM segments s WHERE s.media_id = m.id) AS segment_count,
        (SELECT COUNT(*) FROM segments s JOIN segment_tags st ON st.segment_id = s.id WHERE s.media_id = m.id)
          + (SELECT COUNT(*) FROM media_tags mt WHERE mt.media_id = m.id) AS tag_count,
        (SELECT json_group_array(DISTINCT t.name) FROM segments s JOIN segment_tags st ON st.segment_id = s.id JOIN tags t ON t.id = st.tag_id WHERE s.media_id = m.id) AS tags_json,
        (SELECT json_group_array(t.name) FROM media_tags mt JOIN tags t ON t.id = mt.tag_id WHERE mt.media_id = m.id) AS media_tags_json
      FROM media m
      WHERE m.path IN (SELECT value FROM json_each(?))
    `).all(JSON.stringify(paths.map((path) => toStoredPath(path)))) as { media_id: number, path: string, segment_count: number, tag_count: number, tags_json: string, media_tags_json: string }[];

    return rows.map((row) => ({
      mediaId: row.media_id,
      path: fromStoredPath(row.path),
      segmentCount: row.segment_count,
      tagCount: row.tag_count,
      tags: parseTagsJson(row.tags_json),
      mediaTags: parseTagsJson(row.media_tags_json),
    }));
  }

  function listTags(): LibraryTag[] {
    const rows = db.prepare(`
      SELECT t.name, t.category_id,
        (SELECT COUNT(*) FROM segment_tags st WHERE st.tag_id = t.id) + (SELECT COUNT(*) FROM media_tags mt WHERE mt.tag_id = t.id) AS count
      FROM tags t
      ORDER BY count DESC, t.name
    `).all() as { name: string, count: number, category_id: number | null }[];
    return rows.map(({ name, count, category_id: categoryId }) => ({ name, count, categoryId: categoryId ?? undefined }));
  }

  function listTagCategories(): TagCategory[] {
    const rows = db.prepare('SELECT id, name FROM tag_categories ORDER BY ord, id').all() as { id: number, name: string }[];
    return rows.map(({ id, name }) => ({ id, name }));
  }

  // Returns the existing category if there is already one with that name
  function createTagCategory(nameIn: string): TagCategory {
    const name = nameIn.trim();
    if (name === '') throw new Error('Category name is empty');
    db.prepare('INSERT OR IGNORE INTO tag_categories (name, ord) VALUES (?, (SELECT COALESCE(MAX(ord), -1) + 1 FROM tag_categories))').run(name);
    const row = db.prepare('SELECT id, name FROM tag_categories WHERE name = ?').get(name) as { id: number, name: string };
    return { id: row.id, name: row.name };
  }

  // Throws if another category has that name
  function renameTagCategory(id: number, nameIn: string) {
    const name = nameIn.trim();
    if (name === '') throw new Error('Category name is empty');
    db.prepare('UPDATE tag_categories SET name = ? WHERE id = ?').run(name, id);
  }

  // The category's tags become uncategorized
  function deleteTagCategory(id: number) {
    transaction(() => {
      db.prepare('DELETE FROM tag_categories WHERE id = ?').run(id);
      removeUnusedTags();
    });
  }

  function reorderTagCategories(ids: number[]) {
    transaction(() => {
      const update = db.prepare('UPDATE tag_categories SET ord = ? WHERE id = ?');
      ids.forEach((id, ord) => update.run(ord, id));
    });
  }

  // The tag can be one that hasn't been saved with any segment or file yet. null: uncategorized
  function setTagCategory(tagName: string, categoryId: number | null) {
    transaction(() => {
      db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(tagName);
      db.prepare('UPDATE tags SET category_id = ? WHERE name = ?').run(categoryId, tagName);
      removeUnusedTags();
    });
  }

  // Renames a tag of segments and files, in all files or only in one file (mediaId). If there is already a tag with the new name, the two become one.
  function renameTag({ oldName, newName, mediaId }: { oldName: string, newName: string, mediaId?: number | undefined }): RenameTagResult {
    const [parsedName, ...rest] = parseSimpleTagsInput(newName);
    if (parsedName !== newName || rest.length > 0) throw new Error('Invalid tag name');

    return transaction(() => {
      const oldTag = getTagRow(oldName);
      if (oldTag == null) return { numSegments: 0, media: [] };

      const segments = db.prepare(`
        SELECT s.id, s.media_id, s.tags_json
        FROM segments s JOIN segment_tags st ON st.segment_id = s.id
        WHERE st.tag_id = :tagId AND (:mediaId IS NULL OR s.media_id = :mediaId)
      `).all({ tagId: oldTag.id, mediaId: mediaId ?? null }) as { id: number, media_id: number, tags_json: string }[];

      if (mediaId == null) {
        const newTag = getTagRow(newName);
        if (newTag == null || newTag.id === oldTag.id) {
          db.prepare('UPDATE tags SET name = ? WHERE id = ?').run(newName, oldTag.id);
        } else {
          db.prepare('UPDATE tags SET category_id = ? WHERE id = ?').run(newTag.category_id ?? oldTag.category_id, newTag.id);
          // The tag can already be there, if a file had both. What's left is removed together with the old tag
          db.prepare('UPDATE OR IGNORE media_tags SET tag_id = ? WHERE tag_id = ?').run(newTag.id, oldTag.id);
          // Also removes it from segment_tags and media_tags
          db.prepare('DELETE FROM tags WHERE id = ?').run(oldTag.id);
        }
      } else if (!isSameSimpleTag(oldName, newName)) {
        const { changes } = db.prepare('DELETE FROM media_tags WHERE media_id = ? AND tag_id = ?').run(mediaId, oldTag.id);
        if (Number(changes) > 0) {
          db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(newName);
          db.prepare('INSERT OR IGNORE INTO media_tags (media_id, tag_id) VALUES (?, ?)').run(mediaId, getTagRow(newName)!.id);
        }
      }

      for (const segment of segments) {
        const tags = renameSimpleTag(JSON.parse(segment.tags_json) as Record<string, string>, oldName, newName);
        db.prepare('UPDATE segments SET tags_json = ? WHERE id = ?').run(JSON.stringify(tags), segment.id);
        db.prepare('DELETE FROM segment_tags WHERE segment_id = ?').run(segment.id);
        linkTags(segment.id, tags);
      }
      removeUnusedTags();

      const media = [...new Set(segments.map((segment) => segment.media_id))].map((id) => {
        const { path: storedPath } = getMediaRowById(id)!;
        const path = storedPath != null ? fromStoredPath(storedPath) : undefined;
        return { mediaId: id, path, missing: path == null || !existsSync(path) };
      });
      return { numSegments: segments.length, media };
    });
  }

  // A segment also has the tags of its file, but it's only found if at least one of the tags is its own.
  // Files whose own tags match are found too, as one result for the whole file (only when searching by tags).
  function searchSegments({ tags = [], mode = 'all', text, limit = 5000 }: SearchQuery): SearchResult[] {
    const trimmedText = text?.trim() ?? '';
    const pattern = `%${escapeLike(trimmedText)}%`;
    const numDistinctTags = new Set(tags.map((tag) => tag.toLowerCase())).size;

    // Each condition is skipped when its parameter is empty, so that the query is always the same
    const rows = db.prepare(`
      WITH search_tags AS (
        SELECT id FROM tags WHERE name IN (SELECT value FROM json_each(:tagsJson))
      ), results AS (
        SELECT s.media_id, s.ord, s.start, s."end", s.name, s.tags_json
        FROM segments s JOIN media m ON m.id = s.media_id
        WHERE (:numTags = 0 OR (
            s.id IN (SELECT segment_id FROM segment_tags WHERE tag_id IN (SELECT id FROM search_tags))
            AND (:mode = 'any' OR :numTags = (
              SELECT COUNT(*) FROM search_tags t
              WHERE EXISTS (SELECT 1 FROM segment_tags st WHERE st.segment_id = s.id AND st.tag_id = t.id)
                OR EXISTS (SELECT 1 FROM media_tags mt WHERE mt.media_id = s.media_id AND mt.tag_id = t.id)
            ))
          ))
          AND (:text = '' OR s.name LIKE :pattern ESCAPE :escapeChar OR m.path LIKE :pattern ESCAPE :escapeChar)
        UNION ALL
        SELECT m.id, NULL, 0, NULL, '', '{}'
        FROM media m
        WHERE m.id IN (
            SELECT media_id FROM media_tags WHERE tag_id IN (SELECT id FROM search_tags)
            GROUP BY media_id
            HAVING :mode = 'any' OR COUNT(*) = :numTags
          )
          AND (:text = '' OR m.path LIKE :pattern ESCAPE :escapeChar)
      )
      SELECT r.*, m.path,
        (SELECT json_group_array(t.name) FROM media_tags mt JOIN tags t ON t.id = mt.tag_id WHERE mt.media_id = m.id) AS media_tags_json
      FROM results r JOIN media m ON m.id = r.media_id
      -- The whole file (NULL) comes before its segments
      ORDER BY m.path, m.id, r.ord
      LIMIT :limit
    `).all({
      numTags: numDistinctTags,
      tagsJson: JSON.stringify(tags),
      mode,
      text: trimmedText,
      pattern,
      escapeChar: '\\',
      limit,
    }) as { media_id: number, path: string | null, ord: number | null, start: number, end: number | null, name: string, tags_json: string, media_tags_json: string }[];

    const existsByPath = new Map<string, boolean>();
    const pathExists = (path: string) => {
      let exists = existsByPath.get(path);
      if (exists == null) {
        exists = existsSync(path);
        existsByPath.set(path, exists);
      }
      return exists;
    };

    return rows.map((row) => ({
      mediaId: row.media_id,
      mediaPath: row.path != null ? fromStoredPath(row.path) : undefined,
      missing: row.path == null || !pathExists(fromStoredPath(row.path)),
      segmentIndex: row.ord ?? undefined,
      start: row.start,
      end: row.end ?? undefined,
      name: row.name,
      tags: getSimpleTags(JSON.parse(row.tags_json)),
      mediaTags: parseTagsJson(row.media_tags_json),
    }));
  }

  // Library files whose stored path doesn't exist anymore
  function getMissingMedia() {
    const rows = db.prepare('SELECT * FROM media').all() as unknown as MediaRow[];
    return rows.filter((row) => row.path == null || !existsSync(fromStoredPath(row.path))).map((row) => mapMediaRow(row));
  }

  // Looks for missing library files among the given files (e.g. all files in a folder and its subfolders), and updates their paths.
  // Only files with the same size as a missing file are read, so this is fast.
  async function relocateMissingMedia(candidatePaths: string[]) {
    const missing = getMissingMedia();
    const missingBySize = new Map<number, MediaRecord[]>();
    for (const media of missing) missingBySize.set(media.size, [...(missingBySize.get(media.size) ?? []), media]);

    const relocated: { mediaId: number, oldPath: string | undefined, newPath: string }[] = [];
    for (const path of candidatePaths) {
      if (missingBySize.size === 0) break;
      let fileStat;
      try {
        // eslint-disable-next-line no-await-in-loop
        fileStat = await stat(path);
      } catch {
        continue;
      }
      const candidates = missingBySize.get(fileStat.size);
      if (candidates == null || getMediaRowByPath(path) != null) continue;

      let fingerprint: string;
      try {
        // eslint-disable-next-line no-await-in-loop
        fingerprint = await computeFingerprint(path);
      } catch {
        continue;
      }
      const match = candidates.find((media) => media.fingerprint === fingerprint);
      if (match == null) continue;

      transaction(() => {
        setMediaPath(match.id, path);
        db.prepare('UPDATE media SET mtime_ms = ?, last_seen_at = ? WHERE id = ?').run(Math.round(fileStat.mtimeMs), now(), match.id);
      });
      relocated.push({ mediaId: match.id, oldPath: match.path, newPath: path });

      const remaining = candidates.filter((media) => media !== match);
      if (remaining.length > 0) missingBySize.set(fileStat.size, remaining);
      else missingBySize.delete(fileStat.size);
    }

    return { relocated, numMissing: missing.length - relocated.length };
  }

  // Copies the files that are inside rootDir (with their segments and tags) from another library, e.g. an older library that kept all folders in one database.
  // Files that are already in this library are left out. Returns the number of files that were copied
  function importFromLibrary(otherDbPath: string) {
    if (rootDir == null) return 0;
    const otherDb = new DatabaseSync(otherDbPath, { readOnly: true });
    try {
      const otherRows = otherDb.prepare('SELECT * FROM media WHERE path IS NOT NULL').all() as unknown as MediaRow[];
      const getOtherSegments = otherDb.prepare('SELECT start, "end", name, tags_json FROM segments WHERE media_id = ? ORDER BY ord');

      return transaction(() => {
        let numImported = 0;
        for (const row of otherRows) {
          // Only absolute paths inside rootDir
          if (row.path == null || !isAbsolute(row.path)) continue;
          const storedPath = toStoredPath(row.path);
          if (isAbsolute(storedPath) || getMediaRowByFingerprint(row.fingerprint) != null || getMediaRowByPath(row.path) != null) continue;

          const { lastInsertRowid } = db.prepare('INSERT INTO media (fingerprint, size, path, mtime_ms, added_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(row.fingerprint, row.size, storedPath, row.mtime_ms, row.added_at, row.last_seen_at);
          const segments = (getOtherSegments.all(row.id) as { start: number, end: number | null, name: string, tags_json: string }[])
            .map((segment) => ({ start: segment.start, end: segment.end ?? undefined, name: segment.name, tags: JSON.parse(segment.tags_json) }));
          insertSegments(Number(lastInsertRowid), segments);
          numImported += 1;
        }
        return numImported;
      });
    } finally {
      otherDb.close();
    }
  }

  // Whether previews start playing by themselves: as the user last left the preview, playing or paused
  function getPreviewAutoPlay() {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(previewAutoPlayKey) as { value: string } | undefined;
    return row == null || JSON.parse(row.value) !== false;
  }

  function setPreviewAutoPlay(autoPlay: boolean) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(previewAutoPlayKey, JSON.stringify(autoPlay));
  }

  return {
    getPreviewAutoPlay,
    setPreviewAutoPlay,
    resolveMedia,
    getMediaByPath,
    getSegments,
    replaceSegments,
    getMediaTags,
    addMediaTags,
    removeMediaTag,
    getMediaSummaries,
    listTags,
    listTagCategories,
    createTagCategory,
    renameTagCategory,
    deleteTagCategory,
    reorderTagCategories,
    setTagCategory,
    renameTag,
    searchSegments,
    getMissingMedia,
    relocateMissingMedia,
    // After the file has been renamed
    setMediaPath,
    importFromLibrary,
    close: () => db.close(),
  };
}

export type MediaLibrary = ReturnType<typeof createMediaLibrary>;
