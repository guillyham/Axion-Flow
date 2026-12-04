// PostgreSQL 17 or newer is supported, so installers can pick their own recent version;
// the check reads the numeric version, never the distribution's version text.
import type { Db } from './client.js';
import { assertServerSupported, UnsupportedServerError } from './server-check.js';
import { createTestDb } from './testing.js';
const fake = (version: string, encoding = 'UTF8') =>
  ({ execute: async () => ({ rows: [{ version, encoding }] }) }) as unknown as Db;
test.each(['160012', '150004', '8.4.13', 'unknown'])(
  'rejects unsupported server version %s',
  async (version) => {
    await expect(assertServerSupported(fake(version))).rejects.toBeInstanceOf(
      UnsupportedServerError,
    );
  },
);
test.each(['170000', '170012', '180001', '190000'])(
  'accepts PostgreSQL 17 or newer: %s',
  async (version) => {
    await expect(assertServerSupported(fake(version))).resolves.toBeUndefined();
  },
);
test('accepts the actual isolated native server', async () => {
  const t = await createTestDb();
  try {
    await expect(assertServerSupported(t.db)).resolves.toBeUndefined();
  } finally {
    await t.drop();
  }
});

test('rejects a non-UTF8 database before migrations', async () => {
  await expect(assertServerSupported(fake('170012', 'LATIN1'))).rejects.toThrow(
    'encoding must be UTF8',
  );
});
