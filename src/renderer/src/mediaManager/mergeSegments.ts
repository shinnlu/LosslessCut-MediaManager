import type { FFprobeStream } from '../../../common/ffprobe';
import type { Chapter } from '../types';

export interface MergeItem {
  mediaPath: string,
  start: number,
  end: number,
  name: string,
  tags: string[],
}

interface SourceMeta {
  path: string,
  streams: FFprobeStream[],
}

// The properties that must be the same in all files, for a lossless merge (concat) to work
function getStreamSignature(streams: FFprobeStream[]) {
  const video = streams.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  return {
    video: video != null ? `${video.codec_name} ${video.width}x${video.height} ${video.pix_fmt ?? ''} ${video.r_frame_rate ?? ''}` : 'none',
    audio: audio != null ? `${audio.codec_name} ${audio.sample_rate ?? ''}Hz ${audio.channels ?? ''}ch` : 'none',
  };
}

// Files whose video or audio format differs from the first file's
export function findIncompatibleSources(sources: SourceMeta[]) {
  const [first, ...rest] = sources;
  if (first == null) return [];
  const reference = getStreamSignature(first.streams);
  return rest.flatMap(({ path, streams }) => {
    const signature = getStreamSignature(streams);
    const differences = [
      ...(signature.video !== reference.video ? [{ kind: 'video' as const, expected: reference.video, actual: signature.video }] : []),
      ...(signature.audio !== reference.audio ? [{ kind: 'audio' as const, expected: reference.audio, actual: signature.audio }] : []),
    ];
    return differences.length > 0 ? [{ path, differences }] : [];
  });
}

// ffmpeg args to copy one segment to its own file (cut at the keyframe before the start)
export const getCutSegmentArgs = ({ item, outPath }: { item: MergeItem, outPath: string }) => [
  '-hide_banner',
  '-ss', String(item.start),
  '-i', item.mediaPath,
  '-t', String(item.end - item.start),
  // Video (but not cover art) and audio. Other tracks (e.g. subtitles, data) often can't be merged
  '-map', '0:V?',
  '-map', '0:a?',
  '-c', 'copy',
  '-avoid_negative_ts', 'make_zero',
  '-y', outPath,
];

export function getChapterName(item: MergeItem, fallbackName: string) {
  if (item.name) return item.name;
  if (item.tags.length > 0) return item.tags.map((tag) => `#${tag}`).join(' ');
  return fallbackName;
}

// One chapter for each merged segment
export function getMergeChapters(items: { name: string, duration: number }[]): Chapter[] {
  let time = 0;
  return items.map(({ name, duration }) => {
    const chapter = { start: time, end: time + duration, name };
    time += duration;
    return chapter;
  });
}
