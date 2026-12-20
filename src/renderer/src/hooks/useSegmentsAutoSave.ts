import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useDebounce } from 'use-debounce';
import isEqual from 'lodash/isEqual';

import isDev from '../isDev';
import { saveLlcProject } from '../edlStore';
import { mapSaveableSegments } from '../segments';
import { getSuffixedOutPath } from '../util';
import type { StateSegment } from '../types';
import { errorToast } from '../swal';
import i18n from '../i18n';
import mainApi from '../mainApi';
import { toLibrarySegments } from '../util/mediaLibrary';
import type { LibrarySegment } from '../../../main/mediaLibrary';


const isInitialSegmentOnly = (cutSegments: StateSegment[]) => cutSegments.length === 0 || (cutSegments[0]?.initial && cutSegments[0].selected);

export default ({ autoSaveProjectFile, storeProjectInWorkingDir, filePath, customOutDir, cutSegments, mediaLibraryMedia }: {
  autoSaveProjectFile: boolean,
  storeProjectInWorkingDir: boolean,
  filePath: string | undefined,
  customOutDir: string | undefined,
  cutSegments: StateSegment[],
  // The media library ("Media manager") record of the open file, if any. Its segments are then also saved to the library
  mediaLibraryMedia: { mediaId: number, filePath: string } | undefined,
}) => {
  const projectSuffix = 'proj.llc';
  // New LLC format can be stored along with input file or in working dir (customOutDir)
  const getEdlFilePath = useCallback((fp?: string, cod?: string) => getSuffixedOutPath({ customOutDir: cod, filePath: fp, nameSuffix: projectSuffix }), []);
  const getProjectFileSavePath = useCallback((storeProjectInWorkingDirIn: boolean) => getEdlFilePath(filePath, storeProjectInWorkingDirIn ? customOutDir : undefined), [getEdlFilePath, filePath, customOutDir]);
  const projectFileSavePath = useMemo(() => getProjectFileSavePath(storeProjectInWorkingDir), [getProjectFileSavePath, storeProjectInWorkingDir]);

  const mediaId = mediaLibraryMedia != null && mediaLibraryMedia.filePath === filePath ? mediaLibraryMedia.mediaId : undefined;

  const currentSaveOperation = useMemo(() => {
    if (!projectFileSavePath) return undefined;
    return { cutSegments, projectFileSavePath, filePath, mediaId };
  }, [cutSegments, filePath, projectFileSavePath, mediaId]);

  const [debouncedSaveOperation] = useDebounce(currentSaveOperation, isDev ? 2000 : 500);

  // eslint-disable-next-line @eslint-react/naming-convention-ref-name -- TODO fix (new rule in @mifi/lint-config)
  const lastSaveOperation = useRef<typeof debouncedSaveOperation>(undefined);
  const lastLibrarySaveRef = useRef<{ mediaId: number, segments: LibrarySegment[] }>(undefined);

  const saveToLibrary = useCallback(async (saveOperation: typeof debouncedSaveOperation) => {
    try {
      if (saveOperation?.mediaId == null) return;
      const { mediaId: saveMediaId } = saveOperation;

      let segments: LibrarySegment[];
      if (isInitialSegmentOnly(saveOperation.cutSegments)) {
        // Only clear the library's segments when the user has removed all segments, not when the file was just opened
        if (lastLibrarySaveRef.current?.mediaId !== saveMediaId) return;
        segments = [];
      } else {
        segments = toLibrarySegments(saveOperation.cutSegments);
      }

      if (lastLibrarySaveRef.current?.mediaId === saveMediaId && isEqual(lastLibrarySaveRef.current.segments, segments)) return;

      console.log('Saving segments to media library', saveMediaId, segments);
      await mainApi.mediaLibraryReplaceSegments(saveMediaId, segments);
      lastLibrarySaveRef.current = { mediaId: saveMediaId, segments };
    } catch (err) {
      errorToast(i18n.t('Unable to save segments to the media manager'));
      console.error('Failed to save segments to media library', err);
    }
  }, []);

  const saveProjectFile = useCallback(async (saveOperation: typeof debouncedSaveOperation) => {
    try {
      if (!autoSaveProjectFile
        || saveOperation?.filePath == null
        // Don't create llc file if no segments yet
        // or if initial segment (and not deselected): https://github.com/mifi/lossless-cut/issues/2745#issuecomment-3979480707
        || isInitialSegmentOnly(saveOperation.cutSegments)
      ) {
        return;
      }

      if (lastSaveOperation.current && lastSaveOperation.current.projectFileSavePath === saveOperation.projectFileSavePath && isEqual(mapSaveableSegments(lastSaveOperation.current.cutSegments), mapSaveableSegments(saveOperation.cutSegments))) {
        console.log('Segments unchanged, skipping save');
        return;
      }

      console.log('Saving project file', saveOperation.projectFileSavePath, saveOperation.cutSegments);
      await saveLlcProject({ savePath: saveOperation.projectFileSavePath, mediaFilePath: saveOperation.filePath, cutSegments: saveOperation.cutSegments });
      lastSaveOperation.current = saveOperation;
    } catch (err) {
      errorToast(i18n.t('Unable to save project file'));
      console.error('Failed to save project file', err);
    }
  }, [autoSaveProjectFile]);

  // Saves the project file, and the segments to the media library (if the file is in it)
  const save = useCallback(async (saveOperation: typeof debouncedSaveOperation) => {
    await Promise.all([saveToLibrary(saveOperation), saveProjectFile(saveOperation)]);
  }, [saveProjectFile, saveToLibrary]);

  useEffect(() => {
    save(debouncedSaveOperation);
  }, [debouncedSaveOperation, save]);

  // When the file is closed or another file is opened (e.g. "next file" in the batch list), the project path changes
  // (and the segments are reset in the same render). The debounced save of the previous file's latest segments would
  // then be dropped, so save them right away instead (to the project file and the media library).
  // eslint-disable-next-line @eslint-react/naming-convention-ref-name -- TODO fix (new rule in @mifi/lint-config)
  const previousSaveOperation = useRef<typeof currentSaveOperation>(undefined);
  useEffect(() => {
    const previous = previousSaveOperation.current;
    previousSaveOperation.current = currentSaveOperation;
    if (previous != null && previous.projectFileSavePath !== currentSaveOperation?.projectFileSavePath) save(previous);
  }, [currentSaveOperation, save]);

  return {
    getEdlFilePath,
    projectFileSavePath,
    getProjectFileSavePath,
  };
};
