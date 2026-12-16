// What the browser reads by itself of the key and the backup to restore, before a byte is sent:
// whether the text file holds an age private key, and whether that key opens this backup. The
// private key stays in this page. What goes to the server later is each encrypted part's own
// one-time key, which opens that part of that file and nothing else (age's delegated decryption).
import {
  readAgeHeader,
  readBackupLayout,
  type CheckRestoreBody,
  type ReadBackupManifest,
  type ReadBytes,
} from '@rr/shared';
import { Decrypter, identityToRecipient } from 'age-encryption';

const SECRET_KEY = /^AGE-SECRET-KEY-1[0-9A-Z]+$/i;
/** The key file is a few lines; anything bigger is some other file. */
const KEY_FILE_MAX_BYTES = 64 * 1024;

export type PrivateKey = { identity: string; publicKey: string };

/** The private key in the file Gerar chave saved, or age-keygen's; null when there is none. */
export async function readKeyFile(file: File): Promise<PrivateKey | null> {
  if (file.size > KEY_FILE_MAX_BYTES) return null;
  const lines = (await file.text()).split(/\r?\n/).map((line) => line.trim());
  const identity = lines.find((line) => SECRET_KEY.test(line));
  if (identity === undefined) return null;
  try {
    return { identity, publicKey: await identityToRecipient(identity) };
  } catch {
    return null;
  }
}

export type BackupToRestore = {
  file: File;
  manifest: ReadBackupManifest;
  /** What the server is given to check it with. */
  keys: CheckRestoreBody;
};
export type BackupFileProblem = 'not_a_backup' | 'incomplete' | 'newer_version' | 'wrong_key';

/** Reads the manifest and opens each part's header with the key. Gigabytes are never read. */
export async function readBackupFile(
  file: File,
  key: PrivateKey,
): Promise<{ ok: true; backup: BackupToRestore } | { ok: false; problem: BackupFileProblem }> {
  const read: ReadBytes = async (offset, length) =>
    new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
  const layout = await readBackupLayout(read, file.size);
  if (!layout.ok) return { ok: false, problem: layout.code };
  if (layout.manifest.publicKey !== key.publicKey) return { ok: false, problem: 'wrong_key' };

  const decrypter = new Decrypter();
  decrypter.addIdentity(key.identity);
  const fileKeys: CheckRestoreBody['fileKeys'] = [];
  for (const part of layout.parts) {
    const header = await readAgeHeader(read, part);
    if (header === null) return { ok: false, problem: 'not_a_backup' };
    try {
      const fileKey = await decrypter.decryptHeader(header);
      fileKeys.push({ part: part.name, fileKey: btoa(String.fromCharCode(...fileKey)) });
    } catch {
      return { ok: false, problem: 'wrong_key' };
    }
  }
  return {
    ok: true,
    backup: { file, manifest: layout.manifest, keys: { publicKey: key.publicKey, fileKeys } },
  };
}
