// The project page's Anexos › Baixar: `GET /projects/:id/attachments/zip` streams the project's
// files as one .zip. Without `ids`, every file that matches the search; with `ids`, those files.
// Each file goes through the same visibility as a single download: one the person cannot see is
// left out, never refused. The names inside are unique and hold no path, and the archive is
// capped in files and bytes (413 `zip_too_large`).
import { attachments, tasks, type Db } from '@rr/db';
import { localDate, PROJECT_FILES_ZIP_MAX_BYTES, PROJECT_FILES_ZIP_MAX_FILES } from '@rr/shared';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { unzipSync } from 'fflate';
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
let adminCookie: string;
let felipeCookie: string;
let guestCookie: string;
let projectId: string;
let visibleNumber: number;
let hiddenNumber: number;
const fileIds = {} as Record<'plano' | 'ata' | 'segredo', string>;

type Reply = { status: number; body: any; headers: Record<string, unknown>; raw: Buffer };

async function call(cookie: string, method: 'GET' | 'POST', path: string, payload?: unknown) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
  const isJson = res.headers['content-type']?.toString().startsWith('application/json');
  return {
    status: res.statusCode,
    body: isJson ? res.json() : null,
    headers: res.headers,
    raw: res.rawPayload,
  } satisfies Reply;
}

async function created(path: string, payload: unknown): Promise<any> {
  const res = await call(adminCookie, 'POST', path, payload);
  expect(res.status, JSON.stringify(res.body)).toBeLessThan(300);
  return res.body;
}

/** Uploads a file to a task, as a browser's FormData sends it; returns the attachment's id. */
async function attach(number: number, fileName: string, content: string): Promise<string> {
  const body = new FormData();
  body.append('file', new Blob([content], { type: 'text/plain' }), fileName);
  const request = new Request('http://localhost/', { method: 'POST', body });
  const res = await app.inject({
    method: 'POST',
    url: `/api/v1/tasks/${number}/attachments`,
    headers: { cookie: adminCookie, 'content-type': request.headers.get('content-type')! },
    payload: Buffer.from(await request.arrayBuffer()),
  });
  expect(res.statusCode, res.body).toBe(201);
  t.clock.advance(1000);
  return res.json().id;
}

/** The files inside a .zip, by name, as text. */
function unzipped(raw: Buffer): Record<string, string> {
  const entries = unzipSync(new Uint8Array(raw));
  return Object.fromEntries(
    Object.entries(entries).map(([name, bytes]) => [name, Buffer.from(bytes).toString('utf8')]),
  );
}

async function zipOf(cookie: string, query = '', project = projectId): Promise<Reply> {
  return call(cookie, 'GET', `/projects/${project}/attachments/zip${query}`);
}

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin } = await seedCompany(db));
  const felipe = await createTestUser(db, admin, { role: 'member', name: 'Felipe' });
  const guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  adminCookie = await loginAs(app, admin);
  felipeCookie = await loginAs(app, felipe);
  guestCookie = await loginAs(app, guest);

  projectId = await createTestProject(db, admin, 'Portal Exemplo');
  const board = await created('/boards', { name: 'Produto', memberIds: [felipe.id] });
  visibleNumber = (await created('/tasks', { boardId: board.id, projectId, title: 'Planejar' }))
    .number;
  // A board Felipe is not on, with a task of the same project.
  const hiddenBoard = await created('/boards', { name: 'Diretoria' });
  hiddenNumber = (
    await created('/tasks', { boardId: hiddenBoard.id, projectId, title: 'Plano secreto' })
  ).number;

  fileIds.plano = await attach(visibleNumber, 'plano.txt', 'o plano');
  fileIds.ata = await attach(visibleNumber, 'ata da reunião.txt', 'a ata');
  fileIds.segredo = await attach(hiddenNumber, 'segredo.txt', 'o segredo');
});

afterAll(async () => {
  await t.close();
});

