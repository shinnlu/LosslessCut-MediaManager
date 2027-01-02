import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDebounce } from 'use-debounce';
import pMap from 'p-map';
import prettyBytes from 'pretty-bytes';
import { FaChevronDown, FaChevronRight, FaFileVideo, FaFile, FaFolder, FaFolderOpen, FaCog, FaTimes, FaSearch, FaPlay, FaPlus, FaExclamationTriangle } from 'react-icons/fa';
import { AiOutlineMergeCells } from 'react-icons/ai';

import styles from './MediaManager.module.css';
import Button from '../components/Button';
import Checkbox from '../components/Checkbox';
import TextInput from '../components/TextInput';
import mainApi from '../mainApi';
import { confirmMediaRenameDialog, renameMediaDialog, showOpenDialog } from '../dialogs';
import { renameFiles } from '../util/moveFiles';
import { getMediaMovePlan, getMediaRenamePlan } from './renameMedia';
import { errorToast } from '../swal';
import { formatDuration } from '../util/duration';
import { getSuffixedOutPath } from '../util';
import { readEdlFile } from '../edlStore';
import type useOldCsvProjects from '../hooks/useOldCsvProjects';
import { basename, dirname, join, parse, relative, resolve, sep } from '../util/path';
import { isDirectory, listDirectory } from '../util/mediaLibrary';
import { toLibrarySegments } from './librarySave';
import type { DirEntryFile, DirListing } from '../util/mediaLibrary';
import { isMediaFile, listFilesRecursively } from '../util/scanUnsupported';
import { createSegment } from '../segments';
import type { LibrarySegment, MediaSummary, SearchResult, TagSearchMode } from '../../../main/mediaLibrary';
import { getSimpleTags, groupTagsByCategory, isSameSimpleTag, renameSimpleTag } from '../../../common/simpleTags';
import useMediaTags from '../hooks/useMediaTags';
import useTagCategories from '../hooks/useTagCategories';
import { popupNativeMenu } from '../hooks/useNativeMenu';
import { dangerColor, warningColor } from '../colors';

const remote = window.require('@electron/remote');
const { configStore, pathToFileURL } = remote.require('./index.js');

const currentDirStorageKey = 'mediaManagerCurrentDir';

// The browser pauses the video when the window is closed
let pageClosing = false;
window.addEventListener('pagehide', () => { pageClosing = true; });

const isInsideDir = (dir: string, path: string) => {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith('..') && !rel.includes(`:${sep}`) && !rel.startsWith(sep));
};

const formatTime = (seconds: number) => formatDuration({ seconds, shorten: true, showFraction: false });

// mediaTags: tags of the whole file, shown before the tags of segments
function TagChips({ tags, mediaTags, onContextMenu }: { tags: string[], mediaTags?: string[] | undefined, onContextMenu: (tag: string, isMediaTag: boolean) => void }) {
  const { t } = useTranslation();

  const renderChip = (tag: string, isMediaTag: boolean) => (
    <span
      key={`${isMediaTag}:${tag}`}
      className={styles[isMediaTag ? 'mediaChip' : 'chip']}
      title={isMediaTag ? t('Tag of the whole video') : undefined}
      onContextMenu={(e) => {
        // The file that the tag is shown in has its own menu
        e.stopPropagation();
        onContextMenu(tag, isMediaTag);
      }}
    >
      #{tag}
    </span>
  );

  return <>{mediaTags?.map((tag) => renderChip(tag, true))}{tags.map((tag) => renderChip(tag, false))}</>;
}

function DirTreeNode({ path, name, depth, currentDir, onNavigate, onContextMenu }: {
  path: string,
  name: string,
  depth: number,
  currentDir: string,
  onNavigate: (path: string) => void,
  onContextMenu: (path: string) => void,
}) {
  const [userExpanded, setUserExpanded] = useState(depth === 0);
  // Folders that contain the current folder are always expanded, so that it's shown
  const expanded = userExpanded || (path !== currentDir && isInsideDir(path, currentDir));
  const [children, setChildren] = useState<{ path: string, name: string }[]>();

  useEffect(() => {
    if (!expanded || children != null) return;
    listDirectory(path).then(({ dirs }) => setChildren(dirs)).catch((err: unknown) => {
      console.warn('Cannot list folder', path, err);
      setChildren([]);
    });
  }, [children, expanded, path]);

  const active = path === currentDir;
  const Chevron = expanded ? FaChevronDown : FaChevronRight;
  const FolderIcon = expanded ? FaFolderOpen : FaFolder;

  return (
    <>
      <div
        className={[styles['treeItem'], ...(active ? [styles['treeItemActive']] : [])].join(' ')}
        style={{ paddingLeft: `${0.3 + depth}em` }}
        onClick={() => onNavigate(path)}
        onContextMenu={() => onContextMenu(path)}
        role="treeitem"
        aria-selected={active}
        aria-expanded={expanded}
        title={path}
      >
        <Chevron style={{ fontSize: '.7em', flexShrink: 0, opacity: children?.length === 0 ? 0.2 : 0.7 }} onClick={(e) => { e.stopPropagation(); setUserExpanded(!expanded); }} />
        <FolderIcon style={{ flexShrink: 0, color: 'var(--amber-9)' }} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
      </div>
      {expanded && children?.map((child) => (
        <DirTreeNode key={child.path} path={child.path} name={child.name} depth={depth + 1} currentDir={currentDir} onNavigate={onNavigate} onContextMenu={onContextMenu} />
      ))}
    </>
  );
}

