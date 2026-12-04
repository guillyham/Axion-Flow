// Empresa › Tarefas: every task the person can see, 30 per page, filtered (Todas / Abertas /
// Entregues, Subtarefas), searched, sorted by a column and paged on the server. The tasks are made
// once through the API with a word ("Listagem") no other spec uses, so a search for it shows only
// these: 32 tasks, two delivered, one with time today and in a project of a client.
import { expect, test, type Page } from '@playwright/test';
import { getJson, logIn, people, postJson, seed } from './support/session.js';

const SEARCH = 'Listagem e2e';
const TITLES = Array.from(
  { length: 32 },
  (_, index) => `Listagem e2e ${String(index + 1).padStart(2, '0')}`,
);
const ACTIVE_TITLE = 'Listagem e2e 05';
const DELIVERED_TITLES = ['Listagem e2e 11', 'Listagem e2e 12'];
const CLIENT = 'Cliente Listagem e2e';
const PROJECT = 'Projeto Listagem e2e';

async function today(page: Page): Promise<string> {
  return page.evaluate(() => {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  });
}

async function seedTasks(page: Page): Promise<void> {
  const { ana } = await people(page);
  const client = await postJson<{ id: string }>(page, '/api/v1/clients', { name: CLIENT });
  const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
    clientId: client.id,
    name: PROJECT,
  });
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Listagem e2e',
    memberIds: [ana.id],
  });
  const done = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  for (const title of TITLES) {
    const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
      boardId: board.id,
      title,
      assigneeIds: [ana.id],
      ...(title === ACTIVE_TITLE ? { projectId: project.id, estimateMinutes: 60 } : {}),
    });
    if (title === ACTIVE_TITLE) {
      await postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
        workedOn: await today(page),
        durationSeconds: 30 * 60,
        note: null,
      });
    }
    if (DELIVERED_TITLES.includes(title)) {
      await postJson(page, `/api/v1/tasks/${task.number}/move`, { stageId: done.id });
    }
  }
}

async function isSeeded(page: Page): Promise<boolean> {
  const { total } = await getJson<{ total: number }>(
    page,
    `/api/v1/tasks/table?search=${encodeURIComponent(SEARCH)}`,
  );
  return total > 0;
}

/** "1-30 de 32 tarefas": the count beside the page arrows (the toasts are a status too). */
function rangeOf(page: Page) {
  return page.getByRole('navigation', { name: 'Páginas' }).getByRole('status');
}

function titles(page: Page) {
  return page.locator('tbody tr').getByRole('link', { name: /^Listagem e2e/ });
}

// Playwright runs beforeAll again in a new worker after a failed test; seeding twice would list
// every task twice.
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  if (!(await isSeeded(page))) await seedTasks(page);
  await page.close();
});

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
});

test('Empresa › Tarefas opens every task, the most active first', async ({ page }) => {
  await page
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('button', { name: 'Empresa' })
    .click();
  await page
    .getByRole('menu', { name: 'Empresa' })
    .getByRole('menuitem', { name: 'Tarefas' })
    .click();

  await expect(page).toHaveURL(/\/tarefas$/);
  await expect(page.getByRole('heading', { name: 'Tarefas' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Atividade' })).toHaveAttribute(
    'aria-sort',
    'descending',
  );

  await page.getByRole('searchbox', { name: 'Buscar tarefas' }).fill(SEARCH);
  await expect(rangeOf(page)).toHaveText('1-30 de 32 tarefas');
  const first = page.locator('tbody tr').first();
  await expect(first).toContainText(ACTIVE_TITLE);
  await expect(first).toContainText(PROJECT);
  await expect(first).toContainText(CLIENT);
  await expect(first).toContainText('50%');
});

test('the filter shows the open or the delivered tasks, a delivered row dimmed', async ({
  page,
}) => {
  await page.goto(`/tarefas?search=${encodeURIComponent(SEARCH)}`);
  await expect(rangeOf(page)).toHaveText('1-30 de 32 tarefas');

  await page.getByLabel('Filtro', { exact: true }).selectOption({ label: 'Entregues' });
  await expect(rangeOf(page)).toHaveText('1-2 de 2 tarefas');
  const rows = page.locator('tbody tr');
  await expect(rows.first()).toHaveAttribute('data-delivered', 'true');
  await expect(rows.first()).toContainText('Entregue');
  await expect(page).toHaveURL(/filter=delivered/);

  await page.getByLabel('Filtro', { exact: true }).selectOption({ label: 'Abertas' });
  await expect(rangeOf(page)).toHaveText('1-30 de 30 tarefas');
  await expect(page.locator('tbody tr[data-delivered="true"]')).toHaveCount(0);
});

test('Subtarefas keeps only the main tasks or only the subtasks', async ({ page }) => {
  await page.goto(`/tarefas?search=${encodeURIComponent(SEARCH)}`);

  // None of these tasks is a chain's follow-up.
  await page.getByLabel('Subtarefas').selectOption({ label: 'Só subtarefas' });
  await expect(rangeOf(page)).toHaveText('0 de 0 tarefas');
  await expect(page.getByText('Nenhuma tarefa encontrada.')).toBeVisible();

  await page.getByLabel('Subtarefas').selectOption({ label: 'Só tarefas principais' });
  await expect(rangeOf(page)).toHaveText('1-30 de 32 tarefas');
  await expect(page).toHaveURL(/subtasks=main/);
});

test('a heading sorts by its column, a second click turns the order around', async ({ page }) => {
  await page.goto(`/tarefas?search=${encodeURIComponent(SEARCH)}`);
  const titleHeader = page.getByRole('columnheader', { name: 'Título' });

  await titleHeader.getByRole('button').click();
  await expect(titleHeader).toHaveAttribute('aria-sort', 'descending');
  await expect(titles(page).first()).toHaveText('Listagem e2e 32');

  await titleHeader.getByRole('button').click();
  await expect(titleHeader).toHaveAttribute('aria-sort', 'ascending');
  await expect(titles(page).first()).toHaveText('Listagem e2e 01');
  await expect(page).toHaveURL(/sort=title/);
});

test('the arrows go through the pages of 30, and an ID opens its task', async ({ page }) => {
  await page.goto(`/tarefas?search=${encodeURIComponent(SEARCH)}&sort=title&direction=asc`);
  await expect(rangeOf(page)).toHaveText('1-30 de 32 tarefas');
  await expect(page.locator('tbody tr')).toHaveCount(30);
  await expect(page.getByRole('button', { name: 'Página anterior' })).toBeDisabled();

  await page.getByRole('button', { name: 'Próxima página' }).click();
  await expect(rangeOf(page)).toHaveText('31-32 de 32 tarefas');
  await expect(titles(page)).toHaveText(['Listagem e2e 31', 'Listagem e2e 32']);
  await expect(page.getByRole('button', { name: 'Próxima página' })).toBeDisabled();

  await page.locator('tbody tr').first().getByRole('link').first().click();
  await expect(page).toHaveURL(/\/tasks\/\d+$/);
});
