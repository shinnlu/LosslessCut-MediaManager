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
