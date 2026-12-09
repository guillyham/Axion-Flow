// Eu's Crescente / Decrescente button, right after Ordenar (owner request 2026-12-09): the list
// follows it, a new order starts its usual way again, and "Por prioridade" (the person's own
// order) cannot be turned around. Screenshots dark and light in e2e/screenshots/eu-sort-direction/,
// beside the prototype's Eu render, with the AA contrast check.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { pickIn } from './support/pickers.js';
import { logIn, people, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/eu-sort-direction/${name}.png`, import.meta.url));

const render = new URL('../../../docs/design/2026-11-27-fluxo/renders/eu.html', import.meta.url)
  .href;

const TITLE = 'Ordem e2e';

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  const response = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(response.ok()).toBe(true);
}

/** The titles of the spec's tasks, in the order the list shows them. */
async function shownOrder(page: Page): Promise<string[]> {
  const rows = page.getByRole('list', { name: 'Tarefas para mim' }).locator('.eu-row__name');
  return (await rows.allTextContents()).filter((title) => title.startsWith(TITLE));
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  await page.close();
});

test('the list follows Crescente / Decrescente, and Por prioridade runs one way only', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  for (const [letter, day] of [
    ['B', '2027-03-10'],
    ['A', '2027-03-05'],
    ['C', '2027-03-20'],
  ]) {
    await postTask(page, {
      boardId: seed.boardId,
      title: `${TITLE} ${letter}`,
      assigneeIds: [ana.id],
      desiredDueAt: `${day}T15:00:00.000Z`,
    });
  }
  await page.goto('/eu');
  await page.getByRole('textbox', { name: 'Buscar nas suas tarefas' }).fill(TITLE);
  const filters = page.locator('.eu-filters');

  await pickIn(filters, 'Ordenar', 'Data de entrega');
  const direction = filters.getByRole('button', { name: 'Crescente', exact: true });
  await expect(direction).toBeEnabled();
  await expect.poll(() => shownOrder(page)).toEqual([`${TITLE} A`, `${TITLE} B`, `${TITLE} C`]);
  // ENTREGA shows a day away from today as dd/mm/aa (owner request 2026-12-09).
  const rowA = page.locator('.eu-row', { hasText: `${TITLE} A` }).first();
  await expect(rowA.locator('.eu-due')).toHaveText('até 05/03/27');

  await direction.click();
  await expect(filters.getByRole('button', { name: 'Decrescente', exact: true })).toBeVisible();
  await expect.poll(() => shownOrder(page)).toEqual([`${TITLE} C`, `${TITLE} B`, `${TITLE} A`]);

  // Mais recentes starts newest first, its usual way.
  await pickIn(filters, 'Ordenar', 'Mais recentes');
  await expect(filters.getByRole('button', { name: 'Decrescente', exact: true })).toBeVisible();
  await expect.poll(() => shownOrder(page)).toEqual([`${TITLE} C`, `${TITLE} A`, `${TITLE} B`]);

  await pickIn(filters, 'Ordenar', 'Por prioridade');
  await expect(filters.getByRole('button', { name: 'Crescente', exact: true })).toBeDisabled();
});

test('screenshots dark and light, with the prototype beside them', async ({ page }) => {
  await page.goto(render);
  await page.screenshot({ path: screenshot('proto-eu') });

  await logIn(page, seed.userA);
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.goto('/eu');
    const filters = page.locator('.eu-filters');
    await pickIn(filters, 'Ordenar', 'Data de entrega');
    await expect(filters.getByRole('button', { name: 'Crescente', exact: true })).toBeVisible();
    await expect.poll(() => lowContrast(page)).toEqual([]);
    await page.screenshot({ path: screenshot(`eu-${theme}`) });
    await page.screenshot({
      path: screenshot(`eu-filters-${theme}`),
      clip: { x: 0, y: 150, width: 900, height: 140 },
    });
  }
});
