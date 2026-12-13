// The backups' age key pair, made in the browser (backups design, "Encryption key"): the private
// key goes into a file shaped like age-keygen's, the public key is what the server stores.
import { AGE_PUBLIC_KEY_PATTERN } from '@rr/shared';
import { identityToRecipient } from 'age-encryption';
import { describe, expect, it } from 'vitest';
import { generateBackupKey, isAgePublicKey, shortPublicKey } from './backupKey.js';

describe('generateBackupKey', () => {
  it('makes an age key pair whose file holds the private key, as age-keygen writes it', async () => {
    const { privateKeyFile, publicKey } = await generateBackupKey();

    expect(publicKey).toMatch(AGE_PUBLIC_KEY_PATTERN);
    const lines = privateKeyFile.trimEnd().split('\n');
    expect(lines[0]).toMatch(/^# created: \d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(lines[1]).toBe(`# public key: ${publicKey}`);
    expect(lines[2]).toMatch(/^AGE-SECRET-KEY-1[0-9A-Z]+$/);
    expect(await identityToRecipient(lines[2]!)).toBe(publicKey);
  });

  it('makes a new pair every time', async () => {
    const first = await generateBackupKey();
    const second = await generateBackupKey();

    expect(first.publicKey).not.toBe(second.publicKey);
  });
});

describe('isAgePublicKey', () => {
  it('takes an age public key, with spaces around it, and nothing else', async () => {
    const { publicKey } = await generateBackupKey();

    expect(isAgePublicKey(publicKey)).toBe(true);
    expect(isAgePublicKey(`  ${publicKey}\n`)).toBe(true);
    expect(isAgePublicKey(publicKey.toUpperCase())).toBe(false);
    expect(isAgePublicKey('AGE-SECRET-KEY-1ABC')).toBe(false);
    expect(isAgePublicKey('ssh-ed25519 AAAA')).toBe(false);
    expect(isAgePublicKey('')).toBe(false);
  });
});

describe('shortPublicKey', () => {
  it('shows the start and the end of the key, as the screen sketch does', () => {
    const key = `age1${'qpzry9x8gf'.repeat(5)}qpzry9x8`;

    expect(shortPublicKey(key)).toBe('age1qpzr…ry9x8');
  });
});
