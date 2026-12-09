// Regression (owner, 2026-12-09): a big board drew nothing useful until its data came. Before the
// board itself came the screen said "Carregando…"; then every column said "Nenhuma tarefa" under
// a count of 0 until its tasks came. Now the board draws its shape at once: grey columns before
// the board is known, then each column with its name and grey cards, filling in as its own tasks
// come. Here the browser holds the board's answers back to see each step, on the seeded "Sprint
// grande" (support/big-board.ts), and shoots each step in both themes for the side-by-side check
// (e2e/screenshots/board-skeletons/).
import { expect, test, type Page, type Route } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, seed } from './support/session.js';

type Theme = 'dark' | 'light';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/board-skeletons/${name}.png`, import.meta.url));

async function setTheme(page: Page, theme: Theme): Promise<void> {
  const saved = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(saved.ok()).toBe(true);
}

/** A column's page of tasks, as the board asks for it (columnTasks.ts). */
function isColumnPage(url: URL): boolean {
  return url.pathname === '/api/v1/tasks' || url.pathname === '/api/v1/tasks/cards';
}

/** Answers held back until `release`; everything else goes through. */
function holdBack(page: Page, matches: (url: URL) => boolean) {
  const held: Route[] = [];
  let isReleased = false;
  void page.route(
    (url) => matches(url),
    async (route) => {
      if (isReleased) return route.continue();
      held.push(route);
    },
  );
  return {
    count: () => held.length,
    async release() {
      isReleased = true;
      for (const route of held.splice(0)) await route.continue();
    },
  };
}

test.afterAll(async ({ browser }) => {
  // Leave the seeded person on the default theme for whatever runs next.
  const page = await browser.newPage();
  await logIn(page, seed.bigBoard.person);
  await setTheme(page, 'dark');
  await page.close();
});

for (const theme of ['dark', 'light'] as const) {
  test(`the board draws its columns at once and fills each one as its tasks come (${theme})`, async ({
    page,
  }) => {
    await logIn(page, seed.bigBoard.person);
    await setTheme(page, theme);
    const boardPath = `/api/v1/boards/${seed.bigBoard.boardId}`;
    const board = holdBack(page, (url) => url.pathname === boardPath);
    const columns = holdBack(page, isColumnPage);

    await page.goto(`/boards/${seed.bigBoard.boardId}`);

    // Before the board is known: grey columns where its columns will be.
    await expect(page.getByRole('status', { name: 'Carregando o quadro' })).toBeVisible();
    await page.screenshot({ path: screenshot(`1-board-loading-${theme}`) });

    await board.release();
    // The columns, with their names, while their tasks are held back.
    const working = page.getByRole('region', { name: 'Trabalhando' });
    await expect(working.getByRole('heading', { name: 'Trabalhando' })).toBeVisible();
    await expect(
      working.getByRole('status', { name: 'Carregando as tarefas de Trabalhando' }),
    ).toBeVisible();
    await expect(working.getByText('Nenhuma tarefa')).toHaveCount(0);
    await expect(working.getByRole('article')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Backlog' }).getByRole('status')).toBeVisible();
    expect(columns.count()).toBeGreaterThan(0);
    // The placeholder cards are the cards' own boxes: an edge or a shadow in either theme.
    const placeholder = working.locator('.card--skeleton').first();
    const shadow = await placeholder.evaluate((element) => getComputedStyle(element).boxShadow);
    expect(shadow).not.toBe('none');
    await page.screenshot({ path: screenshot(`2-columns-loading-${theme}`) });

    await columns.release();
    await expect(working.getByRole('article')).toHaveCount(30);
    await expect(working.getByRole('status')).toHaveCount(0);
    await page.screenshot({ path: screenshot(`3-loaded-${theme}`) });
  });
}
