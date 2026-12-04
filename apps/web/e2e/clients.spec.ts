// Empresa › Clientes: Todos os clientes (filter, Buscar, sort, pages of 25, the eye that chooses
// columns) and a client's page, its projects, down to a project and back through the breadcrumb.
// The clients are made once through the API with a word ("Pasta") no other spec uses: 27 clients,
// one inactive, one with a project whose task has an estimate and time.
import { expect, test, type Page } from '@playwright/test';
import { getJson, logIn, people, postJson, seed } from './support/session.js';

const SEARCH = 'Pasta e2e';
const NAMES = Array.from(
  { length: 27 },
  (_, index) => `Pasta e2e ${String(index + 1).padStart(2, '0')}`,
);
const MAIN_CLIENT = 'Pasta e2e 03';
const INACTIVE_CLIENT = 'Pasta e2e 09';
const PROJECT = 'Pasta e2e Projeto';

type Client = { id: string; name: string };

async function today(page: Page): Promise<string> {
  return page.evaluate(() => {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  });
}

/** The main client's task: 2h estimate, 1h worked today, so 1h left and 50% of the hours. */
async function seedClients(page: Page): Promise<void> {
  const { ana } = await people(page);
  for (const name of NAMES) {
    const client = await postJson<Client>(page, '/api/v1/clients', { name });
    if (name === INACTIVE_CLIENT) {
      const patched = await page.request.patch(`/api/v1/clients/${client.id}`, {
        data: { isActive: false },
      });
      expect(patched.ok()).toBe(true);
    }
    if (name !== MAIN_CLIENT) continue;
    const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
      clientId: client.id,
      name: PROJECT,
    });
    const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
      name: 'Pasta e2e',
      memberIds: [ana.id],
    });
    const task = await postJson<{ number: number }>(page, '/api/v1/tasks', {
      boardId: board.id,
      projectId: project.id,
      title: 'Pasta e2e tarefa',
      assigneeIds: [ana.id],
      estimateMinutes: 120,
    });
    await postJson(page, `/api/v1/tasks/${task.number}/time-entries`, {
      workedOn: await today(page),
      durationSeconds: 60 * 60,
      note: null,
    });
  }
}

async function isSeeded(page: Page): Promise<boolean> {
  const { total } = await getJson<{ total: number }>(
    page,
    `/api/v1/clients/summaries?search=${encodeURIComponent(SEARCH)}`,
  );
  return total > 0;
}

/** "1-25 de 27 clientes": the count beside the page arrows (the toasts are a status too). */
function rangeOf(page: Page) {
  return page.getByRole('navigation', { name: 'Páginas' }).getByRole('status');
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  if (!(await isSeeded(page))) await seedClients(page);
  await page.close();
});

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
});

