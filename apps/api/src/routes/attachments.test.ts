// Delivery 1, task A4: files on a task and on its comments, kept on the server's disk under
// RR_FILES_DIR (here a temporary folder per test app), at most 25 MB each, downloaded only by
// people who see the task. With "Adicionar comentário à tarefa principal" the comment's files go
// to the main task too.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { attachments, events, taskTypes, type Db } from '@rr/db';
import { MAX_ATTACHMENT_BYTES, type StoredEvent } from '@rr/shared';
import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  buildTestApp,
  createTestProject,
  createTestUser,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';

let t: TestApp;
let app: FastifyInstance;
let db: Db;
let admin: TestUser;
let member: TestUser;
let colleague: TestUser;
let guest: TestUser;
let outsider: TestUser;
let stranger: TestUser;
const cookies = {} as Record<
  'admin' | 'member' | 'colleague' | 'guest' | 'outsider' | 'stranger',
  string
>;
type Who = keyof typeof cookies;

let board: any;
let doneId: string;
let devType: string;
let testeType: string;
let projectId: string;

type Reply = { status: number; body: any; headers: Record<string, unknown>; raw: Buffer };

async function call(
  who: Who | null,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  payload?: unknown,
): Promise<Reply> {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: who === null ? {} : { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  const json = res.headers['content-type']?.toString().startsWith('application/json');
  return {
    status: res.statusCode,
    body: res.body === '' || !json ? null : res.json(),
    headers: res.headers,
    raw: res.rawPayload,
  };
}

type FilePart = { name: string; type?: string; data: Buffer | string };

/** A multipart/form-data request body, as a browser's FormData sends it. */
async function form(file: FilePart | null, fields: Record<string, string> = {}, extra?: FilePart) {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  for (const part of [file, extra]) {
    if (!part) continue;
    const blob = new Blob([part.data], { type: part.type ?? 'application/octet-stream' });
    body.append(part === extra ? 'other' : 'file', blob, part.name);
  }
  const request = new Request('http://localhost/', { method: 'POST', body });
  return {
    payload: Buffer.from(await request.arrayBuffer()),
    contentType: request.headers.get('content-type')!,
  };
}

async function upload(
  number: number,
  file: FilePart | null,
  opts: { who?: Who; fields?: Record<string, string>; extra?: FilePart } = {},
): Promise<Reply> {
  const { payload, contentType } = await form(file, opts.fields, opts.extra);
  const res = await app.inject({
    method: 'POST',
    url: `/api/v1/tasks/${number}/attachments`,
    headers: { cookie: cookies[opts.who ?? 'member'], 'content-type': contentType },
    payload,
  });
  return {
    status: res.statusCode,
    body: res.body === '' ? null : res.json(),
    headers: res.headers,
    raw: res.rawPayload,
  };
}

async function uploaded(number: number, file: FilePart, who: Who = 'member'): Promise<any> {
  const res = await upload(number, file, { who });
  expect(res.status).toBe(201);
  return res.body;
}

async function newTask(body: object, who: Who = 'member'): Promise<any> {
  const res = await call(who, 'POST', '/tasks', { boardId: board.id, projectId, ...body });
  expect(res.status).toBe(201);
  return res.body;
}

/** The files in the store folder (only names: everything must be directly inside it). */
async function storedFiles(): Promise<string[]> {
  return (await readdir(t.filesDir, { recursive: true })).sort();
}

async function eventsOf(entityId: string): Promise<StoredEvent[]> {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.entityId, entityId))
    .orderBy(asc(events.seq));
  return rows as StoredEvent[];
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  colleague = await createTestUser(db, admin, { role: 'member', name: 'Cora Colega' });
  guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  outsider = await createTestUser(db, admin, { role: 'member', name: 'Fábio de Fora' });
  ({ admin: stranger } = await seedCompany(db, { name: 'Outra Empresa' }));
  for (const [who, user] of Object.entries({
    admin,
    member,
    colleague,
    guest,
    outsider,
    stranger,
  })) {
    cookies[who as Who] = await loginAs(app, user);
  }

  board = (await call('admin', 'POST', '/boards', { name: 'Produto' })).body;
  for (const user of [member, colleague, guest]) {
    const res = await call('admin', 'POST', `/boards/${board.id}/members`, { userId: user.id });
    expect(res.status).toBe(201);
  }
  doneId = (
    await call('admin', 'POST', `/boards/${board.id}/stages`, {
      name: 'Entregue',
      timeBehaviour: 'done',
    })
  ).body.id;

  const companyId = admin.companyId;
  const typeRow = async (name: string, shortName: string, isChainable: boolean) => {
    const [row] = await db
      .insert(taskTypes)
      .values({ companyId, name, shortName, isChainable })
      .returning();
    return row!.id;
  };
  devType = await typeRow('Desenvolvimento', 'DEV', false);
  testeType = await typeRow('Teste', 'TESTE', true);
  projectId = await createTestProject(db, admin);
});

