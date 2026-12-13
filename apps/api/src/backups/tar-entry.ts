// One entry of a tar being made with tar-stream, from bytes in memory or from a stream, as a
// promise: both tars of a backup (the files part and the outer file) add entries one at a time.
import type { Readable } from 'node:stream';
import type * as tar from 'tar-stream';

export type TarEntryHeader = { name: string; size: number; mtime: Date; mode: number };

/**
 * Adds an entry to `pack` and resolves once it is written. A stream must give exactly
 * `header.size` bytes. Its error, or the pack being destroyed, rejects, and the stream is then
 * destroyed. The stream is opened only once the entry exists, so a pack already given up on
 * never opens a file.
 */
export function addTarEntry(
  pack: tar.Pack,
  header: TarEntryHeader,
  content: Buffer | (() => Readable),
): Promise<void> {
  return new Promise<void>((done, fail) => {
    let source: Readable | null = null;
    const finished = (error?: Error | null) => {
      if (!error) return done();
      source?.destroy();
      fail(error);
    };
    const sink = Buffer.isBuffer(content)
      ? pack.entry({ ...header, size: content.length }, content, finished)
      : pack.entry(header, finished);
    // The entry's callback carries its error. Without a listener, streamx (and Readable.pipe,
    // finding none) emits it again where nothing catches it, and the worker would stop.
    sink.on('error', () => undefined);
    if (Buffer.isBuffer(content)) return;
    source = content();
    source.on('error', (error) => sink.destroy(error));
    source.pipe(sink);
  });
}
