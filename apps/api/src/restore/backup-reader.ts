// Reading a backup that was sent to be restored: where its parts are, whether each arrived as it
// was made, and a part's plaintext as a stream, opened with the part's one-time key. The private
// key stays in the person's browser. Nothing decrypted is written to disk here.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { ReadableStream } from 'node:stream/web';
import { readBackupLayout, type BackupLayout, type BackupPartPlace } from '@rr/shared';
import { Decrypter } from 'age-encryption';
import { RestoreRefusal } from './restore-refusal.js';

/** The manifest of the file at `path` and its parts' places; refused when it is no whole backup. */
export async function backupLayoutOf(path: string): Promise<BackupLayout & { ok: true }> {
  const file = await open(path, 'r');
  try {
    const { size } = await file.stat();
    const layout = await readBackupLayout(async (offset, length) => {
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, offset);
      return buffer.subarray(0, bytesRead);
    }, size);
    if (!layout.ok) throw new RestoreRefusal(layout.code, 'The file is not a whole backup');
    return layout;
  } finally {
    await file.close();
  }
}

function encryptedBytes(path: string, part: BackupPartPlace, signal?: AbortSignal): Readable {
  if (part.sizeBytes === 0) return Readable.from([]);
  const end = part.offset + part.sizeBytes - 1;
  return createReadStream(path, { start: part.offset, end, ...(signal ? { signal } : {}) });
}

/** The part's SHA-256, in hex, to compare with the manifest's. */
export async function sha256OfPart(
  path: string,
  part: BackupPartPlace,
  onBytes: (count: number) => void = () => {},
  signal?: AbortSignal,
): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of encryptedBytes(path, part, signal)) {
    hash.update(chunk as Buffer);
    onBytes((chunk as Buffer).length);
  }
  return hash.digest('hex');
}

/** The part's plaintext. A key that is not its own fails with `wrong_key`, changed bytes `damaged`. */
export async function openPart(
  path: string,
  part: BackupPartPlace,
  fileKey: Uint8Array,
  onBytes: (count: number) => void = () => {},
  signal?: AbortSignal,
): Promise<Readable> {
  const source = encryptedBytes(path, part, signal);
  const chunks = source[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  const encrypted = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        const next = await chunks.next();
        if (next.done) return controller.close();
        onBytes(next.value.length);
        controller.enqueue(next.value);
      },
      cancel: () => void source.destroy(),
    },
    { highWaterMark: 0 },
  );
  const decrypter = new Decrypter();
  decrypter.addIdentity({ unwrapFileKey: () => fileKey });
  let plain: ReadableStream<Uint8Array>;
  try {
    plain = (await decrypter.decrypt(
      encrypted as unknown as Parameters<Decrypter['decrypt']>[0],
    )) as unknown as ReadableStream<Uint8Array>;
  } catch (error) {
    source.destroy();
    throw new RestoreRefusal('wrong_key', 'The key does not open this part', { cause: error });
  }
  return plaintextOf(plain, source);
}

/** The web stream as a Node one; giving up on it stops reading the file. */
function plaintextOf(plain: ReadableStream<Uint8Array>, source: Readable): Readable {
  const reader = plain.getReader();
  return new Readable({
    async read() {
      try {
        const next = await reader.read();
        this.push(next.done ? null : Buffer.from(next.value));
      } catch (cause) {
        const isStopped = cause instanceof Error && cause.name === 'AbortError';
        this.destroy(
          isStopped
            ? cause
            : new RestoreRefusal('damaged', 'The part does not decrypt to its end', { cause }),
        );
      }
    },
    destroy(error, done) {
      reader.cancel().catch(() => undefined);
      source.destroy();
      done(error);
    },
  });
}
