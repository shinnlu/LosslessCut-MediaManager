// Which files are renamed with a video, and what they are renamed to. Works on file names only, so it can be tested

const imageExtensions = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp']);

function splitName(name: string) {
  const i = name.lastIndexOf('.');
  return i > 0 ? { stem: name.slice(0, i), ext: name.slice(i) } : { stem: name, ext: '' };
}

const isImage = (name: string) => imageExtensions.has(splitName(name).ext.slice(1).toLowerCase());

const compareNames = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

// The code at the start of a video's name, followed by a space and the title, e.g. "ALD-123" in "ALD-123 出遊影片"
export function getVideoCode(stem: string) {
  return /^([a-z]{3,4}-\d{3,4}) /i.exec(stem)?.[1];
}

export interface RenameItem {
  from: string,
  to: string,
  kind: 'video' | 'cover' | 'image' | 'other',
}

// Images are sorted: no suffix, then -cover, then -1, -2 etc.
function getImageRank(stem: string) {
  const match = /-(cover|\d+)$/i.exec(stem);
  if (match == null) return [0, 0] as const;
  if (match[1]!.toLowerCase() === 'cover') return [1, 0] as const;
  return [2, Number(match[1])] as const;
}

// The first image becomes the cover (`<new name>-cover`), the others `<new name>-1`, `-2` etc.
// The files that belong to a video: its images (found by its code, the cover first), other files with the same name (e.g. `-proj.llc`),
// and other videos with the same code (the images could belong to them)
function getRelatedFiles({ videoName, files }: { videoName: string, files: { name: string, isMedia: boolean }[] }) {
  const { stem: oldStem } = splitName(videoName);
  const code = getVideoCode(oldStem)?.toLowerCase();

  const hasOldStem = (stem: string) => stem === oldStem || stem.startsWith(`${oldStem}-`);
  // The code is followed by a space, a dash or nothing, so ALD-123 doesn't match ALD-1234
  const hasCode = (stem: string) => code != null && stem.toLowerCase().startsWith(code) && /^([ -]|$)/.test(stem.slice(code.length));
  const belongsToVideo = (stem: string) => (code != null ? hasCode(stem) : hasOldStem(stem));
  // The part after the code (or the old name), so that the digits of the code aren't taken for a suffix
  const getRank = (name: string) => getImageRank(splitName(name).stem.slice(code != null ? code.length : oldStem.length));

  const otherFiles = files.filter((file) => !file.isMedia && file.name !== videoName);

  const images = otherFiles
    .filter((file) => isImage(file.name) && belongsToVideo(splitName(file.name).stem))
    .map((file) => file.name)
    .toSorted((a, b) => {
      const [rankA, numA] = getRank(a);
      const [rankB, numB] = getRank(b);
      return rankA - rankB || numA - numB || compareNames(a, b);
    });

  const others = otherFiles.filter((file) => !isImage(file.name) && hasOldStem(splitName(file.name).stem)).map((file) => file.name);

  const otherVideos = code == null ? [] : files.filter((file) => file.isMedia && file.name !== videoName && hasCode(splitName(file.name).stem)).map((file) => file.name);

  return { images, others, otherVideos };
}

// Lower case, because Windows and macOS don't tell names apart by case
const hasName = (names: string[], name: string) => names.some((n) => n.toLowerCase() === name.toLowerCase());

// Other files (e.g. `-proj.llc`, subtitles) keep the part after the old name.
// Returns the files whose name changes, the new names that are already taken by files that aren't renamed,
// and other videos with the same code (the images could belong to them)
export function getMediaRenamePlan({ videoName, newStem, files }: {
  videoName: string,
  newStem: string,
  files: { name: string, isMedia: boolean }[],
}) {
  const { stem: oldStem, ext: videoExt } = splitName(videoName);
  const { images, others, otherVideos } = getRelatedFiles({ videoName, files });

  const items: RenameItem[] = [
    { from: videoName, to: `${newStem}${videoExt}`, kind: 'video' as const },
    ...images.map((name, i): RenameItem => ({ from: name, to: `${newStem}-${i === 0 ? 'cover' : i}${splitName(name).ext}`, kind: i === 0 ? 'cover' : 'image' })),
    ...others.map((name): RenameItem => ({ from: name, to: `${newStem}${name.slice(oldStem.length)}`, kind: 'other' })),
  ].filter((item) => item.from !== item.to);

  const renamed = items.map((item) => item.from);
  const fileNames = files.map((file) => file.name);
  const conflicts = new Set(items.filter((item) => !hasName(renamed, item.to) && hasName(fileNames, item.to)).map((item) => item.to));

  return { items, conflicts, otherVideos };
}

// The video and its files keep their names. Returns them, the names that are already taken in the destination folder,
// and other videos with the same code (the images could belong to them)
export function getMediaMovePlan({ videoName, files, destFileNames }: {
  videoName: string,
  files: { name: string, isMedia: boolean }[],
  destFileNames: string[],
}) {
  const { images, others, otherVideos } = getRelatedFiles({ videoName, files });
  const items: { name: string, kind: RenameItem['kind'] }[] = [
    { name: videoName, kind: 'video' },
    ...images.map((name, i) => ({ name, kind: i === 0 ? 'cover' as const : 'image' as const })),
    ...others.map((name) => ({ name, kind: 'other' as const })),
  ];
  const conflicts = new Set(items.filter((item) => hasName(destFileNames, item.name)).map((item) => item.name));
  return { items, conflicts, otherVideos };
}