// Plays a segment (or a whole file) of a media file
// onAutoPlayChange: called when the user has played or paused the video
function Preview({ path, start, end, autoPlay, onAutoPlayChange }: {
  path: string,
  start: number,
  end: number | undefined,
  autoPlay: boolean,
  onAutoPlayChange: (autoPlay: boolean) => void,
}) {
  const { t } = useTranslation();
  const videoRef = useRef<HTMLVideoElement>(null);
  // The parent changes the key when the path changes, so this is reset then
  const [error, setError] = useState(false);
  const [initialAutoPlay] = useState(autoPlay);
  // A ref, because the video must not go back to the start when this changes
  const autoPlayRef = useRef(autoPlay);
  // Set when the end of the segment pauses the video, until its pause event
  const pausedBySegmentEndRef = useRef(false);
  const src = useMemo(() => pathToFileURL(path).href, [path]);

  const changeAutoPlay = (newAutoPlay: boolean) => {
    if (newAutoPlay === autoPlayRef.current) return;
    autoPlayRef.current = newAutoPlay;
    onAutoPlayChange(newAutoPlay);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (video == null) return;
    if (video.readyState >= 1) {
      video.currentTime = start;
      if (autoPlayRef.current) video.play().catch(() => undefined);
    }
  }, [start, end]);

  return (
    <div>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <video
        ref={videoRef}
        className={styles['previewVideo']}
        src={src}
        controls
        autoPlay={initialAutoPlay}
        onPlay={() => changeAutoPlay(true)}
        onPause={(e) => {
          const pausedBySegmentEnd = pausedBySegmentEndRef.current;
          pausedBySegmentEndRef.current = false;
          // Only remember when the user pauses, not when playback ends, the preview is removed or the app is closed
          if (pageClosing || pausedBySegmentEnd || e.currentTarget.ended || !e.currentTarget.isConnected) return;
          changeAutoPlay(false);
        }}
        onLoadedMetadata={(e) => { e.currentTarget.currentTime = start; }}
        onTimeUpdate={(e) => {
          if (end != null && e.currentTarget.currentTime >= end) {
            // There is no pause event if it's already paused
            if (!e.currentTarget.paused) pausedBySegmentEndRef.current = true;
            e.currentTarget.pause();
            e.currentTarget.currentTime = start;
          }
        }}
        onError={() => setError(true)}
      />
      {error && <div style={{ padding: '.5em', color: warningColor }}>{t('This file cannot be previewed here. Open it to play it.')}</div>}
    </div>
  );
}