describe('GET /projects/:id/attachments/zip', () => {
  test('with nothing picked, holds every file of the project, named after it and the day', async () => {
    const res = await zipOf(adminCookie);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/zip');
    const day = localDate(t.clock.now(), 'America/Sao_Paulo');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="Anexos - Portal Exemplo - ${day}.zip"; ` +
        `filename*=UTF-8''Anexos%20-%20Portal%20Exemplo%20-%20${day}.zip`,
    );
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(unzipped(res.raw)).toEqual({
      'segredo.txt': 'o segredo',
      'ata da reunião.txt': 'a ata',
      'plano.txt': 'o plano',
    });
  });

  test('with nothing picked, holds only the files that match the search', async () => {
    const res = await zipOf(adminCookie, '?search=reuniao');

    expect(res.status).toBe(200);
    expect(Object.keys(unzipped(res.raw))).toEqual(['ata da reunião.txt']);
  });

  test('with types chosen, holds every file of those types and no other', async () => {
    const project = await createTestProject(db, admin, 'Projeto dos Tipos');
    const board = await created('/boards', { name: 'Tipos' });
    const { number } = await created('/tasks', {
      boardId: board.id,
      projectId: project,
      title: 'Tipos',
    });
    for (const name of ['tela.png', 'ajuste.sql', 'CARGA.SQL', 'nota.sql.txt', 'LEIAME']) {
      await attach(number, name, name);
    }
    const namesOf = async (query: string) =>
      Object.keys(unzipped((await zipOf(adminCookie, query, project)).raw));

    expect(await namesOf('?extensions=sql')).toEqual(['CARGA.SQL', 'ajuste.sql']);
    expect(await namesOf('?extensions=png,no_extension')).toEqual(['LEIAME', 'tela.png']);
    expect(await namesOf('?extensions=sql&search=carga')).toEqual(['CARGA.SQL']);
    expect((await zipOf(adminCookie, '?extensions=.sql', project)).status).toBe(400);
  });

  test('with files picked, holds only those', async () => {
    const res = await zipOf(adminCookie, `?ids=${fileIds.plano},${fileIds.segredo}`);

    expect(res.status).toBe(200);
    expect(Object.keys(unzipped(res.raw))).toEqual(['segredo.txt', 'plano.txt']);
  });

  test('leaves out the files the person cannot see, even when picked', async () => {
    const all = await zipOf(felipeCookie);
    const picked = await zipOf(felipeCookie, `?ids=${fileIds.segredo},${fileIds.plano}`);

    expect(all.status).toBe(200);
    expect(Object.keys(unzipped(all.raw))).toEqual(['ata da reunião.txt', 'plano.txt']);
    expect(picked.status).toBe(200);
    expect(Object.keys(unzipped(picked.raw))).toEqual(['plano.txt']);
  });

  test('is a 404 for a project the person cannot see', async () => {
    expect((await zipOf(guestCookie)).status).toBe(404);
  });

  test('too many picked files in one request is a 400', async () => {
    const ids = Array.from({ length: 201 }, () => fileIds.plano).join(',');

    expect((await zipOf(adminCookie, `?ids=${ids}`)).status).toBe(400);
  });
});

describe('names inside the .zip', () => {
  let namesProject: string;
  let number: number;

  beforeAll(async () => {
    namesProject = await createTestProject(db, admin, 'Projeto dos Nomes');
    const board = await created('/boards', { name: 'Nomes' });
    number = (await created('/tasks', { boardId: board.id, projectId: namesProject, title: 'N' }))
      .number;
  });

  test('a repeated name gets a number, also when only its capitals differ', async () => {
    const first = await attach(number, 'relatorio.pdf', 'primeiro');
    const second = await attach(number, 'relatorio.pdf', 'segundo');
    const third = await attach(number, 'Relatorio.pdf', 'terceiro');

    const res = await zipOf(adminCookie, `?ids=${first},${second},${third}`, namesProject);

    expect(unzipped(res.raw)).toEqual({
      'Relatorio.pdf': 'terceiro',
      'relatorio (2).pdf': 'segundo',
      'relatorio (3).pdf': 'primeiro',
    });
  });

  test('a name never leads out of the folder it is unpacked in', async () => {
    const climbing = await attach(number, 'a.txt', 'sobe');
    const backslashes = await attach(number, 'b.txt', 'barras');
    const dots = await attach(number, 'c.txt', 'pontos');
    // Names from before the upload checks, or from an import, are not trusted either.
    const rename = (id: string, fileName: string) =>
      db.update(attachments).set({ fileName }).where(eq(attachments.id, id));
    await rename(climbing, '../../etc/passwd');
    await rename(backslashes, '..\\..\\C:\\Windows\\win.ini');
    await rename(dots, '..');

    const res = await zipOf(adminCookie, `?ids=${climbing},${backslashes},${dots}`, namesProject);

    const names = Object.keys(unzipped(res.raw));
    expect(names).toHaveLength(3);
    for (const name of names) {
      expect(name).not.toMatch(/[/\\:]/);
      expect(name).not.toMatch(/^\.+$/);
    }
    expect(names).toEqual(['arquivo', '.._.._C__Windows_win.ini', '.._.._etc_passwd']);
  });
});

describe('the limits of one .zip', () => {
  /** A project whose rows say they are this many files of this size (no bytes on disk). */
  async function projectWithRows(name: string, rows: number, sizeBytes: number): Promise<string> {
    const project = await createTestProject(db, admin, name);
    const board = await created('/boards', { name });
    const task = await created('/tasks', { boardId: board.id, projectId: project, title: name });
    const [{ taskId }] = (await db
      .select({ taskId: tasks.id })
      .from(tasks)
      .where(eq(tasks.number, task.number))) as [{ taskId: string }];
    await db.insert(attachments).values(
      Array.from({ length: rows }, (_, index) => ({
        companyId: admin.companyId,
        taskId,
        fileKey: '01JZZZZZZZZZZZZZZZZZZZZZZZ',
        fileName: `arquivo-${index}.bin`,
        contentType: 'application/octet-stream',
        sizeBytes,
        uploadedBy: admin.id,
      })),
    );
    return project;
  }

  test('more files than one .zip holds is a 413 that names the limits', async () => {
    const project = await projectWithRows('Muitos', PROJECT_FILES_ZIP_MAX_FILES + 1, 1);

    const res = await zipOf(adminCookie, '', project);

    expect(res.status).toBe(413);
    expect(res.body.error).toMatchObject({
      code: 'zip_too_large',
      details: {
        maxFiles: PROJECT_FILES_ZIP_MAX_FILES,
        maxBytes: PROJECT_FILES_ZIP_MAX_BYTES,
      },
    });
  });

  test('more bytes than one .zip holds is a 413 too', async () => {
    const half = PROJECT_FILES_ZIP_MAX_BYTES / 2;
    const project = await projectWithRows('Pesados', 2, half + 1);

    const res = await zipOf(adminCookie, '', project);

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('zip_too_large');
  });
});
