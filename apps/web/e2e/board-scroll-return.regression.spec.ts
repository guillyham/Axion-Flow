// Regression (owner report 2026-12-10): "on a horizontal and vertical scroll on the boards, when we
// open a task and go to it, coming back to the board resets our position". The board comes back
// exactly where it was: scrolled sideways across its columns and each column scrolled down,
// however the task was opened (a tab, staying on the board, the window) and however the person
// comes back (closing the task's tab, the board's tab in the strip, the browser's Back).
import { expect, test, type Page } from '@playwright/test';
import { columnOf } from './support/board.js';
import { logIn, postJson, postTask, seed } from './support/session.js';

type Board = { id: string; name: string };
type Stage = { id: string };
type Task = { number: number; title: string };

/** The last column, far to the right of a narrow window, holding more cards than it shows. */
const FAR_COLUMN = 'Validar';
const STAGES = ['Fazer', 'Revisão', 'Teste', 'Homologação', 'Publicar', FAR_COLUMN];
const CARD_COUNT = 24;
/** How far down the far column is scrolled before a task is opened. */
const COLUMN_SCROLL = 600;
/** Rounding of the browser's scroll positions. */
const ALLOWED_DRIFT = 2;

let board: Board;

type Place = { boardLeft: number; columnTop: number };

const strip = (page: Page) => page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const response = await page.request.patch('/api/v1/me/preferences', { data });
  expect(response.ok()).toBe(true);
}

/** How far the board is scrolled sideways and the far column down. */
async function placeOnBoard(page: Page): Promise<Place> {
  const boardLeft = await page
    .getByRole('main', { name: board.name })
    .evaluate((element) => element.scrollLeft);
  const columnTop = await columnOf(page, FAR_COLUMN)
    .locator('.column__body')
    .evaluate((element) => element.scrollTop);
  return { boardLeft, columnTop };
}

/** Scrolls the board to its far column and that column down, as a person would. */
async function scrollToFarColumn(page: Page): Promise<Place> {
  const column = columnOf(page, FAR_COLUMN);
  await expect(column.getByRole('article')).toHaveCount(CARD_COUNT);
  await page.getByRole('main', { name: board.name }).evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
  });
  await column.locator('.column__body').evaluate((element, top) => {
    element.scrollTop = top;
  }, COLUMN_SCROLL);
  const place = await placeOnBoard(page);
  expect(place.boardLeft, 'the board should be scrolled sideways').toBeGreaterThan(100);
  expect(place.columnTop, 'the column should be scrolled down').toBe(COLUMN_SCROLL);
  return place;
}

/** The first card fully in view in the scrolled far column, so opening it scrolls nothing. */
async function cardInView(page: Page): Promise<Task> {
  const number = await columnOf(page, FAR_COLUMN)
    .locator('.column__body')
    .evaluate((body) => {
      const box = body.getBoundingClientRect();
      const card = [...body.querySelectorAll('article')].find((each) => {
        const cardBox = each.getBoundingClientRect();
        return cardBox.top >= box.top && cardBox.bottom <= box.bottom;
      });
      return Number(/#(\d+)/.exec(card?.getAttribute('aria-label') ?? '')?.[1]);
    });
  return { number, title: `Cartão longe ${number}` };
}

/** The place now, or `before` itself when it is within a pixel or two of it. */
async function placeAgainst(page: Page, before: Place): Promise<Place> {
  const now = await placeOnBoard(page);
  const isSame =
    Math.abs(now.boardLeft - before.boardLeft) <= ALLOWED_DRIFT &&
    Math.abs(now.columnTop - before.columnTop) <= ALLOWED_DRIFT;
  return isSame ? before : now;
}

async function expectSamePlace(page: Page, before: Place): Promise<void> {
  await expect(columnOf(page, FAR_COLUMN).getByRole('article').first()).toBeVisible();
  await expect.poll(() => placeAgainst(page, before)).toEqual(before);
}

async function openTaskAsTab(page: Page, task: Task): Promise<void> {
  await columnOf(page, FAR_COLUMN).getByRole('link', { name: task.title, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  await expect(page.getByRole('heading', { level: 1, name: task.title })).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const name = `Quadro rolado ${Date.now().toString(36)}`;
  const created = await postJson<{ id: string }>(page, '/api/v1/boards', { name });
  board = { id: created.id, name };
  let farStage: Stage | null = null;
  for (const stageName of STAGES) {
    farStage = await postJson<Stage>(page, `/api/v1/boards/${board.id}/stages`, {
      name: stageName,
    });
  }
  for (let index = 1; index <= CARD_COUNT; index += 1) {
    const task = await postTask<Task>(page, {
      boardId: board.id,
      stageId: farStage!.id,
      title: 'Cartão longe',
    });
    // The title names the task's number, so a spec finds a card's title from its number.
    await page.request.patch(`/api/v1/tasks/${task.number}`, {
      data: { title: `Cartão longe ${task.number}` },
    });
  }
  await page.close();
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await logIn(page, seed.userA);
  await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [], boardId: board.id });
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [], boardId: seed.boardId });
  await page.close();
});

