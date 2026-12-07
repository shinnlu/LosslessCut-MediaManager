import { z } from 'zod';

import { basename, dirname, join, relative } from './path';
import type { UnsupportedFile } from './scanUnsupported';

const { readFile, writeFile, unlink, rename } = window.require('node:fs/promises');

// Stored in the scanned folder, so that a scan can be continued later, without scanning the folders that were completed
export const scanRecordFileName = '.losslesscut-scan.json';

const fileEntrySchema = z.object({ name: z.string(), reason: z.string() });

const dirResultSchema = z.object({
  unsupported: z.array(fileEntrySchema),
  unreadable: z.array(fileEntrySchema),
  skipped: z.array(fileEntrySchema),
});

const scanRecordSchema = z.object({
  version: z.literal(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  // Key is the folder's path relative to the scanned folder ('' for the scanned folder itself).
  // A folder is completed when all files directly in it have been checked (not including its subfolders).
  completedDirs: z.record(z.string(), dirResultSchema),
});

export type ScanRecord = z.infer<typeof scanRecordSchema>;
export type DirResult = z.infer<typeof dirResultSchema>;

export const getScanRecordPath = (scannedDir: string) => join(scannedDir, scanRecordFileName);

export function createScanRecord(): ScanRecord {
  const now = new Date().toISOString();
  return { version: 1, createdAt: now, updatedAt: now, completedDirs: {} };
}

// Returns undefined if there is no record file. Throws if it exists but can't be read.
export async function readScanRecord(scannedDir: string): Promise<ScanRecord | undefined> {
  let text: string;
  try {
    text = await readFile(getScanRecordPath(scannedDir), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw err;
  }
  return scanRecordSchema.parse(JSON.parse(text));
}

export async function writeScanRecord(scannedDir: string, record: ScanRecord) {
  const path = getScanRecordPath(scannedDir);
  const tmpPath = `${path}.tmp`;
  // Write to a temporary file first, so that the record isn't corrupted if the app is closed while writing
  await writeFile(tmpPath, JSON.stringify({ ...record, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
  await rename(tmpPath, path);
}

export async function deleteScanRecord(scannedDir: string) {
  try {
    await unlink(getScanRecordPath(scannedDir));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

// Folders with a scan record (other than the scanned folder itself), e.g. from earlier scans of subfolders
export function getSubfoldersWithScanRecord(scannedDir: string, filePaths: string[]) {
  return filePaths.filter((path) => basename(path) === scanRecordFileName && dirname(path) !== scannedDir).map((path) => dirname(path));
}

// Returns the record with the subfolders' completed folders added. The record's own entries are kept if both have the same folder.
export async function mergeSubfolderScanRecords(scannedDir: string, record: ScanRecord, subfolders: string[]) {
  const completedDirs = { ...record.completedDirs };
  let numMerged = 0;
  for (const subfolder of subfolders) {
    let subRecord: ScanRecord | undefined;
    try {
      subRecord = await readScanRecord(subfolder);
    } catch (err) {
      console.warn('Invalid scan record in subfolder, ignoring it', subfolder, err);
    }
    if (subRecord == null) continue;

    const relSubfolder = relative(scannedDir, subfolder);
    for (const [relDir, dirResult] of Object.entries(subRecord.completedDirs)) {
      const key = relDir === '' ? relSubfolder : join(relSubfolder, relDir);
      if (completedDirs[key] != null) continue;
      completedDirs[key] = dirResult;
      numMerged += 1;
    }
  }
  return { record: { ...record, completedDirs }, numMerged };
}

export const getRelativeDir = (scannedDir: string, filePath: string) => relative(scannedDir, dirname(filePath));

// The files of the folders that are not completed yet
export function getFilesToScan(scannedDir: string, record: ScanRecord, filePaths: string[]) {
  return filePaths.filter((path) => record.completedDirs[getRelativeDir(scannedDir, path)] == null);
}

// The results stored for the completed folders, only for files that still exist (e.g. not moved away since)
export function getStoredResults(scannedDir: string, record: ScanRecord, existingFilePaths: Set<string>) {
  const toFiles = (relDir: string, entries: { name: string, reason: string }[]) => entries.flatMap(({ name, reason }): UnsupportedFile[] => {
    const path = join(scannedDir, relDir, name);
    return existingFilePaths.has(path) ? [{ path, reason }] : [];
  });

  const entries = Object.entries(record.completedDirs);
  return {
    unsupportedFiles: entries.flatMap(([relDir, result]) => toFiles(relDir, result.unsupported)),
    unreadableFiles: entries.flatMap(([relDir, result]) => toFiles(relDir, result.unreadable)),
    skippedFiles: entries.flatMap(([relDir, result]) => toFiles(relDir, result.skipped)),
  };
}
