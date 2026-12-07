// Regression: uploads have limits beyond the size of each file. One person may upload
// RR_UPLOADS_PER_HOUR files an hour (then 429 until the next hour), and the company's files may
// take at most RR_UPLOADS_COMPANY_MAX_MB on disk (then 413 `upload_quota_exceeded`, and the file
// that would go over is not kept).
import { readdir } from 'node:fs/promises';
import { afterEach, expect, test } from 'vitest';
import { buildTestApp, loginAs, seedCompany, type TestApp } from '../test/helpers.js';

let t: TestApp | null = null;
afterEach(async () => {
  await t?.close();
  t = null;
});

async function taskToUploadTo(options: Parameters<typeof buildTestApp>[0]) {
  t = await buildTestApp(options);
  const { admin } = await seedCompany(t.db);
  const cookie = await loginAs(t.app, admin);
  const post = async (path: string, payload: object) => {
    const res = await t!.app.inject({
      method: 'POST',
      url: `/api/v1${path}`,
      headers: { cookie },
      payload,
    });
    expect(res.statusCode).toBeLessThan(300);
    return res.json();
  };
  const board = await post('/boards', { name: 'Produto' });
  const client = await post('/clients', { name: 'Cliente' });
  const project = await post('/projects', { name: 'Projeto', clientId: client.id });
  const task = await post('/tasks', { boardId: board.id, projectId: project.id, title: 'Tarefa' });
  return { cookie, number: task.number as number };
}

async function upload(cookie: string, number: number, bytes: number) {
  const body = new FormData();
  body.append('file', new Blob([Buffer.alloc(bytes, 'a')], { type: 'text/plain' }), 'notas.txt');
  const request = new Request('http://localhost/', { method: 'POST', body });
  const res = await t!.app.inject({
    method: 'POST',
    url: `/api/v1/tasks/${number}/attachments`,
    headers: { cookie, 'content-type': request.headers.get('content-type')! },
    payload: Buffer.from(await request.arrayBuffer()),
  });
  return { status: res.statusCode, body: res.json() };
}

test('one person uploads at most the hourly number of files, then again in the next hour', async () => {
  const { cookie, number } = await taskToUploadTo({ uploadsPerPersonPerHour: 2 });

  expect((await upload(cookie, number, 10)).status).toBe(201);
  expect((await upload(cookie, number, 10)).status).toBe(201);
  const third = await upload(cookie, number, 10);
  t!.clock.advance(60 * 60 * 1000);
  const nextHour = await upload(cookie, number, 10);

  expect(third.status).toBe(429);
  expect(third.body.error.code).toBe('rate_limited');
  expect(nextHour.status).toBe(201);
});

test('a file that would take the company over its storage budget is refused and not kept', async () => {
  const { cookie, number } = await taskToUploadTo({ uploadsCompanyMaxBytes: 1000 });

  const first = await upload(cookie, number, 600);
  const filesBefore = await readdir(t!.filesDir);
  const second = await upload(cookie, number, 600);

  expect(first.status).toBe(201);
  expect(second.status).toBe(413);
  expect(second.body.error.code).toBe('upload_quota_exceeded');
  expect(await readdir(t!.filesDir)).toEqual(filesBefore);
});
