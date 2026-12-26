import { useEffect, useState } from 'react';

import mainApi from '../mainApi';

// The tags of a whole file in the media library ("Media manager"). They are loaded again when `version` changes.
// undefined until they have been loaded, or if there is no file
export default function useMediaTags({ mediaId, version }: { mediaId: number | undefined, version: number }) {
  const [loaded, setLoaded] = useState<{ mediaId: number, tags: string[] }>();

  useEffect(() => {
    if (mediaId == null) return undefined;
    let canceled = false;
    (async () => {
      const tags = await mainApi.mediaLibraryGetMediaTags(mediaId);
      if (!canceled) setLoaded({ mediaId, tags });
    })().catch((err: unknown) => console.error('Failed to load the tags of the file', err));
    return () => { canceled = true; };
  }, [mediaId, version]);

  return loaded != null && loaded.mediaId === mediaId ? loaded.tags : undefined;
}
