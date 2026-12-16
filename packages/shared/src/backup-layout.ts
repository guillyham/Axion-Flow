// Where each piece of a backup file is (apps/api/src/backups/backup-file.ts writes it): a plain tar
// with `manifest.json` first and then the encrypted parts. Shared by the browser, which looks at a
// file before sending it (Restaurar backup), and the server, which checks what arrived. Both give
// it a way to read some bytes at a place, so a file of gigabytes is never held whole.
import { z } from 'zod';

const TAR_BLOCK = 512;
const MANIFEST_MAX_BYTES = 64 * 1024;
/** An age header is a few hundred bytes; this is far more than any. */
const AGE_HEADER_MAX_BYTES = 16 * 1024;

export const backupPartNames = ['database.dump.age', 'files.tar.gz.age'] as const;

/** `manifest.json`, read from a file anyone may have made: nothing in it is trusted unchecked. */
export const backupManifestInput = z.object({
  format: z.literal('axion-flow-backup'),
  formatVersion: z.number().int().positive(),
  appVersion: z.string().max(200),
  lastMigration: z.string().max(200).nullable(),
  postgresServerVersion: z.string().max(50).nullable(),
  pgDumpVersion: z.string().max(50).nullable(),
  createdAt: z.iso.datetime(),
  publicKey: z.string().regex(/^age1[a-z0-9]{20,100}$/),
  includes: z.object({ database: z.boolean(), files: z.boolean() }),
  parts: z
    .array(
      z.object({
        name: z.enum(backupPartNames),
        sizeBytes: z.number().int().nonnegative(),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    )
    .min(1)
    .max(backupPartNames.length),
});
export type ReadBackupManifest = z.infer<typeof backupManifestInput>;

/** An encrypted part, and where in the file its bytes are. */
export type BackupPartPlace = {
  name: (typeof backupPartNames)[number];
  offset: number;
  sizeBytes: number;
  sha256: string;
};

export type BackupLayout =
  | { ok: true; manifest: ReadBackupManifest; parts: BackupPartPlace[] }
  | { ok: false; code: 'not_a_backup' | 'incomplete' | 'newer_version' };

/** Gives the bytes at a place; fewer than asked for at the end of the file. */
export type ReadBytes = (offset: number, length: number) => Promise<Uint8Array>;

const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** A tar entry's name and size; null for what is no entry of ours (the end of the tar included). */
function tarEntry(header: Uint8Array): { name: string; size: number } | null {
  if (header.length < TAR_BLOCK || textOf(header.subarray(257, 262)) !== 'ustar') return null;
  const name = textOf(header.subarray(0, 100)).replace(/\0[\s\S]*$/, '');
  const field = header.subarray(124, 136);
  // Eight gigabytes and more do not fit the octal digits: the size is then a plain binary number.
  const size =
    (field[0]! & 0x80) !== 0
      ? field.subarray(1).reduce((value, byte) => value * 256 + byte, 0)
      : Number.parseInt(textOf(field), 8);
  return Number.isSafeInteger(size) && size >= 0 ? { name, size } : null;
}

const wholeBlocks = (size: number) => Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;

/** The manifest and where each part is. Reads only the headers: the parts' bytes are not checked. */
export async function readBackupLayout(read: ReadBytes, fileSize: number): Promise<BackupLayout> {
  const first = tarEntry(await read(0, TAR_BLOCK));
  if (first?.name !== 'manifest.json' || first.size > MANIFEST_MAX_BYTES)
    return { ok: false, code: 'not_a_backup' };
  let json: unknown;
  try {
    json = JSON.parse(textOf(await read(TAR_BLOCK, first.size)));
  } catch {
    return { ok: false, code: 'not_a_backup' };
  }
  const parsed = backupManifestInput.safeParse(json);
  if (!parsed.success) return { ok: false, code: 'not_a_backup' };
  const manifest = parsed.data;
  if (manifest.formatVersion !== 1) return { ok: false, code: 'newer_version' };

  const parts: BackupPartPlace[] = [];
  let offset = TAR_BLOCK + wholeBlocks(first.size);
  for (const expected of manifest.parts) {
    const header = await read(offset, TAR_BLOCK);
    if (header.length < TAR_BLOCK) return { ok: false, code: 'incomplete' };
    const entry = tarEntry(header);
    if (entry?.name !== expected.name || entry.size !== expected.sizeBytes)
      return { ok: false, code: 'not_a_backup' };
    offset += TAR_BLOCK;
    if (offset + entry.size > fileSize) return { ok: false, code: 'incomplete' };
    parts.push({ ...expected, offset });
    offset += wholeBlocks(entry.size);
  }
  return { ok: true, manifest, parts };
}

/**
 * The header an encrypted part starts with, which the private key opens to give the part's own
 * one-time key (age's "delegated decryption"); null when the part does not start with one.
 */
export async function readAgeHeader(
  read: ReadBytes,
  part: BackupPartPlace,
): Promise<Uint8Array | null> {
  const start = await read(part.offset, Math.min(part.sizeBytes, AGE_HEADER_MAX_BYTES));
  // One character per byte, so places in the text are places in the bytes.
  const text = Array.from(start, (byte) => String.fromCharCode(byte)).join('');
  const lastLine = text.indexOf('\n--- ');
  const end = lastLine === -1 ? -1 : text.indexOf('\n', lastLine + 1);
  if (!text.startsWith('age-encryption.org/v1\n') || end === -1) return null;
  return start.subarray(0, end + 1);
}