test('closing the tab of a task opened from the board comes back to the same place', async ({
  page,
}) => {
  await page.goto(`/boards/${board.id}`);
  const before = await scrollToFarColumn(page);
  const task = await cardInView(page);
  await openTaskAsTab(page, task);

  await strip(page)
    .getByRole('button', { name: `Fechar a aba da tarefa ${task.number}`, exact: true })
    .click();

  await expect(page).toHaveURL(new RegExp(`/boards/${board.id}$`));
  await expectSamePlace(page, before);
});

test('a task reloaded in its tab still closes back to the same place, once the board loads anew', async ({
  page,
}) => {
  await page.goto(`/boards/${board.id}`);
  const before = await scrollToFarColumn(page);
  const task = await cardInView(page);
  await openTaskAsTab(page, task);
  // Nothing of the board is cached any more: its columns come from the server, after placeholders.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: task.title })).toBeVisible();

  await strip(page)
    .getByRole('button', { name: `Fechar a aba da tarefa ${task.number}`, exact: true })
    .click();

  await expect(page).toHaveURL(new RegExp(`/boards/${board.id}$`));
  await expectSamePlace(page, before);
});

test('the board tab in the strip comes back to the same place', async ({ page }) => {
  await page.goto(`/boards/${board.id}`);
  const before = await scrollToFarColumn(page);
  await openTaskAsTab(page, await cardInView(page));

  await strip(page).getByRole('link', { name: board.name }).click();

  await expect(page).toHaveURL(new RegExp(`/boards/${board.id}$`));
  await expectSamePlace(page, before);
});

test("the browser's Back comes back to the same place", async ({ page }) => {
  await page.goto(`/boards/${board.id}`);
  const before = await scrollToFarColumn(page);
  await openTaskAsTab(page, await cardInView(page));

  await page.goBack();

  await expect(page).toHaveURL(new RegExp(`/boards/${board.id}$`));
  await expectSamePlace(page, before);
});

test('a task opened while staying on the board leaves it in the same place', async ({ page }) => {
  await setPreferences(page, { openTasksIn: 'stayHere' });
  await page.goto(`/boards/${board.id}`);
  const before = await scrollToFarColumn(page);
  const task = await cardInView(page);

  await columnOf(page, FAR_COLUMN).getByRole('link', { name: task.title, exact: true }).click();
  await expect(
    strip(page).getByRole('link', { name: new RegExp(`^#${task.number} `) }),
  ).toBeVisible();
  await expectSamePlace(page, before);

  // Going to the task's tab and closing it comes back to the same place too.
  await strip(page)
    .getByRole('link', { name: new RegExp(`^#${task.number} `) })
    .click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  await strip(page)
    .getByRole('button', { name: `Fechar a aba da tarefa ${task.number}`, exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/boards/${board.id}$`));
  await expectSamePlace(page, before);
});

test('a task opened in the window leaves the board in the same place when it closes', async ({
  page,
}) => {
  await page.goto(`/boards/${board.id}`);
  const before = await scrollToFarColumn(page);
  const task = await cardInView(page);

  await columnOf(page, FAR_COLUMN)
    .getByRole('button', { name: `Abrir em janela a tarefa ${task.number}`, exact: true })
    .click();
  const window = page.getByRole('dialog', { name: `Tarefa ${task.number}` });
  await expect(window.getByRole('heading', { level: 1 })).toHaveText(task.title);
  await window.getByRole('button', { name: 'Fechar a janela' }).click();

  await expect(window).toHaveCount(0);
  await expectSamePlace(page, before);
});

test('"Abrir em aba" from the window, then closing the tab, comes back to the same place', async ({
  page,
}) => {
  await page.goto(`/boards/${board.id}`);
  const before = await scrollToFarColumn(page);
  const task = await cardInView(page);

  await columnOf(page, FAR_COLUMN)
    .getByRole('button', { name: `Abrir em janela a tarefa ${task.number}`, exact: true })
    .click();
  const window = page.getByRole('dialog', { name: `Tarefa ${task.number}` });
  await window.getByRole('link', { name: 'Abrir em aba' }).click();
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  await strip(page)
    .getByRole('button', { name: `Fechar a aba da tarefa ${task.number}`, exact: true })
    .click();

  await expect(page).toHaveURL(new RegExp(`/boards/${board.id}$`));
  await expectSamePlace(page, before);
});
