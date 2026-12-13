// The backups' age key pair, made here in the browser (backups design, "Encryption key"): the
// server stores only the public key, the private key goes to the administrator as a file for the
// password manager and never leaves this page otherwise. age-encryption is the TypeScript age by
// age's author (BSD-3-Clause); its X25519 keys are the `age1…` ones `age-keygen` makes and the
// server accepts (AGE_PUBLIC_KEY_PATTERN).
import { AGE_PUBLIC_KEY_PATTERN } from '@rr/shared';
import { generateX25519Identity, identityToRecipient } from 'age-encryption';

/** The private key file's name, as the screen and the docs call it. */
export const BACKUP_KEY_FILE_NAME = 'axion-flow-backup-key.txt';

/**
 * A new key pair. `privateKeyFile` reads like `age-keygen`'s output, so `age -d -i <file>` opens a
 * backup with it: a `# created:` and a `# public key:` comment, then the identity.
 *
 * X25519 explicitly, not `generateIdentity()`: that one may become a post-quantum key one day,
 * whose public key the server's `age1…` check would refuse.
 */
export async function generateBackupKey(): Promise<{ privateKeyFile: string; publicKey: string }> {
  const identity = await generateX25519Identity();
  const publicKey = await identityToRecipient(identity);
  const created = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const privateKeyFile = `# created: ${created}\n# public key: ${publicKey}\n${identity}\n`;
  return { privateKeyFile, publicKey };
}

/** A pasted public key, spaces around it ignored, as the server checks it. */
export function isAgePublicKey(text: string): boolean {
  return AGE_PUBLIC_KEY_PATTERN.test(text.trim());
}

/** `age1qpzr…ry9x8`: enough to tell two keys apart at a glance; the whole key is its tooltip. */
export function shortPublicKey(publicKey: string): string {
  return `${publicKey.slice(0, 8)}…${publicKey.slice(-5)}`;
}

/**
 * Hands the private key to the browser to save, from memory: no request carries it. The Blob URL
 * is revoked on the next turn (some browsers start the download only after the click returns).
 */
export function saveKeyFile(privateKeyFile: string): void {
  const url = URL.createObjectURL(new Blob([privateKeyFile], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = BACKUP_KEY_FILE_NAME;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url));
}
