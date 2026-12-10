// A task title cut short (owner, 2026-12-04): hovering it shows the whole title in a hint, as
// Runrun.it did; a title that fits shows none. On a board card (three lines at most) and on Eu
// (one line with "…"). Screenshots, dark and light, in e2e/screenshots/task-title-hint/.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { moveToTopOfColumn } from './support/board.js';
import { logIn, people, postTask, seed } from './support/session.js';

type Task = { number: number; title: string };

const LONG_TITLE =
  'Recriar a tela de Movimentação Fiscal do Cliente em REACT, com os filtros por período, ' +
  'a exportação para planilha e o resumo por natureza de operação no rodapé e2e';
const SHORT_TITLE = 'Título curto e2e';

let longTask: Task;
let shortTask: Task;

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/task-title-hint/${name}.png`, import.meta.url));

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data });
  expect(res.ok()).toBe(true);
}

const hint = (page: Page) => page.getByRole('tooltip');

/** The bubble lies whole inside the window. */
async function expectInsideWindow(page: Page, bubble: Locator): Promise<void> {
  const box = await bubble.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
}

const cardTitle = (page: Page, task: Task) =>
  page
    .getByRole('article', { name: new RegExp(`^#${task.number} `) })
    .getByRole('link', { name: task.title });

const euTitle = (page: Page, task: Task) =>
  page
    .getByRole('list', { name: 'Tarefas para mim' })
    .getByRole('link', { name: `#${task.number} ${task.title}`, exact: true });

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const make = (title: string) =>
    postTask<Task>(page, { boardId: seed.boardId, title, assigneeIds: [ana.id] });
  longTask = await make(LONG_TITLE);
  shortTask = await make(SHORT_TITLE);
  // A new task goes to the end of its column, past the first 30 cards on the shared board.
  await moveToTopOfColumn(page, seed.boardId, 'Backlog', longTask.number);
  await moveToTopOfColumn(page, seed.boardId, 'Backlog', shortTask.number);
  await page.close();
});

// The specs share Ana: give the next ones back the theme this spec changes.
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setPreferences(page, { theme: 'dark' });
  await page.close();
});

test('on a board card, a cut title shows its whole text on hover; one that fits shows none', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);

  await cardTitle(page, longTask).hover();
  await expect(hint(page)).toHaveText(LONG_TITLE);
  await expectInsideWindow(page, hint(page));
  await page.screenshot({ path: screenshot('card-dark') });

  await page.mouse.move(0, 0);
  await expect(hint(page)).toHaveCount(0);

  await cardTitle(page, shortTask).hover();
  await page.waitForTimeout(300);
  await expect(hint(page)).toHaveCount(0);

  await setPreferences(page, { theme: 'light' });
  await page.reload();
  await cardTitle(page, longTask).hover();
  await expect(hint(page)).toHaveText(LONG_TITLE);
  await page.screenshot({ path: screenshot('card-light') });
  await setPreferences(page, { theme: 'dark' });
});

test('on Eu, a title cut with "…" shows its whole text on hover', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto('/eu');
  const search = page.getByRole('textbox', { name: 'Buscar nas suas tarefas' });
  // Ana's open tasks run past the list's first page of 30: look each title up.
  await search.fill(LONG_TITLE);

  await euTitle(page, longTask).hover();
  await expect(hint(page)).toHaveText(LONG_TITLE);
  await expectInsideWindow(page, hint(page));
  await page.screenshot({ path: screenshot('eu-dark') });

  await search.fill(SHORT_TITLE);
  await euTitle(page, shortTask).hover();
  await page.waitForTimeout(300);
  await expect(hint(page)).toHaveCount(0);
});
