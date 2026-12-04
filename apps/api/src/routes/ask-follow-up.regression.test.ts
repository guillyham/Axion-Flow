// Regression (owner report 2026-12-03): "ask a question, get an answer, ask another to deepen the
// search, and it gets lost and brings back random stuff". A follow-up with words of its own threw
// the previous topic away, and a pronoun the question words missed ("dessas") became the topic,
// so the meaning search filled the answer with unrelated tasks. A follow-up now narrows the
// previous answer; when nothing there matches it says so instead of guessing.
import { searchDatabase } from '../search/index-store.js';
import { indexPendingBatch } from '../search/indexer.js';
import { enqueueReindex } from '../search/reindex.js';
import { fakeEmbedder } from '../search/fake-embedder.js';
import { TEXT_INDEX_VERSION } from '../search/embedding.js';
import {
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
} from '../test/helpers.js';
import { afterEach, beforeEach, expect, test } from 'vitest';

let t: TestApp;
let adminCookie: string;
let memberCookie: string;
let memberId: string;
/** Every task belongs to a project; the history's tasks all go into this one. */
let projectId: string;

beforeEach(async () => {
  t = await buildTestApp();
  const { admin, member } = await seedCompany(t.db);
  projectId = await createTestProject(t.db, admin);
  adminCookie = await loginAs(t.app, admin);
  memberCookie = await loginAs(t.app, member);
  memberId = member.id;
});
afterEach(async () => t.close());

async function write(path: string, body: object): Promise<{ id: string; number: number }> {
  const response = await t.app.inject({
    method: 'POST',
    url: `/api/v1${path}`,
    headers: { cookie: adminCookie },
    payload: body,
  });
  expect(response.statusCode).toBeLessThan(300);
  return response.json();
}

type Answer = {
  topic: { text: string; isCarried: boolean };
  matchCount: number;
  matches: { task: { number: number; title: string } }[];
  followUp: { within: string; added: string; scope: string } | null;
};

async function ask(q: string, topic?: string): Promise<Answer> {
  const params = new URLSearchParams({ q, ...(topic === undefined ? {} : { topic }) });
  const response = await t.app.inject({
    method: 'GET',
    url: `/api/v1/ask?${params}`,
    headers: { cookie: memberCookie },
  });
  expect(response.statusCode).toBe(200);
  return response.json();
}

const numbersOf = (answer: Answer) => answer.matches.map((match) => match.task.number).sort();

/** Fiscal-note work, cancellations elsewhere, and one hidden task naming both. */
async function fiscalAndCancellationHistory() {
  const board = await write('/boards', { name: 'Fiscal', memberIds: [memberId] });
  const hidden = await write('/boards', { name: 'Restrito' });
  const task = (title: string, description: string, boardId = board.id) =>
    write('/tasks', { boardId, projectId, title, description: `<p>${description}</p>` });
  const fiscalCancellation = await task(
    'Cancelamento de NFS-e emitida',
    'A nota de serviço emitida pode ser cancelada na prefeitura.',
  );
  const rejection = await task(
    'Corrigir rejeição da NFSe na prefeitura',
    'A prefeitura rejeitava a nota pelo código do município.',
  );
  const batch = await task(
    'Melhorar o envio em lote da NFS-e',
    'O lote respeita o limite de notas da prefeitura.',
  );
  const boletoCancellation = await task(
    'Cancelamento de boleto vencido',
    'O boleto vencido é baixado no banco.',
  );
  const planCancellation = await task(
    'Cancelamento da assinatura do plano',
    'O cliente encerra a assinatura pelo portal.',
  );
  const secret = await task(
    'Cancelamento de NFS-e restrito',
    'SEGREDO QUE NÃO PODE APARECER.',
    hidden.id,
  );
  const store = searchDatabase(t.db);
  await enqueueReindex(store, TEXT_INDEX_VERSION);
  while (await indexPendingBatch(store, fakeEmbedder())) {}
  return {
    fiscalCancellation,
    rejection,
    batch,
    boletoCancellation,
    planCancellation,
    secret,
  };
}

test('a follow-up with words of its own narrows the previous answer instead of starting over', async () => {
  const history = await fiscalAndCancellationHistory();
  const first = await ask('quais tarefas de nfse?');
  expect(numbersOf(first)).toEqual(
    [history.fiscalCancellation, history.rejection, history.batch]
      .map((task) => task.number)
      .sort(),
  );

  const deeper = await ask('e o cancelamento?', first.topic.text);

  expect(numbersOf(deeper)).toEqual([history.fiscalCancellation.number]);
  expect(deeper.matchCount).toBe(1);
  expect(deeper.followUp).toEqual({ within: 'nfse', added: 'cancelamento', scope: 'narrowed' });
  const shown = JSON.stringify(deeper);
  expect(shown).not.toContain('boleto');
  expect(shown).not.toContain('assinatura');
  expect(shown).not.toContain('SEGREDO');
});

test('the narrowed topic travels on: a third question stays within both earlier ones', async () => {
  const history = await fiscalAndCancellationHistory();
  const first = await ask('quais tarefas de nfse?');
  const deeper = await ask('quais delas falam de cancelamento?', first.topic.text);
  const who = await ask('e quem entregou?', deeper.topic.text);

  expect(numbersOf(deeper)).toEqual([history.fiscalCancellation.number]);
  expect(who.topic.isCarried).toBe(true);
  expect(numbersOf(who)).toEqual([history.fiscalCancellation.number]);
});

test('a pronoun such as "dessas" is never read as the topic of a follow-up', async () => {
  const history = await fiscalAndCancellationHistory();
  const first = await ask('quais tarefas de nfse?');

  const body = await ask('quais dessas?', first.topic.text);

  expect(body.topic).toMatchObject({ text: 'nfse', isCarried: true });
  expect(numbersOf(body)).toEqual(
    [history.fiscalCancellation, history.rejection, history.batch]
      .map((task) => task.number)
      .sort(),
  );
});

test('when nothing in the previous answer matches, a new subject is answered on its own and says so', async () => {
  const history = await fiscalAndCancellationHistory();
  const first = await ask('quais tarefas de nfse?');

  const body = await ask('quais tarefas de boleto?', first.topic.text);

  expect(numbersOf(body)).toEqual([history.boletoCancellation.number]);
  expect(body.followUp).toEqual({ within: 'nfse', added: 'boleto', scope: 'widened' });
  expect(body.topic.text).toBe('boleto');
});

test('a follow-up that nothing names gets an honest "nothing", never the closest guesses', async () => {
  await fiscalAndCancellationHistory();
  const first = await ask('quais tarefas de nfse?');

  const body = await ask('e o xilofone?', first.topic.text);

  expect(body.matches).toEqual([]);
  expect(body.matchCount).toBe(0);
  expect(body.followUp).toEqual({ within: 'nfse', added: 'xilofone', scope: 'none' });
  // The conversation keeps the last topic that found tasks.
  expect(body.topic.text).toBe('nfse');
});

test("a narrowed topic sent back by the client is read again under the asker's visibility", async () => {
  const history = await fiscalAndCancellationHistory();

  const body = await ask('e quem entregou?', 'nfse > cancelamento');

  expect(numbersOf(body)).toEqual([history.fiscalCancellation.number]);
  expect(JSON.stringify(body)).not.toContain('SEGREDO');
});
