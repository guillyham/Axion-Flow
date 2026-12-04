// What kind of image a file is, read from its first bytes ("magic numbers"), never from the name or
// the type the browser sent: a photo is shown inline, so an SVG or HTML file posing as a PNG must
// never get through (Meu perfil › Foto).
import { open } from 'node:fs/promises';
import type { PhotoContentType } from '@rr/shared';

/** The type of the image these bytes start, or null when they start none we accept. */
export function imageTypeOf(start: Uint8Array): PhotoContentType | null {
  const startsWith = (bytes: number[], offset = 0) =>
    bytes.every((byte, index) => start[offset + index] === byte);
  if (startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith([0xff, 0xd8, 0xff])) return 'image/jpeg';
  // RIFF....WEBP
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) {
    return 'image/webp';
  }
  // "GIF87a" or "GIF89a"
  if (startsWith([0x47, 0x49, 0x46, 0x38, 0x37, 0x61])) return 'image/gif';
  if (startsWith([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) return 'image/gif';
  return null;
}

/** The type of the image in the file at `path` (its first 12 bytes), or null. */
export async function imageTypeOfFile(path: string): Promise<PhotoContentType | null> {
  const file = await open(path, 'r');
  try {
    const start = new Uint8Array(12);
    await file.read(start, 0, 12, 0);
    return imageTypeOf(start);
  } finally {
    await file.close();
  }
}
