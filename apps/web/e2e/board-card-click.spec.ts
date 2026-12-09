// A click anywhere on a board card opens its task, as its title does (owner request 2026-12-09;
// board/cardClick.ts); its own controls keep their job; Enter on a focused card opens it; a tap
// opens it on a touch screen; and a drag still moves the card without opening it
// (board/boardSensors.ts). It also shoots a column with a keyboard-focused card in light and
// dark, in e2e/screenshots/board-card-click/, for the side-by-side check with the prototype.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';

type Board = { id: string };
type Stage = { id: string; name: string };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/board-card-click/${name}.png`, import.meta.url));

let boardId: string;
let working: Stage;
let paused: Stage;

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data });
  expect(res.ok()).toBe(true);
}

/** A task of its own for each test, so a move or an open tab in one never leaks into another. */
async function cardTask(page: Page, title: string): Promise<number> {
  const { ana } = await people(page);
  const task = await postTask<{ number: number }>(page, {
    boardId,
    title,
    stageId: working.id,
    assigneeIds: [ana.id],
  });
  return task.number;
}

const cardOf = (page: Page, number: number) =>
  page.getByRole('article', { name: new RegExp(`^#${number} `) });

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const board = await postJson<Board>(page, '/api/v1/boards', {
    name: `Clique no cartão ${Date.now()}`,
  });
  boardId = board.id;
  working = await postJson<Stage>(page, `/api/v1/boards/${boardId}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  paused = await postJson<Stage>(page, `/api/v1/boards/${boardId}/stages`, {
    name: 'Pausada',
    timeBehaviour: 'paused',
  });
  await page.close();
});

test.afterAll(async ({ browser }) => {
  // Visiting a board makes it the person's board tab; give the other specs back the seeded one.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setPreferences(page, { boardId: seed.boardId, taskTabs: [], theme: 'dark' });
  await page.close();
});

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
  await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [] });
});

test('a click on the card’s body, away from its title, opens the task', async ({ page }) => {
  const number = await cardTask(page, 'Abrir pelo corpo do cartão');
  await page.goto(`/boards/${boardId}`);
  const card = cardOf(page, number);

  // The card's number, on the top row, is not a link: the click is the card's.
  await card.getByText(`#${number}`, { exact: true }).click();

  await expect(page).toHaveURL(new RegExp(`/tasks/${number}$`));
});

test('the card’s own controls keep their job and do not open the task', async ({ page }) => {
  const number = await cardTask(page, 'Botões do cartão');
  await page.goto(`/boards/${boardId}`);
  const card = cardOf(page, number);

  await card.getByRole('button', { name: `Ações da tarefa ${number}` }).click();
  await expect(page.getByRole('menu', { name: `Ações da tarefa ${number}` })).toBeVisible();
  await page.keyboard.press('Escape');
  await card.getByRole('checkbox').check();

  await expect(page).toHaveURL(new RegExp(`/boards/${boardId}$`));
});

test('Enter on a focused card opens the task', async ({ page }) => {
  const number = await cardTask(page, 'Abrir pelo teclado');
  await page.goto(`/boards/${boardId}`);

  await cardOf(page, number).focus();
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(new RegExp(`/tasks/${number}$`));
});

test('dragging a card moves it to the other column without opening it', async ({ page }) => {
  const number = await cardTask(page, 'Arrastar sem abrir');
  await page.goto(`/boards/${boardId}`);
  const card = cardOf(page, number);
  const pausedColumn = page.getByRole('region', { name: 'Pausada' });

  const from = (await card.getByText(`#${number}`, { exact: true }).boundingBox())!;
  const to = (await pausedColumn.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + 80, { steps: 20 });
  await page.mouse.up();

  await expect(
    pausedColumn.getByRole('article', { name: new RegExp(`^#${number} `) }),
  ).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/boards/${boardId}$`));
  await expect
    .poll(async () => (await getJson<{ stageId: string }>(page, `/api/v1/tasks/${number}`)).stageId)
    .toBe(paused.id);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });

  test('a tap on the card opens the task', async ({ page }) => {
    const number = await cardTask(page, 'Abrir com um toque');
    await page.goto(`/boards/${boardId}`);

    await cardOf(page, number).getByText(`#${number}`, { exact: true }).tap();

    await expect(page).toHaveURL(new RegExp(`/tasks/${number}$`));
  });
});

test('a column with a keyboard-focused card in light and dark, for the side-by-side check', async ({
  page,
}) => {
  const number = await cardTask(page, 'Implementar melhorias nas dashboards - Parte 15');
  for (const theme of ['light', 'dark'] as const) {
    await setPreferences(page, { theme });
    await page.goto(`/boards/${boardId}`);
    await page.keyboard.press('Tab');
    await cardOf(page, number).focus();
    await page
      .getByRole('region', { name: 'Trabalhando' })
      .screenshot({ path: screenshot(`focused-card-${theme}`) });
  }
});
