// Encryption of secrets the database keeps (SMTP passwords and profile API tokens), with the key
// in RR_SECRETS_KEY (32 bytes as 64 hex characters; README). AES-256-GCM: a fresh random IV for
// every value, and the auth tag makes a changed value or the wrong key fail instead of decrypting
// to garbage. Stored as `v1.<iv>.<tag>.<ciphertext>`, each part base64url, so a later scheme can
// sit beside it under another version.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const VERSION = 'v1';
const IV_BYTES = 12;

/** The stored value cannot be decrypted: another key, or it was changed. */
export class SecretUnreadableError extends Error {
  override readonly name = 'SecretUnreadableError';
}

function keyBytes(hexKey: string): Buffer {
  return Buffer.from(hexKey, 'hex');
}

export function encryptSecret(secret: string, hexKey: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, keyBytes(hexKey), iv);
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const parts = [iv, tag, data].map((part) => part.toString('base64url'));
  return [VERSION, ...parts].join('.');
}

export function decryptSecret(stored: string, hexKey: string): string {
  const [version, iv, tag, data, ...rest] = stored.split('.');
  if (version !== VERSION || !iv || !tag || data === undefined || rest.length > 0) {
    throw new SecretUnreadableError('Not an encrypted secret');
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, keyBytes(hexKey), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(data, 'base64url')),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  } catch {
    throw new SecretUnreadableError('The secret cannot be decrypted with this key');
  }
}
