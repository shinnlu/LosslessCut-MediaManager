import { open } from 'node:fs/promises';
import { crc32 } from 'node:zlib';

// How much of the file is read from each of the start, middle and end
export const fingerprintChunkSize = 1024 * 1024;

// A fast fingerprint of a media file, used to recognize a file after it has been moved or renamed.
// Reading the whole file of a big video would take too long, so only the file size and the start, middle and end of the file are used.
// Files that are small enough are read completely.
export async function computeFingerprint(path: string, { chunkSize = fingerprintChunkSize } = {}) {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();

    const readChunk = async (position: number, length: number) => {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, position);
      return buffer.subarray(0, bytesRead);
    };

    let crc = 0;
    if (size <= chunkSize * 3) {
      crc = crc32(await readChunk(0, size));
    } else {
      const positions = [0, Math.floor((size - chunkSize) / 2), size - chunkSize];
      for (const position of positions) {
        crc = crc32(await readChunk(position, chunkSize), crc);
      }
    }

    return `${size}:${crc.toString(16).padStart(8, '0')}`;
  } finally {
    await handle.close();
  }
}
