import type { CSSProperties, ReactNode } from 'react';
import i18n from 'i18next';
import { Trans } from 'react-i18next';
import invariant from 'tiny-invariant';
import { FaArrowRight, FaExclamationTriangle, FaInfoCircle, FaQuestionCircle } from 'react-icons/fa';
import ky from 'ky';
import pMap from 'p-map';

import { formatDuration } from '../util/duration';
import { dirname } from '../util/path';
import { parseRatio } from '../../../common/util';
import { parseYouTube } from '../edlFormats';
import { appPath, isMasBuild, isStoreBuild, isWindows, isWindowsStoreBuild, testFailFsOperation, trashFile, unlinkWithRetry } from '../util';
import type { ParseTimecode } from '../types';
import type { FindKeyframeMode } from '../ffmpeg';
import { dangerColor, primaryColor, warningColor } from '../colors';
import getSwal from '../swal';
import isDev from '../isDev';
import mainApi from '../mainApi';
import { groupTagsByCategory, parseSimpleTagsInput } from '../../../common/simpleTags';
import type { LibraryTag, TagCategory } from '../../../main/mediaLibrary';

const { lstat, stat } = window.require('node:fs/promises');
const remote = window.require('@electron/remote');
const { dialog } = remote;
const { configStore } = remote.require('./index.js');


// Without a defaultPath, Electron (since v43) opens dialogs in Downloads, and the OS no longer remembers the last used folder, so we remember it ourselves
async function getLastDialogDir() {
  const dir = configStore.get('lastDialogDir');
  // A missing folder would end up in the file name box on Windows
  if (dir == null || !(await stat(dir).then((stats) => stats.isDirectory()).catch(() => false))) return undefined;
  return dir;
}

// https://github.com/mifi/lossless-cut/issues/1495
export const showOpenDialog = async ({
  filters = isWindows ? [{ name: i18n.t('All Files'), extensions: ['*'] }] : undefined,
  title,
  defaultPath,
  ...props
}: Omit<Parameters<typeof dialog.showOpenDialog>[0], 'title'> & { title: string }) => {
  const effectiveDefaultPath = defaultPath || await getLastDialogDir();
  const result = await dialog.showOpenDialog({ ...props, title, ...(effectiveDefaultPath != null && { defaultPath: effectiveDefaultPath }), ...(filters != null && { filters }) });
  const [firstPath] = result.filePaths;
  if (!result.canceled && firstPath != null) {
    try {
      configStore.set('lastDialogDir', dirname(firstPath));
    } catch (err) {
      console.error('Failed to save last dialog folder', err);
    }
  }
  return result;
};

export async function askForYouTubeInput({ fileDuration }: { fileDuration?: number | undefined }) {
  const example = i18n.t('YouTube video description\n00:00 Intro\n00:01 Chapter 2\n00:00:02.123 Chapter 3');
  const { value } = await getSwal().Swal.fire({
    title: i18n.t('Import text chapters / YouTube'),
    input: 'textarea',
    inputPlaceholder: example,
    text: i18n.t('Paste or type a YouTube chapters description or textual chapter description'),
    showCancelButton: true,
    inputValidator: (v) => {
      if (v) {
        const edl = parseYouTube(v);
        if (edl.length > 0) return null;
      }
      return i18n.t('Please input a valid format.');
    },
  });

  if (value == null) return [];

  const parsed = parseYouTube(value);

  // last segment shouldn't be a marker https://github.com/mifi/lossless-cut/discussions/2552
  return parsed.map((segment, i) => (
    i === parsed.length - 1 ? { ...segment, end: fileDuration } : segment
  ));
}

export async function askForInputDir(defaultPath?: string | undefined) {
  const { filePaths } = await showOpenDialog({
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: defaultPath!,
    title: i18n.t('Please confirm folder'),
    message: i18n.t('Press confirm to grant LosslessCut access to write the project file (due to App Sandbox restrictions).'),
    buttonLabel: i18n.t('Confirm'),
  });
  return (filePaths?.length === 1) ? filePaths[0] : undefined;
}

