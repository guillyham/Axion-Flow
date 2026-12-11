// History answers rank real Portuguese task fixtures and never disclose inaccessible records.
import { tasks, timeEntries, users } from '@rr/db';
import { newId } from '@rr/shared';
import { enqueueReindex } from '../search/reindex.js';
import { searchDatabase } from '../search/index-store.js';
import { indexPendingBatch } from '../search/indexer.js';
import { fakeEmbedder } from '../search/fake-embedder.js';
import { TEXT_INDEX_VERSION } from '../search/embedding.js';
import { eq } from 'drizzle-orm';
import {
  buildTestApp,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
  actorFor,
  createTestProject,
} from '../test/helpers.js';
import { answerHistoryQuestion } from '../search/ask-answer.js';
import type { TaskSearchHit } from '../search/task-search-signal.js';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { fiscalNoteTasks } from '../test/portuguese-search-fixture.js';
let t: TestApp;
let admin: TestUser;
let member: TestUser;
let cookie: string;
let memberCookie: string;
/** Every task belongs to a project; tasks made without naming one go into this one. */
let defaultProjectId: string;
beforeEach(async () => {
  t = await buildTestApp();
  ({ admin, member } = await seedCompany(t.db));
  defaultProjectId = await createTestProject(t.db, admin);
  cookie = await loginAs(t.app, admin);
  memberCookie = await loginAs(t.app, member);
});
afterEach(async () => t.close());
async function write(method: 'POST' | 'PATCH', path: string, body: object) {
  const isNewTask = method === 'POST' && path === '/tasks';
  const response = await t.app.inject({
    method,
    url: `/api/v1${path}`,
    headers: { cookie },
    payload: isNewTask ? { projectId: defaultProjectId, ...body } : body,
  });
  expect(response.statusCode).toBeLessThan(300);
  return response.json();
}
async function fixture() {
  const board = await write('POST', '/boards', { name: 'Produto visível', memberIds: [member.id] });
  const hidden = await write('POST', '/boards', { name: 'Projeto restrito' });
  const working = await write('POST', `/boards/${board.id}/stages`, {
    name: 'Desenvolvendo',
    timeBehaviour: 'counting',
  });
  const done = await write('POST', `/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const client = await write('POST', '/clients', { name: 'Cliente de identidade' });
  const project = await write('POST', '/projects', {
    name: 'Identidade corporativa',
    clientId: client.id,
  });
  const type = await write('POST', '/task-types', { name: 'Implementação Web', shortName: 'WEB' });
  const main = await write('POST', '/tasks', {
    boardId: board.id,
    projectId: project.id,
    typeId: type.id,
    title: 'Implementar login por SSO',
    assigneeIds: [member.id],
    description:
      '<p>Contexto geral.</p><p>Login SSO permite autenticação federada com o provedor corporativo.</p>',
  });
  const createdAt = main.createdAt;
  t.clock.advance(60_000);
  await write('POST', `/tasks/${main.number}/move`, { stageId: working.id });
  const startedAt = t.clock.now().toISOString();
  t.clock.advance(120_000);
  await write('POST', `/tasks/${main.number}/move`, { stageId: done.id });
  const deliveredAt = t.clock.now().toISOString();
  const related = await write('POST', '/tasks', {
    boardId: board.id,
    title: 'SSO: renovar os tokens',
    description: '<p>Renovação dos tokens do login SSO.</p>',
  });
  await write('POST', '/tasks', {
    boardId: board.id,
    title: 'Login local por senha',
    description: '<p>Autenticação local sem federação.</p>',
  });
  const secret = await write('POST', '/tasks', {
    boardId: hidden.id,
    title: 'Login SSO com segredos restritos',
    description: '<p>SEGREDO QUE NÃO PODE APARECER.</p>',
  });
  const store = searchDatabase(t.db);
  await enqueueReindex(store, TEXT_INDEX_VERSION);
  while (await indexPendingBatch(store, fakeEmbedder())) {}
  return { board, main, related, secret, createdAt, startedAt, deliveredAt, working, done };
}
function ask(q: string, as = memberCookie, topic?: string, offset?: number) {
  const params = new URLSearchParams({ q, ...(topic === undefined ? {} : { topic }) });
  if (offset !== undefined) params.set('offset', String(offset));
  return t.app.inject({
    method: 'GET',
    url: `/api/v1/ask?${params}`,
    headers: as ? { cookie: as } : {},
  });
}

test('a natural Portuguese question returns the best task, event dates, people and highlighted visible excerpt', async () => {
  const f = await fixture();
  const response = await ask('quando foi implementado o login por SSO?');
  expect(response.statusCode).toBe(200);
  const body = response.json();
  expect(body.answer.task).toMatchObject({
    number: f.main.number,
    title: 'Implementar login por SSO',
    project: { name: 'Identidade corporativa' },
    type: { name: 'Implementação Web' },
  });
  expect(body.answer.when).toEqual({
    createdAt: f.createdAt,
    startedAt: f.startedAt,
    deliveredAt: f.deliveredAt,
  });
  expect(body.answer.who).toMatchObject({
    assignees: [{ id: member.id, name: member.name }],
    deliveredBy: { id: admin.id, name: admin.name },
  });
  expect(body.answer.excerpt.text).toContain('Login SSO');
  expect(body.answer.excerpt.text).not.toContain('<p>');
  expect(body.answer.excerpt.highlights.length).toBeGreaterThan(0);
  expect(body.related.length).toBeLessThanOrEqual(5);
  expect(body.related.map((row: { number: number }) => row.number)).toContain(f.related.number);
  expect(JSON.stringify(body)).not.toContain('segredos restritos');
  expect(JSON.stringify(body)).not.toContain('SEGREDO QUE');
});

test('task numbers inside questions win; a hidden or absent number has no fallback disclosure', async () => {
  const f = await fixture();
  for (const q of [
    `quem trabalhou na #${f.related.number}?`,
    `mostre a tarefa ${f.related.number}`,
  ]) {
    const response = await ask(q);
    expect(response.statusCode).toBe(200);
    expect(response.json().answer.task.number).toBe(f.related.number);
  }
  for (const q of [`quando foi entregue #${f.secret.number}?`, '#99999999']) {
    const response = await ask(q);
    expect(response.statusCode).toBe(200);
    expect(response.json().answer).toBeNull();
    expect(response.json().related).toEqual([]);
  }
});

