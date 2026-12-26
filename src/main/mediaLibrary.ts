import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

import { getSimpleTags } from '../common/simpleTags.js';
import { computeFingerprint as defaultComputeFingerprint } from './fingerprint.js';


// The media library ("Media manager") keeps the segments and tags of media files in a database,
// so that they can be searched across all files, and so that a file is recognized (by its fingerprint) after it has been moved.
// With a rootDir, the paths of the files inside it are stored relative to it (with / as separator),
// so that the database still matches the files after the whole folder has been moved (e.g. a drive that got another letter).

const schemaVersion = 1;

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
  // How many times the file's segments have been tagged (a segment with two tags counts twice)
  tagCount: number,
  tags: string[],
}

export interface LibraryTag {
  name: string,
  count: number,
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
  segmentIndex: number,
  start: number,
  end: number | undefined,
  name: string,
  tags: string[],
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

  // Must be called in a transaction
  function insertSegments(mediaId: number, segments: LibrarySegment[]) {
    const insertSegment = db.prepare('INSERT INTO segments (media_id, ord, start, "end", name, tags_json) VALUES (?, ?, ?, ?, ?, ?)');
    const insertTag = db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)');
    const getTagId = db.prepare('SELECT id FROM tags WHERE name = ?');
    const insertSegmentTag = db.prepare('INSERT OR IGNORE INTO segment_tags (segment_id, tag_id) VALUES (?, ?)');

    segments.forEach((segment, ord) => {
      const { lastInsertRowid: segmentId } = insertSegment.run(mediaId, ord, segment.start, segment.end ?? null, segment.name, JSON.stringify(segment.tags ?? {}));
      for (const tagName of getSimpleTags(segment.tags)) {
        insertTag.run(tagName);
        const { id: tagId } = getTagId.get(tagName) as { id: number };
        insertSegmentTag.run(segmentId, tagId);
      }
    });
  }

  function replaceSegments(mediaId: number, segments: LibrarySegment[]) {
    transaction(() => {
      db.prepare('DELETE FROM segments WHERE media_id = ?').run(mediaId);
      insertSegments(mediaId, segments);
      db.exec('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM segment_tags)');
    });
  }

  // Segment counts and tags of the files (that are in the library) among the given paths, e.g. the files of a folder
  function getMediaSummaries(paths: string[]): MediaSummary[] {
    const rows = db.prepare(`
      SELECT m.id AS media_id, m.path,
        (SELECT COUNT(*) FROM segments s WHERE s.media_id = m.id) AS segment_count,
        (SELECT COUNT(*) FROM segments s JOIN segment_tags st ON st.segment_id = s.id WHERE s.media_id = m.id) AS tag_count,
        (SELECT json_group_array(DISTINCT t.name) FROM segments s JOIN segment_tags st ON st.segment_id = s.id JOIN tags t ON t.id = st.tag_id WHERE s.media_id = m.id) AS tags_json
      FROM media m
      WHERE m.path IN (SELECT value FROM json_each(?))
    `).all(JSON.stringify(paths.map((path) => toStoredPath(path)))) as { media_id: number, path: string, segment_count: number, tag_count: number, tags_json: string }[];

    return rows.map((row) => ({
      mediaId: row.media_id,
      path: fromStoredPath(row.path),
      segmentCount: row.segment_count,
      tagCount: row.tag_count,
      tags: (JSON.parse(row.tags_json) as string[]).toSorted((a, b) => a.localeCompare(b)),
    }));
  }

  function listTags(): LibraryTag[] {
    const rows = db.prepare(`
      SELECT t.name, COUNT(st.segment_id) AS count
      FROM tags t JOIN segment_tags st ON st.tag_id = t.id
      GROUP BY t.id
      ORDER BY count DESC, t.name
    `).all() as unknown as LibraryTag[];
    return rows.map(({ name, count }) => ({ name, count }));
  }

  function searchSegments({ tags = [], mode = 'all', text, limit = 5000 }: SearchQuery): SearchResult[] {
    const trimmedText = text?.trim() ?? '';
    const pattern = `%${escapeLike(trimmedText)}%`;
    const numDistinctTags = new Set(tags.map((tag) => tag.toLowerCase())).size;

    // Each condition is skipped when its parameter is empty, so that the query is always the same
    const rows = db.prepare(`
      SELECT m.id AS media_id, m.path, s.ord, s.start, s."end", s.name, s.tags_json
      FROM segments s JOIN media m ON m.id = s.media_id
      WHERE (:numTags = 0 OR s.id IN (
          SELECT st.segment_id FROM segment_tags st JOIN tags t ON t.id = st.tag_id
          WHERE t.name IN (SELECT value FROM json_each(:tagsJson))
          GROUP BY st.segment_id
          HAVING :mode = 'any' OR COUNT(DISTINCT t.id) = :numTags
        ))
        AND (:text = '' OR s.name LIKE :pattern ESCAPE :escapeChar OR m.path LIKE :pattern ESCAPE :escapeChar)
      ORDER BY m.path, s.ord
      LIMIT :limit
    `).all({
      numTags: numDistinctTags,
      tagsJson: JSON.stringify(tags),
      mode,
      text: trimmedText,
      pattern,
      escapeChar: '\\',
      limit,
    }) as { media_id: number, path: string | null, ord: number, start: number, end: number | null, name: string, tags_json: string }[];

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
      segmentIndex: row.ord,
      start: row.start,
      end: row.end ?? undefined,
      name: row.name,
      tags: getSimpleTags(JSON.parse(row.tags_json)),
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

  return {
    resolveMedia,
    getMediaByPath,
    getSegments,
    replaceSegments,
    getMediaSummaries,
    listTags,
    searchSegments,
    getMissingMedia,
    relocateMissingMedia,
    importFromLibrary,
    close: () => db.close(),
  };
}

export type MediaLibrary = ReturnType<typeof createMediaLibrary>;