export async function askForOutDir(defaultPath?: string | undefined) {
  const { filePaths } = await showOpenDialog({
    properties: ['openDirectory', 'createDirectory'],
    defaultPath: defaultPath!,
    title: i18n.t('Where do you want to save output files?'),
    message: i18n.t('Where do you want to save output files? Make sure there is enough free space in this folder'),
    buttonLabel: i18n.t('Select output folder'),
  });
  const [filePath] = filePaths;
  if (!filePath || filePaths.length !== 1) {
    return undefined;
  }
  // sanity check for directory. Don't trust showOpenDialog 100%, see https://github.com/mifi/lossless-cut/issues/2719
  if (!(await lstat(filePath)).isDirectory()) {
    console.warn('Selected output path is not a directory', filePath);
    return undefined;
  }
  return filePath;
}

export async function askForFfPath(defaultPath?: string | undefined) {
  const { filePaths } = await showOpenDialog({
    properties: ['openDirectory'],
    defaultPath: defaultPath!,
    title: i18n.t('Select custom FFmpeg directory'),
  });
  return (filePaths?.length === 1) ? filePaths[0] : undefined;
}

export type OpenFileResponse = 'open' | 'project' | 'tracks' | 'subtitles' | 'addToBatch' | 'mergeWithCurrentFile';

export async function askForFileOpenAction(inputOptions: [OpenFileResponse, string][]) {
  let value: OpenFileResponse | undefined;

  function onClick(key?: OpenFileResponse) {
    value = key;
    getSwal().Swal.close();
  }

  const swal = getSwal().ReactSwal.fire({
    html: (
      <div style={{ textAlign: 'left' }}>
        <div style={{ marginBottom: '1em' }}>{i18n.t('You opened a new file. What do you want to do?')}</div>

        {inputOptions.map(([key, text]) => (
          <button type="button" key={key} onClick={() => onClick(key)} className="button-unstyled" style={{ display: 'block', marginBottom: '.5em' }}>
            <FaArrowRight style={{ color: 'var(--gray-10)', verticalAlign: 'middle' }} /> {text}
          </button>
        ))}

        <button type="button" onClick={() => onClick()} className="button-unstyled" style={{ display: 'block', marginTop: '.5em' }}>
          <FaArrowRight style={{ color: dangerColor, verticalAlign: 'middle' }} /> {i18n.t('Cancel')}
        </button>

      </div>
    ),
    showCancelButton: false,
    showConfirmButton: false,
    showCloseButton: false,
  });

  await swal;

  return value;
}

// Returns the key of the chosen option, or undefined if canceled
async function askForChoice<T extends string>({ text, options }: { text: ReactNode, options: [T, string][] }) {
  let value: T | undefined;

  function onClick(key?: T) {
    value = key;
    getSwal().Swal.close();
  }

  await getSwal().ReactSwal.fire({
    html: (
      <div style={{ textAlign: 'left' }}>
        <div style={{ marginBottom: '1em' }}>{text}</div>

        {options.map(([key, optionText]) => (
          <button type="button" key={key} onClick={() => onClick(key)} className="button-unstyled" style={{ display: 'block', marginBottom: '.5em' }}>
            <FaArrowRight style={{ color: 'var(--gray-10)', verticalAlign: 'middle' }} /> {optionText}
          </button>
        ))}

        <button type="button" onClick={() => onClick()} className="button-unstyled" style={{ display: 'block', marginTop: '.5em' }}>
          <FaArrowRight style={{ color: dangerColor, verticalAlign: 'middle' }} /> {i18n.t('Cancel')}
        </button>
      </div>
    ),
    showCancelButton: false,
    showConfirmButton: false,
    showCloseButton: false,
  });

  return value;
}

export async function askForScanRecordAction({ numCompletedDirs, updatedAt }: { numCompletedDirs: number, updatedAt: string }) {
  return askForChoice<'load' | 'delete'>({
    text: i18n.t('This folder has a scan record from {{date}}, with {{count}} completed folders. What do you want to do?', { date: new Date(updatedAt).toLocaleString(), count: numCompletedDirs }),
    options: [
      ['load', i18n.t('Load the record and continue (folders that were completed are not scanned again)')],
      ['delete', i18n.t('Delete the record and scan everything again')],
    ],
  });
}

