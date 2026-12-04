// `GET /search` ("Buscar em tudo"): finds tasks by number, title and description, and boards,
// projects, clients and people by name, among only what the person can see.
import { type Db } from '@rr/db';
import type { FastifyInstance } from 'fastify';
import { executeCommand } from '../commands/bus.js';
import { deliverTask } from '../commands/deliver.js';
import {
  as,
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
const cookies = {} as Record<'admin' | 'member' | 'guest' | 'otherAdmin', string>;
type Who = keyof typeof cookies;
let sharedBoard: any;
let privateBoard: any;
let boletoTask: any;
let deliveredBoletoTask: any;
let descriptionOnlyTask: any;
let privateTask: any;
let pixTask: any;
/** Every task belongs to a project; the tests' tasks all go into this one. */
let projectId: string;

type Reply = { status: number; body: any };

async function call(who: Who | null, method: 'GET' | 'POST', path: string, payload?: object) {
  const res = await app.inject({
    method,
    url: `/api/v1${path}`,
    headers: who === null ? {} : { cookie: cookies[who] },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: res.statusCode, body: res.body === '' ? null : res.json() } as Reply;
}

async function search(who: Who, query: string): Promise<any> {
  const res = await call(who, 'GET', `/search?q=${encodeURIComponent(query)}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

async function newTask(boardId: string, fields: object): Promise<any> {
  const res = await call('admin', 'POST', '/tasks', { boardId, projectId, ...fields });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

const numbersOf = (body: any): number[] => body.tasks.map((task: any) => task.number);

beforeAll(async () => {
  t = await buildTestApp();
  ({ app, db } = t);
  ({ admin, member } = await seedCompany(db));
  projectId = await createTestProject(db, admin);
  const guest = await createTestUser(db, admin, { role: 'guest', name: 'Caio Convidado' });
  const { admin: otherAdmin } = await seedCompany(db, { name: 'Outra Empresa' });
  for (const [who, user] of Object.entries({ admin, member, guest, otherAdmin })) {
    cookies[who as Who] = await loginAs(app, user);
  }

  sharedBoard = (await call('admin', 'POST', '/boards', { name: 'Produto Exemplo' })).body;
  privateBoard = (await call('admin', 'POST', '/boards', { name: 'Diretoria Sigilosa' })).body;
  for (const user of [member, guest]) {
    await call('admin', 'POST', `/boards/${sharedBoard.id}/members`, { userId: user.id });
  }

  await call('admin', 'POST', `/boards/${sharedBoard.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  deliveredBoletoTask = await newTask(sharedBoard.id, { title: 'Segunda via de boleto' });
  await executeCommand(db, as(admin), deliverTask, { number: deliveredBoletoTask.number });
  boletoTask = await newTask(sharedBoard.id, {
    title: 'PagamentoExemplo Cliente Demo - Alteração de valor/ vencimento de boletos',
    assigneeIds: [member.id],
    isUrgent: true,
  });
  descriptionOnlyTask = await newTask(sharedBoard.id, {
    title: 'Ajustar tela de cobrança',
    description: '<p>O cliente reclamou do boleto vencido.</p>',
  });
  pixTask = await newTask(sharedBoard.id, { title: 'Integração Pix' });
  privateTask = await newTask(privateBoard.id, { title: 'Boleto da diretoria' });

  const client = (await call('admin', 'POST', '/clients', { name: 'Cliente Demo Telecom' })).body;
  await call('admin', 'POST', '/projects', { clientId: client.id, name: 'Cliente Demo Boletos' });
});

afterAll(async () => {
  await t?.close();
});

describe('GET /search', () => {
  // Regression: the top bar's search answered "Nada encontrado" for the number of a task that was
  // on the board right below it (the web app had no search backend).
  it("finds a task by its number, with or without '#', first", async () => {
    for (const query of [String(boletoTask.number), `#${boletoTask.number}`]) {
      const body = await search('member', query);
      expect(body.tasks[0]).toMatchObject({
        number: boletoTask.number,
        title: boletoTask.title,
        boardId: sharedBoard.id,
        boardName: 'Produto Exemplo',
        isUrgent: true,
        isDelivered: false,
        matchedIn: 'number',
        assignee: { id: member.id, name: member.name },
      });
      expect(body.tasks[0].stageName).toEqual(expect.any(String));
    }
  });

  it('finds part of a title in any case, ignoring accents', async () => {
    expect(numbersOf(await search('member', 'BOLETO'))).toContain(boletoTask.number);
    expect(numbersOf(await search('member', 'alteracao de valor'))).toEqual([boletoTask.number]);
  });

  // Regression: the index was rebuilt with InnoDB's English stopword list, whose "a", "i" and
  // "de" made the ngram parser drop every piece of "pix" and the word "de".
  it('finds words made only of pieces that are English stopwords', async () => {
    expect(numbersOf(await search('member', 'pix'))).toEqual([pixTask.number]);
    expect(numbersOf(await search('member', 'valor de'))).toEqual([boletoTask.number]);
  });

  it('puts title matches before description matches, and open tasks before delivered ones', async () => {
    const body = await search('member', 'boleto');
    expect(numbersOf(body)).toEqual([
      boletoTask.number,
      deliveredBoletoTask.number,
      descriptionOnlyTask.number,
    ]);
    expect(body.tasks.map((task: any) => task.matchedIn)).toEqual([
      'title',
      'title',
      'description',
    ]);
    expect(body.tasks[1].isDelivered).toBe(true);
  });

  it('never shows a task of a board the person cannot see, by title or number', async () => {
    expect(numbersOf(await search('member', 'diretoria'))).toEqual([]);
    expect(numbersOf(await search('member', String(privateTask.number)))).toEqual([]);
    expect(numbersOf(await search('admin', 'diretoria'))).toEqual([privateTask.number]);
  });

  it('finds boards, projects, clients and people by name, only those the person sees', async () => {
    const memberSees = await search('member', 'demo');
    expect(memberSees.projects).toEqual([
      expect.objectContaining({ name: 'Cliente Demo Boletos', clientName: 'Cliente Demo Telecom' }),
    ]);
    expect(memberSees.clients).toEqual([expect.objectContaining({ name: 'Cliente Demo Telecom' })]);

    expect((await search('member', 'sigilosa')).boards).toEqual([]);
    expect((await search('admin', 'sigilosa')).boards).toEqual([
      { id: privateBoard.id, name: 'Diretoria Sigilosa' },
    ]);
    expect((await search('member', 'marcio')).people).toEqual([
      expect.objectContaining({ id: member.id, name: 'Márcio Membro' }),
    ]);
  });

  it('shows a guest no clients, projects or other people', async () => {
    const body = await search('guest', 'demo');
    expect(body.projects).toEqual([]);
    expect(body.clients).toEqual([]);
    expect((await search('guest', 'marcio')).people).toEqual([]);
    expect(numbersOf(await search('guest', 'boleto'))).toContain(boletoTask.number);
  });

  it('shows nothing of another company', async () => {
    const body = await search('otherAdmin', 'boleto');
    expect(body).toEqual({ tasks: [], boards: [], projects: [], clients: [], people: [] });
  });

  it('answers an empty result, not an error, for a query with no word long enough', async () => {
    const body = await search('member', 'a');
    expect(body.tasks).toEqual([]);
  });

  it('refuses an empty query and asks for a login', async () => {
    expect((await call('member', 'GET', '/search?q=')).status).toBe(400);
    expect((await call(null, 'GET', '/search?q=boleto')).status).toBe(401);
  });
});
