// One entry of a tar being made with tar-stream, from bytes in memory or from a stream, as a
// promise: both tars of a backup (the files part and the outer file) add entries one at a time.
import type { Readable } from 'node:stream';
import type * as tar from 'tar-stream';

export type TarEntryHeader = { name: string; size: number; mtime: Date; mode: number };

/**
 * Adds an entry to `pack` and resolves once it is written. A stream must give exactly
 * `header.size` bytes; its error, or the pack being destroyed, rejects.
 */
export function addTarEntry(
  pack: tar.Pack,
  header: TarEntryHeader,
  content: Buffer | Readable,
): Promise<void> {
  return new Promise<void>((done, fail) => {
    const finished = (error?: Error | null) => (error ? fail(error) : done());
    if (Buffer.isBuffer(content)) {
      pack.entry({ ...header, size: content.length }, content, finished);
      return;
    }
    const sink = pack.entry(header, finished);
    content.once('error', (error) => {
      sink.destroy(error);
      fail(error);
    });
    content.pipe(sink);
  });
}
