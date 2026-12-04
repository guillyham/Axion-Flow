// Screen-local filters share the Filtros sidebar; only the current screen's controls appear.
import { expect, test, type Page } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';
import { openFilters } from './support/filters.js';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Filtros', exact: true });

test('Eu search and ordering are immediately accessible with advanced filters collapsed', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto('/eu');
  const collapsed = page.getByRole('complementary', { name: 'Filtros, recolhidos' });
  await expect(collapsed).toBeVisible();
  const search = page.getByRole('textbox', { name: 'Buscar nas suas tarefas' });
  await expect(search).toBeVisible();
  await search.fill('Busca rápida de tarefas');
  const order = page.getByRole('button', { name: 'Ordenar', exact: true });
  await order.click();
  await page
    .getByRole('listbox', { name: 'Ordenar', exact: true })
    .getByRole('option', { name: 'Data de entrega', exact: true })
    .click();
  await expect(order).toHaveText('Data de entrega');
  await expect(search).toHaveValue('Busca rápida de tarefas');
  await expect(collapsed).toBeVisible();
  await page.screenshot({ path: 'e2e/screenshots/quick-filters-eu.png' });
});

test('quick controls stay visible while advanced filters start collapsed and clear from the header', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
    name: 'Filtros contextuais',
  });
  const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
    clientId: client.id,
    name: 'Projeto contextual',
  });
  for (const title of ['Contextual Alpha', 'Contextual Bravo']) {
    await postJson(page, '/api/v1/tasks', { boardId: seed.boardId, projectId: project.id, title });
  }
  await page.goto(`/projetos/${project.id}?tab=tasks`);
  await expect(page.getByRole('complementary', { name: 'Filtros, recolhidos' })).toBeVisible();
  await expect(page.getByLabel('Filtro', { exact: true })).toHaveValue('open');
  const search = page.getByRole('searchbox', { name: 'Buscar tarefas do projeto' });
  await search.fill('Alpha');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await openFilters(page);
  await expect(panel(page).locator('.filters__count')).toHaveText('2 ativos');
  await expect(page.locator('.list-toolbar input, .list-toolbar select')).toHaveCount(2);
  await panel(page).getByRole('button', { name: 'Recolher filtros' }).click();
  await page.getByRole('button', { name: /^Expandir filtros/ }).click();
  await expect(search).toHaveValue('Alpha');
  await panel(page)
    .locator('.filters__header')
    .getByRole('button', { name: 'Limpar filtros' })
    .click();
  await expect(search).toHaveValue('');
  await expect(page.getByLabel('Filtro', { exact: true })).toHaveValue('all');
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.screenshot({ path: 'e2e/screenshots/contextual-filters-project.png' });

  await page.getByRole('tab', { name: /^Anexos/ }).click();
  await expect(page.getByRole('searchbox', { name: 'Buscar anexos do projeto' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Filtros, recolhidos' })).toBeVisible();
});

test('company lists use their own filters and keep search in the URL', async ({ page }) => {
  await logIn(page, seed.userA);
  for (const [path, label] of [
    ['/projetos', 'Buscar projetos'],
    ['/clientes', 'Buscar clientes'],
    ['/tarefas', 'Buscar tarefas'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole('complementary', { name: 'Filtros, recolhidos' })).toBeVisible();
    await expect(page.getByLabel('Filtro', { exact: true })).toBeVisible();
    await page.getByRole('searchbox', { name: label, exact: true }).fill('Contextual');
    await expect(page).toHaveURL(/search=Contextual/);
    await openFilters(page);
    await panel(page).getByRole('button', { name: 'Limpar filtros' }).click();
    await expect(page.getByRole('searchbox', { name: label, exact: true })).toHaveValue('');
    await expect(page).not.toHaveURL(/search=/);
  }
});

test('the board keeps its open sidebar while Registro and settings start collapsed with quick controls visible', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Quadro contextual',
  });
  const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
    boardId: board.id,
    title: 'Achar contextual',
  });
  await postJson(page, '/api/v1/tasks', { boardId: board.id, title: 'Outra tarefa' });
  await page.goto(`/boards/${board.id}`);
  await expect(panel(page).getByRole('group', { name: 'Quais tarefas mostrar' })).toBeVisible();
  const search = panel(page).getByRole('searchbox', { name: 'Buscar na board' });
  await search.fill('Achar contextual');
  await expect(page.getByRole('article', { name: /Outra tarefa/ })).toHaveCount(0);
  await panel(page).getByRole('button', { name: 'Limpar filtros' }).click();
  await expect(search).toHaveValue('');
  await expect(page.getByRole('article', { name: /Outra tarefa/ })).toBeVisible();
  await expect(page.locator('.column input[type=search]')).toHaveCount(0);

  await page.goto(`/tasks/${task.number}`);
  await page.getByRole('tab', { name: /^Registro/ }).click();
  await expect(page.getByRole('complementary', { name: 'Filtros, recolhidos' })).toBeVisible();
  const kinds = page.getByRole('group', { name: 'Mostrar no registro' });
  await kinds.getByRole('button', { name: 'Comentários', exact: true }).click();
  await expect(kinds.getByRole('button', { name: 'Comentários', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await openFilters(page);
  await panel(page).getByRole('button', { name: 'Limpar filtros' }).click();
  await expect(kinds.getByRole('button', { name: 'Tudo', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  const settings = await openCompanySettings(page);
  await settings.getByRole('tab', { name: 'Tipos', exact: true }).click();
  await expect(settings.getByRole('complementary')).toHaveCount(0);
  await expect(settings.getByRole('searchbox', { name: 'Buscar em tipos' })).toBeVisible();
  await expect(settings.getByRole('searchbox', { name: 'Buscar campo' })).toHaveCount(0);
});
