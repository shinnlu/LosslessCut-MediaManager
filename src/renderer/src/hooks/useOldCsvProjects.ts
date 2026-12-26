import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';

import i18n from '../i18n';
import mainApi from '../mainApi';
import { deleteFiles } from '../dialogs';
import { errorToast } from '../swal';
import { convertOldCsvProject, loadOldCsvProject } from '../edlStore';
import { getSuffixedOutPath } from '../util';
import { oldCsvProjectSuffix } from '../util/oldCsvProject';

const storageKey = 'convertedCsvProjects';

const convertedProjectsSchema = z.object({ csvPath: z.string(), projectPath: z.string(), numSegments: z.number() }).array();

// An old CSV project that has been converted to a project file (.llc), and that the user hasn't deleted or chosen to keep yet
export type ConvertedCsvProject = z.infer<typeof convertedProjectsSchema>[number];

function loadConvertedProjects(): ConvertedCsvProject[] {
  try {
    const stored = localStorage.getItem(storageKey);
    return stored != null ? convertedProjectsSchema.parse(JSON.parse(stored)) : [];
  } catch (err) {
    console.error('Failed to load the list of converted CSV projects', err);
    return [];
  }
}

// Finds the segments that old versions saved as CSV next to a media file (or in the working directory), and converts them to a project file.
// The CSV files are kept until the user chooses to delete them
export default function useOldCsvProjects({ autoSaveProjectFile, storeProjectInWorkingDir, getEdlFilePath }: {
  autoSaveProjectFile: boolean,
  storeProjectInWorkingDir: boolean,
  getEdlFilePath: (filePath: string, customOutDir?: string) => string | undefined,
}) {
  // Also kept when the app is restarted
  const [convertedCsvProjects, setConvertedCsvProjects] = useState(loadConvertedProjects);

  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(convertedCsvProjects));
  }, [convertedCsvProjects]);

  // Returns what to load the segments from, or undefined if there is no CSV project to use.
  // Only call this for files without a project file
  const findOldCsvProject = useCallback(async ({ filePath, customOutDir }: { filePath: string, customOutDir: string | undefined }): Promise<{ type: 'llc' | 'csv', path: string } | undefined> => {
    let csvPath: string | undefined;
    // Old versions used the working directory if there was one
    const possiblePaths = new Set([getSuffixedOutPath({ customOutDir, filePath, nameSuffix: oldCsvProjectSuffix }), getSuffixedOutPath({ filePath, nameSuffix: oldCsvProjectSuffix })]);
    for (const path of possiblePaths) {
      // eslint-disable-next-line no-await-in-loop
      if (await mainApi.pathExists(path)) {
        csvPath = path;
        break;
      }
    }
    if (csvPath == null) return undefined;

    // Segments in the media library are newer, and would be replaced by the ones that are loaded
    const media = await mainApi.mediaLibraryGetMediaByPath(filePath);
    if (media != null && (await mainApi.mediaLibraryGetSegments(media.id)).length > 0) return undefined;

    const cutSegments = await loadOldCsvProject(csvPath);
    if (cutSegments.length === 0) return undefined;

    // Don't create project files if the user has turned them off
    if (!autoSaveProjectFile) return { type: 'csv', path: csvPath };

    const projectPath = getEdlFilePath(filePath, storeProjectInWorkingDir ? customOutDir : undefined);
    if (projectPath == null) return undefined;
    try {
      await convertOldCsvProject({ cutSegments, savePath: projectPath, mediaFilePath: filePath });
    } catch (err) {
      console.error('Failed to convert CSV project', csvPath, err);
      errorToast(i18n.t('Unable to save project file'));
      return { type: 'csv', path: csvPath };
    }
    console.log('Converted CSV project', csvPath, projectPath);
    const converted = { csvPath, projectPath, numSegments: cutSegments.length };
    setConvertedCsvProjects((existing) => [...existing.filter((project) => project.csvPath !== converted.csvPath), converted]);
    return { type: 'llc', path: projectPath };
  }, [autoSaveProjectFile, getEdlFilePath, storeProjectInWorkingDir]);

  // Removes them from the list, but keeps the files
  const keepCsvProjects = useCallback((projects: ConvertedCsvProject[]) => {
    const csvPaths = new Set(projects.map(({ csvPath }) => csvPath));
    setConvertedCsvProjects((existing) => existing.filter(({ csvPath }) => !csvPaths.has(csvPath)));
  }, []);

  // Leave out files that have been deleted outside of the app since the last time
  useEffect(() => {
    (async () => {
      const projects = loadConvertedProjects();
      const exists = await Promise.all(projects.map(({ csvPath }) => mainApi.pathExists(csvPath)));
      const missing = projects.filter((_project, i) => !exists[i]);
      if (missing.length > 0) keepCsvProjects(missing);
    })().catch((err: unknown) => console.error('Failed to check converted CSV projects', err));
  }, [keepCsvProjects]);

  // Moves the CSV files to the trash
  const deleteCsvProjects = useCallback(async (projects: ConvertedCsvProject[]) => {
    try {
      const withExists = await Promise.all(projects.map(async (project) => ({ project, csvExists: await mainApi.pathExists(project.csvPath), projectExists: await mainApi.pathExists(project.projectPath) })));

      // The CSV file is then the only copy of the segments
      const withoutProject = withExists.filter(({ csvExists, projectExists }) => csvExists && !projectExists);
      if (withoutProject.length > 0) errorToast(i18n.t('Some CSV files were not deleted, because their project file (.llc) is missing'));

      const paths = withExists.filter(({ csvExists, projectExists }) => csvExists && projectExists).map(({ project }) => project.csvPath);
      if (paths.length > 0) await deleteFiles({ paths, signal: new AbortController().signal });
    } catch (err) {
      console.error('Failed to delete CSV projects', err);
      errorToast(i18n.t('Unable to delete file: {{message}}', { message: err instanceof Error ? err.message : String(err) }));
    }
    // Files that could not be deleted stay in the list
    const remaining = await Promise.all(projects.map(async (project) => ({ project, exists: await mainApi.pathExists(project.csvPath) })));
    keepCsvProjects(remaining.filter(({ exists }) => !exists).map(({ project }) => project));
  }, [keepCsvProjects]);

  return { convertedCsvProjects, findOldCsvProject, keepCsvProjects, deleteCsvProjects };
}
