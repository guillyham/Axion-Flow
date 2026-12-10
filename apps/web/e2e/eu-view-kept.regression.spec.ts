// Eu keeps the person's view when they leave it and come back (owner, 2026-12-10: "we are losing
// the filter and the sorter the user made when he leaves the 'eu' tab"). The top bar's Eu link
// went to a bare `/eu`, so the sub-tab, Situação, Buscar, Ordenar, its direction and the sidebar's
// filters all started over. They are remembered per person in this browser (eu/euViewMemory.ts).
import { expect, test, type Page } from '@playwright/test';
import { openFilters } from './support/filters.js';
import { pickerField, pickIn } from './support/pickers.js';
import { logIn, seed } from './support/session.js';

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Filtros', exact: true });
const topBar = (page: Page) => page.getByRole('navigation', { name: 'Principal' });

/** Opens a field's list in the sidebar (opening its section first) and picks `choice`. */
async function pickInSidebar(page: Page, section: string, field: string, choice: string) {
  const toggle = sidebar(page).getByRole('button', { name: new RegExp(`^${section}`, 'i') });
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await sidebar(page)
    .getByRole('button', { name: new RegExp(`^${field}: `) })
    .click();
  await page.getByRole('menu', { name: field }).getByText(choice, { exact: true }).click();
  await page.keyboard.press('Escape');
}

async function expectViewKept(page: Page): Promise<void> {
  const body = page.locator('body');
  await expect(page.getByRole('tab', { name: /^Que criei/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(pickerField(body, 'Situação')).toHaveText('Todas');
  await expect(page.getByRole('textbox', { name: 'Buscar nas suas tarefas' })).toHaveValue(
    'Vista mantida',
  );
  await expect(pickerField(body, 'Ordenar')).toHaveText('Data de entrega');
  await expect(
    page.locator('.eu-filters').getByRole('button', { name: 'Crescente', exact: true }),
  ).toBeVisible();
  await openFilters(page);
  await expect(sidebar(page).getByRole('list', { name: 'Filtros ativos' })).toContainText(
    'Entrega: Atrasada',
  );
}

test('leaving Eu and coming back keeps its sub-tab, filters, search and order', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto('/eu');
  await page.getByRole('tab', { name: /^Que criei/ }).click();
  const body = page.locator('body');
  await pickIn(body, 'Situação', 'Todas');
  const search = page.getByRole('textbox', { name: 'Buscar nas suas tarefas' });
  await search.fill('Vista mantida');
  await search.blur();
  await pickIn(body, 'Ordenar', 'Data de entrega');
  await page
    .locator('.eu-filters')
    .getByRole('button', { name: 'Decrescente', exact: true })
    .click();
  await openFilters(page);
  await pickInSidebar(page, 'Datas', 'Entrega', 'Atrasada');
  await expect(page).toHaveURL(/search=/);

  // Another screen from the top bar, then Eu again from the top bar.
  await topBar(page).getByRole('link', { name: 'Equipes' }).click();
  await expect(page).toHaveURL(/\/equipes/);
  await topBar(page).getByRole('link', { name: 'Eu', exact: true }).click();
  await expectViewKept(page);

  // A board, then Eu again: and a fresh visit to the bare address, as after a new login.
  await page.goto(`/boards/${seed.boardId}`);
  await page.goto('/eu');
  await expectViewKept(page);
});

test('Limpar filtros and the first sub-tab still reach the defaults, and stay there', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto('/eu');
  const body = page.locator('body');
  const mine = page.getByRole('tab', { name: /^Tarefas para mim/ });

  // Limpar filtros drops the order and the search, inside Eu and on the next visit.
  await pickIn(body, 'Ordenar', 'Data de entrega');
  await page.getByRole('textbox', { name: 'Buscar nas suas tarefas' }).fill('Limpa');
  await expect(page).toHaveURL(/search=Limpa/);
  await openFilters(page);
  await sidebar(page)
    .locator('.filters__header')
    .getByRole('button', { name: 'Limpar filtros' })
    .click();
  await expect(pickerField(body, 'Ordenar')).toHaveText('Por prioridade');
  await page.goto(`/boards/${seed.boardId}`);
  await page.goto('/eu');
  await expect(pickerField(body, 'Ordenar')).toHaveText('Por prioridade');
  await expect(page.getByRole('textbox', { name: 'Buscar nas suas tarefas' })).toHaveValue('');

  // Back to the first sub-tab, the bare address: it is not swapped for the one before.
  await page.getByRole('tab', { name: /^Que criei/ }).click();
  await mine.click();
  await expect(mine).toHaveAttribute('aria-selected', 'true');
  await page.goto(`/boards/${seed.boardId}`);
  await page.goto('/eu');
  await expect(mine).toHaveAttribute('aria-selected', 'true');
  await expect(pickerField(body, 'Ordenar')).toHaveText('Por prioridade');
});
