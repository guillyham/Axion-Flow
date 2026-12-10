// Uploaded files on the server's disk (Decision 4 of the delivery 1 plan): one folder,
// RR_FILES_DIR, in production a Docker volume. Each file is named by a fresh ULID (its key),
// never by the name the person gave it, so nothing a client sends can choose where a file goes.
import { createReadStream, createWriteStream, type ReadStream } from 'node:fs';
import { mkdir, stat, unlink } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppError, MAX_ATTACHMENT_BYTES, newId } from '@rr/shared';

const KEY = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export class FileStore {
  readonly dir: string;

  constructor(dir: string) {
    this.dir = resolve(dir);
  }

  /** Where the file with this key is: always `join(dir, key)`. A key that is not a ULID throws. */
  pathOf(fileKey: string): string {
    if (!KEY.test(fileKey)) throw new Error(`Not a file key: ${JSON.stringify(fileKey)}`);
    const path = join(this.dir, fileKey);
    if (!path.startsWith(this.dir + sep)) throw new Error('File key outside the files folder');
    return path;
  }

  /**
   * Writes the stream to a new file and returns its key and size. More than `maxBytes` →
   * `file_too_large` (413); nothing at all → `empty_file` (422). On any failure nothing is kept.
   */
  async saveFile(
    stream: Readable,
    maxBytes: number = MAX_ATTACHMENT_BYTES,
  ): Promise<{ fileKey: string; sizeBytes: number }> {
    await mkdir(this.dir, { recursive: true });
    const fileKey = newId();
    const path = this.pathOf(fileKey);
    let sizeBytes = 0;
    const counter = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        sizeBytes += chunk.length;
        if (sizeBytes > maxBytes) done(new AppError('file_too_large', 413, { maxBytes }));
        else done(null, chunk);
      },
    });
    try {
      await pipeline(stream, counter, createWriteStream(path, { flags: 'wx' }));
      if (sizeBytes === 0) throw new AppError('empty_file', 422);
    } catch (error) {
      await this.removeFile(fileKey);
      throw error;
    }
    return { fileKey, sizeBytes };
  }

  /** Whether there is a file with this key (rows can outlive their bytes: see openFile). */
  async hasFile(fileKey: string): Promise<boolean> {
    try {
      return (await stat(this.pathOf(fileKey))).isFile();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }

  /** The file's bytes and size, or null when there is no such file. */
  async openFile(fileKey: string): Promise<{ stream: ReadStream; sizeBytes: number } | null> {
    const path = this.pathOf(fileKey);
    try {
      const info = await stat(path);
      if (!info.isFile()) return null;
      return { stream: createReadStream(path), sizeBytes: info.size };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  /** Removes the file; no file is fine. Only for files no row refers to. */
  async removeFile(fileKey: string): Promise<void> {
    await unlink(this.pathOf(fileKey)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }
}
