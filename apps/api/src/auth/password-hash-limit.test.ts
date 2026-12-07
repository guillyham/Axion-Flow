// The argon2 hashes in flight are capped (passwords.ts), so a flood of logins cannot keep every
// core busy: the rest wait their turn, and a login that finds the waiting room full is refused.
import { availableParallelism } from 'node:os';
import { describe, expect, test } from 'vitest';
import { ConcurrencyLimitBusyError } from './concurrency-limit.js';
import {
  hashPassword,
  MAX_LOGIN_CHECKS_WAITING,
  MAX_PASSWORD_HASHES_AT_ONCE,
  passwordHashLimit,
  verifyPassword,
  verifyPasswordForLogin,
} from './passwords.js';

describe('password hashing is capped', () => {
  test('at most half the cores hash at once, and never fewer than one', () => {
    expect(MAX_PASSWORD_HASHES_AT_ONCE).toBe(Math.max(1, Math.floor(availableParallelism() / 2)));
  });

  test('many hashes started together run a few at a time', async () => {
    const started = Array.from({ length: MAX_PASSWORD_HASHES_AT_ONCE + 3 }, (_, index) =>
      hashPassword(`senha-${index}`),
    );

    expect(passwordHashLimit.running).toBe(MAX_PASSWORD_HASHES_AT_ONCE);
    expect(passwordHashLimit.waiting).toBe(3);

    const hashes = await Promise.all(started);
    expect(await verifyPassword(hashes[0]!, 'senha-0')).toBe(true);
    expect(passwordHashLimit.running).toBe(0);
  });

  test('a login check finding the waiting room full is refused instead of waiting', async () => {
    const hash = await hashPassword('senha-certa');
    // Every place and every seat in the waiting room taken by work that has not finished.
    let finish!: () => void;
    const held = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const occupying = Array.from(
      { length: MAX_PASSWORD_HASHES_AT_ONCE + MAX_LOGIN_CHECKS_WAITING },
      () => passwordHashLimit.run(() => held),
    );

    await expect(verifyPasswordForLogin(hash, 'senha-certa')).rejects.toBeInstanceOf(
      ConcurrencyLimitBusyError,
    );

    finish();
    await Promise.all(occupying);
    expect(await verifyPasswordForLogin(hash, 'senha-certa')).toBe(true);
  });
});
