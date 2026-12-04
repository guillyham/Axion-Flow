// All project columns can filter the full dataset, combine, survive reload, and clear together.
import { expect, test, type Page } from '@playwright/test';
import { logIn, postJson, seed } from './support/session.js';
import { openFilters } from './support/filters.js';

const PREFIX = 'Filtros de projeto e2e';
let clientName: string;
let targetName: string;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const first = await postJson<{ id: string }>(page, '/api/v1/clients', { name: `${PREFIX} A` });
  clientName = `${PREFIX} B`;
  const second = await postJson<{ id: string }>(page, '/api/v1/clients', { name: clientName });
  for (let index = 0; index < 25; index++) {
    await postJson(page, '/api/v1/projects', {
      clientId: first.id,
      name: `${PREFIX} ${String(index).padStart(2, '0')}`,
    });
  }
  targetName = `${PREFIX} principal`;
  const target = await postJson<{ id: string }>(page, '/api/v1/projects', {
    clientId: second.id,
    name: targetName,
    startsOn: '2026-01-05',
    desiredDueOn: '2026-12-31',
  });
  const restricted = await postJson<{ id: string }>(page, '/api/v1/projects', {
    clientId: second.id,
    name: `${PREFIX} privado`,
  });
  const patch = await page.request.patch(`/api/v1/projects/${restricted.id}`, {
    data: { isVisibleToEveryone: false },
  });
  expect(patch.ok()).toBe(true);
  for (const title of ['Primeira', 'Segunda']) {
    const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
      boardId: seed.boardId,
      projectId: target.id,
      title: `${PREFIX} ${title}`,
      estimateMinutes: 120,
    });
    if (title === 'Primeira')
      await postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
        workedOn: await page.evaluate(() =>
          new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()),
        ),
        durationSeconds: 3600,
      });
  }
  await page.close();
});

const filters = (page: Page) => page.getByRole('complementary', { name: 'Filtros', exact: true });
const range = (page: Page) => page.getByRole('navigation', { name: 'Páginas' }).getByRole('status');
async function showField(page: Page, label: string) {
  await openFilters(page);
  await filters(page).getByRole('searchbox', { name: 'Buscar um campo para filtrar' }).fill(label);
  const editor = filters(page)
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: label }) });
  if (!(await editor.evaluate((element) => (element as HTMLDetailsElement).open))) {
    await editor.locator('summary').click();
  }
}

test('client, visibility, dates and optional numeric columns combine and survive reload', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await page.goto(`/projetos?search=${encodeURIComponent(PREFIX)}&page=2`);
  await expect(range(page)).toHaveText('25-27 de 27 projetos');
  await expect(page.getByRole('complementary', { name: 'Filtros, recolhidos' })).toBeVisible();
  await openFilters(page);
  await filters(page)
    .getByRole('button', { name: /^Cliente:/ })
    .click();
  await page.getByRole('menuitemcheckbox', { name: clientName, exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(range(page)).toHaveText('1-2 de 2 projetos');
  await filters(page).getByLabel('Visibilidade', { exact: true }).selectOption('everyone');
  await expect(range(page)).toHaveText('1-1 de 1 projetos');
  await showField(page, 'Total');
  await filters(page).getByLabel('Total: de', { exact: true }).fill('2');
  await filters(page).getByLabel('Total: até', { exact: true }).fill('2');
  await showField(page, 'Data de início');
  await filters(page).getByLabel('Data de início: de', { exact: true }).fill('2026-01-05');
  await filters(page).getByLabel('Data de início: até', { exact: true }).fill('2026-01-05');
  await showField(page, 'Horas investidas');
  await filters(page).getByLabel('Horas investidas: de', { exact: true }).fill('1');
  await filters(page).getByLabel('Horas investidas: até', { exact: true }).fill('1');
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr')).toContainText(targetName);
  await page.reload();
  await expect(page.getByRole('complementary', { name: 'Filtros, recolhidos' })).toBeVisible();
  await openFilters(page);
  await expect(filters(page).getByLabel('Horas investidas: até', { exact: true })).toHaveValue('1');
  await expect(page.locator('tbody tr')).toContainText(targetName);
  await expect(filters(page).locator('.filters__count')).toHaveText('6 ativos');
  await filters(page).getByRole('button', { name: 'Limpar filtros' }).click();
  await expect(filters(page).locator('.filters__count')).toHaveText('0 ativos');
  await expect(page).not.toHaveURL(/fields=/);
  await page.screenshot({ path: 'e2e/screenshots/project-field-filters.png' });
});

test('missing dates and missing progress filter across pages', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto(`/projetos?search=${encodeURIComponent(PREFIX)}`);
  await showField(page, 'Data de início');
  await filters(page)
    .getByLabel('Data de início: preenchimento', { exact: true })
    .selectOption('empty');
  await expect(range(page)).toHaveText('1-24 de 26 projetos');
  await showField(page, 'Tarefas e subtarefas %');
  await filters(page)
    .getByLabel('Tarefas e subtarefas %: preenchimento', { exact: true })
    .selectOption('empty');
  await expect(range(page)).toHaveText('1-24 de 26 projetos');
  await expect(page.getByRole('link', { name: targetName, exact: true })).toHaveCount(0);
});
