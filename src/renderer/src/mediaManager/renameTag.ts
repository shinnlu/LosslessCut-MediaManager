import JSON5 from 'json5';

import { renameSimpleTag } from '../../../common/simpleTags';


// Kept here (without Electron) so that it can be tested.
// Doesn't use the project schema, so that also unknown properties and older versions are kept as they are.
export function renameTagInLlcProjectText(text: string, oldName: string, newName: string) {
  const project: { cutSegments?: { tags?: Record<string, unknown> | null }[] } | null = JSON5.parse(text);
  let changed = false;
  if (Array.isArray(project?.cutSegments)) {
    for (const segment of project.cutSegments) {
      if (segment?.tags == null || typeof segment.tags !== 'object') continue;
      const tags = renameSimpleTag(segment.tags, oldName, newName);
      if (tags === segment.tags) continue;
      segment.tags = tags;
      changed = true;
    }
  }
  return { text: changed ? JSON5.stringify(project, null, 2) : text, changed };
}
