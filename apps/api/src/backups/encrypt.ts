// Encrypting a backup part to the company's age public key as it streams (backups design, "The
// backup file"): no plaintext byte is written to disk and no part is held whole in memory, since
// age-encryption encrypts a web ReadableStream in 64 KiB chunks. Only the private key, which never
// reaches the server, can decrypt the result.
//
// The bridges between Node and web streams are written out here rather than Readable.toWeb and
// Readable.fromWeb: those adapters emit an error nobody can listen to when a backup is stopped
// halfway, which would bring the worker down.
import { Readable } from 'node:stream';
import { ReadableStream, type ReadableStreamDefaultReader } from 'node:stream/web';
import { Encrypter } from 'age-encryption';

/**
 * Whether age can encrypt to `publicKey`: its bech32 checksum and its X25519 key are checked, not
 * only its letters (AGE_PUBLIC_KEY_PATTERN), so a mistyped pasted key is refused when saved
 * rather than failing every backup. Pure CPU: no file, network or clock.
 */
export function canEncryptTo(publicKey: string): boolean {
  try {
    new Encrypter().addRecipient(publicKey);
    return true;
  } catch {
    return false;
  }
}

/**
 * The age encryption of `source` to `publicKey` (`age1…`), as a stream. An invalid key throws at
 * once; an error of `source` fails the returned stream with that same error, and destroying the
 * returned stream stops reading `source`.
 */
export function encryptStream(source: Readable, publicKey: string): Readable {
  const encrypter = new Encrypter();
  encrypter.addRecipient(publicKey);
  const opening = encrypter
    .encrypt(webStreamOf(source))
    .then((ciphertext) => ciphertext.getReader());
  // A failure here also fails the first read; this only keeps it from going unhandled meanwhile.
  opening.catch(() => undefined);
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  return new Readable({
    async read() {
      try {
        reader ??= await opening;
        const next = await reader.read();
        this.push(next.done ? null : next.value);
      } catch (error) {
        this.destroy(error as Error);
      }
    },
    destroy(error, done) {
      if (reader) reader.cancel(error).catch(() => undefined);
      source.destroy();
      done(error);
    },
  });
}

/** `source` as a web stream, read only when age asks for more. */
function webStreamOf(source: Readable): ReadableStream<Uint8Array> {
  const chunks = source[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        // The iterator listens only from its first read; an error before that must not be lost.
        source.on('error', (error) => controller.error(error));
      },
      async pull(controller) {
        const next = await chunks.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      },
      cancel() {
        source.destroy();
      },
    },
    { highWaterMark: 0 },
  );
}
