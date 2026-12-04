// PostgreSQL errors retain their constraint identity through the driver's nested causes.
import { expect, test } from 'vitest';
import { duplicateEntryKey, isDuplicateEntryError, queryRows } from './client.js';
import { sql } from 'drizzle-orm';
import type { Db } from './client.js';
test('a unique violation exposes the actual constraint, without parsing a localized message', () => {
  const driver = Object.assign(new Error('localized message'), {
    code: '23505',
    constraint: 'users_username_unique',
  });
  const error = new Error('query failed', { cause: driver });
  expect(isDuplicateEntryError(error)).toBe(true);
  expect(duplicateEntryKey(error)).toBe('users_username_unique');
  expect(isDuplicateEntryError(Object.assign(new Error('other failure'), { code: '23503' }))).toBe(
    false,
  );
});
test('raw queries return node-postgres rows instead of MySQL tuple metadata', async () => {
  const db = { execute: async () => ({ rows: [{ answer: 42 }], rowCount: 1 }) } as unknown as Db;
  expect(await queryRows(db, sql`select 42 as answer`)).toEqual([{ answer: 42 }]);
});
