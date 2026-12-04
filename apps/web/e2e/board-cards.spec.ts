// What the board's cards show (TaskCard.tsx):
// - the play button only on the person's own tasks and on tasks nobody is assigned to (the
//   user's rule, `canTrackTime` in @rr/shared), on cards and on Backlog rows alike;
// - a Backlog row's project, type chip and tags (two, then "+N"), loaded with the board's tasks;
// - a full card's tags, and no zero counts.
import { expect, test, type Page } from '@playwright/test';
import { getJson, logIn, people, postJson, seed, typeId } from './support/session.js';

type Board = { id: string; stages: { id: string; name: string }[] };

let boardId: string;
const numbers = {} as Record<'mine' | 'others' | 'nobody' | 'rowOthers' | 'tagged', number>;

async function putJson(page: Page, path: string, data: unknown): Promise<void> {
  const res = await page.request.put(path, { data });
  expect(res.ok(), `PUT ${path} → ${res.status()} ${await res.text()}`).toBe(true);
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { ana, marcio } = await people(page);
  const board = await postJson<Board>(page, '/api/v1/boards', { name: 'Cartões' });
  boardId = board.id;
  await postJson(page, `/api/v1/boards/${boardId}/members`, { userId: marcio.id });
  const working = await postJson<{ id: string }>(page, `/api/v1/boards/${boardId}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  const task = async (title: string, body: object = {}) =>
    (await postJson<{ number: number }>(page, '/api/v1/tasks', { boardId, title, ...body })).number;
  numbers.mine = await task('Minha tarefa', { stageId: working.id, assigneeIds: [ana.id] });
  numbers.others = await task('Tarefa do Márcio', {
    stageId: working.id,
    assigneeIds: [marcio.id],
  });
  numbers.nobody = await task('Tarefa de ninguém', { stageId: working.id });
  numbers.rowOthers = await task('Linha do Márcio', { assigneeIds: [marcio.id] });

  const client = await postJson<{ id: string }>(page, '/api/v1/clients', { name: 'Cliente Demo' });
  const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
    clientId: client.id,
    name: 'PagamentoExemplo Cliente Demo',
  });
  numbers.tagged = await task('Baixa/estorno de boletos', {
    projectId: project.id,
    typeId: await typeId(page, 'Revisão'),
  });
  const tagIds: string[] = [];
  for (const name of ['apk', 'boleto', 'multi_tela']) {
    tagIds.push((await postJson<{ id: string }>(page, '/api/v1/tags', { name })).id);
  }
  await putJson(page, `/api/v1/tasks/${numbers.tagged}/tags`, { tagIds });
  await page.close();
});

test.afterAll(async ({ browser }) => {
  // Visiting a board makes it the person's board tab; give the other specs back the seeded one.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { boardId: seed.boardId } });
  await page.close();
});

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${boardId}`);
});

const play = (page: Page, number: number) =>
  page.getByRole('button', { name: `Dar play na tarefa ${number}` });

test('play shows on my cards and on nobody’s, never on someone else’s', async ({ page }) => {
  await expect(play(page, numbers.mine)).toBeVisible();
  await expect(play(page, numbers.nobody)).toBeVisible();
  const others = page.getByRole('article', { name: new RegExp(`^#${numbers.others} `) });
  await expect(others).toBeVisible();
  await expect(others.getByRole('button', { name: /play/ })).toHaveCount(0);
});

test('a Backlog row assigned to someone else has no play either', async ({ page }) => {
  const row = page.getByRole('article', { name: new RegExp(`^#${numbers.rowOthers} `) });
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: /play/ })).toHaveCount(0);
  // Someone is on it, so there is nobody to assign: no ⊕ either.
  await expect(row.getByRole('button', { name: /Atribuir responsável/ })).toHaveCount(0);
  const tagged = page.getByRole('article', { name: new RegExp(`^#${numbers.tagged} `) });
  await expect(tagged.getByRole('button', { name: /dar play/ })).toBeVisible();
});

test('a Backlog row shows its project, its type and its tags', async ({ page }) => {
  const row = page.getByRole('article', { name: new RegExp(`^#${numbers.tagged} `) });
  await expect(row.getByText('PagamentoExemplo Cliente Demo')).toBeVisible();
  // The type's short name, with the full name for whoever needs it.
  await expect(row.getByText('REVISÃO', { exact: true })).toBeVisible();
  await expect(row.getByTitle('Tipo: Revisão')).toBeVisible();
  // Tags by name: two, then "+1".
  await expect(row.getByText('apk', { exact: true })).toBeVisible();
  await expect(row.getByText('boleto', { exact: true })).toBeVisible();
  await expect(row.getByText('+1', { exact: true })).toBeVisible();
});

test('a card with no checklist and no comments shows no zero counts', async ({ page }) => {
  const card = page.getByRole('article', { name: new RegExp(`^#${numbers.mine} `) });
  await expect(card).toBeVisible();
  await expect(card.getByText('0/0')).toHaveCount(0);
  await expect(card.getByTitle('0 comentários')).toHaveCount(0);
});

test('the board answers the tags with its tasks, without one request per card', async ({
  page,
}) => {
  const tasks = await getJson<{ items: { number: number; tags: { name: string }[] }[] }>(
    page,
    `/api/v1/tasks?boardId=${boardId}&stageKind=open&limit=20`,
  );
  const tagged = tasks.items.find((task) => task.number === numbers.tagged);
  expect(tagged?.tags.map((tag) => tag.name)).toEqual(['apk', 'boleto', 'multi_tela']);
});
