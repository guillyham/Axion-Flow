// Regression: a stored secret opens only with its key, its full 16-byte auth tag and the row it
// was written for, and a key can be replaced without losing what the old one encrypted.
// - A value written by the first scheme (`v1`, before row binding) still decrypts.
// - A shortened auth tag is refused.
// - A value copied onto another row (another context) does not decrypt.
// - After a key change, RR_SECRETS_KEY_PREVIOUS keeps old values readable; new ones use the new key.
import { decryptSecret, encryptSecret, secretContext, SecretUnreadableError } from './secrets.js';

const key = '0123456789abcdef'.repeat(4);
const newKey = 'fedcba9876543210'.repeat(4);
const smtpOfCompanyA = secretContext.smtpPassword('01JCOMPANYA0000000000000000');
const smtpOfCompanyB = secretContext.smtpPassword('01JCOMPANYB0000000000000000');

/** Written with `key` by the scheme in use until 2026-12-07, as databases hold it today. */
const STORED_BEFORE_ROW_BINDING =
  'v1.caMDr6I8-nP_GLWx.LKVdSdYJ5clWtYN_qDpZPw.MVVVYIjpzlmvpdRQePWYoGcZ3ZbT';

function withShortTag(stored: string): string {
  const parts = stored.split('.');
  const tagIndex = parts.length - 2;
  parts[tagIndex] = Buffer.from(parts[tagIndex]!, 'base64url').subarray(0, 4).toString('base64url');
  return parts.join('.');
}

test('a secret stored before row binding still decrypts, for any row', () => {
  expect(decryptSecret(STORED_BEFORE_ROW_BINDING, key, smtpOfCompanyA)).toBe(
    'senha-antiga-de-teste',
  );
});

test('a shortened auth tag is refused, in the old scheme and the new one', () => {
  const current = encryptSecret('senha-do-smtp', key, smtpOfCompanyA);

  expect(() => decryptSecret(withShortTag(STORED_BEFORE_ROW_BINDING), key, smtpOfCompanyA)).toThrow(
    SecretUnreadableError,
  );
  expect(() => decryptSecret(withShortTag(current), key, smtpOfCompanyA)).toThrow(
    SecretUnreadableError,
  );
});

test('a secret copied onto another row does not decrypt there', () => {
  const stored = encryptSecret('senha-do-smtp', key, smtpOfCompanyA);

  expect(decryptSecret(stored, key, smtpOfCompanyA)).toBe('senha-do-smtp');
  expect(() => decryptSecret(stored, key, smtpOfCompanyB)).toThrow(SecretUnreadableError);
  expect(() =>
    decryptSecret(stored, key, secretContext.webhookSigningSecret('01JCOMPANYA0000000000000000')),
  ).toThrow(SecretUnreadableError);
});

test('after a key change the previous key still reads old values, and new ones use the new key', () => {
  const underOldKey = encryptSecret('senha-do-smtp', key, smtpOfCompanyA);
  const underNewKey = encryptSecret('senha-nova', newKey, smtpOfCompanyA);

  expect(decryptSecret(underOldKey, newKey, smtpOfCompanyA, [key])).toBe('senha-do-smtp');
  expect(decryptSecret(STORED_BEFORE_ROW_BINDING, newKey, smtpOfCompanyA, [key])).toBe(
    'senha-antiga-de-teste',
  );
  expect(decryptSecret(underNewKey, newKey, smtpOfCompanyA, [key])).toBe('senha-nova');
  expect(() => decryptSecret(underOldKey, newKey, smtpOfCompanyA)).toThrow(SecretUnreadableError);
});
