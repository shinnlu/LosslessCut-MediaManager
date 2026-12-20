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

  // NOTE: Could lose a save if user closes too fast, but not a big issue I think
  const [debouncedSaveOperation] = useDebounce(currentSaveOperation, isDev ? 2000 : 500);

  // eslint-disable-next-line @eslint-react/naming-convention-ref-name -- TODO fix (new rule in @mifi/lint-config)
  const lastSaveOperation = useRef<typeof debouncedSaveOperation>(undefined);
  const lastLibrarySaveRef = useRef<{ mediaId: number, segments: LibrarySegment[] }>(undefined);

  useEffect(() => {
    async function saveToLibrary() {
      try {
        if (debouncedSaveOperation?.mediaId == null) return;
        const { mediaId: saveMediaId } = debouncedSaveOperation;

        let segments: LibrarySegment[];
        if (isInitialSegmentOnly(debouncedSaveOperation.cutSegments)) {
          // Only clear the library's segments when the user has removed all segments, not when the file was just opened
          if (lastLibrarySaveRef.current?.mediaId !== saveMediaId) return;
          segments = [];
        } else {
          segments = toLibrarySegments(debouncedSaveOperation.cutSegments);
        }

        if (lastLibrarySaveRef.current?.mediaId === saveMediaId && isEqual(lastLibrarySaveRef.current.segments, segments)) return;

        console.log('Saving segments to media library', saveMediaId, segments);
        await mainApi.mediaLibraryReplaceSegments(saveMediaId, segments);
        lastLibrarySaveRef.current = { mediaId: saveMediaId, segments };
      } catch (err) {
        errorToast(i18n.t('Unable to save segments to the media manager'));
        console.error('Failed to save segments to media library', err);
      }
    }
    saveToLibrary();

    async function save() {
      try {
        if (!autoSaveProjectFile
          || debouncedSaveOperation?.filePath == null
          // Don't create llc file if no segments yet
          // or if initial segment (and not deselected): https://github.com/mifi/lossless-cut/issues/2745#issuecomment-3979480707
          || isInitialSegmentOnly(debouncedSaveOperation.cutSegments)
        ) {
          return;
        }

        if (lastSaveOperation.current && lastSaveOperation.current.projectFileSavePath === debouncedSaveOperation.projectFileSavePath && isEqual(mapSaveableSegments(lastSaveOperation.current.cutSegments), mapSaveableSegments(debouncedSaveOperation.cutSegments))) {
          console.log('Segments unchanged, skipping save');
          return;
        }

        console.log('Saving project file', debouncedSaveOperation.projectFileSavePath, debouncedSaveOperation.cutSegments);
        await saveLlcProject({ savePath: debouncedSaveOperation.projectFileSavePath, mediaFilePath: debouncedSaveOperation.filePath, cutSegments: debouncedSaveOperation.cutSegments });
        lastSaveOperation.current = debouncedSaveOperation;
      } catch (err) {
        errorToast(i18n.t('Unable to save project file'));
        console.error('Failed to save project file', err);
      }
    }
    save();
  }, [debouncedSaveOperation, autoSaveProjectFile]);

  return {
    getEdlFilePath,
    projectFileSavePath,
    getProjectFileSavePath,
  };
};