test('original imported dates are preserved instead of the import run time, without inventing a delivery author', async () => {
  const f = await fixture();
  await t.db
    .update(tasks)
    .set({
      createdAt: new Date('2025-03-02T12:00:00Z'),
      runrunitStartedAt: new Date('2025-03-03T13:00:00Z'),
      runrunitClosedAt: new Date('2025-03-04T16:00:00Z'),
      stageId: f.done.id,
      position: 'z0',
    })
    .where(eq(tasks.id, f.related.id));
  const response = await ask(`#${f.related.number}`);
  expect(response.json().answer.when).toEqual({
    createdAt: '2025-03-02T12:00:00.000Z',
    startedAt: '2025-03-03T13:00:00.000Z',
    deliveredAt: '2025-03-04T16:00:00.000Z',
  });
  expect(response.json().answer.who.deliveredBy).toBeNull();
});

test('authentication and bounded input are required; unrelated questions expose no count', async () => {
  expect((await ask('login', '')).statusCode).toBe(401);
  expect((await ask('')).statusCode).toBe(400);
  expect((await ask('x'.repeat(201))).statusCode).toBe(400);
  const response = await ask('recurso inexistente absolutamente singular');
  expect(response.statusCode).toBe(200);
  expect(response.json().answer).toBeNull();
  expect(response.json().related).toEqual([]);
});

test('a later column kind change does not rewrite when native work started or was delivered', async () => {
  const f = await fixture();
  await write('PATCH', `/stages/${f.working.id}`, { timeBehaviour: 'paused' });
  await write('POST', `/boards/${f.board.id}/stages`, {
    name: 'Outra entrega',
    timeBehaviour: 'done',
  });
  await write('PATCH', `/stages/${f.done.id}`, { timeBehaviour: 'not_counting' });
  const response = await ask(`#${f.main.number}`);
  expect(response.json().answer.when).toEqual({
    createdAt: f.createdAt,
    startedAt: f.startedAt,
    deliveredAt: f.deliveredAt,
  });
});

test('an aborted stage is not a delivery', async () => {
  const f = await fixture();
  const aborted = await write('POST', `/boards/${f.board.id}/stages`, {
    name: 'Abortado',
    timeBehaviour: 'done',
    isAborted: true,
  });
  await write('POST', `/tasks/${f.related.number}/move`, { stageId: aborted.id });
  const response = await ask(`#${f.related.number}`);
  expect(response.json().answer.when.deliveredAt).toBeNull();
  expect(response.json().answer.who.deliveredBy).toBeNull();
});