export default function MediaManager({ onOpenMedia, onClose, onMergeSegments, onRenameTag, onAddMediaTags, onRemoveMediaTag, onManageCategories, onCategoriesChanged, libraryVersion, categoriesVersion, findOldCsvProject, customOutDir, bottomBar }: {
  onOpenMedia: (a: { path: string, segmentIndex?: number | undefined }) => Promise<void>,
  onClose: () => void,
  onMergeSegments: (results: SearchResult[]) => Promise<void>,
  // Changes when segments have been saved to the library from the editor, or when tags have been changed
  libraryVersion: number,
  // Changes when the tag categories have been changed
  categoriesVersion: number,
  // Asks for a new name, and renames the tag in all files, or only in one file. Returns the names if it was renamed
  onRenameTag: (a: { name: string, mediaId?: number | undefined }) => Promise<{ oldName: string, newName: string } | undefined>,
  // Asks for tags, and adds them to the whole file
  onAddMediaTags: (mediaId: number) => Promise<void>,
  onRemoveMediaTag: (mediaId: number, name: string) => Promise<void>,
  onManageCategories: () => void,
  onCategoriesChanged: () => void,
  findOldCsvProject: ReturnType<typeof useOldCsvProjects>['findOldCsvProject'],
  customOutDir: string | undefined,
  bottomBar: ReactNode,
}) {
  const { t } = useTranslation();

  const [rootDir, setRootDir] = useState<string | undefined>(() => configStore.get('mediaManagerLastDir'));
  const [currentDir, setCurrentDir] = useState<string | undefined>(() => {
    const stored = localStorage.getItem(currentDirStorageKey);
    return stored != null && rootDir != null && isInsideDir(rootDir, stored) ? stored : rootDir;
  });
  const [listing, setListing] = useState<DirListing>();
  const [listingError, setListingError] = useState<string>();
  const [summaries, setSummaries] = useState<Map<string, MediaSummary>>(() => new Map());
  const [showAllFiles, setShowAllFiles] = useState(false);
  // The video that has been cut, to be pasted (moved) into another folder
  const [cutFile, setCutFile] = useState<DirEntryFile>();
  const [indexingStatus, setIndexingStatus] = useState<string>();
  // What is shown in the preview panel
  const [selection, setSelection] = useState<{ type: 'file', path: string } | { type: 'result', result: SearchResult }>();
  const [loadedFileSegments, setLoadedFileSegments] = useState<{ mediaId: number, segments: LibrarySegment[] }>();
  const [previewSegment, setPreviewSegment] = useState<{ start: number, end: number | undefined }>();

  // Whether previews start playing by themselves. Kept in the library, undefined until it has been loaded
  const [previewAutoPlay, setPreviewAutoPlay] = useState<boolean>();
  useEffect(() => {
    let canceled = false;
    (async () => {
      let autoPlay = true;
      try {
        autoPlay = await mainApi.mediaLibraryGetPreviewAutoPlay();
      } catch (err) {
        console.error('Failed to load the state of the preview', err);
      }
      if (!canceled) setPreviewAutoPlay(autoPlay);
    })();
    return () => { canceled = true; };
    // Each folder has its own library
  }, [rootDir]);

  const changePreviewAutoPlay = useCallback((autoPlay: boolean) => {
    setPreviewAutoPlay(autoPlay);
    mainApi.mediaLibrarySetPreviewAutoPlay(autoPlay).catch((err: unknown) => console.error('Failed to save the state of the preview', err));
  }, []);

  // Search
  const [searchTags, setSearchTags] = useState<string[]>([]);
  const [searchMode, setSearchMode] = useState<TagSearchMode>('all');
  const [searchText, setSearchText] = useState('');
  const [debouncedSearchText] = useDebounce(searchText, 300);
  const [searchResults, setSearchResults] = useState<SearchResult[]>();
  const [checkedResults, setCheckedResults] = useState<ReadonlySet<string>>(() => new Set());
  const [relocateAbortController, setRelocateAbortController] = useState<AbortController>();

  const searchActive = searchTags.length > 0 || debouncedSearchText.trim() !== '';

  const chooseRootDir = useCallback(async () => {
    const { canceled, filePaths } = await showOpenDialog({ properties: ['openDirectory'], title: t('Choose a folder for the media manager'), ...(rootDir != null && { defaultPath: rootDir }) });
    const [dir] = filePaths;
    if (canceled || dir == null) return;
    setRootDir(dir);
    setCurrentDir(dir);
    // Each folder has its own library
    setCutFile(undefined);
    configStore.set('mediaManagerLastDir', dir);
  }, [rootDir, t]);

  // On first show: use the last folder, or ask for one
  const initialCheckDoneRef = useRef(false);
  useEffect(() => {
    if (initialCheckDoneRef.current) return;
    initialCheckDoneRef.current = true;
    (async () => {
      if (rootDir != null && await isDirectory(rootDir)) return;
      setRootDir(undefined);
      setCurrentDir(undefined);
      await chooseRootDir();
    })().catch(console.error);
  }, [chooseRootDir, rootDir]);

  useEffect(() => {
    if (currentDir != null) localStorage.setItem(currentDirStorageKey, currentDir);
  }, [currentDir]);

  // Incremented to load the tags again
  const [tagsVersion, setTagsVersion] = useState(0);
  const refreshTags = useCallback(() => setTagsVersion((v) => v + 1), []);

  // The versions only increase, so their sum changes when any of them does
  const { libraryTags, categories, getCategoryMenuItem } = useTagCategories({ version: libraryVersion + categoriesVersion + tagsVersion, rootDir, onChanged: onCategoriesChanged });
  const tagGroups = useMemo(() => groupTagsByCategory(libraryTags, categories), [categories, libraryTags]);

  const refreshSummaries = useCallback(async (dirListing: DirListing) => {
    const paths = dirListing.files.filter((file) => file.isMedia).map((file) => file.path);
    const newSummaries = await mainApi.mediaLibraryGetMediaSummaries(paths);
    setSummaries(new Map(newSummaries.map((summary) => [summary.path, summary])));
  }, []);

  // Show segments that were saved from the editor after the folder was listed
  const summariesLibraryVersionRef = useRef(libraryVersion);
  useEffect(() => {
    if (listing == null || summariesLibraryVersionRef.current === libraryVersion) return;
    summariesLibraryVersionRef.current = libraryVersion;
    refreshSummaries(listing).catch((err: unknown) => console.error('Failed to refresh summaries', err));
  }, [libraryVersion, listing, refreshSummaries]);

  // Imports the segments of a file's project file, or of a CSV project from an old version (which is then converted to a project file).
  // Returns whether there were any
  const importProject = useCallback(async ({ path, mediaId, isNew }: { path: string, mediaId: number, isNew: boolean }) => {
    const getProjectPath = (dir?: string) => getSuffixedOutPath({ customOutDir: dir, filePath: path, nameSuffix: 'proj.llc' });
    const projectPath = getProjectPath();
    let project: Awaited<ReturnType<typeof findOldCsvProject>>;
    if (await mainApi.pathExists(projectPath)) {
      // Files that are already in the library can have had their segments removed on purpose
      if (isNew) project = { type: 'llc', path: projectPath };
    } else if (customOutDir == null || !(await mainApi.pathExists(getProjectPath(customOutDir)))) {
      project = await findOldCsvProject({ filePath: path, customOutDir });
      // Not converted, so it would be found again every time
      if (project?.type === 'csv' && !isNew) return false;
    }
    if (project == null) return false;

    const projectSegments = await readEdlFile({ ...project, fps: undefined });
    const segments = toLibrarySegments(projectSegments.map((segment) => ({ ...createSegment(segment), segColorIndex: 0 })));
    if (segments.length === 0) return false;
    await mainApi.mediaLibraryReplaceSegments(mediaId, segments);
    return true;
  }, [customOutDir, findOldCsvProject]);

  // Incremented to list the folder again, e.g. after files have been renamed
  const [listingVersion, setListingVersion] = useState(0);

  // List the current folder, then add its media files to the library in the background (this also finds files that have been moved)
  useEffect(() => {
    if (currentDir == null) return undefined;
    const abortController = new AbortController();
    const { signal } = abortController;

    (async () => {
      setListing(undefined);
      setListingError(undefined);
      setSummaries(new Map());
      let dirListing: DirListing;
      try {
        dirListing = await listDirectory(currentDir);
      } catch (err) {
        if (!signal.aborted) setListingError(err instanceof Error ? err.message : String(err));
        return;
      }
      if (signal.aborted) return;
      setListing(dirListing);
      await refreshSummaries(dirListing);

      const mediaFiles = dirListing.files.filter((file) => file.isMedia);
      let done = 0;
      let changed = false;
      await pMap(mediaFiles, async (file) => {
        if (signal.aborted) return;
        try {
          const { media, status } = await mainApi.mediaLibraryResolveMedia(file.path);
          if (status !== 'unchanged') changed = true;
          if (await importProject({ path: file.path, mediaId: media.id, isNew: status === 'new' })) changed = true;
        } catch (err) {
          console.warn('Failed to add file to media library', file.path, err);
        }
        done += 1;
        if (!signal.aborted) setIndexingStatus(t('Indexing {{done}} / {{total}}', { done, total: mediaFiles.length }));
      }, { concurrency: 2 });

      if (signal.aborted) return;
      setIndexingStatus(undefined);
      if (changed) {
        await refreshSummaries(dirListing);
        refreshTags();
      }
    })().catch((err: unknown) => {
      console.error('Failed to list folder', err);
      setIndexingStatus(undefined);
    });

    return () => {
      abortController.abort();
      setIndexingStatus(undefined);
    };
  }, [currentDir, importProject, listingVersion, refreshSummaries, refreshTags, t]);

  // Incremented to search again
  const [searchVersion, setSearchVersion] = useState(0);

  useEffect(() => {
    // Results are only shown while searching
    if (!searchActive) return undefined;
    let canceled = false;
    (async () => {
      const results = await mainApi.mediaLibrarySearchSegments({ tags: searchTags, mode: searchMode, text: debouncedSearchText });
      if (canceled) return;
      setSearchResults(results);
      setCheckedResults(new Set());
    })().catch((err: unknown) => {
      console.error('Search failed', err);
      errorToast(t('Search failed'));
    });
    return () => { canceled = true; };
  }, [debouncedSearchText, libraryVersion, rootDir, searchActive, searchMode, searchTags, searchVersion, t]);

  const selectedFilePath = selection?.type === 'file' ? selection.path : undefined;
  const selectedFileMediaId = selectedFilePath != null ? summaries.get(selectedFilePath)?.mediaId : undefined;
  // The file that is shown in the preview panel
  const previewMediaId = selection?.type === 'result' ? selection.result.mediaId : selectedFileMediaId;

  // All segments of that file
  useEffect(() => {
    if (previewMediaId == null) return undefined;
    let canceled = false;
    (async () => {
      const segments = await mainApi.mediaLibraryGetSegments(previewMediaId);
      if (!canceled) setLoadedFileSegments({ mediaId: previewMediaId, segments });
    })().catch(console.error);
    return () => { canceled = true; };
    // Also load them again when they have been changed (e.g. a tag was renamed)
  }, [libraryVersion, previewMediaId]);
  const previewFileSegments = loadedFileSegments != null && loadedFileSegments.mediaId === previewMediaId ? loadedFileSegments.segments : undefined;

  // Tags of the whole file
  const previewMediaTags = useMediaTags({ mediaId: previewMediaId, version: libraryVersion });

  // Tags of the whole file and of all its segments, in lower case. They are highlighted in the tag bar
  const previewTags = useMemo(() => new Set([
    ...(previewMediaTags ?? []),
    ...(previewFileSegments ?? []).flatMap((segment) => getSimpleTags(segment.tags)),
  ].map((tag) => tag.toLowerCase())), [previewFileSegments, previewMediaTags]);

  const navigate = useCallback((dir: string) => {
    setCurrentDir(dir);
    setSelection(undefined);
    setPreviewSegment(undefined);
  }, []);

  const toggleSearchTag = useCallback((tag: string) => {
    setSearchTags((existing) => (existing.some((t2) => t2.toLowerCase() === tag.toLowerCase()) ? existing.filter((t2) => t2.toLowerCase() !== tag.toLowerCase()) : [...existing, tag]));
  }, []);

  const renameTag = useCallback(async (name: string, mediaId?: number) => {
    const renamed = await onRenameTag({ name, mediaId });
    if (renamed == null) return;
    const { oldName, newName } = renamed;
    const renameInList = (tags: string[]) => getSimpleTags(renameSimpleTag(Object.fromEntries(tags.map((tag) => [`#${tag}`, ''])), oldName, newName));
    if (mediaId == null) setSearchTags((existing) => (existing.some((tag) => isSameSimpleTag(tag, oldName)) ? renameInList(existing) : existing));
    setSelection((existing) => (existing?.type === 'result' && (mediaId == null || existing.result.mediaId === mediaId)
      ? { ...existing, result: { ...existing.result, tags: renameInList(existing.result.tags) } }
      : existing));
  }, [onRenameTag]);

  // mediaId: the file that the tag was clicked in, if any
  const showTagMenu = useCallback((name: string, mediaId?: number, isMediaTag?: boolean) => popupNativeMenu([
    ...(mediaId != null && isMediaTag ? [{ label: t('Remove from the whole video'), click: () => { onRemoveMediaTag(mediaId, name); } }, { type: 'separator' as const }] : []),
    getCategoryMenuItem(name),
    { label: t('Manage categories...'), click: onManageCategories },
    { type: 'separator' },
    ...(mediaId != null ? [{ label: t('Rename in this video...'), click: () => { renameTag(name, mediaId); } }] : []),
    { label: t('Rename in all videos...'), click: () => { renameTag(name); } },
  ]), [getCategoryMenuItem, onManageCategories, onRemoveMediaTag, renameTag, t]);

  // Renames a video with its images (the first becomes the cover) and other files with the same name, after showing what will change
  const renameMedia = useCallback(async (file: DirEntryFile, summary: MediaSummary | undefined) => {
    if (listing == null || currentDir == null) return;
    const oldStem = parse(file.name).name;
    const newStem = await renameMediaDialog(oldStem);
    if (newStem == null) return;

    const { items, conflicts, otherVideos } = getMediaRenamePlan({ videoName: file.name, newStem, files: listing.files });
    const renames = items.map(({ from, to }) => ({ from: join(currentDir, from), to: join(currentDir, to) }));
    const displayItems = [...items];

    // The project file can also be in the output folder
    if (customOutDir != null) {
      const projectPath = getSuffixedOutPath({ customOutDir, filePath: file.path, nameSuffix: 'proj.llc' });
      if (dirname(projectPath) !== currentDir && await mainApi.pathExists(projectPath)) {
        const to = getSuffixedOutPath({ customOutDir, filePath: join(currentDir, `${newStem}${parse(file.name).ext}`), nameSuffix: 'proj.llc' });
        renames.push({ from: projectPath, to });
        displayItems.push({ from: projectPath, to, kind: 'other' });
        if (await mainApi.pathExists(to)) conflicts.add(to);
      }
    }

    if (!await confirmMediaRenameDialog({ items: displayItems, conflicts, otherVideos })) return;

    // Windows can't rename a file that is being played in the preview
    setSelection(undefined);
    setPreviewSegment(undefined);
    const newPath = renames[0]!.to;
    try {
      await renameFiles(renames);
    } catch (err) {
      console.error('Failed to rename', err);
      errorToast(`${t('Failed to rename')}: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    try {
      if (summary != null) await mainApi.mediaLibrarySetMediaPath(summary.mediaId, newPath);
    } catch (err) {
      // The indexing finds it again by its fingerprint
      console.error('Failed to update the path in the library', err);
    }
    setListingVersion((v) => v + 1);
    setSearchVersion((v) => v + 1);
    setSelection({ type: 'file', path: newPath });
  }, [currentDir, customOutDir, listing, t]);

  // Moves the video that has been cut, with its images and other files with the same name, after showing what will be moved
  const pasteFile = useCallback(async (destDir: string) => {
    if (cutFile == null) return;
    const sourceDir = dirname(cutFile.path);
    if (resolve(sourceDir).toLowerCase() === resolve(destDir).toLowerCase()) {
      errorToast(t('The file is already in this folder'));
      return;
    }

    // Listed again, because the files may have changed since the video was cut
    let sourceListing: DirListing;
    let destListing: DirListing;
    try {
      [sourceListing, destListing] = await Promise.all([listDirectory(sourceDir), listDirectory(destDir)]);
    } catch (err) {
      console.error('Failed to list folders', err);
      errorToast(t('Failed to move files'));
      return;
    }
    if (sourceListing.files.every((file) => file.name !== cutFile.name)) {
      errorToast(t('The file that was cut no longer exists'));
      setCutFile(undefined);
      return;
    }

    const { items, conflicts, otherVideos } = getMediaMovePlan({
      videoName: cutFile.name,
      files: sourceListing.files,
      // Hidden files (e.g. .losslesscut) aren't listed, but they can't be overwritten either: renameFiles checks again
      destFileNames: [...destListing.files, ...destListing.dirs].map((entry) => entry.name),
    });
    const moves = items.map(({ name, kind }) => ({ from: join(sourceDir, name), to: join(destDir, name), kind }));
    const confirmed = await confirmMediaRenameDialog({
      items: moves.map(({ from, to, kind }) => ({ from: basename(from), to, kind })),
      conflicts: new Set([...conflicts].map((name) => join(destDir, name))),
      otherVideos,
      destDir,
    });
    if (!confirmed) return;

    // Windows can't move a file that is being played in the preview
    if (selection?.type === 'file' && selection.path === cutFile.path) {
      setSelection(undefined);
      setPreviewSegment(undefined);
    }
    let mediaId: number | undefined;
    try {
      mediaId = (await mainApi.mediaLibraryGetMediaByPath(cutFile.path))?.id;
    } catch (err) {
      console.error('Failed to look up the file in the library', err);
    }
    try {
      await renameFiles(moves);
    } catch (err) {
      console.error('Failed to move files', err);
      errorToast(`${t('Failed to move files')}: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    try {
      if (mediaId != null) await mainApi.mediaLibrarySetMediaPath(mediaId, moves[0]!.to);
    } catch (err) {
      // It's found again by its fingerprint when its folder is opened
      console.error('Failed to update the path in the library', err);
    }
    setCutFile(undefined);
    setListingVersion((v) => v + 1);
    setSearchVersion((v) => v + 1);
  }, [cutFile, selection, t]);

  const showPasteMenu = useCallback((destDir: string) => popupNativeMenu([
    { label: cutFile != null ? t('Paste {{name}}', { name: cutFile.name.replaceAll('&', '&&') }) : t('Paste'), enabled: cutFile != null, click: () => { pasteFile(destDir); } },
  ]), [cutFile, pasteFile, t]);

  // Files can't be tagged until they have been added to the library.
  // Don't add them here: the indexing only imports the project file of files that it adds itself
  const showFileMenu = useCallback((file: DirEntryFile, summary: MediaSummary | undefined) => popupNativeMenu([
    { label: t('Rename...'), click: () => { renameMedia(file, summary); } },
    { label: t('Cut'), click: () => setCutFile(file) },
    { type: 'separator' },
    { label: t('Add tags to the whole video...'), enabled: summary != null, click: () => { if (summary != null) onAddMediaTags(summary.mediaId); } },
    {
      label: t('Remove from the whole video'),
      enabled: summary != null && summary.mediaTags.length > 0,
      // & would be shown as a mnemonic
      submenu: (summary?.mediaTags ?? []).map((name) => ({ label: `#${name.replaceAll('&', '&&')}`, click: () => { if (summary != null) onRemoveMediaTag(summary.mediaId, name); } })),
    },
  ]), [onAddMediaTags, onRemoveMediaTag, renameMedia, t]);

  const clearSearch = useCallback(() => {
    setSearchTags([]);
    setSearchText('');
  }, []);

  const relocateMissing = useCallback(async () => {
    if (rootDir == null || relocateAbortController != null) return;
    const abortController = new AbortController();
    setRelocateAbortController(abortController);
    try {
      setIndexingStatus(t('Looking for missing files in {{dir}}', { dir: basename(rootDir) }));
      const files = await listFilesRecursively(rootDir, { signal: abortController.signal });
      const { relocated, numMissing } = await mainApi.mediaLibraryRelocateMissingMedia(files.filter((path) => isMediaFile(path)));
      setIndexingStatus(undefined);
      remote.dialog.showMessageBox({
        type: 'info',
        message: t('Found {{count}} missing files', { count: relocated.length }),
        detail: [
          ...relocated.map(({ newPath }) => newPath),
          ...(numMissing > 0 ? ['', t('{{count}} files are still missing. Choose a folder that contains them (the search includes subfolders).', { count: numMissing })] : []),
        ].join('\n'),
      });
      setSearchVersion((v) => v + 1);
      if (listing != null) await refreshSummaries(listing);
    } catch (err) {
      setIndexingStatus(undefined);
      if (abortController.signal.aborted) return;
      console.error('Failed to look for missing files', err);
      errorToast(t('Failed to look for missing files'));
    } finally {
      setRelocateAbortController(undefined);
    }
  }, [listing, refreshSummaries, relocateAbortController, rootDir, t]);

  const resultKey = (result: SearchResult) => `${result.mediaId}:${result.segmentIndex ?? 'file'}`;
  const checkedResultList = useMemo(() => (searchResults ?? []).filter((result) => checkedResults.has(resultKey(result))), [checkedResults, searchResults]);
  const numMissingResults = useMemo(() => (searchResults ?? []).filter((result) => result.missing).length, [searchResults]);

  const setResultChecked = useCallback((result: SearchResult, checked: boolean) => {
    setCheckedResults((existing) => {
      const newSet = new Set(existing);
      if (checked) newSet.add(resultKey(result));
      else newSet.delete(resultKey(result));
      return newSet;
    });
  }, []);

  const mergeableResults = useMemo(() => (searchResults ?? []).filter((result) => !result.missing && result.end != null), [searchResults]);
  const allChecked = mergeableResults.length > 0 && mergeableResults.every((result) => checkedResults.has(resultKey(result)));

  const openResult = useCallback((result: SearchResult) => {
    if (result.missing || result.mediaPath == null) {
      errorToast(t('This file is missing. Use "Find missing files" to look for it.'));
      return;
    }
    onOpenMedia({ path: result.mediaPath, segmentIndex: result.segmentIndex });
  }, [onOpenMedia, t]);

  const breadcrumbs = useMemo(() => {
    if (rootDir == null || currentDir == null) return [];
    const rel = relative(rootDir, currentDir);
    const parts = rel === '' ? [] : rel.split(sep);
    const crumbs = [{ name: basename(rootDir) || rootDir, path: rootDir }];
    let path = rootDir;
    for (const part of parts) {
      path = `${path}${path.endsWith(sep) ? '' : sep}${part}`;
      crumbs.push({ name: part, path });
    }
    return crumbs;
  }, [currentDir, rootDir]);

  // Files that have been tagged the most come first. The sort is stable, so files with the same count keep the folder's order
  const visibleFiles = useMemo(() => (listing?.files ?? [])
    .filter((file) => showAllFiles || file.isMedia)
    .toSorted((a, b) => (summaries.get(b.path)?.tagCount ?? 0) - (summaries.get(a.path)?.tagCount ?? 0)), [listing, showAllFiles, summaries]);

  const searchModeLabels: Record<TagSearchMode, string> = { all: t('All tags'), any: t('Any tag') };

  const getResultName = (result: SearchResult) => {
    if (result.segmentIndex == null) return t('Whole video');
    return result.name || <span className={styles['muted']}>{t('Segment {{index}}', { index: result.segmentIndex + 1 })}</span>;
  };

  const getOpenLabel = (result: SearchResult) => {
    if (result.segmentIndex == null) return t('Open');
    return t('Open and jump to segment');
  };

  const mediaTagsContent = previewMediaId != null && (
    <div style={{ margin: '.5em 0' }}>
      <span className={styles['muted']}>{t('Video tags')}: </span>
      <TagChips tags={[]} mediaTags={previewMediaTags} onContextMenu={(tag, isMediaTag) => showTagMenu(tag, previewMediaId, isMediaTag)} />
      <FaPlus role="button" className={styles['tagBarButton']} style={{ verticalAlign: 'middle' }} onClick={() => onAddMediaTags(previewMediaId)} title={t('Add tags to the whole video')} />
    </div>
  );

  let previewContent: ReactNode;
  if (selection?.type === 'result') {
    const { result } = selection;
    previewContent = (
      <>
        {!result.missing && result.mediaPath != null ? (
          previewAutoPlay != null && <Preview key={result.mediaPath} path={result.mediaPath} start={result.start} end={result.end} autoPlay={previewAutoPlay} onAutoPlayChange={changePreviewAutoPlay} />
        ) : (
          <div style={{ padding: '1em', color: dangerColor }}><FaExclamationTriangle /> {t('This file is missing. Use "Find missing files" to look for it.')}</div>
        )}
        <div style={{ padding: '.5em', overflow: 'auto' }}>
          <div style={{ fontWeight: 'bold', wordBreak: 'break-all' }}>{result.mediaPath != null ? basename(result.mediaPath) : '?'}</div>
          <div className={styles['muted']} style={{ wordBreak: 'break-all', fontSize: '.85em' }}>{result.mediaPath != null ? dirname(result.mediaPath) : ''}</div>
          {mediaTagsContent}
          <div style={{ marginTop: '.5em' }}>{getResultName(result)}</div>
          {result.segmentIndex != null && <div>{formatTime(result.start)}{result.end != null && ` – ${formatTime(result.end)}`}</div>}
          <div style={{ marginTop: '.3em' }}><TagChips tags={result.tags} onContextMenu={(tag) => showTagMenu(tag, result.mediaId)} /></div>
          <Button style={{ marginTop: '1em', padding: '.3em 1em' }} disabled={result.missing} onClick={() => openResult(result)}><FaPlay style={{ fontSize: '.8em' }} /> {getOpenLabel(result)}</Button>
        </div>
      </>
    );
  } else if (selection?.type === 'file') {
    const { path } = selection;
    previewContent = (
      <>
        {previewAutoPlay != null && <Preview key={path} path={path} start={previewSegment?.start ?? 0} end={previewSegment?.end} autoPlay={previewAutoPlay} onAutoPlayChange={changePreviewAutoPlay} />}
        <div style={{ padding: '.5em', overflow: 'auto', flexGrow: 1 }}>
          <div style={{ fontWeight: 'bold', wordBreak: 'break-all' }}>{basename(path)}</div>
          <Button style={{ margin: '.5em 0', padding: '.3em 1em' }} onClick={() => onOpenMedia({ path })}><FaPlay style={{ fontSize: '.8em' }} /> {t('Open')}</Button>
          {mediaTagsContent}
          {previewFileSegments != null && previewFileSegments.length > 0 && (
            <table className={styles['table']}>
              <tbody>
                {previewFileSegments.map((segment, index) => (
                  <tr
                    // Segments have no ID, and the list only changes when another file is selected
                    // eslint-disable-next-line react/no-array-index-key
                    key={index}
                    className={styles['row']}
                    onClick={() => setPreviewSegment({ start: segment.start, end: segment.end })}
                    onDoubleClick={() => onOpenMedia({ path, segmentIndex: index })}
                    title={t('Click to preview, double click to open')}
                  >
                    <td style={{ whiteSpace: 'nowrap' }}>{formatTime(segment.start)}{segment.end != null && ` – ${formatTime(segment.end)}`}</td>
                    <td>{segment.name} <TagChips tags={getSimpleTags(segment.tags)} onContextMenu={(tag) => showTagMenu(tag, selectedFileMediaId)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </>
    );
  }

  return (
    <div className={styles['root']}>
      <div className={styles['header']}>
        <span className={styles['title']}>{t('Media manager')}</span>
        <Button style={{ padding: '.2em .8em' }} onClick={chooseRootDir} title={rootDir}>
          <FaFolderOpen style={{ verticalAlign: 'middle' }} /> {rootDir != null ? basename(rootDir) || rootDir : t('Choose folder')}
        </Button>

        <div style={{ display: 'flex', alignItems: 'center', gap: '.3em', flexGrow: 1, minWidth: '15em' }}>
          <FaSearch style={{ opacity: 0.6 }} />
          <TextInput style={{ padding: '.3em .5em', fontSize: '1em' }} value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder={t('Search segment names and file names')} />
        </div>

        <Button style={{ padding: '.2em .8em' }} onClick={() => setSearchMode((m) => (m === 'all' ? 'any' : 'all'))} title={t('How to combine the selected tags')}>
          {searchModeLabels[searchMode]}
        </Button>
        {searchActive && <Button style={{ padding: '.2em .8em' }} onClick={clearSearch}>{t('Clear search')}</Button>}

        <Button
          style={{ padding: '.2em .8em' }}
          onClick={relocateAbortController != null ? () => relocateAbortController.abort() : relocateMissing}
          disabled={rootDir == null}
          title={t('Look for files that have been moved, in the chosen folder and its subfolders')}
        >
          {relocateAbortController != null && t('Cancel')}
          {relocateAbortController == null && t('Find missing files')}
        </Button>

        <FaTimes role="button" style={{ cursor: 'pointer', fontSize: '1.3em', padding: '.2em' }} onClick={onClose} title={t('Close media manager')} />
      </div>

      <div className={styles['tagBar']}>
        <span className={styles['muted']}>{t('Tags')}:</span>
        <FaCog role="button" className={styles['tagBarButton']} onClick={onManageCategories} title={t('Manage categories...')} />
        {libraryTags.length === 0 && <span className={styles['muted']}>{t('No tags yet. Right click a video to add tags to it, or add tags to segments with "Add tags to selected segments" (in the segment list menu or with a keyboard shortcut).')}</span>}
        {tagGroups.map(({ category, tags }) => (
          <div key={category?.id ?? 'uncategorized'} className={styles['tagGroup']}>
            {categories.length > 0 && <span className={styles['muted']}>{category?.name ?? t('Uncategorized')}</span>}
            {tags.map(({ name, count }) => {
              const active = searchTags.some((tag) => isSameSimpleTag(tag, name));
              const inVideo = !active && previewTags.has(name.toLowerCase());
              return (
                <span
                  key={name}
                  role="button"
                  className={[styles['chipButton'], ...(active ? [styles['chipActive']] : []), ...(inVideo ? [styles['chipInVideo']] : [])].join(' ')}
                  onClick={() => toggleSearchTag(name)}
                  onContextMenu={() => showTagMenu(name)}
                  title={t('Click to search. Right click for more')}
                >
                  #{name} <span style={{ opacity: 0.6 }}>{count}</span>
                </span>
              );
            })}
          </div>
        ))}
      </div>

      <div className={styles['body']}>
        <div className={styles['tree']} role="tree">
          {rootDir != null && currentDir != null && (
            <DirTreeNode key={rootDir} path={rootDir} name={basename(rootDir) || rootDir} depth={0} currentDir={currentDir} onNavigate={navigate} onContextMenu={showPasteMenu} />
          )}
        </div>

        <div className={styles['main']}>
          {searchActive ? (
            <>
              <div className={styles['breadcrumbs']}>
                <span>{t('Search results')}: {searchResults?.length ?? '…'}</span>
                {numMissingResults > 0 && <span style={{ color: dangerColor, marginLeft: '1em' }}><FaExclamationTriangle /> {t('{{count}} results are in missing files', { count: numMissingResults })}</span>}
              </div>
              <div className={styles['list']}>
                {searchResults != null && searchResults.length === 0 && <div className={styles['empty']}>{t('No segments found')}</div>}
                {searchResults != null && searchResults.length > 0 && (
                  <table className={styles['table']}>
                    <thead>
                      <tr>
                        <th style={{ width: '2em' }}>
                          <Checkbox checked={allChecked} onCheckedChange={(checked) => setCheckedResults(checked === true ? new Set(mergeableResults.map((r) => resultKey(r))) : new Set())} title={t('Check all')} />
                        </th>
                        <th>{t('File')}</th>
                        <th>{t('Segment')}</th>
                        <th>{t('Time')}</th>
                        <th>{t('Tags')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {searchResults.map((result) => {
                        const key = resultKey(result);
                        const selected = selection?.type === 'result' && resultKey(selection.result) === key;
                        return (
                          <tr
                            key={key}
                            className={[styles['row'], ...(selected ? [styles['rowSelected']] : [])].join(' ')}
                            onClick={() => setSelection({ type: 'result', result })}
                            onDoubleClick={() => openResult(result)}
                            style={result.missing ? { color: dangerColor } : undefined}
                          >
                            <td onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                              <Checkbox checked={checkedResults.has(key)} disabled={result.missing || result.end == null} onCheckedChange={(checked) => setResultChecked(result, checked === true)} />
                            </td>
                            <td title={result.mediaPath} style={{ wordBreak: 'break-all' }}>
                              {result.missing && <FaExclamationTriangle title={t('Missing file')} style={{ marginRight: '.3em' }} />}
                              {result.mediaPath != null ? basename(result.mediaPath) : '?'}
                            </td>
                            <td>{getResultName(result)}</td>
                            <td style={{ whiteSpace: 'nowrap' }}>{result.segmentIndex != null && formatTime(result.start)}{result.end != null && ` – ${formatTime(result.end)}`}</td>
                            <td><TagChips tags={result.tags} mediaTags={result.mediaTags} onContextMenu={(tag, isMediaTag) => showTagMenu(tag, result.mediaId, isMediaTag)} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
              <div className={styles['footer']}>
                <Button style={{ padding: '.2em .8em' }} disabled={checkedResultList.length === 0} onClick={() => onMergeSegments(checkedResultList)}>
                  <AiOutlineMergeCells style={{ verticalAlign: 'middle' }} /> {t('Merge checked segments ({{count}})', { count: checkedResultList.length })}
                </Button>
                <span className={styles['muted']}>{t('Double click a segment to open it')}</span>
                <span style={{ flexGrow: 1 }} />
                {indexingStatus != null && <span className={styles['muted']}>{indexingStatus}</span>}
              </div>
            </>
          ) : (
            <>
              <div className={styles['breadcrumbs']}>
                {breadcrumbs.map((crumb, i) => (
                  <span key={crumb.path}>
                    {i > 0 && <span className={styles['muted']}> / </span>}
                    <span role="button" className={styles['crumb']} onClick={() => navigate(crumb.path)}>{crumb.name}</span>
                  </span>
                ))}
              </div>
              <div className={styles['list']} onContextMenu={() => { if (currentDir != null) showPasteMenu(currentDir); }}>
                {rootDir == null && (
                  <div className={styles['empty']}>
                    <Button style={{ padding: '.4em 1.5em' }} onClick={chooseRootDir}>{t('Choose folder')}</Button>
                  </div>
                )}
                {listingError != null && <div className={styles['empty']} style={{ color: dangerColor }}>{listingError}</div>}
                {listing != null && listing.dirs.length === 0 && visibleFiles.length === 0 && <div className={styles['empty']}>{t('This folder is empty')}</div>}
                {listing != null && (listing.dirs.length > 0 || visibleFiles.length > 0) && (
                  <table className={styles['table']}>
                    <thead>
                      <tr>
                        <th>{t('Name')}</th>
                        <th style={{ width: '6em' }}>{t('Size')}</th>
                        <th style={{ width: '5em' }}>{t('Segments')}</th>
                        <th>{t('Tags')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {listing.dirs.map((dir) => (
                        <tr
                          key={dir.path}
                          className={styles['row']}
                          onDoubleClick={() => navigate(dir.path)}
                          onContextMenu={(e) => { e.stopPropagation(); showPasteMenu(dir.path); }}
                          title={t('Double click to open the folder. Right click to paste')}
                        >
                          <td><FaFolder style={{ color: 'var(--amber-9)', marginRight: '.4em', verticalAlign: 'middle' }} />{dir.name}</td>
                          <td />
                          <td />
                          <td />
                        </tr>
                      ))}
                      {visibleFiles.map((file) => {
                        const summary = summaries.get(file.path);
                        const selected = selection?.type === 'file' && selection.path === file.path;
                        return (
                          <tr
                            key={file.path}
                            className={[styles['row'], ...(selected ? [styles['rowSelected']] : [])].join(' ')}
                            onClick={() => {
                              if (!file.isMedia) return;
                              setSelection({ type: 'file', path: file.path });
                              setPreviewSegment(undefined);
                            }}
                            onDoubleClick={() => file.isMedia && onOpenMedia({ path: file.path })}
                            onContextMenu={(e) => {
                              // Other files are like empty space: their menu is the one of the folder
                              if (!file.isMedia) return;
                              e.stopPropagation();
                              showFileMenu(file, summary);
                            }}
                            title={file.isMedia ? t('Double click to open. Right click to rename or add tags') : undefined}
                            style={file.isMedia && cutFile?.path !== file.path ? undefined : { opacity: 0.5 }}
                          >
                            <td style={{ wordBreak: 'break-all' }}>
                              {file.isMedia ? <FaFileVideo style={{ marginRight: '.4em', verticalAlign: 'middle', color: 'var(--cyan-9)' }} /> : <FaFile style={{ marginRight: '.4em', verticalAlign: 'middle' }} />}
                              {file.name}
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}>{prettyBytes(file.size, { maximumFractionDigits: 1 })}</td>
                            <td>{summary != null && summary.segmentCount > 0 ? summary.segmentCount : ''}</td>
                            <td><TagChips tags={summary?.tags ?? []} mediaTags={summary?.mediaTags} onContextMenu={(tag, isMediaTag) => showTagMenu(tag, summary?.mediaId, isMediaTag)} /></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
              <div className={styles['footer']}>
                <Checkbox checked={showAllFiles} onCheckedChange={(checked) => setShowAllFiles(checked === true)} label={t('Show all files')} />
                <span style={{ flexGrow: 1 }} />
                {indexingStatus != null && <span className={styles['muted']}>{indexingStatus}</span>}
              </div>
            </>
          )}
        </div>

        {/* Always shown, so that the list doesn't change its layout between the two clicks of a double click */}
        <div className={styles['preview']}>
          {previewContent ?? <div className={styles['empty']}>{t('Select a file or a segment to preview it')}</div>}
        </div>
      </div>

      {bottomBar}
    </div>
  );
}