// When subfolders have scan records from earlier scans of those subfolders
export async function askForSubfolderScanRecordsAction({ subfolders }: { subfolders: string[] }) {
  return askForChoice<'load' | 'ignore'>({
    text: (
      <>
        <div>{i18n.t('{{count}} subfolders have scan records from earlier scans. Do you want to load them?', { count: subfolders.length })}</div>
        <div style={{ marginTop: '.5em', fontSize: '.85em', opacity: 0.7, maxHeight: '20vh', overflowY: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{subfolders.join('\n')}</div>
      </>
    ),
    options: [
      ['load', i18n.t('Load them (folders that were completed are not scanned again)')],
      ['ignore', i18n.t('Don\'t load them (scan those subfolders again)')],
    ],
  });
}

export async function showDiskFull() {
  await getSwal().Swal.fire({
    icon: 'error',
    text: i18n.t('The output location has no storage space remaining. Please free up some space and try again.'),
  });
}

export async function showMuxNotSupported() {
  await getSwal().Swal.fire({
    icon: 'error',
    text: i18n.t('At least one codec is not supported by the selected output file format. Try another output format or try to disable one or more tracks.'),
  });
}

export async function showOutputNotWritable() {
  await getSwal().Swal.fire({
    icon: 'error',
    text: i18n.t('You are not allowed to write the output file. This probably means that the file already exists with the wrong permissions, or you don\'t have write permissions to the output folder.'),
  });
}

export async function showRefuseToOverwrite() {
  await getSwal().Swal.fire({
    icon: 'warning',
    text: i18n.t('Output file already exists, refusing to overwrite. You can turn on overwriting in settings.'),
  });
}

export async function askForImportChapters() {
  const { isConfirmed } = await getSwal().Swal.fire({
    icon: 'question',
    text: i18n.t('This file has embedded chapters. Do you want to import the chapters as cut-segments?'),
    showCancelButton: true,
    cancelButtonText: i18n.t('Ignore chapters'),
    confirmButtonText: i18n.t('Import chapters'),
  });

  return isConfirmed;
}

const maxSegments = 1000;

async function askForNumSegments() {
  const { value } = await getSwal().Swal.fire({
    input: 'number',
    inputAttributes: {
      min: String(0),
      max: String(maxSegments),
    },
    showCancelButton: true,
    inputValue: '2',
    text: i18n.t('Divide timeline into a number of equal length segments'),
    inputValidator: (v) => {
      const parsed = parseInt(v, 10);
      if (!Number.isNaN(parsed) && parsed >= 2 && parsed <= maxSegments) return null;
      return i18n.t('Please input a valid number of segments');
    },
  });

  if (value == null) return undefined;

  return parseInt(value, 10);
}

export async function createNumSegments(totalDuration: number) {
  const numSegments = await askForNumSegments();
  if (numSegments == null) return undefined;
  const edl: { start: number, end: number }[] = [];
  const segDuration = totalDuration / numSegments;
  for (let i = 0; i < numSegments; i += 1) {
    edl.push({ start: i * segDuration, end: i === numSegments - 1 ? totalDuration : (i + 1) * segDuration });
  }
  return edl;
}

export async function askForSegmentDuration({ totalDuration, inputPlaceholder, parseTimecode }: {
  totalDuration: number,
  inputPlaceholder: string,
  parseTimecode: ParseTimecode,
}) {
  const { value } = await getSwal().Swal.fire({
    input: 'text',
    showCancelButton: true,
    inputValue: inputPlaceholder,
    text: i18n.t('Divide timeline into a number of segments with the specified length'),
    inputValidator: (v) => {
      const segmentDuration = parseTimecode(v);
      if (segmentDuration != null) {
        const numSegments = Math.ceil(totalDuration / segmentDuration);
        if (segmentDuration > 0 && numSegments <= maxSegments) {
          if (segmentDuration < totalDuration) {
            return null;
          }
          return i18n.t('Value must be shorter than total duration ({{totalDuration}})', { totalDuration: formatDuration({ seconds: totalDuration, shorten: true }) });
        }
      }
      return i18n.t('Please input a valid duration. Example: {{example}}', { example: inputPlaceholder });
    },
  });

  if (value == null) return undefined;

  return parseTimecode(value);
}

// https://github.com/mifi/lossless-cut/issues/1153
async function askForSegmentsRandomDurationRange() {
  function parse(str: string) {
    const match = /^duration([\d.]+)to([\d.]+),gap([-\d.]+)to([-\d.]+)$/i.exec(str.replaceAll(/\s/g, ''));
    if (!match) return undefined;
    const values = match.slice(1);
    const parsed = values.map((val) => parseFloat(val));

    const durationMin = parsed[0]!;
    const durationMax = parsed[1]!;
    const gapMin = parsed[2]!;
    const gapMax = parsed[3]!;

    if (!(parsed.every((val) => !Number.isNaN(val)) && durationMin <= durationMax && gapMin <= gapMax && durationMin > 0)) return undefined;
    return { durationMin, durationMax, gapMin, gapMax };
  }

  const { value } = await getSwal().Swal.fire({
    input: 'text',
    showCancelButton: true,
    inputValue: 'Duration 3 to 5, Gap 0 to 2',
    text: i18n.t('Divide timeline into segments with randomized durations and gaps between segments, in a range specified in seconds with the correct format.'),
    inputValidator: (v) => {
      const parsed = parse(v);
      if (!parsed) return i18n.t('Invalid input');
      return null;
    },
  });

  if (value == null) return undefined;

  return parse(value);
}

async function askForSegmentsStartOrEnd(text: string) {
  const { value } = await getSwal().Swal.fire<string>({
    input: 'radio',
    showCancelButton: true,
    inputOptions: {
      start: i18n.t('Start'),
      end: i18n.t('End'),
      both: i18n.t('Both'),
    },
    inputValue: 'both',
    text,
  });
  if (!value) return undefined;

  return value === 'both' ? ['start', 'end'] as const : [value as 'start' | 'end'] as const;
}

export async function askForAlignSegments() {
  const startOrEnd = await askForSegmentsStartOrEnd(i18n.t('Do you want to align the segment start or end timestamps to keyframes?'));
  if (startOrEnd == null) return undefined;

  const { value: mode } = await getSwal().Swal.fire<FindKeyframeMode | 'opposing'>({
    input: 'radio',
    showCancelButton: true,
    inputOptions: {
      nearest: i18n.t('Nearest keyframe'),
      before: i18n.t('Previous keyframe'),
      after: i18n.t('Next keyframe'),
      opposing: i18n.t('Segment start to previous keyframe and end to next keyframe'),
    } satisfies Record<FindKeyframeMode | 'opposing', unknown>,
    inputValue: 'before',
    text: i18n.t('Do you want to align segment times to the nearest, previous or next keyframe?'),
  });

  if (mode == null) return undefined;

  return {
    mode,
    startOrEnd,
  };
}

export interface CleanupChoicesType {
  trashTmpFiles: boolean,
  closeFile: boolean,
  askForCleanup: boolean,
  cleanupAfterExport?: boolean | undefined,
  trashSourceFile?: boolean,
  trashProjectFile?: boolean,
  deleteIfTrashFails?: boolean,
}
export type CleanupChoice = keyof CleanupChoicesType;

function parseBytesHuman(str: string) {
  const match = /^(\d+)([gkmt]?)b$/i.exec(str.replaceAll(/\s/g, ''));
  if (!match) return undefined;
  const size = parseInt(match[1]!, 10);
  const unit = match[2]!.toLowerCase();
  if (unit === 't') return size * 1024 * 1024 * 1024 * 1024;
  if (unit === 'g') return size * 1024 * 1024 * 1024;
  if (unit === 'm') return size * 1024 * 1024;
  if (unit === 'k') return size * 1024;
  return size;
}

export async function createFixedByteSixedSegments({ fileDuration, fileSize }: {
  fileDuration: number, fileSize: number,
}) {
  const example = '100 MB';
  const { value } = await getSwal().Swal.fire({
    input: 'text',
    showCancelButton: true,
    inputValue: example,
    inputPlaceholder: example,
    text: i18n.t('Divide timeline into a number of segments with an approximate byte size'),
    inputValidator: (v) => {
      const bytes = parseBytesHuman(v);
      if (bytes != null) return undefined;
      return i18n.t('Please input a valid size. Example: {{example}}', { example });
    },
  });

  if (value == null) return undefined;

  const parsed = parseBytesHuman(value);
  invariant(parsed != null);

  return fileDuration * (parsed / fileSize);
}


export async function createRandomSegments(totalDuration: number) {
  const response = await askForSegmentsRandomDurationRange();
  if (response == null) return undefined;

  const { durationMin, durationMax, gapMin, gapMax } = response;

  const randomInRange = (min: number, max: number) => min + Math.random() * (max - min);

  const edl: { start: number, end: number }[] = [];
  for (let start = randomInRange(gapMin, gapMax); start < totalDuration && edl.length < maxSegments; start += randomInRange(gapMin, gapMax)) {
    const end = Math.min(totalDuration, start + randomInRange(durationMin, durationMax));
    edl.push({ start, end });
    start = end;
  }
  return edl;
}

const MovSuggestion = ({ fileFormat }: { fileFormat: string | undefined }) => (fileFormat === 'mp4' ? <li><Trans>Change output <b>Format</b> from <b>MP4</b> to <b>MOV</b></Trans></li> : null);
const OutputFormatSuggestion = () => <li><Trans>Select a different output <b>Format</b> (<b>matroska</b> and <b>mp4</b> support most codecs)</Trans></li>;
const WorkingDirectorySuggestion = () => <li><Trans>Set a different <b>Working directory</b></Trans></li>;
const DifferentFileSuggestion = () => <li><Trans>Try with a <b>Different file</b></Trans></li>;
const HelpSuggestion = () => <li><Trans>See <b>Help</b></Trans> menu</li>;
const ErrorReportSuggestion = () => <li><Trans>If nothing helps, you can send an <b>Error report</b></Trans></li>;

// todo Dialog component
export async function showExportFailedDialog({ fileFormat, safeOutputFileName }: { fileFormat: string | undefined, safeOutputFileName: boolean }) {
  const html = (
    <div style={{ textAlign: 'left' }}>
      <Trans>Try one of the following before exporting again:</Trans>
      <ol>
        {!safeOutputFileName && <li><Trans>Output file names are not sanitized. Try to enable sanitazion or check your segment labels for invalid characters.</Trans></li>}
        <MovSuggestion fileFormat={fileFormat} />
        <OutputFormatSuggestion />
        <li><Trans>Disable unnecessary <b>Tracks</b></Trans></li>
        <li><Trans>Try both <b>Normal cut</b> and <b>Keyframe cut</b></Trans></li>
        <WorkingDirectorySuggestion />
        <DifferentFileSuggestion />
        <HelpSuggestion />
        <ErrorReportSuggestion />
      </ol>
    </div>
  );

  const { value } = await getSwal().ReactSwal.fire({ title: i18n.t('Unable to export this file'), html, showConfirmButton: true, showCancelButton: true, cancelButtonText: i18n.t('OK'), confirmButtonText: i18n.t('Report'), reverseButtons: true, focusCancel: true });
  return value;
}

// todo Dialog component
export async function showConcatFailedDialog({ fileFormat }: { fileFormat: string | undefined }) {
  const html = (
    <div style={{ textAlign: 'left' }}>
      <Trans>Try each of the following before merging again:</Trans>
      <ol>
        <MovSuggestion fileFormat={fileFormat} />
        <OutputFormatSuggestion />
        <li><Trans>Disable <b>merge options</b></Trans></li>
        <WorkingDirectorySuggestion />
        <DifferentFileSuggestion />
        <HelpSuggestion />
        <ErrorReportSuggestion />
      </ol>
    </div>
  );

  const { value } = await getSwal().ReactSwal.fire({ title: i18n.t('Unable to merge files'), html, showConfirmButton: true, showCancelButton: true, cancelButtonText: i18n.t('OK'), confirmButtonText: i18n.t('Report'), reverseButtons: true, focusCancel: true });
  return value;
}

export async function openYouTubeChaptersDialog(text: string) {
  const { isConfirmed } = await getSwal().ReactSwal.fire({
    showCloseButton: true,
    showCancelButton: true,
    title: i18n.t('YouTube Chapters'),
    confirmButtonText: i18n.t('Copy to clipboard'),
    cancelButtonText: i18n.t('Close'),
    html: (
      <div style={{ textAlign: 'left', overflow: 'auto', maxHeight: 300, overflowY: 'auto' }}>

        <p>{i18n.t('Copy to YouTube description/comment:')}</p>

        <div style={{ fontWeight: 600, fontSize: 12, whiteSpace: 'pre-wrap' }} contentEditable suppressContentEditableWarning>
          {text}
        </div>
      </div>
    ),
  });

  if (isConfirmed) {
    mainApi.writeClipboardText(text);
  }
}

export async function labelSegmentDialog({ currentName, maxLength }: { currentName: string, maxLength: number }) {
  const { value } = await getSwal().Swal.fire({
    showCancelButton: true,
    title: i18n.t('Label current segment'),
    inputValue: currentName,
    input: currentName.includes('\n') ? 'textarea' : 'text',
    inputValidator: (v: string) => (v.length > maxLength ? `${i18n.t('Max length')} ${maxLength}` : null),
  });
  return value;
}

// Asks for simple tags (e.g. "goal, funny") to add to segments or to a file. `existingTags` are shown as a hint
export async function addSimpleTagsDialog({ title, existingTags, categories }: { title: string, existingTags: LibraryTag[], categories: TagCategory[] }) {
  let footer: HTMLElement | undefined;
  if (existingTags.length > 0) {
    // textContent, because tags are user input and must not be treated as HTML
    footer = document.createElement('div');
    footer.style.color = 'var(--gray-11)';
    footer.style.whiteSpace = 'pre-wrap';
    footer.style.maxHeight = '12em';
    footer.style.overflowY = 'auto';
    const formatTags = (tags: LibraryTag[]) => tags.slice(0, 50).map(({ name }) => `#${name}`).join(' ');
    footer.textContent = categories.length > 0
      ? groupTagsByCategory(existingTags, categories).map(({ category, tags }) => `${category?.name ?? i18n.t('Uncategorized')}: ${formatTags(tags)}`).join('\n')
      : `${i18n.t('Existing tags')}: ${formatTags(existingTags)}`;
  }
  const { value } = await getSwal().Swal.fire<string>({
    showCancelButton: true,
    title,
    input: 'text',
    inputPlaceholder: i18n.t('Separate tags with spaces or commas'),
    ...(footer != null && { footer }),
  });
  return value;
}

// Asks for the new name of a simple tag. Returns undefined if canceled or unchanged
export async function renameTagDialog({ name, allFiles }: { name: string, allFiles: boolean }) {
  const titles = { allFiles: i18n.t('Rename #{{name}} in all videos', { name }), oneFile: i18n.t('Rename #{{name}} in this video', { name }) };
  const { value } = await getSwal().Swal.fire<string>({
    showCancelButton: true,
    // titleText and not title, because tags are user input and must not be treated as HTML
    titleText: titles[allFiles ? 'allFiles' : 'oneFile'],
    input: 'text',
    inputValue: name,
    inputValidator: (v: string) => (parseSimpleTagsInput(v).length !== 1 ? i18n.t('Enter one tag, without spaces or commas') : null),
  });
  if (value == null) return undefined;
  const [newName] = parseSimpleTagsInput(value);
  return newName === name ? undefined : newName;
}

// Asks for the new name of a video, without the extension. Returns undefined if canceled or unchanged
export async function renameMediaDialog(stem: string) {
  const { value } = await getSwal().Swal.fire<string>({
    showCancelButton: true,
    title: i18n.t('Rename'),
    input: 'text',
    inputValue: stem,
    inputValidator: (v: string) => {
      if (v.trim() === '') return i18n.t('Enter a name');
      // Not allowed on Windows
      if (/[\\/:*?"<>|]/.test(v)) return i18n.t('A name can\'t contain any of these characters: {{chars}}', { chars: String.raw`\ / : * ? " < > |` });
      return null;
    },
  });
  const newStem = value?.trim();
  return newStem === stem ? undefined : newStem;
}

// Shows which files will be renamed or moved, and to what. Returns true if the user wants to go on.
// destDir: the folder that the files are moved to, if they are moved
export async function confirmMediaRenameDialog({ items, conflicts, otherVideos, destDir }: {
  items: { from: string, to: string, kind: 'video' | 'cover' | 'image' | 'other' }[],
  conflicts: ReadonlySet<string>,
  otherVideos: string[],
  destDir?: string | undefined,
}) {
  const canRename = conflicts.size === 0;
  const texts = destDir != null ? {
    title: i18n.t('Move {{count}} files to {{folder}}', { count: items.length, folder: destDir }),
    from: i18n.t('File'),
    to: i18n.t('Moved to'),
    conflict: i18n.t('Some of these files already exist in the destination folder. Nothing will be moved.'),
    confirm: i18n.t('Move'),
  } : {
    title: i18n.t('Rename {{count}} files', { count: items.length }),
    from: i18n.t('Current name'),
    to: i18n.t('New name'),
    conflict: i18n.t('Some new names are already taken by other files. Nothing will be renamed.'),
    confirm: i18n.t('Rename'),
  };
  const { isConfirmed } = await getSwal().ReactSwal.fire({
    titleText: texts.title,
    width: '50em',
    html: (
      <div style={{ textAlign: 'left', fontSize: '.9em' }}>
        {otherVideos.length > 0 && (
          <div style={{ color: warningColor, marginBottom: '.5em' }}>
            <FaExclamationTriangle style={{ verticalAlign: 'middle', marginRight: '.3em' }} />
            {i18n.t('Other videos have the same code, so some of these images may belong to them: {{names}}', { names: otherVideos.join(', ') })}
          </div>
        )}
        {!canRename && <div style={{ color: dangerColor, marginBottom: '.5em' }}>{texts.conflict}</div>}
        <div style={{ maxHeight: '50vh', overflowY: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr><th style={{ textAlign: 'left' }}>{texts.from}</th><th /><th style={{ textAlign: 'left' }}>{texts.to}</th><th /></tr>
            </thead>
            <tbody>
              {items.map(({ from, to, kind }) => (
                <tr key={from} style={{ borderTop: '1px solid var(--gray-6)' }}>
                  <td style={{ wordBreak: 'break-all', padding: '.2em 0' }}>{from}</td>
                  <td style={{ padding: '0 .5em' }}><FaArrowRight style={{ verticalAlign: 'middle' }} /></td>
                  <td style={{ wordBreak: 'break-all', ...(conflicts.has(to) && { color: dangerColor }) }}>{to}</td>
                  <td style={{ whiteSpace: 'nowrap', paddingLeft: '.5em', opacity: 0.7 }}>{kind === 'cover' ? i18n.t('Cover') : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    ),
    showConfirmButton: canRename,
    showCancelButton: true,
    confirmButtonText: texts.confirm,
    cancelButtonText: i18n.t(canRename ? 'Cancel' : 'OK'),
    focusConfirm: true,
  });
  return isConfirmed;
}

export async function newTagCategoryDialog() {
  const { value } = await getSwal().Swal.fire<string>({
    showCancelButton: true,
    title: i18n.t('New category'),
    input: 'text',
    inputValidator: (v: string) => (v.trim() === '' ? i18n.t('Enter a name') : null),
  });
  return value?.trim();
}

export async function selectSegmentsByLabelDialog(currentName?: string | undefined) {
  const { value } = await getSwal().Swal.fire({
    showCancelButton: true,
    title: i18n.t('Select segments by label'),
    inputValue: currentName,
    input: 'text',
  });
  return value;
}

export const UnorderedList = ({ children }: { children: ReactNode }) => (
  <ul style={{ paddingLeft: '1em' }}>{children}</ul>
);
export const ListItem = ({ icon, iconColor, children, style }: { icon: ReactNode, iconColor?: string, children: ReactNode, style?: CSSProperties }) => (
  <li style={{ listStyle: 'none', color: iconColor, ...style }}>
    <span style={{ fontSize: '.8em', marginRight: '.3em' }}>{icon}</span>
    {children}
  </li>
);

export const Notices = ({ notices }: { notices: string[] }) => notices.map((msg) => (
  <ListItem key={msg} icon={<FaInfoCircle />} iconColor={primaryColor}>{msg}</ListItem>
));
export const Warnings = ({ warnings }: { warnings: string[] }) => warnings.map((msg) => (
  <ListItem key={msg} icon={<FaExclamationTriangle />} iconColor={warningColor}>{msg}</ListItem>
));
export const OutputIncorrectSeeHelpMenu = () => (
  <ListItem icon={<FaQuestionCircle />}>{i18n.t('If output does not look right, see the Help menu.')}</ListItem>
);

export async function askForPlaybackRate({ detectedFps, outputPlaybackRate }: { detectedFps: number | undefined, outputPlaybackRate: number }) {
  const fps = detectedFps || 1;
  const currentFps = fps * outputPlaybackRate;

  function parseValue(v: string) {
    if (v.trim() === '') return 1; // default to 1 if empty

    const newFps = v.includes('/') ? parseRatio(v) : parseFloat(v); // allow e.g. 30000/1001
    if (newFps != null && !Number.isNaN(newFps)) {
      return newFps / fps;
    }
    return undefined;
  }

  const { value, isConfirmed } = await getSwal().Swal.fire<string>({
    title: i18n.t('Change FPS'),
    input: 'text',
    inputValue: currentFps.toFixed(5),
    text: i18n.t('This option lets you losslessly change the speed at which media players will play back the exported file. For example if you double the FPS, the playback speed will double (and duration will halve), however all the frames will be intact and played back (but faster). Be careful not to set it too high, as the player might not be able to keep up (playback CPU usage will increase proportionally to the speed!)'),
    showCancelButton: true,
    inputValidator: (v) => {
      const parsed = parseValue(v);
      if (parsed != null) return null;
      return i18n.t('Please enter a valid number.');
    },
  });

  if (!isConfirmed || value == null) return undefined;

  return parseValue(value);
}

export async function promptDownloadMediaUrl(outPath: string) {
  const { value } = await getSwal().Swal.fire<string>({
    title: i18n.t('Open media from URL'),
    input: 'text',
    inputPlaceholder: 'https://example.com/video.m3u8',
    text: i18n.t('Losslessly download a whole media file from the specified URL, mux it into an mkv file and open it in LosslessCut. This can be useful if you need to download a video from a website, e.g. a HLS streaming video. For example in Chrome you can open Developer Tools and view the network traffic, find the playlist (e.g. m3u8) and copy paste its URL here.'),
    showCancelButton: true,
  });

  if (!value) return false;

  await mainApi.downloadMediaUrl(value, outPath);
  return true;
}


export async function deleteFiles({ paths, deleteIfTrashFails, signal }: { paths: string[], deleteIfTrashFails?: boolean | undefined, signal: AbortSignal }) {
  const failedToTrashFiles: string[] = [];

  for (const path of paths) {
    try {
      if (testFailFsOperation) throw new Error('test trash failure');
      await trashFile(path);
      signal.throwIfAborted();
    } catch (err) {
      console.error(err);
      failedToTrashFiles.push(path);
    }
  }

  if (failedToTrashFiles.length === 0) return; // All good!

  if (!deleteIfTrashFails) {
    const { value } = await getSwal().Swal.fire({
      icon: 'warning',
      text: i18n.t('Unable to move file to trash. Do you want to permanently delete it?'),
      confirmButtonText: i18n.t('Permanently delete'),
      showCancelButton: true,
    });
    if (!value) return;
  }

  await pMap(failedToTrashFiles, async (path) => unlinkWithRetry(path, { signal }), { concurrency: 5 });
}


export function toastError(err: unknown) {
  console.error('toastError', err);
  const text = err instanceof Error ? err.message : String(err);
  const textTruncated = text.slice(0, 300);
  getSwal().toast.fire({ icon: 'error', title: i18n.t('Error'), text: textTruncated });
}

export async function checkAppPath() {
  try {
    const forceCheckMs = false;
    const forceCheckTitle = false;
    // this code is purposefully obfuscated to try to detect the most basic cloned app submissions to the MS Store
    // eslint-disable-next-line no-useless-concat, one-var, @stylistic/one-var-declaration-per-line
    const mf = 'mi' + 'fi.no', ap = 'Los' + 'slessC' + 'ut';
    let payload: string | undefined;
    if (isWindowsStoreBuild || (isDev && forceCheckMs)) {
      const appPathOrMock = isDev ? String.raw`C:\Program Files\WindowsApps\37672NoveltyStudio.MediaConverter_9.0.6.0_x64__vjhnv588cyf84` : appPath;
      const pathMatch = /Windows ?Apps\/([^/]+)/.exec(appPathOrMock.replaceAll('\\', '/')); // find the first component after WindowsApps
      // example pathMatch: 37672NoveltyStudio.MediaConverter_9.0.6.0_x64__vjhnv588cyf84
      if (!pathMatch) {
        console.warn('Unknown path match', appPathOrMock);
        return;
      }
      const pathSeg = pathMatch[1];
      if ((pathSeg == null) || pathSeg.startsWith(`57275${mf}.${ap}_`)) return;
      // this will report the path and may return a msg
      payload = `msstore-app-id:${pathSeg}`;
      // also check all store fakes (different title:)
    } else if (isStoreBuild || (isDev && forceCheckTitle)) {
      const { title } = document;
      if (!title.includes(ap)) {
        payload = `store-app-title:${title}`;
      }
    }

    if (payload) {
      // eslint-disable-next-line no-useless-concat
      const url = 'htt' + 'ps:/' + '/los' + 'sles' + 'sc' + 'ut-anal' + 'ytics.mi' + 'fi.n' + `o/${payload.length}/${encodeURIComponent(btoa(payload))}`;
      // console.log('Reporting app', pathSeg, url);
      const response = await ky(url).json<{ invalid?: boolean, title: string, text: string }>();
      if (response.invalid) getSwal().toast.fire({ timer: 60000, icon: 'error', title: response.title, text: response.text });
    }
  } catch (err) {
    if (isDev) console.warn(err instanceof Error && err.message);
  }
}

export function mustDisallowVob() {
  // Because Apple is being nazi about the ability to open "copy protected DVD files"
  if (isMasBuild) {
    getSwal().toast.fire({ icon: 'error', text: 'Unfortunately .vob files are not supported in the App Store version of LosslessCut due to Apple restrictions' });
    return true;
  }
  return false;
}
