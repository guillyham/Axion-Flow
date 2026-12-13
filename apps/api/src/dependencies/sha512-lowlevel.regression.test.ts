// Regression: bcrypt-pbkdf (ssh2's key decryption) gets vendor/sha512-lowlevel instead of
// tweetnacl, whose Unlicense is not an approved licence. The shim must hash like node:crypto, and
// bcrypt-pbkdf must still derive the bytes tweetnacl gave it.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { expect, test } from 'vitest';

// Relies on pnpm's node_modules layout: bcrypt-pbkdf is found from ssh2's own folder.
function fromBcryptPbkdf() {
  const fromSsh2 = createRequire(createRequire(import.meta.url).resolve('ssh2'));
  return createRequire(fromSsh2.resolve('bcrypt-pbkdf'));
}

test('bcrypt-pbkdf loads the shim, not tweetnacl', () => {
  const nacl = fromBcryptPbkdf()('tweetnacl/package.json') as { name: string };

  expect(nacl.name).toBe('@rr/sha512-lowlevel');
});

test('crypto_hash writes the SHA-512 of the first `length` bytes into out and returns 0', () => {
  const { lowlevel } = fromBcryptPbkdf()('tweetnacl') as {
    lowlevel: { crypto_hash(out: Uint8Array, message: Uint8Array, length: number): number };
  };
  const message = Buffer.from('abcdef-ignored-tail');
  const out = new Uint8Array(64);

  const result = lowlevel.crypto_hash(out, message, 6);

  expect(result).toBe(0);
  expect(Buffer.from(out).toString('hex')).toBe(
    createHash('sha512').update('abcdef').digest('hex'),
  );
});

test('pbkdf("password", "salt", 4 rounds, 32 bytes) gives the bytes tweetnacl gave', () => {
  const bcryptPbkdf = fromBcryptPbkdf()('bcrypt-pbkdf') as {
    pbkdf(
      password: Uint8Array,
      passwordLength: number,
      salt: Uint8Array,
      saltLength: number,
      key: Uint8Array,
      keyLength: number,
      rounds: number,
    ): number;
  };
  const key = new Uint8Array(32);

  const result = bcryptPbkdf.pbkdf(Buffer.from('password'), 8, Buffer.from('salt'), 4, key, 32, 4);

  expect(result).toBe(0);
  // Computed once with the original tweetnacl, before the override.
  expect(Buffer.from(key).toString('hex')).toBe(
    '5bbf0cc293587f1c3635555c27796598d47e579071bf427e9d8fbe842aba34d9',
  );
});