afterAll(async () => {
  await t.close();
});

describe('upload and download', () => {
  test('round trip: the same bytes come back, with safe headers', async () => {
    const task = await newTask({ title: 'Com anexo' });
    const bytes = Buffer.from([0, 1, 2, 255, 254, 10, 13, 0x41]);
    const posted = await uploaded(task.number, {
      name: 'relatório final.pdf',
      type: 'application/pdf',
      data: bytes,
    });
    expect(posted).toEqual({
      id: expect.any(String),
      fileName: 'relatório final.pdf',
      contentType: 'application/pdf',
      sizeBytes: bytes.length,
      uploadedBy: { id: member.id, name: 'Márcio Membro' },
      createdAt: expect.any(String),
      commentId: null,
      url: `/api/v1/attachments/${posted.id}/download`,
    });

    const down = await call('colleague', 'GET', `/attachments/${posted.id}/download`);
    expect(down.status).toBe(200);
    expect(down.raw.equals(bytes)).toBe(true);
    expect(down.headers['content-type']).toBe('application/pdf');
    expect(down.headers['content-length']).toBe(String(bytes.length));
    expect(down.headers['x-content-type-options']).toBe('nosniff');
    expect(down.headers['content-disposition']).toBe(
      `attachment; filename="relat_rio final.pdf"; filename*=UTF-8''relat%C3%B3rio%20final.pdf`,
    );

    const listed = await call('member', 'GET', `/tasks/${task.number}/attachments`);
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual({ items: [posted] });

    const created = await eventsOf(posted.id);
    expect(created.map((e) => e.type)).toEqual(['attachment.created']);
    const [row] = await db.select().from(attachments).where(eq(attachments.id, posted.id));
    expect(created[0]!.payload).toEqual({
      after: {
        taskId: task.id,
        commentId: null,
        fileKey: row!.fileKey,
        fileName: 'relatório final.pdf',
        contentType: 'application/pdf',
        sizeBytes: bytes.length,
        uploadedBy: member.id,
      },
    });
  });

  test('a 0-byte file → 422 empty_file, nothing kept', async () => {
    const task = await newTask({ title: 'Vazio' });
    const before = await storedFiles();
    const res = await upload(task.number, { name: 'vazio.txt', data: '' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('empty_file');
    expect(await storedFiles()).toEqual(before);
    expect((await call('member', 'GET', `/tasks/${task.number}/attachments`)).body.items).toEqual(
      [],
    );
  });

  test('25 MB is accepted; 25 MB + 1 byte → 413 file_too_large, nothing kept', async () => {
    const task = await newTask({ title: 'Grande' });
    const max = await upload(task.number, {
      name: 'max.bin',
      data: Buffer.alloc(MAX_ATTACHMENT_BYTES, 1),
    });
    expect(max.status).toBe(201);
    expect(max.body.sizeBytes).toBe(MAX_ATTACHMENT_BYTES);

    const before = await storedFiles();
    const res = await upload(task.number, {
      name: 'grande.bin',
      data: Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 1),
    });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('file_too_large');
    expect(await storedFiles()).toEqual(before);
    const items = (await call('member', 'GET', `/tasks/${task.number}/attachments`)).body.items;
    expect(items.map((a: any) => a.fileName)).toEqual(['max.bin']);
  });

  test.each([
    ['SCREENSHOT.PNG', 'application/octet-stream', 10],
    ['download.bin', 'image/png', 10],
    ['screenshot.png', 'application/zip', 10],
    ['log.txt', 'application/octet-stream', 5],
  ])(
    'enforces the type limit for %s (%s) on the server and removes partial files',
    async (name, type, megabytes) => {
      const task = await newTask({ title: 'Type size limit' });
      const before = await storedFiles();
      const limit = Number(megabytes) * 1024 * 1024;
      const res = await upload(task.number, {
        name: String(name),
        type: String(type),
        data: Buffer.alloc(limit + 1, 1),
      });
      expect(res.status).toBe(413);
      expect(res.body.error.code).toBe('file_too_large');
      expect(res.body.error.details.maxBytes).toBe(limit);
      expect(await storedFiles()).toEqual(before);
      expect((await call('member', 'GET', `/tasks/${task.number}/attachments`)).body.items).toEqual(
        [],
      );
    },
  );

  test.each([
    ['image.png', 'image/png', 10],
    ['notes.txt', 'text/plain', 5],
  ])('accepts %s exactly at its type limit', async (name, type, megabytes) => {
    const task = await newTask({ title: 'Exact type limit' });
    const size = Number(megabytes) * 1024 * 1024;
    const res = await upload(task.number, {
      name: String(name),
      type: String(type),
      data: Buffer.alloc(size, 1),
    });
    expect(res.status).toBe(201);
    expect(res.body.sizeBytes).toBe(size);
  });

  test('a name with path separators keeps its base name; the file stays in RR_FILES_DIR', async () => {
    const task = await newTask({ title: 'Caminhos' });
    for (const [name, expected] of [
      ['../../etc/passwd', 'passwd'],
      ['..\\..\\Windows\\win.ini', 'win.ini'],
      ['..', 'arquivo'],
      ['a\u0000b\u001fc\u007f.txt', 'abc.txt'],
    ] as const) {
      const posted = await uploaded(task.number, { name, data: 'conteúdo' });
      expect([name, posted.fileName]).toEqual([name, expected]);
      const [row] = await db.select().from(attachments).where(eq(attachments.id, posted.id));
      expect(row!.fileKey).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
      expect(await readFile(join(t.filesDir, row!.fileKey), 'utf8')).toBe('conteúdo');
    }
    for (const name of await storedFiles()) expect(name).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  test('a 300-character name is cut to 255 characters', async () => {
    const task = await newTask({ title: 'Nome longo' });
    const name = `${'é'.repeat(296)}.txt`;
    const posted = await uploaded(task.number, { name, data: 'x' });
    expect([...posted.fileName].length).toBe(255);
    expect(posted.fileName).toBe(name.slice(0, 255));
  });

  test('a strange content type is stored as application/octet-stream', async () => {
    const task = await newTask({ title: 'Tipo' });
    const posted = await uploaded(task.number, {
      name: 'x.html',
      type: 'text/html; charset=utf-8',
      data: '<b>oi</b>',
    });
    expect(posted.contentType).toBe('text/html');
    const odd = await uploaded(task.number, { name: 'y', type: 'not a type', data: 'y' });
    expect(odd.contentType).toBe('application/octet-stream');
  });

  test('no file field → 400; a second file → 4xx, nothing kept', async () => {
    const task = await newTask({ title: 'Sem arquivo' });
    const before = await storedFiles();
    const none = await upload(task.number, null, { fields: { note: 'x' } });
    expect(none.status).toBe(400);
    const two = await upload(
      task.number,
      { name: 'a.txt', data: 'a' },
      { extra: { name: 'b.txt', data: 'b' } },
    );
    expect(two.status).toBeGreaterThanOrEqual(400);
    expect(two.status).toBeLessThan(500);
    expect(await storedFiles()).toEqual(before);
  });
});

// A file brought in from Runrun.it is written today with the date it has there.
test('the list goes by the date of each file, not by when its row was written', async () => {
  const task = await newTask({ title: 'Com arquivo antigo' });
  const recent = await uploaded(task.number, { name: 'recente.txt', data: 'r' });
  const old = await uploaded(task.number, { name: 'antigo.txt', data: 'a' });
  await db
    .update(attachments)
    .set({ createdAt: new Date('2019-03-01T12:00:00.000Z') })
    .where(eq(attachments.id, old.id));

  const { body } = await call('member', 'GET', `/tasks/${task.number}/attachments`);

  expect(body.items.map((item: any) => item.id)).toEqual([recent.id, old.id]);
});

describe('who can do what', () => {
  test('another company → 404 on upload, list and download; nothing kept', async () => {
    const task = await newTask({ title: 'Só nossa' });
    const posted = await uploaded(task.number, { name: 'a.txt', data: 'segredo' });
    const before = await storedFiles();
    expect(
      (await upload(task.number, { name: 'b.txt', data: 'b' }, { who: 'stranger' })).status,
    ).toBe(404);
    expect(await storedFiles()).toEqual(before);
    expect((await call('stranger', 'GET', `/tasks/${task.number}/attachments`)).status).toBe(404);
    const down = await call('stranger', 'GET', `/attachments/${posted.id}/download`);
    expect(down.status).toBe(404);
    expect(down.raw.toString()).not.toContain('segredo');
    expect((await call('outsider', 'GET', `/attachments/${posted.id}/download`)).status).toBe(404);
    expect((await call('stranger', 'DELETE', `/attachments/${posted.id}`)).status).toBe(404);
  });

  test('guests download but do not upload (403)', async () => {
    const task = await newTask({ title: 'Convidado' });
    const posted = await uploaded(task.number, { name: 'a.txt', data: 'a' });
    expect((await call('guest', 'GET', `/attachments/${posted.id}/download`)).status).toBe(200);
    expect((await upload(task.number, { name: 'b.txt', data: 'b' }, { who: 'guest' })).status).toBe(
      403,
    );
  });

  test('delete: uploader or admin; anyone else → 403; the row is gone, then 404', async () => {
    const task = await newTask({ title: 'Apagar anexo' });
    const posted = await uploaded(task.number, { name: 'a.txt', data: 'a' });
    expect((await call('colleague', 'DELETE', `/attachments/${posted.id}`)).status).toBe(403);
    expect((await call('member', 'DELETE', `/attachments/${posted.id}`)).status).toBe(204);
    expect((await call('member', 'GET', `/attachments/${posted.id}/download`)).status).toBe(404);
    expect((await call('member', 'GET', `/tasks/${task.number}/attachments`)).body.items).toEqual(
      [],
    );
    expect((await eventsOf(posted.id)).map((e) => e.type)).toEqual([
      'attachment.created',
      'attachment.deleted',
    ]);
    expect(await db.select().from(attachments).where(eq(attachments.id, posted.id))).toEqual([]);

    const other = await uploaded(task.number, { name: 'b.txt', data: 'b' });
    expect((await call('admin', 'DELETE', `/attachments/${other.id}`)).status).toBe(204);
  });

  test('the attachments of a deleted task are gone (404)', async () => {
    const task = await newTask({ title: 'Some' });
    const posted = await uploaded(task.number, { name: 'a.txt', data: 'a' });
    expect((await call('member', 'DELETE', `/tasks/${task.number}`)).status).toBe(204);
    expect((await call('member', 'GET', `/attachments/${posted.id}/download`)).status).toBe(404);
  });
});

describe('with comments', () => {
  test('a comment takes the files uploaded for it; they show on the comment and the task', async () => {
    const task = await newTask({ title: 'Comentário com anexo' });
    const a = await uploaded(task.number, { name: 'a.txt', data: 'aaa' });
    const b = await uploaded(task.number, { name: 'b.txt', data: 'bbb' });
    const res = await call('member', 'POST', `/tasks/${task.number}/comments`, {
      body: 'Seguem os arquivos',
      attachmentIds: [a.id, b.id],
    });
    expect(res.status).toBe(201);
    expect(res.body.attachments).toEqual([
      { ...a, commentId: res.body.id },
      { ...b, commentId: res.body.id },
    ]);
    const listed = (await call('member', 'GET', `/tasks/${task.number}/comments`)).body;
    expect(listed.items[0].attachments.map((x: any) => x.id)).toEqual([a.id, b.id]);
    const all = (await call('member', 'GET', `/tasks/${task.number}/attachments`)).body.items;
    expect(all.map((x: any) => [x.id, x.commentId])).toEqual([
      [b.id, res.body.id],
      [a.id, res.body.id],
    ]);
    const [created] = await eventsOf(res.body.id);
    expect(created!.payload).toMatchObject({ after: { attachmentIds: [a.id, b.id] } });
  });

  test('refuses files of someone else, of another task or already on a comment (422)', async () => {
    const task = await newTask({ title: 'Anexos errados' });
    const otherTask = await newTask({ title: 'Outra' });
    const theirs = await uploaded(task.number, { name: 'c.txt', data: 'c' }, 'colleague');
    const elsewhere = await uploaded(otherTask.number, { name: 'o.txt', data: 'o' });
    const mine = await uploaded(task.number, { name: 'm.txt', data: 'm' });
    const used = await call('member', 'POST', `/tasks/${task.number}/comments`, {
      body: 'primeiro',
      attachmentIds: [mine.id],
    });
    expect(used.status).toBe(201);
    for (const id of [theirs.id, elsewhere.id, mine.id]) {
      const res = await call('member', 'POST', `/tasks/${task.number}/comments`, {
        body: 'de novo',
        attachmentIds: [id],
      });
      expect([id, res.status, res.body.error.code, res.body.error.details]).toEqual([
        id,
        422,
        'invalid_attachment',
        { attachmentId: id },
      ]);
    }
  });

  test('upload straight onto my own comment with commentId; not onto someone else’s', async () => {
    const task = await newTask({ title: 'Anexo no comentário' });
    const mine = (await call('member', 'POST', `/tasks/${task.number}/comments`, { body: 'meu' }))
      .body;
    const posted = await upload(
      task.number,
      { name: 'a.txt', data: 'a' },
      {
        fields: { commentId: mine.id },
      },
    );
    expect(posted.status).toBe(201);
    expect(posted.body.commentId).toBe(mine.id);
    const listed = (await call('member', 'GET', `/tasks/${task.number}/comments`)).body;
    expect(listed.items[0].attachments.map((x: any) => x.id)).toEqual([posted.body.id]);

    const before = await storedFiles();
    const theirs = await upload(
      task.number,
      { name: 'b.txt', data: 'b' },
      {
        who: 'colleague',
        fields: { commentId: mine.id },
      },
    );
    expect(theirs.status).toBe(403);
    expect(await storedFiles()).toEqual(before);
  });

  test('deleting a comment hides its files', async () => {
    const task = await newTask({ title: 'Comentário apagado' });
    const a = await uploaded(task.number, { name: 'a.txt', data: 'a' });
    const posted = (
      await call('member', 'POST', `/tasks/${task.number}/comments`, {
        body: 'com arquivo',
        attachmentIds: [a.id],
      })
    ).body;
    expect((await call('member', 'DELETE', `/comments/${posted.id}`)).status).toBe(204);
    expect((await call('member', 'GET', `/attachments/${a.id}/download`)).status).toBe(404);
    expect((await call('member', 'GET', `/tasks/${task.number}/attachments`)).body.items).toEqual(
      [],
    );
  });

  test('alsoOnMain: the Teste follow-up’s comment and both its files appear on the main task', async () => {
    const main = await newTask({
      title: 'Dev',
      typeId: devType,
      followups: [{ typeId: testeType }],
    });
    expect(
      (await call('member', 'POST', `/tasks/${main.number}/move`, { stageId: doneId })).status,
    ).toBe(200);
    const followup = (
      await call('member', 'POST', `/followups/${main.chain.followups[0].id}/create`)
    ).body;

    const a = await uploaded(followup.number, {
      name: 'print.png',
      type: 'image/png',
      data: 'PNG1',
    });
    const b = await uploaded(followup.number, { name: 'log.txt', type: 'text/plain', data: 'log' });
    const res = await call('member', 'POST', `/tasks/${followup.number}/comments`, {
      body: 'Falhou no teste',
      attachmentIds: [a.id, b.id],
      alsoOnMain: true,
    });
    expect(res.status).toBe(201);

    const onMain = (await call('member', 'GET', `/tasks/${main.number}/comments`)).body.items;
    expect(onMain).toHaveLength(1);
    expect(onMain[0].body).toBe('Falhou no teste');
    const copies = onMain[0].attachments;
    expect(copies.map((x: any) => [x.fileName, x.contentType, x.sizeBytes])).toEqual([
      ['print.png', 'image/png', 4],
      ['log.txt', 'text/plain', 3],
    ]);
    expect(copies.map((x: any) => x.id)).not.toContain(a.id);
    expect(copies.every((x: any) => x.commentId === onMain[0].id)).toBe(true);
    for (const [copy, data] of [
      [copies[0], 'PNG1'],
      [copies[1], 'log'],
    ] as const) {
      const down = await call('member', 'GET', `/attachments/${copy.id}/download`);
      expect(down.raw.toString()).toBe(data);
    }
    const mainList = (await call('member', 'GET', `/tasks/${main.number}/attachments`)).body.items;
    expect(mainList.map((x: any) => x.fileName).sort()).toEqual(['log.txt', 'print.png']);

    // The same file on disk, not a second copy.
    const keys = await db.select().from(attachments).where(eq(attachments.taskId, main.id));
    const originals = await db
      .select()
      .from(attachments)
      .where(eq(attachments.taskId, followup.id));
    expect(keys.map((k) => k.fileKey).sort()).toEqual(originals.map((k) => k.fileKey).sort());

    // Deleting the copy leaves the original's file readable.
    expect((await call('member', 'DELETE', `/attachments/${copies[0].id}`)).status).toBe(204);
    expect((await call('member', 'GET', `/attachments/${a.id}/download`)).raw.toString()).toBe(
      'PNG1',
    );

    const [copyEvent] = await eventsOf(onMain[0].id);
    expect(copyEvent!.payload).toMatchObject({
      after: { attachmentIds: copies.map((x: any) => x.id) },
    });
  });
});

describe('the API document', () => {
  test('lists the attachment routes', async () => {
    const doc = (await app.inject({ method: 'GET', url: '/api/v1/openapi.json' })).json();
    expect(Object.keys(doc.paths['/api/v1/tasks/{number}/attachments'] ?? {}).sort()).toEqual([
      'get',
      'post',
    ]);
    expect(Object.keys(doc.paths['/api/v1/attachments/{id}/download'] ?? {})).toEqual(['get']);
    expect(Object.keys(doc.paths['/api/v1/attachments/{id}'] ?? {})).toEqual(['delete']);
    const post = JSON.stringify(doc.paths['/api/v1/tasks/{number}/attachments'].post);
    expect(post).toContain('multipart/form-data');
    const body = JSON.stringify(doc.paths['/api/v1/tasks/{number}/comments'].post.requestBody);
    expect(body).toContain('attachmentIds');
  });
});
