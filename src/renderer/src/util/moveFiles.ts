import i18n from 'i18next';

import { join, parse, resolve } from './path';

const { rename, copyFile, unlink, access, constants: { COPYFILE_EXCL } } = window.require('node:fs/promises');

const isWindows = window.process.platform === 'win32';

function normalizeDir(dir: string) {
  const resolved = resolve(dir);
  return isWindows ? resolved.toLowerCase() : resolved;
}

async function pathExists(path: string) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

// Returns `dir/name.ext`, or if that exists, `dir/name (1).ext`, `dir/name (2).ext` etc.
export async function getAvailablePath(dir: string, fileName: string) {
  const { name, ext } = parse(fileName);
  let candidate = join(dir, fileName);
  for (let i = 1; await pathExists(candidate); i += 1) {
    candidate = join(dir, `${name} (${i})${ext}`);
  }
  return candidate;
}

async function moveFile(from: string, to: string) {
  try {
    await rename(from, to);
  } catch (err) {
    // rename doesn't work across drives
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
    await copyFile(from, to, COPYFILE_EXCL);
    await unlink(from);
  }
}

// Renames (or moves, also to another drive) all the files or none. Nothing is overwritten.
// Goes through temporary names, so that files can swap names (e.g. -1 and -cover) and only the case can change
export async function renameFiles(renames: { from: string, to: string }[]) {
  const fromPaths = new Set(renames.map(({ from }) => from.toLowerCase()));
  for (const { to } of renames) {
    // The names are checked again, because files may have changed since the user saw them
    if (!fromPaths.has(to.toLowerCase()) && await pathExists(to)) throw new Error(i18n.t('A file with this name already exists: {{name}}', { name: parse(to).base }));
  }

  const withTemp = renames.map((item, i) => ({ ...item, temp: `${item.to}.${Date.now()}-${i}.renaming` }));
  const done: { from: string, to: string }[] = [];
  try {
    for (const { from, temp } of withTemp) {
      await moveFile(from, temp);
      done.push({ from, to: temp });
    }
    for (const { temp, to } of withTemp) {
      await moveFile(temp, to);
      done.push({ from: temp, to });
    }
  } catch (err) {
    // Undo in reverse order
    for (const { from, to } of done.toReversed()) {
      await moveFile(to, from).catch((undoErr: unknown) => console.error('Failed to undo rename', to, from, undoErr));
    }
    throw err;
  }
}

export interface MoveFilesResult {
  moved: { from: string, to: string }[],
  failed: { path: string, error: string }[],
}

// Moves the files one at a time. If a file with the same name exists in the destination, the moved file gets a new name.
export async function moveFilesToFolder({ paths, destDir, signal, onProgress }: {
  paths: string[],
  destDir: string,
  signal?: AbortSignal | undefined,
  onProgress?: (progress: number) => void,
}): Promise<MoveFilesResult> {
  const result: MoveFilesResult = { moved: [], failed: [] };
  const normalizedDestDir = normalizeDir(destDir);

  for (const [i, path] of paths.entries()) {
    if (signal?.aborted) break;
    const { dir, base } = parse(path);
    try {
      if (normalizeDir(dir) === normalizedDestDir) throw new Error(i18n.t('The file is already in this folder'));
      const to = await getAvailablePath(destDir, base);
      await moveFile(path, to);
      result.moved.push({ from: path, to });
    } catch (err) {
      console.error('Failed to move file', path, err);
      result.failed.push({ path, error: err instanceof Error ? err.message : String(err) });
    }
    onProgress?.((i + 1) / paths.length);
  }

  return result;
}
