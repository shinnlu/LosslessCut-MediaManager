import i18n from 'i18next';
import pMap from 'p-map';

import { readFileFfprobeMeta } from '../ffmpeg';
import { isExecaError } from '../util';
import { dirname, extname, join } from './path';
import { getAudioStreams, getRealVideoStreams, isAudioDefinitelyNotSupported, willPlayerProperlyHandleVideo } from './streams';

const { readdir } = window.require('node:fs/promises');

const progressIntervalMs = 200;

// Like `readDirRecursively`, but can be aborted, reports progress, doesn't fail on folders that can't be read,
// and uses the directory entries' types instead of an `lstat` for each file, which is much faster for big folders.
export async function listFilesRecursively(dirPath: string, { signal, onProgress, excludedDirNames }: {
  signal?: AbortSignal | undefined,
  onProgress?: (numFiles: number) => void,
  // Subfolders with these names (and everything in them) are left out
  excludedDirNames?: ReadonlySet<string> | undefined,
} = {}) {
  const files: string[] = [];
  const dirsToRead = [dirPath];
  let lastProgressReportAt = 0;

  while (dirsToRead.length > 0) {
    signal?.throwIfAborted();
    const dir = dirsToRead.shift()!;

    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err) {
      console.warn('Cannot read folder', dir, err);
      continue;
    }

    for (const entry of entries) {
      const entryPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (excludedDirNames?.has(entry.name)) console.log('Skipping excluded folder', entryPath);
        else dirsToRead.push(entryPath);
      } else if (entry.isFile()) {
        files.push(entryPath);
      }
    }

    const now = Date.now();
    if (now - lastProgressReportAt < progressIntervalMs) continue;
    lastProgressReportAt = now;
    onProgress?.(files.length);
  }

  return files.toSorted((a, b) => a.localeCompare(b));
}

export interface UnsupportedFile {
  path: string,
  reason: string,
}

// Files with these extensions are never videos, so we don't need to run ffprobe on them.
// Images are the most important: ffprobe reads them as a single frame video (e.g. mjpeg), which the player can't play.
const skippedExtensions = new Set([
  'jpg', 'jpeg', 'jpe', 'jfif', 'png', 'apng', 'gif', 'bmp', 'webp', 'avif', 'heic', 'heif', 'tif', 'tiff', 'svg', 'ico', 'psd', 'jxl',
  'raw', 'arw', 'cr2', 'cr3', 'nef', 'nrw', 'orf', 'rw2', 'raf', 'dng', 'srw', 'pef', 'xmp', 'thm', 'lrv',
  'txt', 'md', 'nfo', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'json', 'xml', 'html', 'htm', 'ini', 'log', 'llc', 'edl', 'cue',
  'srt', 'ass', 'ssa', 'vtt', 'sub', 'idx', 'sup', 'lrc',
  'zip', 'rar', '7z', 'gz', 'tar', 'iso', 'exe', 'dll', 'msi', 'lnk', 'url', 'db', 'ds_store', 'torrent', 'part', 'crdownload', 'tmp',
]);

function isSkippedFile(path: string) {
  return skippedExtensions.has(extname(path).slice(1).toLowerCase());
}

// Image formats that ffprobe can read, e.g. image2, jpeg_pipe, png_pipe, webp_pipe
function isImageFormat(formatName: string) {
  return formatName.split(',').some((name) => name === 'image2' || name === 'gif' || name.endsWith('_pipe'));
}

// Files with these extensions should be media files, so if ffprobe can't read them, they are reported (e.g. a corrupt file).
// Other files that ffprobe can't read are just not media files.
const mediaExtensions = new Set([
  'mp4', 'm4v', 'mov', 'qt', 'mkv', 'webm', 'avi', 'divx', 'xvid', 'wmv', 'asf', 'flv', 'f4v', 'mpg', 'mpeg', 'mpe', 'm1v', 'm2v', 'vob', 'ts', 'mts', 'm2ts', 'm2t', 'tod', 'mod',
  '3gp', '3g2', 'ogv', 'ogm', 'rm', 'rmvb', 'dv', 'mxf', 'y4m', 'h264', 'h265', 'hevc', '264', '265', 'insv', 'braw',
  'mp3', 'm4a', 'aac', 'flac', 'wav', 'aif', 'aiff', 'ogg', 'oga', 'opus', 'wma', 'ac3', 'eac3', 'dts', 'mka', 'ape', 'amr', 'alac', 'wv',
]);

export function isMediaFile(path: string) {
  return mediaExtensions.has(extname(path).slice(1).toLowerCase());
}

// The reason from ffprobe's output, e.g. "Invalid data found when processing input"
function getFfprobeErrorReason(err: unknown, path: string) {
  const execaError = err instanceof Error && isExecaError(err.cause) ? err.cause : err;
  if (isExecaError(execaError)) {
    if (execaError.isTerminated) return i18n.t('Timed out');
    const stderr = typeof execaError.stderr === 'string' ? execaError.stderr : '';
    const lastLine = stderr.split(/\r?\n/).map((line) => line.trim()).findLast((line) => line !== '');
    // ffprobe prefixes the error with the file path
    if (lastLine != null) return lastLine.startsWith(`${path}: `) ? lastLine.slice(path.length + 2) : lastLine;
  }
  return err instanceof Error ? err.message : String(err);
}

