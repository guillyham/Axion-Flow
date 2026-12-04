// The web app asks the server only for what changed (apps/web/src/queryClient.ts,
// live/liveRefresher.ts, live/ownWrites.ts): a screen opened again reads from the cache, and the
// echo of a person's own save skips what the save already brought. Neither may hide someone else's
// change. Each test changes something in another person's browser and expects it on screen with
// no reload.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { logIn, people, postJson, seed } from './support/session.js';

type Task = { number: number; title: string };

async function newTask(page: Page, title: string, assigneeIds: string[]): Promise<Task> {
  return postJson<Task>(page, '/api/v1/tasks', { boardId: seed.boardId, title, assigneeIds });
}

async function rename(page: Page, task: Task, title: string): Promise<void> {
  const res = await page.request.patch(`/api/v1/tasks/${task.number}`, { data: { title } });
  expect(res.ok(), `PATCH → ${res.status()} ${await res.text()}`).toBe(true);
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

/** Marks the page, so a reload (which would read everything anew) shows as the mark gone. */
async function markPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as { notReloaded?: boolean }).notReloaded = true;
  });
}

async function wasNotReloaded(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as { notReloaded?: boolean }).notReloaded)).toBe(true);
}

test('a task screen left and opened again shows what someone else changed meanwhile', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const task = await newTask(page, 'Cache: título antes de sair', [marcio.id]);
  const b = await marcioBrowser(browser);
  await b.page.goto(`/tasks/${task.number}`);
  await expect(b.page.getByRole('heading', { level: 1, name: task.title })).toBeVisible();
  await isLive(b.page);
  await markPage(b.page);

  await b.page.getByRole('link', { name: 'Eu' }).first().click();
  await expect(b.page).toHaveURL(/\/eu/);
  await rename(page, task, 'Cache: título mudado enquanto ele estava fora');
  // The rename reaches Eu's list first: the event has been heard, the task screen is closed.
  await expect(
    b.page
      .getByRole('list', { name: 'Tarefas para mim' })
      .getByText('Cache: título mudado enquanto ele estava fora'),
  ).toBeVisible();
  await b.page.goBack();

  await expect(
    b.page.getByRole('heading', {
      level: 1,
      name: 'Cache: título mudado enquanto ele estava fora',
    }),
  ).toBeVisible();
  await wasNotReloaded(b.page);
  await b.close();
});

test('someone else’s change right after the person’s own save still shows', async ({
  page,
  browser,
}) => {
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const task = await newTask(page, 'Cache: título de partida', [marcio.id]);
  const b = await marcioBrowser(browser);
  await b.page.goto(`/tasks/${task.number}`);
  await expect(b.page.getByRole('heading', { level: 1, name: task.title })).toBeVisible();
  await isLive(b.page);

  await b.page.getByRole('button', { name: 'Editar o título' }).click();
  await b.page.getByRole('textbox', { name: 'Título da tarefa' }).fill('Cache: título do Márcio');
  await b.page.keyboard.press('Enter');
  await expect(
    b.page.getByRole('heading', { level: 1, name: 'Cache: título do Márcio' }),
  ).toBeVisible();
  // Within the moment the echo of Márcio's own save is expected.
  await rename(page, task, 'Cache: título da Ana, logo depois');

  await expect(
    b.page.getByRole('heading', { level: 1, name: 'Cache: título da Ana, logo depois' }),
  ).toBeVisible();
  await b.close();
});