test('untrusted search signals cannot leak hidden tasks or their supplied excerpts', async () => {
  const f = await fixture();
  const hit = (number: number, text: string): TaskSearchHit => ({
    number,
    title: text,
    boardId: f.board.id,
    boardName: text,
    stageName: 'Backlog',
    isDelivered: false,
    isUrgent: false,
    matchedIn: 'title',
    assignee: null,
    excerpt: { text, highlights: [] },
  });
  const signal = {
    name: 'untrusted fixture',
    search: async () => ({
      items: [
        hit(f.secret.number, 'HIDDEN CANDIDATE'),
        hit(f.main.number, 'Visible indexed excerpt'),
      ],
      nextCursor: null,
    }),
  };
  const response = await answerHistoryQuestion(t.db, actorFor(member), 'login sso', signal);
  expect(response.answer?.task.number).toBe(f.main.number);
  // The excerpt is read again from the visible task's own indexed passage, not taken from the signal.
  expect(response.answer?.excerpt.text).toContain('Login SSO');
  expect(JSON.stringify(response)).not.toContain('HIDDEN');
  expect(response.related).toEqual([]);
});

test('an implementation question favors the implementation over a newer task sharing the same feature words', async () => {
  const board = await write('POST', '/boards', {
    name: 'SSO implementation',
    memberIds: [member.id],
  });
  const implementation = await write('POST', '/tasks', {
    boardId: board.id,
    title: 'Implementar login por SSO corporativo',
  });
  await write('POST', '/tasks', { boardId: board.id, title: 'SSO: renovar tokens do login' });
  const response = await ask('quando foi implementado o login por SSO?');
  expect(response.json().answer.task.number).toBe(implementation.number);
});

async function fiscalHistory() {
  const board = await write('POST', '/boards', { name: 'Fiscal', memberIds: [member.id] });
  const created = [];
  for (const task of fiscalNoteTasks) {
    created.push(await write('POST', '/tasks', { boardId: board.id, ...task }));
    t.clock.advance(24 * 60 * 60_000);
  }
  const store = searchDatabase(t.db);
  await enqueueReindex(store, TEXT_INDEX_VERSION);
  while (await indexPendingBatch(store, fakeEmbedder())) {}
  return created;
}
type Match = { task: { number: number; title: string }; excerpt: { text: string } };

test('a "which" question lists every matching task with a count, whatever the hyphenation', async () => {
  const [withInfo, rejection, batch] = await fiscalHistory();
  const body = (await ask('quais foram as melhorias de nfse?')).json();
  expect(body.kind).toBe('list');
  expect(body.matchCount).toBe(3);
  expect(body.matches.map((match: Match) => match.task.number).sort()).toEqual(
    [withInfo!.number, rejection!.number, batch!.number].sort(),
  );
  expect(body.topic).toEqual({ words: ['nfse'], text: 'nfse', isCarried: false });
});

test('asking for the recent ones lists the newest first', async () => {
  const [withInfo, rejection, batch] = await fiscalHistory();
  const body = (await ask('quais as melhorias recentes de nfse?')).json();
  expect(body.order).toBe('recent');
  expect(body.matches.map((match: Match) => match.task.number)).toEqual([
    batch!.number,
    rejection!.number,
    withInfo!.number,
  ]);
});

test('a follow-up keeps the topic and is not pulled to unrelated tasks by its own words', async () => {
  const tasksInHistory = await fiscalHistory();
  const credit = tasksInHistory[3]!;
  const body = (await ask('teve somente essa?', memberCookie, 'nfse')).json();
  expect(body.topic).toEqual({ words: ['nfse'], text: 'nfse', isCarried: true });
  expect(body.matchCount).toBe(3);
  expect(JSON.stringify(body)).not.toContain(credit.title);
});

