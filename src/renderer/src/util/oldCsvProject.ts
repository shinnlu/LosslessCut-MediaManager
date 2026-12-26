import i18n from 'i18next';

import { UserFacingError } from '../../errors';
import { parseCsv, parseCsvTime } from '../edlFormats';
import type { LlcProject } from '../types';

// Old versions saved the segments of a file in "<name>-llc-edl.csv" instead of a project file (.llc)
export const oldCsvProjectSuffix = 'llc-edl.csv';

// Unlike a normal CSV import, this fails if any time cannot be read, because the CSV file may be deleted after it has been converted
export function parseOldCsvProject(text: string): LlcProject['cutSegments'] {
  const trimmedText = text.trim();
  if (trimmedText === '') return [];

  const segments = parseCsv(trimmedText, (value) => {
    if (value.trim() === '') return undefined;
    // They were saved as a number of seconds. parseCsvTime would cut off everything after the milliseconds
    const seconds = Number(value);
    const time = Number.isFinite(seconds) ? seconds : parseCsvTime(value);
    if (time == null) throw new UserFacingError(i18n.t('Invalid start or end value. Must contain a number of seconds'));
    return time;
  });

  // Properties that are undefined are left out, so that this can be compared with the project after it has been saved
  return segments.map(({ start, end, name, tags }) => ({
    start,
    ...(end != null && { end }),
    name: name ?? '',
    ...(tags != null && { tags }),
  }));
}
