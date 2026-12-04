// Regression: with the 130+ boards imported from Runrun.it, the board switcher (▾ on the board
// tab) ran off the bottom of the window and stretched the page. Now it stays inside the window,
// scrolls its list, and has a "Buscar quadro" field that forgives case and accents and is driven
// from the keyboard. Each row shows who sees the board and has a ★ for the person's favourites,
// which come first. Screenshots at 1440×900, dark and light, open and filtered, go to
// e2e/screenshots/board-switcher/.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, getJson, postJson, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/board-switcher/${name}.png`, import.meta.url));

/** With the seeded Sprint 161 and the boards other specs make, well over 150. */
const NUMBERED_BOARDS = 147;
const NAMED_BOARDS = ['Especificação', 'Desenvolvimento', 'Freela'];

type Board = { id: string; name: string };
type ListedBoard = Board & { isLocked: boolean; acceptsNewTasks: boolean };

/** "Lote 1" … "Lote 147" plus a few named ones, skipping any already there. */
async function seedManyBoards(page: Page): Promise<void> {
  const existing = new Set((await allBoards(page)).map((board) => board.name));
  const names = [
    ...NAMED_BOARDS,
    ...Array.from({ length: NUMBERED_BOARDS }, (_, index) => `Lote ${index + 1}`),
  ];
  for (const name of names) {
    if (!existing.has(name)) await postJson<Board>(page, '/api/v1/boards', { name });
  }
}

function switcherOf(page: Page) {
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  const popover = page.getByRole('navigation', { name: 'Quadros' });
  return {
    opener: strip.getByRole('button', { name: 'Trocar de quadro' }),
    popover,
    search: popover.getByRole('combobox', { name: 'Buscar quadro' }),
    list: popover.getByRole('grid', { name: 'Quadros' }),
    /** The boards' name cells, in list order; the highlighted one is aria-selected. */
    options: popover.locator('[role="gridcell"][aria-selected]'),
    rowOf: (name: string) =>
      popover.getByRole('row').filter({ has: page.getByText(name, { exact: true }) }),
    count: popover.getByRole('status'),
  };
}

/** Where the page's own content sits and how big the document is. */
function pageLayout(page: Page) {
  return page.evaluate(() => {
    const main = document.querySelector('main')!.getBoundingClientRect();
    const root = document.documentElement;
    return {
      main: { x: main.x, y: main.y, width: main.width, height: main.height },
      scrollWidth: root.scrollWidth,
      scrollHeight: root.scrollHeight,
      scrollY: window.scrollY,
    };
  });
}

async function shootBothThemes(page: Page, name: string, query: string): Promise<void> {
  const { opener, search, options } = switcherOf(page);
  for (const theme of ['light', 'dark'] as const) {
    const res = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    expect(res.ok()).toBe(true);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await opener.click();
    await expect(options.first()).toBeVisible();
    if (query) await search.fill(query);
    await expect(page.locator('.board-tab')).not.toContainText('Carregando');
    await page.screenshot({ path: screenshot(`${name}-${theme}`) });
    await page.keyboard.press('Escape');
  }
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await seedManyBoards(page);
  await page.close();
});

test('with 150 boards the switcher stays inside the window, scrolls, and leaves the page alone', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  const before = await pageLayout(page);
  const { opener, popover, search, list, options } = switcherOf(page);

  await opener.click();
  await expect(search).toBeFocused();
  const unlocked = (await allBoards(page)).filter(
    (board) => !board.isLocked && board.acceptsNewTasks,
  );
  await expect(options).toHaveCount(unlocked.length);

  // Inside the window, with room to spare at the bottom.
  const box = (await popover.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  expect(box.height).toBeLessThanOrEqual(viewport.height * 0.7 + 1);

  // The list scrolls inside the popover; the page does not.
  const scroll = await list.evaluate((el) => ({
    overflowY: getComputedStyle(el).overflowY,
    hidden: el.scrollHeight - el.clientHeight,
  }));
  expect(scroll.overflowY).toBe('auto');
  expect(scroll.hidden).toBeGreaterThan(0);
  await options.last().scrollIntoViewIfNeeded();
  await expect(options.last()).toBeInViewport();
  expect(await pageLayout(page)).toEqual(before);

  // The current board is marked, and numbers sort as numbers, the newest first (user's order).
  const current = options.filter({ hasText: 'Sprint 161' });
  await expect(current).toHaveAttribute('aria-selected', 'true');
  await expect(current).toContainText('atual');
  const names = await options.allInnerTexts();
  expect(names.indexOf('Lote 100')).toBeLessThan(names.indexOf('Lote 99'));
});