test('Empresa › Clientes opens Todos os clientes, the most active first', async ({ page }) => {
  await page
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('button', { name: 'Empresa' })
    .click();
  await page
    .getByRole('menu', { name: 'Empresa' })
    .getByRole('menuitem', { name: 'Clientes' })
    .click();

  await expect(page).toHaveURL(/\/clientes$/);
  await expect(page.getByRole('heading', { name: 'Todos os clientes' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Atividade' })).toHaveAttribute(
    'aria-sort',
    'descending',
  );

  await page.getByRole('searchbox', { name: 'Buscar clientes' }).fill(SEARCH);
  await expect(rangeOf(page)).toHaveText('1-25 de 27 clientes');
  const first = page.locator('tbody tr').first();
  await expect(first.getByRole('link', { name: MAIN_CLIENT })).toBeVisible();
  await expect(first).toContainText('Sem código');
  await expect(first).toContainText('Sim');
  await expect(first).toContainText('50%');
});

test('the filter shows the active or the inactive clients, an inactive row dimmed', async ({
  page,
}) => {
  await page.goto(`/clientes?search=${encodeURIComponent(SEARCH)}`);
  await page.getByLabel('Filtro', { exact: true }).selectOption({ label: 'Inativos' });
  await expect(rangeOf(page)).toHaveText('1-1 de 1 clientes');
  const row = page.locator('tbody tr');
  await expect(row.getByRole('link')).toHaveText(INACTIVE_CLIENT);
  await expect(row).toHaveAttribute('data-closed', 'true');
  await expect(row).toContainText('Não');
  await expect(page).toHaveURL(/filter=inactive/);

  await page.getByLabel('Filtro', { exact: true }).selectOption({ label: 'Ativos' });
  await expect(rangeOf(page)).toHaveText('1-25 de 26 clientes');
});

test('a heading sorts, and the arrows go through the pages of 25', async ({ page }) => {
  await page.goto(`/clientes?search=${encodeURIComponent(SEARCH)}`);
  const nameHeader = page.getByRole('columnheader', { name: 'Nome do cliente' });
  const names = page.locator('tbody tr').getByRole('link', { name: /^Pasta e2e/ });

  await nameHeader.getByRole('button').click();
  await expect(nameHeader).toHaveAttribute('aria-sort', 'descending');
  await expect(names.first()).toHaveText('Pasta e2e 27');
  await nameHeader.getByRole('button').click();
  await expect(nameHeader).toHaveAttribute('aria-sort', 'ascending');
  await expect(names.first()).toHaveText('Pasta e2e 01');

  await page.getByRole('button', { name: 'Próxima página' }).click();
  await expect(rangeOf(page)).toHaveText('26-27 de 27 clientes');
  await expect(names).toHaveText(['Pasta e2e 26', 'Pasta e2e 27']);
});

test('the eye hides and shows a column, and the choice stays after a reload', async ({ page }) => {
  await page.goto(`/clientes?search=${encodeURIComponent(SEARCH)}`);
  const codeHeader = page.getByRole('columnheader', { name: 'Código' });
  await expect(codeHeader).toBeVisible();

  await page.getByRole('button', { name: 'Escolher colunas' }).click();
  await page.getByRole('checkbox', { name: 'Código' }).uncheck();
  await page.getByRole('checkbox', { name: 'Total de tarefas' }).check();
  await expect(codeHeader).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Total de tarefas' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('columnheader', { name: 'Nome do cliente' })).toBeVisible();
  await expect(codeHeader).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Total de tarefas' })).toBeVisible();

  // Back to the defaults, so the other tests see the default columns.
  const reset = await page.request.patch('/api/v1/me/preferences', {
    data: { clientListColumns: null },
  });
  expect(reset.ok()).toBe(true);
});

test("a client's page lists its projects, down to a project and back", async ({ page }) => {
  await page.goto(`/clientes?search=${encodeURIComponent(MAIN_CLIENT)}`);
  await page.getByRole('link', { name: MAIN_CLIENT }).click();

  await expect(page).toHaveURL(/\/clientes\/[^/?]+/);
  await expect(page.getByRole('heading', { name: MAIN_CLIENT })).toBeVisible();
  const breadcrumb = page.getByRole('navigation', { name: 'Caminho' });
  await expect(breadcrumb).toHaveText(new RegExp(`Todos os clientes.*${MAIN_CLIENT}`));
  await page.getByRole('link', { name: PROJECT }).click();

  await expect(page.getByRole('heading', { name: PROJECT })).toBeVisible();
  await expect(breadcrumb).toHaveText(new RegExp(`Todos os clientes.*${MAIN_CLIENT}.*${PROJECT}`));
  await breadcrumb.getByRole('link', { name: MAIN_CLIENT }).click();
  await expect(page.getByRole('heading', { name: MAIN_CLIENT })).toBeVisible();
  await breadcrumb.getByRole('link', { name: 'Todos os clientes' }).click();
  await expect(page.getByRole('heading', { name: 'Todos os clientes' })).toBeVisible();
});

// The not-found panel of 0833449c ("Not-found screens name what is missing"); Ana is an
// administrator, so it tells her the address is wrong rather than that she lacks access.
test('a client that does not exist reads as not found', async ({ page }) => {
  await page.goto('/clientes/01NOTACLIENT00000000000000');
  await expect(page.getByRole('heading', { name: 'Cliente não encontrado' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText(
    'Você é administrador e vê todos os clientes da empresa: então o endereço está errado.',
  );
});
