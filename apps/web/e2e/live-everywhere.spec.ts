// Every screen stays current without a reload, whoever made the change (live/LiveConnection.tsx,
// docs/live-updates.md). Each test opens the screen in one browser, changes something there or in
// another person's browser, and expects the screen to show it with no reload.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';

type Task = { number: number; title: string };

async function newTask(page: Page, title: string, assigneeIds: string[]): Promise<Task> {
  return postTask<Task>(page, { boardId: seed.boardId, title, assigneeIds });
}

async function patchJson(page: Page, path: string, data: unknown): Promise<void> {
  const res = await page.request.patch(path, { data });
  expect(res.ok(), `PATCH ${path} → ${res.status()} ${await res.text()}`).toBe(true);
}

async function stageId(page: Page, name: string): Promise<string> {
  const board = await getJson<{ stages: { id: string; name: string }[] }>(
    page,
    `/api/v1/boards/${seed.boardId}`,
  );
  return board.stages.find((stage) => stage.name === name)!.id;
}

/** Márcio (userB) signed in, in a browser of his own. */
async function marcioBrowser(browser: Browser): Promise<{ page: Page; close(): Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userB);
  return { page, close: () => context.close() };
}

/** The screen is listening: nothing done from now on can be missed. */
async function isLive(page: Page): Promise<void> {
  await expect(page.locator('.shell')).toHaveAttribute('data-live', 'live');
}

function euRow(page: Page, task: Task) {
  return page
    .getByRole('list', { name: 'Tarefas para mim' })
    .getByRole('listitem')
    .filter({ hasText: task.title });
}

// Regression: on Eu, play on a paused task paused the running one and moved both, but the Coluna
// chips stayed "Pausada" and "Trabalhando" until the person left Eu and came back.
test('play on Eu swaps the Coluna chips of the played and the paused task, with no reload', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const running = await newTask(page, 'Ao vivo: tarefa que estava contando', [ana.id]);
  const paused = await newTask(page, 'Ao vivo: tarefa pausada', [ana.id]);
  await postJson(page, `/api/v1/tasks/${paused.number}/move`, {
    stageId: await stageId(page, 'Pausada'),
  });
  await postJson(page, `/api/v1/tasks/${running.number}/timer/start`, {});

  await page.goto('/eu');
  await isLive(page);
  // Both titles, and only them: Ana's open tasks run past the list's first page of 30.
  await page.getByRole('textbox', { name: 'Buscar nas suas tarefas' }).fill('Ao vivo: tarefa');
  await expect(euRow(page, running).getByText('Trabalhando', { exact: true })).toBeVisible();
  await expect(euRow(page, paused).getByText('Pausada', { exact: true })).toBeVisible();

  await euRow(page, paused)
    .getByRole('button', { name: `Dar play na tarefa ${paused.number}` })
    .click();

  await expect(euRow(page, paused).getByText('Trabalhando', { exact: true })).toBeVisible();
  await expect(euRow(page, running).getByText('Pausada', { exact: true })).toBeVisible();
  // Leave nothing running for the specs after this one.
  await postJson(page, `/api/v1/tasks/${paused.number}/timer/pause`, {});
});

test('Eu: a task someone assigns and moves shows up and changes column for the assignee', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const b = await marcioBrowser(browser);
  await b.page.goto('/eu');
  await isLive(b.page);

  const task = await newTask(page, 'Ao vivo: Ana passa para o Márcio', [marcio.id]);
  await expect(euRow(b.page, task)).toBeVisible();

  await postJson(page, `/api/v1/tasks/${task.number}/move`, {
    stageId: await stageId(page, 'Pausada'),
  });
  await expect(euRow(b.page, task).getByText('Pausada', { exact: true })).toBeVisible();
  await b.close();
});

test('task screen: a rename and a comment by someone else show up with no reload', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const task = await newTask(page, 'Ao vivo: título antigo', [marcio.id]);
  const b = await marcioBrowser(browser);
  await b.page.goto(`/tasks/${task.number}`);
  const screen = b.page.getByRole('main').locator('.task-screen');
  await expect(screen.getByText('Ao vivo: título antigo')).toBeVisible();
  await isLive(b.page);

  await patchJson(page, `/api/v1/tasks/${task.number}`, { title: 'Ao vivo: título novo' });
  await postJson(page, `/api/v1/tasks/${task.number}/comments`, {
    body: 'Comentário que chega ao vivo',
  });

  await expect(screen.getByText('Ao vivo: título novo')).toBeVisible();
  const comments = screen.getByRole('tab', { name: 'Comentários 1' });
  await expect(comments).toBeVisible();
  await comments.click();
  await expect(screen.getByText('Comentário que chega ao vivo')).toBeVisible();
  await b.close();
});

test('Quadros: a board locked by someone else leaves the default list with no reload', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const name = 'Ao vivo: quadro que será bloqueado';
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', { name });
  await postJson(page, `/api/v1/boards/${board.id}/members`, { userId: marcio.id });
  const b = await marcioBrowser(browser);
  await b.page.goto('/boards');
  const card = b.page.getByRole('listitem').filter({ hasText: name });
  await expect(card.getByRole('link', { name })).toBeVisible();
  await expect(card.getByRole('img', { name: 'Bloqueado' })).toHaveCount(0);
  await isLive(b.page);

  await patchJson(page, `/api/v1/boards/${board.id}`, { isLocked: true });

  await expect(card).toHaveCount(0);
  await b.close();
});

test('Equipes: a team renamed by someone else shows its new name with no reload', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', {
    name: 'Ao vivo: equipe antiga',
  });
  await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: marcio.id });
  const b = await marcioBrowser(browser);
  await b.page.goto('/equipes');
  await expect(b.page.getByRole('region', { name: 'Ao vivo: equipe antiga' })).toBeVisible();
  await isLive(b.page);

  await patchJson(page, `/api/v1/teams/${team.id}`, { name: 'Ao vivo: equipe nova' });

  await expect(b.page.getByRole('region', { name: 'Ao vivo: equipe nova' })).toBeVisible();
  await b.close();
});
