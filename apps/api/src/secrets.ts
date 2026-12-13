// Encryption of secrets the database keeps (the SMTP password, profile API tokens, webhook
// signing secrets, backup destinations' secrets), with the key in RR_SECRETS_KEY (32 bytes as 64
// hex characters; README).
// AES-256-GCM: a fresh random 12-byte IV for every value, and a 16-byte auth tag that makes a
// changed value or the wrong key fail instead of decrypting to garbage. The tag length is pinned:
// a shortened tag is refused, never checked on fewer bytes.
//
// Stored as `v2.<key id>.<iv>.<tag>.<ciphertext>`, each part base64url:
// - The value is bound to the row it belongs to (its context, as additional authenticated data),
//   so a value copied onto another row or another kind of secret does not decrypt there.
// - The key id (from a hash of the key, never the key) says which key wrote it, so after a key
//   change the previous key, from RR_SECRETS_KEY_PREVIOUS, still reads values it wrote.
// Values of the first scheme, `v1.<iv>.<tag>.<ciphertext>` (no binding, no key id), still decrypt;
// they become `v2` when the secret is saved again.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_ID_BYTES = 8;

/** The stored value cannot be decrypted: another key, another row, or it was changed. */
export class SecretUnreadableError extends Error {
  override readonly name = 'SecretUnreadableError';
}

/** What each stored secret is bound to: the kind of secret and the id of its row. */
export const secretContext = {
  smtpPassword: (companyId: string) => `smtp-password:${companyId}`,
  profileUserToken: (userId: string) => `profile-user-token:${userId}`,
  webhookSigningSecret: (webhookId: string) => `webhook-signing-secret:${webhookId}`,
  /** The S3 secret access key, or the SFTP password or private key, of a backup destination. */
  backupDestinationSecret: (destinationId: string) => `backup-destination-secret:${destinationId}`,
};

function keyBytes(hexKey: string): Buffer {
  return Buffer.from(hexKey, 'hex');
}

/** Names the key without revealing it: the first bytes of its SHA-256. */
function keyIdOf(hexKey: string): string {
  return createHash('sha256')
    .update(keyBytes(hexKey))
    .digest()
    .subarray(0, KEY_ID_BYTES)
    .toString('base64url');
}

function additionalData(context: string): Buffer {
  return Buffer.from(`rr-secret:v2:${context}`, 'utf8');
}

/** Encrypts `secret` with `hexKey`, bound to `context` (one of `secretContext`). */
export function encryptSecret(secret: string, hexKey: string, context: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, keyBytes(hexKey), iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(additionalData(context));
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  const parts = [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64url'));
  return ['v2', keyIdOf(hexKey), ...parts].join('.');
}

type Sealed = { iv: Buffer; tag: Buffer; data: Buffer };

function sealedOf(iv: string, tag: string, data: string): Sealed {
  const sealed = {
    iv: Buffer.from(iv, 'base64url'),
    tag: Buffer.from(tag, 'base64url'),
    data: Buffer.from(data, 'base64url'),
  };
  if (sealed.iv.length !== IV_BYTES || sealed.tag.length !== TAG_BYTES) {
    throw new SecretUnreadableError('Not an encrypted secret');
  }
  return sealed;
}

/** Null when this key, tag or context does not open it. */
function open(sealed: Sealed, hexKey: string, aad: Buffer | null): string | null {
  try {
    const decipher = createDecipheriv(ALGORITHM, keyBytes(hexKey), sealed.iv, {
      authTagLength: TAG_BYTES,
    });
    decipher.setAuthTag(sealed.tag);
    if (aad !== null) decipher.setAAD(aad);
    return Buffer.concat([decipher.update(sealed.data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/**
 * Decrypts a stored value with `hexKey`, or with one of `previousKeys` (RR_SECRETS_KEY_PREVIOUS)
 * after a key change. `context` must be the one it was encrypted for; `v1` values have none.
 */
export function decryptSecret(
  stored: string,
  hexKey: string,
  context: string,
  previousKeys: readonly string[] = [],
): string {
  const keys = [hexKey, ...previousKeys];
  const parts = stored.split('.');

  if (parts[0] === 'v2' && parts.length === 5) {
    const [, keyId, iv, tag, data] = parts as [string, string, string, string, string];
    const sealed = sealedOf(iv, tag, data);
    const key = keys.find((candidate) => keyIdOf(candidate) === keyId);
    const plain = key === undefined ? null : open(sealed, key, additionalData(context));
    if (plain === null) throw new SecretUnreadableError('The secret cannot be decrypted here');
    return plain;
  }

  if (parts[0] === 'v1' && parts.length === 4) {
    const [, iv, tag, data] = parts as [string, string, string, string];
    const sealed = sealedOf(iv, tag, data);
    for (const key of keys) {
      const plain = open(sealed, key, null);
      if (plain !== null) return plain;
    }
    throw new SecretUnreadableError('The secret cannot be decrypted with this key');
  }

  throw new SecretUnreadableError('Not an encrypted secret');
}
