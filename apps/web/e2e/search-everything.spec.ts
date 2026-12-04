// "Buscar em tudo", the top bar's global search: a task's number finds the task and Enter opens it
// in its tab; words find titles ignoring accents, with the match marked; "Nada encontrado" only
// when nothing matches; Ctrl+K and / put the cursor in the field.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { getJson, logIn, people, postJson, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/search/${name}.png`, import.meta.url));

const searchField = (page: Page) =>
  page.getByRole('banner').getByRole('combobox', { name: 'Buscar em tudo' });

async function newTask(
  page: Page,
  title: string,
  fields: object = {},
): Promise<{ number: number; title: string }> {
  return postJson(page, '/api/v1/tasks', { boardId: seed.boardId, title, ...fields });
}

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
});

// Regression: typing the number of a task on the board answered "Nada encontrado" (the search
// had no backend).
test("typing a task's number finds it, and Enter opens it in a tab", async ({ page }) => {
  const task = await newTask(
    page,
    'PagamentoExemplo Cliente Demo - Alteração de valor/ vencimento de boletos',
  );

  await searchField(page).fill(String(task.number));
  const results = page.getByRole('listbox', { name: 'Resultados da busca' });
  const option = results.getByRole('option', { name: new RegExp(`#${task.number}`) });
  await expect(option).toContainText(task.title);
  // The search covers every board, so the row says which one the task is on.
  const board = await getJson<{ name: string }>(page, `/api/v1/boards/${seed.boardId}`);
  await expect(option.locator('.search-everything__context')).toContainText(board.name);
  await expect(results.getByRole('group', { name: 'Tarefas' })).toBeVisible();
  await expect(option).toHaveAttribute('aria-selected', 'true');

  await searchField(page).press('Enter');
  await expect(page).toHaveURL(new RegExp(`/tasks/${task.number}$`));
  await expect(
    page.getByRole('link', { name: new RegExp(`#${task.number}`) }).first(),
  ).toBeVisible();
  await expect(searchField(page)).toHaveValue('');
});

test('words find a title ignoring accents and mark the match', async ({ page }) => {
  const task = await newTask(page, 'Conciliação de pagamentos do Pix');

  await searchField(page).fill('conciliacao pix');
  const option = page.getByRole('option', { name: new RegExp(`#${task.number}`) });
  await expect(option.locator('mark')).toHaveText(['Conciliação', 'Pix']);
});

test('"Nada encontrado" shows only when nothing matches, and Esc closes then clears', async ({
  page,
}) => {
  await searchField(page).fill('zzqx nada parecido');
  // The board has a status region of its own (drag and drop announcements): look in the banner.
  const nothingFound = page.getByRole('banner').getByRole('status');
  await expect(nothingFound).toHaveText('Nada encontrado para “zzqx nada parecido”.');

  await searchField(page).press('Escape');
  await expect(nothingFound).toHaveCount(0);
  await expect(searchField(page)).toHaveValue('zzqx nada parecido');
  await searchField(page).press('Escape');
  await expect(searchField(page)).toHaveValue('');
});

test('Ctrl+K and / put the cursor in the search field', async ({ page }) => {
  await page.locator('body').press('Control+k');
  await expect(searchField(page)).toBeFocused();

  await searchField(page).blur();
  await page.locator('body').press('/');
  await expect(searchField(page)).toBeFocused();
  await expect(searchField(page)).toHaveValue('');
});

test('the results, dark and light, with readable contrast, for the prototype comparison', async ({
  page,
}) => {
  const { marcio } = await people(page);
  await newTask(page, 'Boleto em atraso no PagamentoExemplo', {
    isUrgent: true,
    assigneeIds: [marcio.id],
  });
  await newTask(page, 'Reemitir boletos de novembro');

  for (const theme of ['dark', 'light'] as const) {
    const res = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    expect(res.ok()).toBe(true);
    await page.reload();
    await searchField(page).fill('boleto');
    await expect(page.getByRole('option').first()).toBeVisible();
    await expect.poll(() => lowContrast(page), { message: theme }).toEqual([]);
    await page.screenshot({ path: screenshot(`results-${theme}`) });
  }
});