test('the search finds a board ignoring accents, and the keyboard opens it', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  const { opener, popover, search, options, count } = switcherOf(page);
  await opener.click();
  await expect(search).toBeFocused();

  await page.keyboard.type('especificacao');
  await expect(options).toHaveCount(1);
  await expect(options.first()).toHaveText('Especificação');
  await expect(count).toHaveText('1 quadro');

  await search.fill('Lote 14');
  // Lote 147 … 140, Lote 114 and Lote 14: the highest number first.
  await expect(options).toHaveCount(10);
  await expect(count).toHaveText('10 quadros');
  await expect(options.first()).toHaveText('Lote 147');
  await expect(options.nth(1)).toHaveText('Lote 146');
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  const highlighted = await options.nth(1).getAttribute('id');
  await expect(search).toHaveAttribute('aria-activedescendant', highlighted!);
  await page.keyboard.press('Enter');

  await expect(popover).toHaveCount(0);
  await expect(page.locator('.board-tab__name')).toHaveText('Lote 146');
  await expect(page).toHaveURL(/\/boards\/[^/]+$/);

  // Nothing found says so; Esc closes and gives the focus back to ▾.
  await opener.click();
  await search.fill('nada parecido com um quadro');
  await expect(options).toHaveCount(0);
  await expect(popover).toContainText('Nenhum quadro encontrado');
  await expect(count).toHaveText('Nenhum quadro encontrado');
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(opener).toBeFocused();

  // Back to the seeded board, so later specs find it as they left it.
  await opener.click();
  await search.fill('Sprint 161');
  await page.keyboard.press('Enter');
  await expect(page.locator('.board-tab__name')).toHaveText('Sprint 161');
});

test('a ★ puts a board among the favourites, first in the list, from the keyboard too', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  const { opener, search, options, rowOf } = switcherOf(page);
  await opener.click();
  const row = rowOf('Lote 120');

  // Every row says who sees the board.
  const participants = row.getByRole('img', { name: 'Apenas usuários e equipes participantes' });
  await expect(participants).toBeVisible();
  await expect(participants).toHaveAttribute('title', 'Apenas usuários e equipes participantes');

  // Tab goes from the search to the highlighted row's star, and Space stars it.
  await search.fill('Lote 120');
  await page.keyboard.press('Tab');
  const star = row.getByRole('button', { name: 'Favoritar Lote 120' });
  await expect(star).toBeFocused();
  await page.keyboard.press('Space');
  const unstar = row.getByRole('button', { name: 'Remover Lote 120 dos favoritos' });
  await expect(unstar).toBeFocused();
  await expect
    .poll(
      async () =>
        (await getJson<{ boardIds: string[] }>(page, '/api/v1/me/board-favourites')).boardIds
          .length,
    )
    .toBe(1);

  // Starred boards come first, before Desenvolvimento.
  await search.fill('');
  await expect(options.first()).toHaveText('Lote 120');
  await page.keyboard.press('Escape');

  // It is the person's own, and stays after a reload.
  await page.reload();
  await opener.click();
  await expect(options.first()).toHaveText('Lote 120');

  // A click on a second star adds it, in name order among the favourites.
  await rowOf('Freela').getByRole('button', { name: 'Favoritar Freela' }).click();
  await expect(options.nth(0)).toHaveText('Freela');
  await expect(options.nth(1)).toHaveText('Lote 120');
  await expect(
    rowOf('Freela').getByRole('button', { name: 'Remover Freela dos favoritos' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
});

test('screenshots: open and filtered, light and dark', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await shootBothThemes(page, 'open', '');
  await shootBothThemes(page, 'filtered', 'lote 10');
  const res = await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
  expect(res.ok()).toBe(true);
});

/** Every board the person sees, page by page (the API gives at most 100 at a time). */
async function allBoards(page: Page): Promise<ListedBoard[]> {
  const boards: ListedBoard[] = [];
  let cursor: string | null = null;
  do {
    const query: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
    const result = await getJson<{ items: ListedBoard[]; nextCursor: string | null }>(
      page,
      `/api/v1/boards?limit=100${query}`,
    );
    boards.push(...result.items);
    cursor = result.nextCursor;
  } while (cursor);
  return boards;
}