type CheckResult = { type: 'skip' } | { type: 'unsupported', reason: string } | { type: 'unreadable', reason: string } | { type: 'supported' };

// Lower than the default, so that a file that ffprobe can't read doesn't hold up the scan for long
const ffprobeTimeoutMs = 10_000;
// Upper limit for checking one file, in case ffprobe's result never arrives (it runs in the main process).
// Longer than ffprobeTimeoutMs, so that ffprobe normally times out first.
const perFileTimeoutMs = 20_000;
// Files that take longer than this are logged
const slowFileMs = 5000;

// Check with ffprobe, using the same rules as when opening a file
async function checkFileWithFfprobe({ path, hevcPlaybackSupported, isMasBuild }: {
  path: string,
  hevcPlaybackSupported: boolean,
  isMasBuild: boolean,
}): Promise<CheckResult> {
  let meta;
  try {
    meta = await readFileFfprobeMeta(path, { timeout: ffprobeTimeoutMs });
  } catch (err) {
    // Not a media file, or a corrupt one
    console.warn('ffprobe could not read file', path, err);
    return isMediaFile(path) ? { type: 'unreadable', reason: getFfprobeErrorReason(err, path) } : { type: 'skip' };
  }
  const { streams, format } = meta;

  if (isImageFormat(format.format_name)) return { type: 'skip' };

  const videoStreams = getRealVideoStreams(streams);
  const hasVideo = videoStreams.length > 0;
  const hasAudio = getAudioStreams(streams).length > 0;
  if (!hasVideo && !hasAudio) return { type: 'skip' };
  // A single frame "video" without audio is a picture
  if (!hasAudio && videoStreams.every((s) => s.nb_frames === '1')) return { type: 'skip' };

  if (!willPlayerProperlyHandleVideo({ streams, hevcPlaybackSupported, isMasBuild })) {
    return { type: 'unsupported', reason: i18n.t('Video codec not supported: {{codecs}}', { codecs: videoStreams.map((s) => s.codec_name).join(', ') }) };
  }
  if (isAudioDefinitelyNotSupported(streams)) {
    return { type: 'unsupported', reason: i18n.t('Audio codec not supported: {{codecs}}', { codecs: getAudioStreams(streams).map((s) => s.codec_name).join(', ') }) };
  }
  return { type: 'supported' };
}

// ffprobe runs in separate processes, so many can run at once
const ffprobeConcurrency = 8;

class SkippedError extends Error {
  constructor() {
    super('Skipped');
    this.name = 'SkippedError';
  }
}

class FileTimeoutError extends Error {
  constructor() {
    super('Timed out');
    this.name = 'FileTimeoutError';
  }
}

export interface ScanResult {
  unsupportedFiles: UnsupportedFile[],
  // Files that were skipped by the user, timed out, or could not be checked because of an error
  skippedFiles: UnsupportedFile[],
  // Media files that ffprobe could not read, e.g. corrupt files
  unreadableFiles: UnsupportedFile[],
  aborted: boolean,
}

export interface DirScanResult {
  unsupportedFiles: UnsupportedFile[],
  unreadableFiles: UnsupportedFile[],
  skippedFiles: UnsupportedFile[],
}

