// Regression (migration 0012_ids_collate_c): ids now compare by their bytes in PostgreSQL, where
// the rr_ci collation used to ignore case. A link or a client that sends an id in lower case must
// still reach the same row, so request ids are upper-cased on the way in (idInput).
import { afterAll, beforeAll, expect, test } from 'vitest';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '../test/helpers.js';

let t: TestApp;
let cookie: string;
let memberId: string;

beforeAll(async () => {
  t = await buildTestApp();
  const { admin, member } = await seedCompany(t.db);
  cookie = await loginAs(t.app, admin);
  memberId = member.id;
});
afterAll(async () => t.close());

test('a person is found by an id written in lower case', async () => {
  const res = await t.app.inject({
    method: 'GET',
    url: `/api/v1/users/${memberId.toLowerCase()}`,
    headers: { cookie },
  });

  expect(res.statusCode).toBe(200);
  expect(res.json().id).toBe(memberId);
});

test('a board is found by an id written in lower case', async () => {
  const created = await t.app.inject({
    method: 'POST',
    url: '/api/v1/boards',
    headers: { cookie },
    payload: { name: 'Marketing' },
  });
  const boardId: string = created.json().id;

  const res = await t.app.inject({
    method: 'GET',
    url: `/api/v1/boards/${boardId.toLowerCase()}`,
    headers: { cookie },
  });

  expect(res.statusCode).toBe(200);
  expect(res.json().id).toBe(boardId);
});
