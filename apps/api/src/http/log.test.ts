// What the error log may say about a failed query: the SQL and PostgreSQL SQLSTATE, never the values
// it was sent. Those can be a session's token hash, a password hash, or a comment's text.
import { sessions, type Db } from '@rr/db';
import { createTestDb } from '@rr/db/testing';
import { newId } from '@rr/shared';
import { errorLogSerializer } from './log.js';

let db: Db;
let drop: () => Promise<void>;

beforeAll(async () => {
  ({ db, drop } = await createTestDb());
});
afterAll(() => drop());

async function failedInsert(secret: string): Promise<unknown> {
  try {
    // No such company or user: the foreign keys refuse it.
    await db.insert(sessions).values({
      id: newId(),
      companyId: newId(),
      userId: newId(),
      tokenHash: secret,
      expiresAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  } catch (error) {
    return error;
  }
  throw new Error('The insert should have failed');
}

test('a failed query is logged without the values it was sent', async () => {
  const secret = 'a'.repeat(64);
  const error = await failedInsert(secret);
  expect(String((error as Error).message)).toContain(secret);

  const logged = JSON.stringify(errorLogSerializer(error));

  expect(logged).not.toContain(secret);
  expect(logged).toContain('sessions');
  expect(logged).toContain('23503');
});

test('any other error is logged as it is, with its message and stack', () => {
  const logged = errorLogSerializer(new TypeError('something broke'));

  expect(logged).toMatchObject({ type: 'TypeError', message: 'something broke' });
  expect(String((logged as { stack: string }).stack)).toContain('something broke');
});

test('PostgreSQL detail and nested query parameters never enter the log', () => {
  const cause = Object.assign(new Error('duplicate secret-token'), {
    code: '23505',
    detail: 'Key (token)=(secret-token) already exists',
    constraint: 'token_unique',
  });
  const error = Object.assign(new Error('params: secret-token'), {
    query: 'INSERT INTO tokens VALUES ($1)',
    params: ['secret-token'],
    cause,
  });
  const logged = JSON.stringify(errorLogSerializer(error));
  expect(logged).not.toContain('secret-token');
  expect(logged).not.toContain('detail');
  expect(logged).toContain('23505');
});
