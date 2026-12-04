// Regression: special characters in free text must never break saving or reading back. A task,
// a comment and a board are created with emoji, decomposed accents, control characters,
// zero-width characters, right-to-left text, SQL and HTML, and read back through the API:
// what people can see is kept, what would break things is cleaned (@rr/shared text.ts).
import { events, type Db } from '@rr/db';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let cookie: string;
let boardId: string;
let projectId: string;

async function call(method: 'GET' | 'POST', path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload ? { payload } : {}),
  });
  return { status: res.statusCode, body: res.json() };
}

/** "Geração" spelled with combining accents, as some keyboards and PDFs produce it. */
const decomposed = 'Geração'.normalize('NFD');

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  const { admin } = await seedCompany(db);
  cookie = await loginAs(app, admin);
  const board = await call('POST', '/boards', { name: '\uFEFF Fiscal 🧾 ' });
  boardId = board.body.id;
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

describe('a board', () => {
  test('keeps its emoji and loses the byte order mark and the spaces around it', async () => {
    const res = await call('GET', `/boards/${boardId}`);
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('Fiscal 🧾');
  });
});

describe('a task', () => {
  test('a title with every kind of special character is saved cleaned and read back', async () => {
    const title = `  ${decomposed} de NF-e 👍🏽\u0000 '; DROP TABLE tasks; -- <script>x</script> שלום\u200B `;
    const created = await call('POST', '/tasks', { boardId, projectId, title });
    expect(created.status).toBe(201);

    const expected = "Geração de NF-e 👍🏽 '; DROP TABLE tasks; -- <script>x</script> שלום";
    const read = await call('GET', `/tasks/${created.body.number}`);
    expect(read.body.title).toBe(expected);
  });

  test('the event keeps the same cleaned title, so history and reports agree', async () => {
    const created = await call('POST', '/tasks', {
      boardId,
      projectId,
      title: `Nota ${decomposed}`,
    });
    const [event] = await db
      .select({ payload: events.payload })
      .from(events)
      .where(eq(events.entityId, created.body.id));
    expect(JSON.stringify(event!.payload)).toContain('Nota Geração');
  });

  test('a title of 500 emoji fits: the limit counts characters as PostgreSQL does', async () => {
    const title = '🧾'.repeat(500);
    const created = await call('POST', '/tasks', { boardId, projectId, title });
    expect(created.status).toBe(201);
    expect((await call('GET', `/tasks/${created.body.number}`)).body.title).toBe(title);
  });

  test('a title that is only invisible characters is refused', async () => {
    const res = await call('POST', '/tasks', { boardId, projectId, title: ' \u200B\u0000\uFEFF ' });
    expect(res.status).toBe(400);
  });

  test('a description keeps its text, composed, without control characters', async () => {
    const created = await call('POST', '/tasks', {
      boardId,
      projectId,
      title: 'Com descrição',
      description: `<p>${decomposed} \u0007ok &#1;👍🏽</p><script>alert(1)</script>`,
    });
    const read = await call('GET', `/tasks/${created.body.number}`);
    expect(read.body.description).toBe('<p>Geração ok 👍🏽</p>');
  });

  test('accent-free search finds an accented title', async () => {
    await call('POST', '/tasks', { boardId, projectId, title: 'Ajuste na geração de boletos' });
    const res = await call('GET', '/task-links?search=GERACAO%20boletos');
    expect(res.body.items.map((item: { title: string }) => item.title)).toEqual([
      'Ajuste na geração de boletos',
    ]);
  });
});

describe('a comment', () => {
  test('keeps its lines and emoji; CRLF becomes LF and control characters go', async () => {
    const task = await call('POST', '/tasks', { boardId, projectId, title: 'Comentada' });
    const body = `Olá 👋🏽\r\n\t${decomposed}\u0000\r\n"aspas" & <b>negrito</b>`;
    const created = await call('POST', `/tasks/${task.body.number}/comments`, { body });
    expect(created.status).toBe(201);

    const list = await call('GET', `/tasks/${task.body.number}/comments`);
    expect(list.body.items[0].body).toBe('Olá 👋🏽\n\tGeração\n"aspas" & <b>negrito</b>');
  });
});
