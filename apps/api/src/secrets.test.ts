// Secrets kept in the database (the SMTP password) are encrypted with RR_SECRETS_KEY: what is
// stored never contains the secret, and only the same key reads it back.
import { decryptSecret, encryptSecret, secretContext, SecretUnreadableError } from './secrets.js';

const key = '0123456789abcdef'.repeat(4);
const otherKey = 'fedcba9876543210'.repeat(4);
const context = secretContext.smtpPassword('01JCOMPANY00000000000000000');

test('an encrypted secret reads back with the same key, and never contains the secret', () => {
  const stored = encryptSecret('senha-do-smtp', key, context);

  expect(stored).toMatch(/^v2\./);
  expect(stored).not.toContain('senha-do-smtp');
  expect(decryptSecret(stored, key, context)).toBe('senha-do-smtp');
});

test('the same secret encrypts differently every time, so equal passwords do not show', () => {
  expect(encryptSecret('igual', key, context)).not.toBe(encryptSecret('igual', key, context));
});

test('another key, or a stored value that was changed, cannot be read', () => {
  const stored = encryptSecret('senha-do-smtp', key, context);
  const [version, keyId, iv, tag, data] = stored.split('.');
  const tampered = [version, keyId, iv, tag, `${data!.slice(0, -2)}AA`].join('.');

  expect(() => decryptSecret(stored, otherKey, context)).toThrow(SecretUnreadableError);
  expect(() => decryptSecret(tampered, key, context)).toThrow(SecretUnreadableError);
  expect(() => decryptSecret('not-a-secret', key, context)).toThrow(SecretUnreadableError);
});

test("a backup destination's secret opens only for that destination", () => {
  const nas = secretContext.backupDestinationSecret('01JDESTINATIONA000000000000');
  const bucket = secretContext.backupDestinationSecret('01JDESTINATIONB000000000000');
  const stored = encryptSecret('senha-do-sftp', key, nas);

  expect(decryptSecret(stored, key, nas)).toBe('senha-do-sftp');
  expect(() => decryptSecret(stored, key, bucket)).toThrow(SecretUnreadableError);
});
