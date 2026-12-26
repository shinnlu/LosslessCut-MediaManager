// Simple tags (like "#goal") are stored in a segment's tags as keys that start with "#", with an empty value.
// This keeps the project file format unchanged, so they also work with older versions and with exports.

export const simpleTagPrefix = '#';

type Tags = Record<string, string>;

export const isSimpleTagKey = (key: string) => key.startsWith(simpleTagPrefix) && key.length > simpleTagPrefix.length;

// Turns user input like "#goal", " goal " or "##goal" into "goal". Returns undefined if nothing is left.
export function normalizeSimpleTag(input: string) {
  const name = input.trim().replace(/^#+/, '').trim();
  return name.length > 0 ? name : undefined;
}

// Splits user input like "goal, #funny  replay" into tag names
export function parseSimpleTagsInput(input: string) {
  return [...new Set(input.split(/[,\s]+/).flatMap((part) => {
    const name = normalizeSimpleTag(part);
    return name != null ? [name] : [];
  }))];
}

export const getSimpleTags = (tags: Tags | undefined) => Object.keys(tags ?? {}).filter((key) => isSimpleTagKey(key)).map((key) => key.slice(simpleTagPrefix.length));

export function addSimpleTags(tags: Tags | undefined, names: string[]): Tags {
  const newTags = { ...tags };
  for (const nameIn of names) {
    const name = normalizeSimpleTag(nameIn);
    if (name != null) newTags[`${simpleTagPrefix}${name}`] = '';
  }
  return newTags;
}

export function removeSimpleTag(tags: Tags | undefined, name: string): Tags {
  const { [`${simpleTagPrefix}${name}`]: _removed, ...rest } = tags ?? {};
  return rest;
}

export const isSameSimpleTag = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// Renames a simple tag, keeping the order of the tags. If the new tag also exists, the two become one.
// Names are compared case-insensitively, like in the media library. Returns the same object if nothing changed.
export function renameSimpleTag<T extends Record<string, unknown>>(tags: T, oldName: string, newName: string): T {
  const newKey = `${simpleTagPrefix}${newName}`;
  const isOldKey = (key: string) => isSimpleTagKey(key) && isSameSimpleTag(key.slice(simpleTagPrefix.length), oldName);
  const keys = Object.keys(tags);
  if (keys.every((key) => !isOldKey(key) || key === newKey)) return tags;

  // If both exist, the value of the new tag is kept
  const newTags: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(tags)) {
    if (!isOldKey(key)) newTags[key] = value;
    else if (key === newKey || !(newKey in newTags)) newTags[newKey] = newKey in tags ? tags[newKey] : value;
  }
  return newTags as T;
}

// Groups tags by their category, in the order of the categories, with the uncategorized tags last.
// The order of the tags is kept, and categories without tags are left out.
export function groupTagsByCategory<T extends { categoryId?: number | undefined }, C extends { id: number }>(tags: T[], categories: C[]) {
  const categoryIds = new Set(categories.map(({ id }) => id));
  const groups: { category: C | undefined, tags: T[] }[] = [
    ...categories.map((category) => ({ category, tags: tags.filter((tag) => tag.categoryId === category.id) })),
    { category: undefined, tags: tags.filter((tag) => tag.categoryId == null || !categoryIds.has(tag.categoryId)) },
  ];
  return groups.filter((group) => group.tags.length > 0);
}
