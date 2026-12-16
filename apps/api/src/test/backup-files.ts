// Reading a backup file the way a person restoring one does (backups design, "Restore"): unpack
// the outer tar, decrypt each part with the private key, unpack the files part. For the backup
// tests only; the parts they make are small, so everything is read into memory here.
import { open, readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { readAgeHeader, type CheckRestoreBody } from '@rr/shared';
import { Decrypter, generateX25519Identity, identityToRecipient } from 'age-encryption';
import * as tar from 'tar-stream';
import { onTestFinished } from 'vitest';
import { backupLayoutOf } from '../restore/backup-reader.js';

/** A key pair made for one test, as Gerar chave makes it: never a real key. */
export async function testBackupKey(): Promise<{ identity: string; publicKey: string }> {
  const identity = await generateX25519Identity();
  return { identity, publicKey: await identityToRecipient(identity) };
}

/** The entries of a tar archive, by name, in the order they are stored. */
export async function tarEntries(archive: Buffer): Promise<Map<string, Buffer>> {
  const entries = new Map<string, Buffer>();
  const extract = tar.extract();
  const finished = new Promise<void>((done, fail) => {
    extract.on('entry', (header, stream, next) => {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: unknown) => chunks.push(chunk as Buffer));
      stream.on('end', () => {
        entries.set(header.name, Buffer.concat(chunks));
        next();
      });
      stream.on('error', fail);
    });
    extract.on('finish', () => done());
    extract.on('error', fail);
  });
  extract.end(archive);
  await finished;
  return entries;
}

export async function tarEntriesOfFile(path: string): Promise<Map<string, Buffer>> {
  return tarEntries(await readFile(path));
}

/** An age-encrypted part's plaintext, decrypted with the test's private key. */
export async function decryptPart(encrypted: Buffer, identity: string): Promise<Buffer> {
  const decrypter = new Decrypter();
  decrypter.addIdentity(identity);
  return Buffer.from(await decrypter.decrypt(encrypted));
}

/** What the browser sends instead of the private key: each part's own one-time key. */
export async function partKeysOf(path: string, identity: string): Promise<CheckRestoreBody> {
  const file = await open(path, 'r');
  try {
    const fileKeys: CheckRestoreBody['fileKeys'] = [];
    for (const part of (await backupLayoutOf(path)).parts) {
      const header = await readAgeHeader(async (offset, length) => {
        const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, offset);
        return buffer.subarray(0, bytesRead);
      }, part);
      const decrypter = new Decrypter();
      decrypter.addIdentity(identity);
      const opened = await decrypter.decryptHeader(header!);
      fileKeys.push({ part: part.name, fileKey: Buffer.from(opened).toString('base64') });
    }
    return { publicKey: await identityToRecipient(identity), fileKeys };
  } finally {
    await file.close();
  }
}

/** The uploaded files inside a decrypted `files.tar.gz.age`, by name. */
export async function filesInArchive(gzippedTar: Buffer): Promise<Map<string, Buffer>> {
  return tarEntries(gunzipSync(gzippedTar));
}

/**
 * Errors nobody caught while the test runs: in the worker each one would stop the process. Call
 * at the start of a test; read it after `settled()`.
 */
export function uncaughtErrors(): unknown[] {
  const caught: unknown[] = [];
  const record = (error: unknown) => caught.push(error);
  process.on('uncaughtException', record);
  process.on('unhandledRejection', record);
  onTestFinished(() => {
    process.off('uncaughtException', record);
    process.off('unhandledRejection', record);
  });
  return caught;
}

/** Waits until the streams of a failed backup have finished destroying themselves. */
export function settled(): Promise<void> {
  return new Promise((done) => setTimeout(done, 100));
}
