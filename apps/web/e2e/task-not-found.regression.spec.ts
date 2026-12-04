// Regression (2026-12-03): /tasks/64226 showed only "Tarefa não encontrada." and a link in the
// top-left corner. A task that cannot be shown now draws the shared not-found panel: it names the
// number, says why in plain pt-BR, and offers the last board, Buscar tarefas and Eu.
// The API answers 404 both for a number that does not exist and for a task on a board the person
// cannot see, and the page must not tell them apart: both draw the same panel. Screenshots of it,
// dark and light, go to e2e/screenshots/not-found/, and every state must pass the AA check.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { logIn, postJson, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/not-found/${name}.png`, import.meta.url));

/** No task has this number: the seeded ones are far below it, the big board's start at 900,001. */
const MISSING_NUMBER = 64_226_000;

/** Paula sees only the big board (support/big-board.ts), so not the seeded board's tasks. */
const outsider = seed.bigBoard.person;

async function setPreferences(page: Page, preferences: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data: preferences });
  expect(res.ok()).toBe(true);
}

/** A task on the seeded board, which only its members (not Paula) see. */
async function taskOnTheSeededBoard(page: Page): Promise<number> {
  await logIn(page, seed.userA);
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: seed.boardId,
    title: 'Conferir notas fiscais de novembro',
  });
  await page.context().clearCookies();
  return task.number;
}

/** The panel's text with the task number taken out, so two numbers can be compared. */
async function panelText(page: Page, number: number): Promise<string> {
  const panel = page.getByRole('main').locator('.not-found');
  await expect(panel).toBeVisible();
  return (await panel.innerText()).replaceAll(String(number), 'NUMBER');
}

test('a task number that does not exist names the number and offers ways on', async ({ page }) => {
  await logIn(page, outsider);
  await setPreferences(page, { theme: 'dark', taskTabs: [], boardId: seed.bigBoard.boardId });

  await page.goto(`/tasks/${MISSING_NUMBER}`);

  const main = page.getByRole('main');
  await expect(
    main.getByRole('heading', { name: `Tarefa #${MISSING_NUMBER} não encontrada` }),
  ).toBeVisible();
  await expect(main).toContainText('pode ter sido apagada ou estar em um quadro que você não vê');
  await expect(main).not.toContainText('administrador');
  await expect(main.getByRole('link', { name: 'Voltar para o quadro' })).toHaveAttribute(
    'href',
    `/boards/${seed.bigBoard.boardId}`,
  );
  await expect(main.getByRole('link', { name: 'Abrir Eu' })).toHaveAttribute('href', '/eu');

  await main.getByRole('button', { name: 'Buscar tarefas' }).click();
  await expect(page.getByRole('combobox', { name: 'Buscar em tudo' })).toBeFocused();
});

test('a task on a board the person cannot see shows the same as one that does not exist', async ({
  page,
}) => {
  const hiddenNumber = await taskOnTheSeededBoard(page);
  await logIn(page, outsider);
  await setPreferences(page, { theme: 'dark', taskTabs: [], boardId: seed.bigBoard.boardId });

  await page.goto(`/tasks/${MISSING_NUMBER}`);
  const missing = await panelText(page, MISSING_NUMBER);
  await page.goto(`/tasks/${hiddenNumber}`);
  const hidden = await panelText(page, hiddenNumber);

  expect(hidden).toBe(missing);
  await expect(
    page.getByRole('heading', { name: `Tarefa #${hiddenNumber} não encontrada` }),
  ).toBeVisible();
  // Its tab is closed, as for any task that cannot be shown.
  await expect(page.getByRole('link', { name: new RegExp(`^#${hiddenNumber} `) })).toHaveCount(0);
});

test('an administrator is told that the task was deleted or never existed', async ({ page }) => {
  await logIn(page, seed.userA);
  await setPreferences(page, { theme: 'dark', taskTabs: [], boardId: seed.boardId });

  await page.goto(`/tasks/${MISSING_NUMBER}`);

  await expect(page.getByRole('main')).toContainText('Você é administrador e vê todas as tarefas');
});

test('a board the person cannot see draws the same panel, leading back to their own board', async ({
  page,
}) => {
  await logIn(page, outsider);
  await setPreferences(page, { theme: 'dark', taskTabs: [], boardId: seed.bigBoard.boardId });

  await page.goto(`/boards/${seed.boardId}`);

  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Quadro não encontrado' })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Voltar para o quadro' })).toHaveAttribute(
    'href',
    `/boards/${seed.bigBoard.boardId}`,
  );
});

test('screenshots of the panel, dark and light, pass the AA check', async ({ page }) => {
  await logIn(page, seed.userA);
  for (const theme of ['dark', 'light'] as const) {
    await setPreferences(page, { theme, taskTabs: [], boardId: seed.boardId });

    await page.goto(`/tasks/${MISSING_NUMBER}`);
    await expect(page.locator('.not-found')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    await expect.poll(() => lowContrast(page), { message: theme }).toEqual([]);
    await page.screenshot({ path: screenshot(`task-admin-${theme}`) });
  }
  await page.context().clearCookies();
  await logIn(page, outsider);
  for (const theme of ['dark', 'light'] as const) {
    await setPreferences(page, { theme, taskTabs: [], boardId: seed.bigBoard.boardId });

    await page.goto(`/tasks/${MISSING_NUMBER}`);
    await expect(page.locator('.not-found')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    await expect.poll(() => lowContrast(page), { message: theme }).toEqual([]);
    await page.screenshot({ path: screenshot(`task-${theme}`) });
    await page.goto(`/boards/${seed.boardId}`);
    await expect(page.locator('.not-found')).toBeVisible();
    await page.screenshot({ path: screenshot(`board-${theme}`) });
  }
});
