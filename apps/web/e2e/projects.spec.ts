// Empresa › Projetos: Todos os projetos (filter, Buscar, sort by any column, pages of 24) and a
// project's page with its four tabs (Descrição, Estatísticas, Tarefas, Anexos), plus Novo
// projeto. The projects are made once, through the API, with a word ("Portfólio") no other spec
// uses, so a search for it shows only these.
import { expect, test, type Page } from '@playwright/test';
import { pickIn } from './support/pickers.js';
import { getJson, logIn, people, postJson, postTask, seed } from './support/session.js';

const CLIENT = 'Cliente Portfólio e2e';
const SEARCH = 'Portfólio e2e';
/** The project with tasks, time and a file; the other 28 are empty, one of them closed. */
const MAIN_PROJECT = 'Portfólio e2e Aplicativo';
const CLOSED_PROJECT = 'Portfólio e2e 07';
const EMPTY_PROJECTS = Array.from(
  { length: 28 },
  (_, index) => `Portfólio e2e ${String(index + 1).padStart(2, '0')}`,
);
const TAG = 'portfolio-e2e';

type Project = { id: string; name: string };

/** Today as the browser counts it, the day a manual time entry lands on. */
async function today(page: Page): Promise<string> {
  return page.evaluate(() => {
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${now.getFullYear()}-${month}-${day}`;
  });
}

async function addTime(page: Page, number: number, minutes: number): Promise<void> {
  await postJson(page, `/api/v1/tasks/${number}/time-entries`, {
    workedOn: await today(page),
    durationSeconds: minutes * 60,
    note: null,
  });
}

/**
 * The main project has three tasks on its own board: "Tela de login" (1h estimate, 1h30
 * worked: 150%, tagged), "Relatório mensal" (2h estimate, 30min worked, delivered) and "Ajustes
 * finos" (no estimate). So Estatísticas reads 1/3 tasks and 2/3h. A file hangs on Tela de login.
 */
async function seedProjects(page: Page): Promise<void> {
  const { ana } = await people(page);
  const client = await postJson<{ id: string }>(page, '/api/v1/clients', { name: CLIENT });
  const main = await postJson<Project>(page, '/api/v1/projects', {
    clientId: client.id,
    name: MAIN_PROJECT,
    startsOn: '2026-10-19',
    desiredDueOn: '2026-12-18',
  });
  for (const name of EMPTY_PROJECTS) {
    const project = await postJson<Project>(page, '/api/v1/projects', {
      clientId: client.id,
      name,
    });
    if (name === CLOSED_PROJECT) {
      const closed = await page.request.patch(`/api/v1/projects/${project.id}`, {
        data: { isClosed: true },
      });
      expect(closed.ok()).toBe(true);
    }
  }

  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Portfólio e2e',
    memberIds: [ana.id],
  });
  const working = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  const done = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const task = (title: string, extra: Record<string, unknown> = {}) =>
    postTask<{ number: number }>(page, {
      boardId: board.id,
      projectId: main.id,
      title,
      assigneeIds: [ana.id],
      ...extra,
    });

  const login = await task('Tela de login', { estimateMinutes: 60 });
  await postJson(page, `/api/v1/tasks/${login.number}/move`, { stageId: working.id });
  await addTime(page, login.number, 90);
  const tag = await postJson<{ id: string }>(page, '/api/v1/tags', { name: TAG });
  const tagged = await page.request.put(`/api/v1/tasks/${login.number}/tags`, {
    data: { tagIds: [tag.id] },
  });
  expect(tagged.ok()).toBe(true);
  const upload = await page.request.post(`/api/v1/tasks/${login.number}/attachments`, {
    multipart: {
      file: { name: 'wireframe.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') },
    },
  });
  expect(upload.ok()).toBe(true);

  const report = await task('Relatório mensal', { estimateMinutes: 120 });
  await addTime(page, report.number, 30);
  await postJson(page, `/api/v1/tasks/${report.number}/move`, { stageId: done.id });
  await task('Ajustes finos');
}

async function findProject(page: Page, name: string): Promise<Project | undefined> {
  const { items } = await getJson<{ items: Project[] }>(
    page,
    `/api/v1/projects/summaries?filter=all&search=${encodeURIComponent(name)}`,
  );
  return items.find((project) => project.name === name);
}

/** "1-24 de 29 projetos": the count beside the page arrows (the toasts are a status too). */
function rangeOf(page: Page) {
  return page.getByRole('navigation', { name: 'Páginas' }).getByRole('status');
}

async function openProject(page: Page, tab?: string): Promise<void> {
  const project = await findProject(page, MAIN_PROJECT);
  await page.goto(`/projetos/${project!.id}${tab ? `?tab=${tab}` : ''}`);
  await expect(page.getByRole('heading', { name: MAIN_PROJECT })).toBeVisible();
}

// Playwright runs beforeAll again in a new worker after a failed test; seeding a second time
// would list every project twice.
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  if (!(await findProject(page, MAIN_PROJECT))) await seedProjects(page);
  await page.close();
});

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
});

test('Empresa › Projetos opens Todos os projetos, the most active first', async ({ page }) => {
  await page
    .getByRole('navigation', { name: 'Principal' })
    .getByRole('button', { name: 'Empresa' })
    .click();
  await page
    .getByRole('menu', { name: 'Empresa' })
    .getByRole('menuitem', { name: 'Projetos' })
    .click();

  await expect(page).toHaveURL(/\/projetos$/);
  await expect(page.getByRole('heading', { name: 'Todos os projetos' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Atividade' })).toHaveAttribute(
    'aria-sort',
    'descending',
  );

  await page.getByRole('searchbox', { name: 'Buscar projetos' }).fill(SEARCH);
  await expect(rangeOf(page)).toHaveText('1-24 de 29 projetos');
  // The only one with time this week comes first.
  const firstRow = page.locator('tbody tr').first();
  // The project's name is the row's first link; its client is a link too.
  await expect(firstRow.getByRole('link').first()).toHaveText(MAIN_PROJECT);
  await expect(firstRow).toContainText(CLIENT);
  await expect(
    firstRow.getByRole('switch', { name: `Projeto ${MAIN_PROJECT} aberto` }),
  ).toBeChecked();
  await expect(firstRow).toContainText('19/10/2026');
});

test('the filter shows the open or the closed projects, and a closed row is dimmed', async ({
  page,
}) => {
  await page.goto(`/projetos?search=${encodeURIComponent(SEARCH)}`);
  await expect(rangeOf(page)).toHaveText('1-24 de 29 projetos');

  await pickIn(page.locator('body'), 'Filtro', 'Fechados');
  await expect(rangeOf(page)).toHaveText('1-1 de 1 projetos');
  const closedRow = page.locator('tbody tr');
  await expect(closedRow.getByRole('link').first()).toHaveText(CLOSED_PROJECT);
  await expect(closedRow).toHaveAttribute('data-closed', 'true');
  await expect(
    closedRow.getByRole('switch', { name: `Projeto ${CLOSED_PROJECT} aberto` }),
  ).not.toBeChecked();
  await expect(page).toHaveURL(/filter=closed/);

  await pickIn(page.locator('body'), 'Filtro', 'Abertos');
  await expect(rangeOf(page)).toHaveText('1-24 de 28 projetos');
  await expect(page.getByRole('link', { name: CLOSED_PROJECT })).toHaveCount(0);
});

test('a heading sorts by its column, a second click turns the order around', async ({ page }) => {
  await page.goto(`/projetos?search=${encodeURIComponent(SEARCH)}`);
  const names = page.locator('tbody tr td:first-child');
  const nameHeader = page.getByRole('columnheader', { name: 'Nome' });

  await nameHeader.getByRole('button').click();
  await expect(nameHeader).toHaveAttribute('aria-sort', 'descending');
  await expect(names.first()).toHaveText(MAIN_PROJECT);

  await nameHeader.getByRole('button').click();
  await expect(nameHeader).toHaveAttribute('aria-sort', 'ascending');
  await expect(names.first()).toHaveText('Portfólio e2e 01');
  await expect(page).toHaveURL(/sort=name/);
});

test('the arrows go through the pages of 24', async ({ page }) => {
  await page.goto(`/projetos?search=${encodeURIComponent(SEARCH)}&sort=name&direction=asc`);
  await expect(rangeOf(page)).toHaveText('1-24 de 29 projetos');
  await expect(page.getByRole('button', { name: 'Página anterior' })).toBeDisabled();
  await expect(page.locator('tbody tr')).toHaveCount(24);

  await page.getByRole('button', { name: 'Próxima página' }).click();
  await expect(rangeOf(page)).toHaveText('25-29 de 29 projetos');
  await expect(page.locator('tbody tr')).toHaveCount(5);
  await expect(page.getByRole('button', { name: 'Próxima página' })).toBeDisabled();
  await expect(page.locator('tbody tr td:first-child').last()).toHaveText(MAIN_PROJECT);

  await page.getByRole('button', { name: 'Página anterior' }).click();
  await expect(rangeOf(page)).toHaveText('1-24 de 29 projetos');
});

test('a project name opens its page, on Estatísticas: dates, tasks, hours, people, Burnup', async ({
  page,
}) => {
  await page.goto(`/projetos?search=${encodeURIComponent(MAIN_PROJECT)}`);
  await page.getByRole('link', { name: MAIN_PROJECT }).click();

  await expect(page.getByRole('heading', { name: MAIN_PROJECT })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Caminho' })).toHaveText(
    new RegExp(`Todos os clientes.*${CLIENT}.*${MAIN_PROJECT}`),
  );
  await expect(page.getByRole('tab', { name: 'Estatísticas' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const panel = page.getByRole('tabpanel');
  await expect(panel).toContainText('19/10/2026');
  await expect(panel).toContainText('18/12/2026');
  await expect(panel.getByRole('progressbar', { name: 'Tarefas' })).toHaveAttribute(
    'aria-valuetext',
    '1/3 (33%)',
  );
  await expect(panel.getByRole('progressbar', { name: 'Horas' })).toHaveAttribute(
    'aria-valuetext',
    '2/3h (67%)',
  );
  await expect(panel.getByRole('listitem').filter({ hasText: seed.userA.name })).toHaveCount(1);
  await expect(
    panel.getByRole('img', { name: /^Burnup: 3 tarefas no projeto, 1 entregues/ }),
  ).toBeVisible();
});

test('Tarefas lists the open tasks, then the delivered or all; ID opens the task', async ({
  page,
}) => {
  await openProject(page);
  await page.getByRole('tab', { name: 'Tarefas' }).click();
  const panel = page.getByRole('tabpanel');

  await expect(panel.getByRole('status')).toHaveText('1-2 de 2 tarefas');
  const login = panel.locator('tbody tr').filter({ hasText: 'Tela de login' });
  await expect(login).toContainText('Trabalhando');
  await expect(login).toContainText('150%');
  await expect(login.locator('.progress__percent')).toHaveAttribute('data-level', 'over');
  await expect(login).toContainText(TAG);
  await expect(panel.locator('tbody tr').filter({ hasText: 'Ajustes finos' })).toContainText(
    'Sem estimativa',
  );

  await pickIn(panel, 'Filtro', 'Entregues');
  await expect(panel.getByRole('status')).toHaveText('1-1 de 1 tarefas');
  const report = panel.locator('tbody tr');
  await expect(report).toContainText('Relatório mensal');
  await expect(report).toContainText('Entregue');
  await expect(report).toContainText('25%');

  await pickIn(panel, 'Filtro', 'Todas');
  await expect(panel.getByRole('status')).toHaveText('1-3 de 3 tarefas');
  await panel.getByRole('searchbox', { name: 'Buscar tarefas do projeto' }).fill('login');
  await expect(panel.getByRole('status')).toHaveText('1-1 de 1 tarefas');

  await panel.locator('tbody tr').first().getByRole('link').first().click();
  await expect(page).toHaveURL(/\/tasks\/\d+$/);
});

test('Anexos lists the files of the tasks, each downloading, with its task linked', async ({
  page,
}) => {
  await openProject(page, 'files');
  const panel = page.getByRole('tabpanel');
  const row = panel.locator('tbody tr').filter({ hasText: 'wireframe.pdf' });
  await expect(row).toContainText('PDF');
  await expect(row).toContainText(seed.userA.name);
  await expect(row.getByRole('link', { name: /wireframe\.pdf/ })).toHaveAttribute(
    'href',
    /\/attachments\/[^/]+\/download$/,
  );
  await expect(row.getByRole('link', { name: /Tela de login/ })).toHaveAttribute(
    'href',
    /\/tasks\/\d+$/,
  );

  await panel.getByRole('searchbox', { name: 'Buscar anexos do projeto' }).fill('nada-assim');
  await expect(panel).toContainText('Nenhum anexo encontrado.');
});

test('Descrição: Editar, write, Concluir, and it is still there after a reload', async ({
  page,
}) => {
  await openProject(page, 'description');
  const panel = page.getByRole('tabpanel');
  const words = `Aplicativo de campo, revisão ${Date.now()}`;

  await panel.getByRole('button', { name: 'Editar', exact: true }).click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type(words);
  await panel.getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect(panel).toContainText(words);

  await page.reload();
  await expect(page.getByRole('tabpanel')).toContainText(words);
});

test('Novo projeto creates a project and opens its page', async ({ page }) => {
  await page.goto('/projetos');
  const name = `Portfólio novo ${Date.now()}`;
  await page.getByRole('button', { name: 'Novo projeto' }).click();
  const dialog = page.getByRole('dialog', { name: 'Novo projeto' });
  await dialog.getByLabel('Nome').fill(name);
  await pickIn(dialog, 'Cliente', CLIENT);
  await dialog.getByLabel('Data de início').fill('2026-12-01');
  await dialog.getByRole('button', { name: 'Criar projeto' }).click();

  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page).toHaveURL(/\/projetos\/[^/?]+/);
  await expect(page.getByRole('tabpanel')).toContainText('01/12/2026');
});

// The not-found panel of 0833449c ("Not-found screens name what is missing"); Ana is an
// administrator, so it tells her the address is wrong rather than that she lacks access.
test('a project that does not exist reads as not found', async ({ page }) => {
  await page.goto('/projetos/01NOTAPROJECT0000000000000');
  await expect(page.getByRole('heading', { name: 'Projeto não encontrado' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText(
    'Você é administrador e vê todos os projetos da empresa: então o endereço está errado.',
  );
});
