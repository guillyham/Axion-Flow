// Regression (owner report 2026-12-14): typing the whole title of a task, `RT NF-e - XML (Ajuste)`,
// in the top bar's search did not show that task among the eight it lists. Tasks that only had
// "XML" or "ajuste" in their descriptions filled the list instead. The query lost the hyphen
// ("NF-e" was searched as "nfe", a word the title does not have), and nothing ranked a title
// typed whole, or a phrase of it, above other matches. Task numbers and exact phrases win.
import { parseSearchQuery } from '@rr/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  actorFor,
  buildTestApp,
  createTestProject,
  loginAs,
  seedCompany,
  type TestApp,
  type TestUser,
} from '../test/helpers.js';
import { createHybridSignal } from './hybrid-signal.js';
import type { MeaningCandidate } from './meaning-signal.js';

let t: TestApp;
let app: FastifyInstance;
let member: TestUser;
let cookie: string;
let projectId: string;
let boardId: string;
type Task = { id: string; number: number; title: string };

let wholeTitle: Task;
let phraseInTitle: Task;
let accentedTitle: Task;
let titledWithANumber: Task;
let joinedSpelling: Task;
/** Tasks that name the same words, newer than the ones searched for, so recency cannot help. */
const decoys: Task[] = [];

async function newTask(title: string, description = ''): Promise<Task> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/tasks',
    headers: { cookie },
    payload: { boardId, projectId, title, description },
  });
  expect(response.statusCode, response.body).toBe(201);
  return response.json();
}

async function pickerNumbers(query: string): Promise<number[]> {
  const response = await app.inject({
    method: 'GET',
    url: `/api/v1/search?q=${encodeURIComponent(query)}`,
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return response.json().tasks.map((task: Task) => task.number);
}

beforeAll(async () => {
  t = await buildTestApp();
  app = t.app;
  const seeded = await seedCompany(t.db);
  member = seeded.member;
  projectId = await createTestProject(t.db, seeded.admin);
  cookie = await loginAs(app, seeded.admin);
  const board = await app.inject({
    method: 'POST',
    url: '/api/v1/boards',
    headers: { cookie },
    payload: { name: 'Fiscal', memberIds: [member.id] },
  });
  boardId = board.json().id;

  // A one-digit number is too short to be a word: give the task searched by number two digits.
  for (let index = 0; index < 9; index++) await newTask('Tarefa sem relação');
  // The tasks searched for are the oldest.
  wholeTitle = await newTask(
    'RT NF-e - XML (Ajuste)',
    '<p>Esta tarefa irá tratar a alteração do XML da NF-e.</p>',
  );
  phraseInTitle = await newTask('Implementar ajuste do XML da NFCom');
  accentedTitle = await newTask('Revisão do cálculo de ICMS');
  joinedSpelling = await newTask('Emitir NFe de devolução');
  titledWithANumber = await newTask(String(wholeTitle.number));
  t.clock.advance(60_000);

  // Newer tasks naming the same words in their descriptions only, as in the owner's report.
  for (const [title, description] of [
    ['[REVISÃO] Adicionar o protocolo de autorização', 'Ajuste no XML da NFe para o RT 2025.'],
    ['CNPJ Alfanumérico - LOGA', 'RT da NF-e: ajuste do XML conforme a nota técnica.'],
    ['[ESPECIFICAR] Melhorias no reenvio', 'O RT pede um ajuste no XML da NF-e e da NFe.'],
  ] as const) {
    decoys.push(await newTask(title, `<p>${description}</p>`));
  }
  // Newer tasks whose titles have every word, but not as the phrase typed.
  decoys.push(await newTask('XML da NF-e: ajuste pedido pelo RT'));
  decoys.push(await newTask('XML: ajuste no layout do campo da NFCom'));
  decoys.push(await newTask('Cálculo de ICMS: revisão do arredondamento'));
  decoys.push(await newTask(`Retrabalho da tarefa ${wholeTitle.number}`));
});

afterAll(async () => {
  await t?.close();
});

describe('the top bar search ranks a title typed whole first', () => {
  it('lists the task whose title was typed exactly first, above description-only matches', async () => {
    const found = await pickerNumbers('RT NF-e - XML (Ajuste)');
    expect(found[0]).toBe(wholeTitle.number);
  });

  it('ignores case and accents in the title typed', async () => {
    expect((await pickerNumbers('rt nf-e - xml (ajuste)'))[0]).toBe(wholeTitle.number);
    expect((await pickerNumbers('REVISAO DO CALCULO DE ICMS'))[0]).toBe(accentedTitle.number);
  });

  it('lists a title that holds the phrase before titles that only have its words', async () => {
    expect((await pickerNumbers('ajuste do XML'))[0]).toBe(phraseInTitle.number);
  });

  it('still finds the spelling without the hyphen when the hyphen is typed', async () => {
    expect(await pickerNumbers('NF-e de devolução')).toEqual([joinedSpelling.number]);
  });

  it('keeps the task number first, before a task titled with that number', async () => {
    const found = await pickerNumbers(String(wholeTitle.number));
    expect(found.slice(0, 2)).toEqual([wholeTitle.number, titledWithANumber.number]);
  });

  it('pages /search/tasks in the same order without repeating a task', async () => {
    const seen: number[] = [];
    let cursor: string | null = null;
    do {
      const query = new URLSearchParams({ q: 'RT NF-e - XML (Ajuste)', limit: '2' });
      if (cursor) query.set('cursor', cursor);
      const response = await app.inject({
        method: 'GET',
        url: `/api/v1/search/tasks?${query}`,
        headers: { cookie },
      });
      expect(response.statusCode, response.body).toBe(200);
      const page = response.json();
      seen.push(...page.items.map((task: Task) => task.number));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen[0]).toBe(wholeTitle.number);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.slice(0, 8)).toEqual(await pickerNumbers('RT NF-e - XML (Ajuste)'));
  });

  it('keeps the exact title first when the meaning search prefers description-only tasks', async () => {
    // The meaning search ranks the decoys closest and does not find the task at all.
    const closer: MeaningCandidate[] = decoys.map((decoy, index) => ({
      taskId: decoy.id,
      content: 'Ajuste no XML da NF-e',
      distance: 0.01 * index,
    }));
    const signal = createHybridSignal(t.db, {
      candidates: async () => closer,
      closeness: async () => [],
    });
    const search = async (query: string) =>
      (await signal.search(actorFor(member), parseSearchQuery(query), { limit: 8 })).items.map(
        (item) => item.number,
      );
    expect((await search('RT NF-e - XML (Ajuste)'))[0]).toBe(wholeTitle.number);
    expect((await search('ajuste do XML'))[0]).toBe(phraseInTitle.number);
    expect((await search('REVISAO DO CALCULO DE ICMS'))[0]).toBe(accentedTitle.number);
  });
});
