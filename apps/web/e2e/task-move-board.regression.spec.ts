// Regression: a task moved to another stage from the task screen (the stage stepper at the top
// right) must show in its new column on the board, both in the same browser (the board tab next to
// the task tab) and in another browser watching the board live.
// Reported as "the board does not show the move" (#64124 to Abortado); the move had reached its
// own board, Sprint 161, while the board tab showed Sprint 150. This keeps the real path covered.
import { expect, test, type Browser, type Page } from '@playwright/test';
import type { E2eSeed } from './support/api-server.js';
import { findInColumn } from './support/board.js';

const seed = JSON.parse(process.env.RR_E2E_SEED ?? 'null') as E2eSeed;

async function signIn(browser: Browser, user: E2eSeed['userA']): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Usuário').fill(user.username);
  await page.getByLabel('Senha', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
  return page;
}

/** Opens the board's done columns (they start collapsed, spec §27) for the signed-in person. */
async function openDoneColumns(page: Page): Promise<void> {
  const res = await page.request.get(`/api/v1/boards/${seed.boardId}`);
  const board = (await res.json()) as { stages: { id: string; timeBehaviour: string }[] };
  const done = board.stages.filter((stage) => stage.timeBehaviour === 'done');
  await page.request.patch('/api/v1/me/preferences', {
    data: { openDoneStages: done.map((stage) => stage.id) },
  });
}

async function openBoardLive(page: Page): Promise<void> {
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  await expect(page.locator('.shell')).toHaveAttribute('data-live', 'live');
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed users as the other specs expect them: no task tabs, done columns shut.
  for (const user of [seed.userA, seed.userB]) {
    const page = await signIn(browser, user);
    await page.request.patch('/api/v1/me/preferences', {
      data: { taskTabs: [], openDoneStages: [] },
    });
    await page.context().close();
  }
});

test('a stage change on the task screen moves the card on the board tab and on a live board', async ({
  browser,
}) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  const mover = await signIn(browser, seed.userA);
  const watcher = await signIn(browser, seed.userB);
  await openDoneColumns(mover);
  await openDoneColumns(watcher);

  const title = 'Movida pela tela da tarefa';
  const created = await mover.request.post('/api/v1/tasks', {
    data: { boardId: seed.boardId, projectId: seed.project.id, title },
  });
  expect(created.ok()).toBe(true);
  const { number } = (await created.json()) as { number: number };
  const cardIn = (page: Page, stage: string) =>
    page.getByRole('region', { name: stage }).getByRole('article', { name: `#${number} ${title}` });

  // The mover has the board open, then opens the task in its tab beside the board tab. The new
  // card is at the end of the shared Backlog, past its first 30, so it is found by its number.
  await openBoardLive(mover);
  await findInColumn(mover, 'Backlog', number);
  await mover.getByRole('main').getByRole('link', { name: title }).click();
  await expect(mover).toHaveURL(new RegExp(`/tasks/${number}$`));
  // The watcher has the same board open in another browser.
  await openBoardLive(watcher);
  await findInColumn(watcher, 'Backlog', number);

  // Move it on the task screen.
  const screen = mover.getByRole('main').locator('.task-screen');
  await screen.getByRole('button', { name: /^Etapa atual: Backlog\./ }).click();
  await screen.getByRole('menuitemradio', { name: /Pausada/ }).click();
  await expect(screen.getByRole('button', { name: /^Etapa atual: Pausada\./ })).toBeVisible();

  // Same browser: back on the board tab, the card is in its new column, and only there.
  const strip = mover.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await strip.getByRole('link', { name: seed.boardName }).click();
  await expect(cardIn(mover, 'Pausada')).toBeVisible();
  await expect(cardIn(mover, 'Backlog')).toHaveCount(0);

  // Another browser: the live board moved the card without a reload.
  await expect(cardIn(watcher, 'Pausada')).toBeVisible();
  await expect(cardIn(watcher, 'Backlog')).toHaveCount(0);

  // A done column (Entregue, counted "neste sprint") takes it too, with its count.
  await strip.getByRole('link', { name: new RegExp(`^#${number} `) }).click();
  await screen.getByRole('button', { name: /^Etapa atual: Pausada\./ }).click();
  await screen.getByRole('menuitemradio', { name: /Entregue/ }).click();
  const prompt = mover.getByRole('alertdialog');
  if (await prompt.isVisible()) await prompt.getByRole('button', { name: 'Agora não' }).click();
  await expect(screen.getByRole('button', { name: /^Etapa atual: Entregue\./ })).toBeVisible();
  await strip.getByRole('link', { name: seed.boardName }).click();
  await expect(cardIn(mover, 'Entregue')).toBeVisible();
  await expect(cardIn(mover, 'Pausada')).toHaveCount(0);
  await expect(cardIn(watcher, 'Entregue')).toBeVisible();
  await expect(cardIn(watcher, 'Pausada')).toHaveCount(0);

  await mover.context().close();
  await watcher.context().close();
});