// Checks the files with ffprobe. If the scan is aborted, returns what was found until then, with `aborted: true`
export async function findUnsupportedFiles({ filePaths: allFilePaths, hevcPlaybackSupported, isMasBuild, onProgress, onSlowestFileChange, onDirCompleted, signal }: {
  filePaths: string[],
  hevcPlaybackSupported: boolean,
  isMasBuild: boolean,
  onProgress?: (progress: number) => void,
  // Called with the file that has been checked for the longest time, so the user can see which file holds up the scan, and a function to skip it
  onSlowestFileChange?: (slowest: { path: string, skip: () => void } | undefined) => void,
  // Called when all files directly in a folder have been checked (e.g. to remember it, so it doesn't need to be scanned again)
  onDirCompleted?: (dir: string, result: DirScanResult) => void,
  signal?: AbortSignal | undefined,
}): Promise<ScanResult> {
  const startedAt = Date.now();
  const filePaths = allFilePaths.filter((path) => !isSkippedFile(path));
  console.log(`Scanning ${filePaths.length} files (${allFilePaths.length - filePaths.length} skipped by extension)`);

  const unsupported = new Map<string, string>();
  const skipped = new Map<string, string>();
  const unreadable = new Map<string, string>();

  // Files left to check in each folder
  const filesByDir = new Map<string, string[]>();
  for (const path of allFilePaths) {
    const dir = dirname(path);
    if (!filesByDir.has(dir)) filesByDir.set(dir, []);
    if (!isSkippedFile(path)) filesByDir.get(dir)!.push(path);
  }
  const remainingByDir = new Map([...filesByDir].map(([dir, paths]) => [dir, paths.length]));

  const completeDir = (dir: string) => {
    const paths = filesByDir.get(dir) ?? [];
    const toList = (map: Map<string, string>) => paths.flatMap((path): UnsupportedFile[] => {
      const reason = map.get(path);
      return reason != null ? [{ path, reason }] : [];
    });
    onDirCompleted?.(dir, { unsupportedFiles: toList(unsupported), unreadableFiles: toList(unreadable), skippedFiles: toList(skipped) });
  };

  // Folders with only files that we don't need to check (e.g. pictures) are completed already
  for (const [dir, remaining] of remainingByDir) {
    if (remaining === 0) completeDir(dir);
  }

  const onFileChecked = (path: string) => {
    const dir = dirname(path);
    const remaining = (remainingByDir.get(dir) ?? 1) - 1;
    remainingByDir.set(dir, remaining);
    if (remaining === 0) completeDir(dir);
  };

  let done = 0;
  // Throttled, because each update re-renders the whole app, which can make the UI (e.g. the Abort button) unresponsive
  let lastProgressReportAt = 0;
  const reportProgress = () => {
    const now = Date.now();
    if (now - lastProgressReportAt < progressIntervalMs) return;
    lastProgressReportAt = now;
    onProgress?.(done / Math.max(1, filePaths.length));
  };

  // Files being checked, oldest first (a Map keeps insertion order)
  const activeFiles = new Map<string, AbortController>();
  let slowestFile: string | undefined;
  const updateSlowestFile = () => {
    const [newSlowest] = activeFiles;
    const newSlowestFile = newSlowest?.[0];
    if (newSlowestFile === slowestFile) return;
    slowestFile = newSlowestFile;
    onSlowestFileChange?.(newSlowest && { path: newSlowest[0], skip: () => newSlowest[1].abort(new SkippedError()) });
  };

  async function checkFile(path: string) {
    const fileStartedAt = Date.now();
    console.debug('Checking', path);

    const fileAbortController = new AbortController();
    const { promise: stopPromise, reject: stop } = Promise.withResolvers<never>();
    stopPromise.catch(() => undefined);
    fileAbortController.signal.addEventListener('abort', () => stop(new SkippedError()), { once: true });
    const watchdog = setTimeout(() => stop(new FileTimeoutError()), perFileTimeoutMs);

    activeFiles.set(path, fileAbortController);
    updateSlowestFile();
    // false if the scan was aborted while checking this file
    let checked = true;
    try {
      // ffprobe can't be stopped, so don't wait for it when skipping or timing out (ffprobe will time out by itself)
      const result = await Promise.race([checkFileWithFfprobe({ path, hevcPlaybackSupported, isMasBuild }), stopPromise]);
      if (result.type === 'unsupported') unsupported.set(path, result.reason);
      else if (result.type === 'unreadable') unreadable.set(path, result.reason);
    } catch (err) {
      if (signal?.aborted) {
        checked = false;
        throw err;
      }
      if (err instanceof SkippedError) {
        console.log('User skipped file', path);
        skipped.set(path, i18n.t('Skipped'));
      } else if (err instanceof FileTimeoutError) {
        console.warn('Timed out while checking file', path);
        skipped.set(path, i18n.t('Timed out'));
      } else {
        // Don't let one file stop the whole scan
        console.error('Failed to check file', path, err);
        skipped.set(path, err instanceof Error ? err.message : String(err));
      }
    } finally {
      clearTimeout(watchdog);
      activeFiles.delete(path);
      updateSlowestFile();
      done += 1;
      reportProgress();
      if (checked && !signal?.aborted) onFileChecked(path);

      const elapsedMs = Date.now() - fileStartedAt;
      if (elapsedMs >= slowFileMs) console.warn(`Checking took ${elapsedMs} ms`, path);
      else console.debug(`Checked in ${elapsedMs} ms`, path);
    }
  }

  let aborted = false;
  try {
    await pMap(filePaths, checkFile, { concurrency: ffprobeConcurrency, ...(signal && { signal }) });
  } catch (err) {
    if (!signal?.aborted) throw err;
    aborted = true;
  }

  // Keep the order of the folder listing
  const toList = (map: Map<string, string>) => filePaths.flatMap((path): UnsupportedFile[] => {
    const reason = map.get(path);
    return reason != null ? [{ path, reason }] : [];
  });
  const result = { unsupportedFiles: toList(unsupported), skippedFiles: toList(skipped), unreadableFiles: toList(unreadable), aborted };
  console.log(`Scan ${aborted ? 'aborted' : 'finished'} in ${((Date.now() - startedAt) / 1000).toFixed(1)} s: ${done}/${filePaths.length} files checked, ${result.unsupportedFiles.length} unsupported, ${result.skippedFiles.length} skipped, ${result.unreadableFiles.length} unreadable`);
  return result;
}