test('list excerpts read as prose instead of pasted JSON and XML paths', async () => {
  await fiscalHistory();
  const body = (await ask('quais foram as melhorias de nfse?')).json();
  for (const match of body.matches as Match[]) {
    expect(match.excerpt.text).not.toMatch(/[{}]|\/DPS\//);
    expect(match.excerpt.text.startsWith(match.task.title)).toBe(false);
  }
});

async function reindexAll() {
  const store = searchDatabase(t.db);
  await enqueueReindex(store, TEXT_INDEX_VERSION);
  while (await indexPendingBatch(store, fakeEmbedder())) {}
}
async function comment(number: number, body: string, as = cookie) {
  const response = await t.app.inject({
    method: 'POST',
    url: `/api/v1/tasks/${number}/comments`,
    headers: { cookie: as },
    payload: { body },
  });
  expect(response.statusCode).toBeLessThan(300);
}

test("a person's comment can answer the question, and the card says whose comment it quotes", async () => {
  const board = await write('POST', '/boards', { name: 'Fiscal', memberIds: [member.id] });
  const task = await write('POST', '/tasks', { boardId: board.id, title: 'Ajustes do build 11' });
  await comment(
    task.number,
    '<p>Corrigido o arredondamento do ISS na nota de serviço.</p>',
    memberCookie,
  );
  await reindexAll();
  const body = (await ask('quais correções de arredondamento do ISS?')).json();
  expect(body.matches.map((match: Match) => match.task.number)).toEqual([task.number]);
  expect(body.matches[0].excerpt.text).toContain('arredondamento do ISS');
  expect(body.matches[0].excerptComment).toMatchObject({ authorName: member.name });
});

test('comments written by integration bots are never searched', async () => {
  const board = await write('POST', '/boards', { name: 'Integrações', memberIds: [member.id] });
  const task = await write('POST', '/tasks', { boardId: board.id, title: 'Sincronização' });
  await comment(task.number, '<p>Webhook recebido: palavrachaveunica.</p>');
  await t.db.update(users).set({ isBot: true }).where(eq(users.id, admin.id));
  await reindexAll();
  const body = (await ask('palavrachaveunica')).json();
  expect(body.matches).toEqual([]);
});

// The owner's design (2026-12-03): counts are exact, so tasks found only by meaning are shown
// and counted apart, never in matchCount.
test('tasks the meaning search finds very close are shown as similar and counted apart', async () => {
  const board = await write('POST', '/boards', { name: 'Notas', memberIds: [member.id] });
  const close = await write('POST', '/tasks', {
    boardId: board.id,
    title: 'Prefeitura recusa a nota de serviço',
  });
  const far = await write('POST', '/tasks', { boardId: board.id, title: 'Tela de login' });
  await reindexAll();
  const hit = (number: number, title: string, meaningDistance: number): TaskSearchHit => ({
    number,
    title,
    boardId: board.id,
    boardName: board.name,
    stageName: 'Backlog',
    isDelivered: false,
    isUrgent: false,
    matchedIn: 'description',
    assignee: null,
    meaningDistance,
  });
  const signal = {
    name: 'meaning fixture',
    search: async () => ({
      items: [hit(close.number, close.title, 0.1), hit(far.number, far.title, 0.24)],
      nextCursor: null,
    }),
  };
  const response = await answerHistoryQuestion(
    t.db,
    actorFor(member),
    'quais tarefas de nfse?',
    signal,
  );
  expect(response).toMatchObject({ matchCount: 0, similarCount: 1 });
  expect(response.matches.map((match) => [match.task.number, match.matchedBy])).toEqual([
    [close.number, 'meaning'],
  ]);
});

test('a question is answered with sentences quoted from the matching tasks, citing each task', async () => {
  const [, , batch] = await fiscalHistory();
  const body = (await ask('como funciona o limite do envio em lote da nfse?')).json();
  expect(body.answerSentences[0]).toMatchObject({
    text: 'O envio em lote passa a respeitar o limite de notas por lote da prefeitura.',
    taskNumber: batch!.number,
  });
  for (const sentence of body.answerSentences as { text: string }[]) {
    expect(sentence.text).not.toMatch(/[{}]/);
  }
});

async function sprintHistory() {
  const sprint = await write('POST', '/boards', { name: 'Sprint 161', memberIds: [member.id] });
  const other = await write('POST', '/boards', { name: 'Sprint 160', memberIds: [member.id] });
  const assigned = await write('POST', '/tasks', {
    boardId: sprint.id,
    title: 'Ajustar a emissão da NFS-e',
    assigneeIds: [member.id],
  });
  t.clock.advance(60_000);
  const loggedTime = await write('POST', '/tasks', {
    boardId: sprint.id,
    title: 'Revisar o relatório de horas',
  });
  await write('POST', `/tasks/${loggedTime.number}/time-entries`, {
    workedOn: '2026-12-02',
    durationSeconds: 1800,
    userId: member.id,
  });
  t.clock.advance(60_000);
  const someoneElse = await write('POST', '/tasks', {
    boardId: sprint.id,
    title: 'Corrigir rejeição da NFS-e',
    assigneeIds: [admin.id],
  });
  const otherSprint = await write('POST', '/tasks', {
    boardId: other.id,
    title: 'Enviar NFS-e em lote',
    assigneeIds: [member.id],
  });
  await reindexAll();
  return { assigned, loggedTime, someoneElse, otherSprint };
}
const numbersOf = (body: { matches: Match[] }) => body.matches.map((match) => match.task.number);

test('"quais tarefas o X fez na sprint N" lists that person\'s tasks on that board, not task #N', async () => {
  const { assigned, loggedTime } = await sprintHistory();
  const body = (await ask('quais tarefas o membro fez na sprint 161?')).json();
  expect(body.filters).toMatchObject({ people: ['Márcio Membro'], boards: ['Sprint 161'] });
  expect(body.topic.words).toEqual([]);
  expect(body.matchCount).toBe(2);
  // Assigned to it or worked time on it, newest first.
  expect(numbersOf(body)).toEqual([loggedTime.number, assigned.number]);
});

test('a person named by first name, without accents, plus a topic keeps only their tasks on it', async () => {
  const { assigned, otherSprint } = await sprintHistory();
  const body = (await ask('Quais tarefas o marcio fez de NFSe?')).json();
  expect(body.filters).toMatchObject({ people: ['Márcio Membro'], boards: [] });
  expect(body.topic.words).toEqual(['nfse']);
  expect(numbersOf(body).sort()).toEqual([assigned.number, otherSprint.number].sort());
});

test('a follow-up keeps the person and the board of the question before it', async () => {
  const { assigned, loggedTime } = await sprintHistory();
  const first = (await ask('quais tarefas o membro fez na sprint 161?')).json();
  const body = (await ask('teve somente essas?', memberCookie, first.topic.text)).json();
  expect(body.topic.isCarried).toBe(true);
  expect(body.filters).toMatchObject({ people: ['Márcio Membro'], boards: ['Sprint 161'] });
  expect(numbersOf(body)).toEqual([loggedTime.number, assigned.number]);
});

test('a board the person cannot see is never recognised, so its name and tasks stay hidden', async () => {
  const hidden = await write('POST', '/boards', { name: 'Sprint 999' });
  const secret = await write('POST', '/tasks', {
    boardId: hidden.id,
    title: 'Tarefa secreta da sprint',
    assigneeIds: [admin.id],
  });
  await reindexAll();
  const response = await ask('quais tarefas a ana fez na sprint 999?');
  const text = response.body;
  expect(text).not.toContain('Sprint 999');
  expect(text).not.toContain(secret.title);
});

test('other forms of the question words count: "notas canceladas" finds "Cancelar nota"', async () => {
  const board = await write('POST', '/boards', { name: 'Fiscal', memberIds: [member.id] });
  const cancel = await write('POST', '/tasks', {
    boardId: board.id,
    title: 'Cancelar nota de serviço emitida',
    description: '<p>O cancelamento da nota segue o prazo da prefeitura.</p>',
  });
  await write('POST', '/tasks', { boardId: board.id, title: 'Revisar o relatório de horas' });
  await reindexAll();
  const body = (await ask('quais notas canceladas?')).json();
  expect(body.matchCount).toBe(1);
  expect(numbersOf(body)).toEqual([cancel.number]);
});

test('a synonym finds the task: "quais bugs?" finds "Corrigir falha no envio"', async () => {
  const board = await write('POST', '/boards', { name: 'Fiscal', memberIds: [member.id] });
  const failure = await write('POST', '/tasks', {
    boardId: board.id,
    title: 'Corrigir falha no envio do lote',
  });
  await write('POST', '/tasks', { boardId: board.id, title: 'Revisar o relatório de horas' });
  await reindexAll();
  const body = (await ask('quais bugs?')).json();
  expect(body.matchCount).toBe(1);
  expect(numbersOf(body)).toEqual([failure.number]);
});

test('a task naming the topic in its title comes before one that only mentions it in a comment', async () => {
  const board = await write('POST', '/boards', { name: 'Fiscal', memberIds: [member.id] });
  const mentioned = await write('POST', '/tasks', {
    boardId: board.id,
    title: 'Ajustes gerais da prefeitura',
  });
  await comment(mentioned.number, '<p>Lembrar do envio em lote, do envio em lote e do lote.</p>');
  t.clock.advance(60_000);
  const about = await write('POST', '/tasks', {
    boardId: board.id,
    title: 'Envio em lote das notas',
  });
  await reindexAll();
  const body = (await ask('quais mudanças no envio em lote?')).json();
  expect(numbersOf(body)).toEqual([about.number, mentioned.number]);
});

async function deliveryBoard() {
  const board = await write('POST', '/boards', { name: 'Entregas', memberIds: [member.id] });
  const done = await write('POST', `/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  return { board, done };
}

test('"entregues ontem" lists the tasks delivered yesterday; "hoje", those delivered today', async () => {
  const { board, done } = await deliveryBoard();
  const yesterday = await write('POST', '/tasks', { boardId: board.id, title: 'Ajustar boleto' });
  await write('POST', `/tasks/${yesterday.number}/move`, { stageId: done.id });
  t.clock.advance(24 * 60 * 60_000);
  const today = await write('POST', '/tasks', { boardId: board.id, title: 'Ajustar pix' });
  await write('POST', `/tasks/${today.number}/move`, { stageId: done.id });
  await write('POST', '/tasks', { boardId: board.id, title: 'Ajustar cartão' });

  const fromYesterday = (await ask('quais tarefas entregues ontem?')).json();
  expect(fromYesterday.filters).toMatchObject({ status: 'delivered' });
  expect(fromYesterday.filters.period.from).toBe(fromYesterday.filters.period.to);
  expect(numbersOf(fromYesterday)).toEqual([yesterday.number]);
  expect(numbersOf((await ask('quais tarefas entregues hoje?')).json())).toEqual([today.number]);
});

test('"só as entregues" refines the previous question instead of starting over', async () => {
  const { board, done } = await deliveryBoard();
  const delivered = await write('POST', '/tasks', {
    boardId: board.id,
    title: 'Ajustar a nota de serviço',
    assigneeIds: [member.id],
  });
  await write('POST', `/tasks/${delivered.number}/move`, { stageId: done.id });
  await write('POST', '/tasks', {
    boardId: board.id,
    title: 'Revisar a nota de serviço',
    assigneeIds: [member.id],
  });
  const first = (await ask('quais tarefas o márcio fez?')).json();
  expect(first.matchCount).toBe(2);
  const body = (await ask('só as entregues', memberCookie, first.topic.text)).json();
  expect(body.topic.isCarried).toBe(true);
  expect(body.filters).toMatchObject({ people: ['Márcio Membro'], status: 'delivered' });
  expect(numbersOf(body)).toEqual([delivered.number]);
});

test('projects and task types are names too, and a person is found despite a typo', async () => {
  const { main } = await fixture();
  const byProject = (await ask('quais tarefas do projeto identidade corporativa?', cookie)).json();
  expect(byProject.filters.projects).toEqual(['Identidade corporativa']);
  expect(numbersOf(byProject)).toEqual([main.number]);
  const byType = (await ask('quais tarefas do tipo implementação web?', cookie)).json();
  expect(byType.filters.types).toEqual(['Implementação Web']);
  expect(numbersOf(byType)).toEqual([main.number]);
  const typo = (await ask('quais tarefas o marcioo fez?', cookie)).json();
  expect(typo.filters.people).toEqual(['Márcio Membro']);
  expect(numbersOf(typo)).toContain(main.number);
});

async function logTime(number: number, userId: string, minutes: number, workedOn = '2026-12-02') {
  await write('POST', `/tasks/${number}/time-entries`, {
    workedOn,
    durationSeconds: minutes * 60,
    userId,
  });
}

test('"quantas horas o X trabalhou na sprint N" adds up that person\'s visible time there', async () => {
  const { assigned, loggedTime, someoneElse } = await sprintHistory();
  await logTime(assigned.number, member.id, 60);
  await logTime(someoneElse.number, admin.id, 45);
  await logTime(someoneElse.number, member.id, 15);
  const body = (await ask('quantas horas o márcio trabalhou na sprint 161?')).json();
  expect(body.measure).toBe('hours');
  // 30 minutes from sprintHistory, then 60 and 15: the admin's 45 are someone else's.
  expect(body.totals).toEqual({
    hours: 1.75,
    taskCount: 3,
    people: [{ name: 'Márcio Membro', hours: 1.75 }],
    isOwnTimeOnly: true,
    timeReach: 'own',
  });
  expect(numbersOf(body)).toEqual(expect.arrayContaining([assigned.number, loggedTime.number]));
});

test('"quem mais trabalhou em X" ranks people by their hours on the matching tasks', async () => {
  const { assigned, someoneElse, otherSprint } = await sprintHistory();
  await logTime(assigned.number, member.id, 60);
  await logTime(someoneElse.number, admin.id, 120);
  await logTime(otherSprint.number, member.id, 30);
  const body = (await ask('quem mais trabalhou em nfse?', cookie)).json();
  expect(body.measure).toBe('people');
  expect(body.totals.people).toEqual([
    { name: 'Ana Admin', hours: 2 },
    { name: 'Márcio Membro', hours: 1.5 },
  ]);
});

test('with hours, a period is the days the time was logged, not the task dates', async () => {
  const { assigned } = await sprintHistory();
  await logTime(assigned.number, member.id, 60, '2025-03-10');
  await logTime(assigned.number, member.id, 30, '2025-04-02');
  const body = (await ask('quantas horas o márcio trabalhou em março de 2025?')).json();
  expect(body.totals.hours).toBe(1);
});

async function boletoTasks(count: number) {
  const { board, done } = await deliveryBoard();
  const created: { number: number }[] = [];
  for (let index = 1; index <= count; index++) {
    created.push(
      await write('POST', '/tasks', { boardId: board.id, title: `Conciliar boleto ${index}` }),
    );
    t.clock.advance(60_000);
  }
  return { board, done, numbers: created.map((task) => task.number) };
}

test('"Ver mais": an offset shows the next tasks of a filtered answer, and nextOffset ends it', async () => {
  const { numbers } = await boletoTasks(10);

  const first = (await ask('quais tarefas do quadro entregas?')).json();
  const second = (
    await ask('quais tarefas do quadro entregas?', memberCookie, undefined, 8)
  ).json();

  expect(first).toMatchObject({ matchCount: 10, offset: 0, nextOffset: 8 });
  expect(second).toMatchObject({ matchCount: 10, offset: 8, nextOffset: null });
  expect(numbersOf(second)).toHaveLength(2);
  expect([...numbersOf(first), ...numbersOf(second)].sort()).toEqual([...numbers].sort());
});

test('"Ver mais" pages a searched topic too, quoting the answer only on the first page', async () => {
  await boletoTasks(10);
  await reindexAll();

  const first = (await ask('quais tarefas de boleto?')).json();
  const second = (await ask('quais tarefas de boleto?', memberCookie, undefined, 8)).json();

  expect(first).toMatchObject({ matchCount: 10, nextOffset: 8 });
  expect(second).toMatchObject({ offset: 8, nextOffset: null, answerSentences: [] });
  expect(numbersOf(second)).toHaveLength(2);
  expect(numbersOf(second).some((number) => numbersOf(first).includes(number))).toBe(false);
});

test('an offset past the answer gives no tasks and no next page', async () => {
  await boletoTasks(2);
  const body = (await ask('quais tarefas do quadro entregas?', memberCookie, undefined, 40)).json();
  expect(body).toMatchObject({ matchCount: 2, matches: [], nextOffset: null });
});

test('the quick follow-ups keep the topic: "mais recentes", "só as abertas", "quantas horas?"', async () => {
  const { numbers, done } = await boletoTasks(3);
  await write('POST', `/tasks/${numbers[0]}/move`, { stageId: done.id });
  await logTime(numbers[1]!, member.id, 30);
  await reindexAll();
  const first = (await ask('quais tarefas de boleto?')).json();

  const recent = (await ask('mais recentes', memberCookie, first.topic.text)).json();
  const open = (await ask('só as abertas', memberCookie, first.topic.text)).json();
  const hours = (await ask('quantas horas?', memberCookie, first.topic.text)).json();

  expect(recent).toMatchObject({ order: 'recent', topic: { isCarried: true } });
  expect(numbersOf(recent)).toEqual([...numbers].reverse());
  expect(open.filters.status).toBe('open');
  expect(numbersOf(open).sort()).toEqual([numbers[1], numbers[2]].sort());
  expect(hours).toMatchObject({ measure: 'hours', totals: { hours: 0.5, taskCount: 1 } });
});

/**
 * More tasks than an answer reads (FILTERED_TASKS_MAX, the search window), written straight to the
 * table, each with six minutes of the member's time.
 */
async function manyTasks(count: number) {
  const { board, done } = await deliveryBoard();
  const rows = Array.from({ length: count }, (_, index) => ({
    id: newId(),
    companyId: admin.companyId,
    number: 50_000 + index,
    title: `Conciliar boleto ${index}`,
    boardId: board.id,
    stageId: done.id,
    position: `a${String(index).padStart(4, '0')}`,
    createdAt: t.clock.now(),
    updatedAt: t.clock.now(),
  }));
  await t.db.insert(tasks).values(rows);
  await t.db.insert(timeEntries).values(
    rows.map((row) => ({
      id: newId(),
      companyId: admin.companyId,
      taskId: row.id,
      userId: member.id,
      source: 'manual' as const,
      workedOn: '2026-12-02',
      durationSeconds: 360,
    })),
  );
}

// Regression (owner question 2026-12-03, ahead of a 60k-task import): counts and hours were added
// up over only the tasks an answer reads (about 200), so a big history answered too low.
test('a filtered answer counts and totals every matching task, not only those it reads', async () => {
  await manyTasks(250);

  const listed = (await ask('quais tarefas do quadro entregas?')).json();
  const hours = (await ask('quantas horas no quadro entregas?')).json();
  const onTopic = (await ask('quantas horas de boleto no quadro entregas?')).json();

  expect(listed.matchCount).toBe(250);
  expect(hours.totals).toMatchObject({ hours: 25, taskCount: 250 });
  expect(onTopic).toMatchObject({ matchCount: 250, totals: { hours: 25, taskCount: 250 } });
});

test('a topic answer counts and totals every task naming it, not only those the search ranks', async () => {
  await manyTasks(250);

  const listed = (await ask('quais tarefas de boleto?')).json();
  const hours = (await ask('quantas horas de boleto?')).json();

  expect(listed.matchCount).toBe(250);
  expect(listed.matches).toHaveLength(8);
  expect(hours.totals).toMatchObject({ hours: 25, taskCount: 250 });
});

test('the count reads whole words and people\'s comments: "iss" counts no "issue"', async () => {
  const { board } = await deliveryBoard();
  await write('POST', '/tasks', { boardId: board.id, title: 'Ajustar o ISS da nota' });
  const inComment = await write('POST', '/tasks', { boardId: board.id, title: 'Revisar a nota' });
  await comment(inComment.number, '<p>Corrigido o ISS retido.</p>');
  const other = await write('POST', '/tasks', {
    boardId: board.id,
    title: 'Atualizar dependências',
  });
  await comment(other.number, '<p>Abri uma issue no repositório.</p>');
  await reindexAll();

  const body = (await ask('quais tarefas de iss?')).json();

  expect(body.matchCount).toBe(2);
});

test('the ranked window only picks what is shown: counts and hours stay exact, similar apart', async () => {
  await manyTasks(250);
  const board = await write('POST', '/boards', { name: 'Cobrança', memberIds: [member.id] });
  const close = await write('POST', '/tasks', { boardId: board.id, title: 'Cobrança bancária' });
  await logTime(close.number, member.id, 60);
  const [firstBoleto] = await t.db.select().from(tasks).where(eq(tasks.number, 50_000));
  const windowHit = (number: number, title: string, meaningDistance?: number): TaskSearchHit => ({
    number,
    title,
    boardId: firstBoleto!.boardId,
    boardName: 'Entregas',
    stageName: 'Entregue',
    isDelivered: true,
    isUrgent: false,
    matchedIn: 'title',
    assignee: null,
    ...(meaningDistance === undefined ? {} : { meaningDistance }),
  });
  // A ranked window of twenty boleto tasks and one task close only in meaning.
  const window = [
    ...Array.from({ length: 20 }, (_, index) =>
      windowHit(50_000 + index, `Conciliar boleto ${index}`),
    ),
    windowHit(close.number, close.title, 0.1),
  ];
  const signal = {
    name: 'ranked window fixture',
    search: async () => ({ items: window, nextCursor: null }),
  };

  const response = await answerHistoryQuestion(
    t.db,
    actorFor(member),
    'quantas horas de boleto?',
    signal,
  );

  expect(response).toMatchObject({ matchCount: 250, similarCount: 1 });
  expect(response.totals).toMatchObject({ hours: 25, taskCount: 250 });
});
