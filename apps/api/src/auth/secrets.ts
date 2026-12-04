import { createHash, randomBytes } from 'node:crypto';

/** A new secret for a session cookie or an API token: 32 random bytes as 43 base64url characters. */
export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * What the database stores instead of a token: its SHA-256 as 64 hex characters. A plain hash is
 * enough because the tokens are long and random (nothing to guess, unlike a password).
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
