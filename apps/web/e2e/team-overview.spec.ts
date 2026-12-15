// The top bar's Equipes: one list per team (owner's direction B, docs/design/2026-12-04-equipes),
// with what each person is working on, their Capacidade, their open tasks with the late and urgent
// ones, and what they delivered in 7 days, each count opening its tasks; "+ Tarefa" creates a task
// for the person, and a summary sits beside the team's name. "Gerenciar equipes" opens
// Configurações › Equipes for company admins. Screenshots, dark and light at 1440×900, in
// e2e/screenshots/team-overview/, to compare with docs/design/2026-12-04-equipes/renders/.
import { expect, test, type Browser, type Locator, type Page, type Route } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { pickIn } from './support/pickers.js';
import {
  createPerson,
  getJson,
  logIn,
  people,
  postJson,
  postTask,
  seed,
} from './support/session.js';
import { openTeam } from './support/teams.js';

const TEAM = 'Desenvolvimento Mobile e2e';
/** In the team with nothing in progress anywhere: Ana works on other specs' tasks too. */
const NEWCOMER = { username: 'carla.e2e', name: 'Carla Recém-chegada e2e' };
/**
 * Who opens this spec's tasks, and who gets them. Not Ana and Márcio: other specs give them tasks
 * too, and each count's list holds only its first 50 tasks by number (52596507), so in the full
 * suite this spec's tasks fell past them. Renata opens them as another member would.
 */
const REQUESTER = {
  username: 'renata.e2e',
  name: 'Renata Pedidos e2e',
  password: 'uma-senha-longa-e2e',
};
const WORKER = { username: 'bruno.e2e', name: 'Bruno Executor e2e' };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/team-overview/${name}.png`, import.meta.url));

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(res.ok()).toBe(true);
}

/**
 * Ana leads the team, with Márcio, Carla, who is new, Renata and Bruno in it. On the team's board
 * Renata asked Bruno for two tasks: he is working on one ("Operação e2e", for a client's project);
 * the other is urgent and late. He delivered a third. Made once, through the API.
 */
async function seedTeam(page: Page, browser: Browser): Promise<void> {
  const { ana, marcio } = await people(page);
  const newMember = (person: { username: string; name: string; password?: string }) =>
    createPerson<{ id: string }>(page, { ...person, role: 'member' });
  const carla = await newMember(NEWCOMER);
  const renata = await newMember(REQUESTER);
  const bruno = await newMember(WORKER);
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', { name: TEAM });
  await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: ana.id, isManager: true });
  for (const member of [marcio, carla, renata, bruno])
    await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: member.id });
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: 'Mobile e2e',
    teamIds: [team.id],
    memberIds: [marcio.id, renata.id, bruno.id],
  });
  const working = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  const done = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  const client = await postJson<{ id: string }>(page, '/api/v1/clients', {
    name: 'Cliente Beta e2e',
  });
  const project = await postJson<{ id: string }>(page, '/api/v1/projects', {
    clientId: client.id,
    name: 'Operação Exemplo e2e',
  });

  // Renata opens the tasks herself, as someone other than the team's leader would.
  const renataContext = await browser.newContext();
  const asRenata = await renataContext.newPage();
  await logIn(asRenata, REQUESTER);
  const task = (title: string, extra: Record<string, unknown> = {}) =>
    postTask<{ number: number }>(asRenata, {
      boardId: board.id,
      title,
      assigneeIds: [bruno.id],
      ...extra,
    });
  const operation = await task('Operação e2e', { projectId: project.id });
  await task('Corrigir login e2e', { isUrgent: true, desiredDueAt: '2026-01-05T12:00:00.000Z' });
  const delivered = await task('Tela de equipamentos e2e');
  await renataContext.close();
  await postJson(page, `/api/v1/tasks/${operation.number}/move`, { stageId: working.id });
  await postJson(page, `/api/v1/tasks/${delivered.number}/move`, { stageId: done.id });
}

async function teamExists(page: Page): Promise<boolean> {
  const { teams } = await getJson<{ teams: { name: string }[] }>(page, '/api/v1/teams/overview');
  return teams.some((team) => team.name === TEAM);
}

// Playwright runs beforeAll again in a new worker after a failed test; seeding a second time
// would list the team twice and fail every later test on a duplicate.
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  if (!(await teamExists(page))) await seedTeam(page, browser);
  await page.close();
});

async function openEquipes(page: Page, user = seed.userA): Promise<Locator> {
  await logIn(page, user);
  await page.goto('/equipes');
  const section = page.getByRole('region', { name: TEAM });
  await openTeam(section);
  return section;
}

// Other specs give Ana and Márcio tasks too (one e2e database), so counts are matched by pattern
// and the lists checked for this spec's own tasks.
function countButton(row: Locator, list: string): Locator {
  return row.getByRole('button', { name: new RegExp(`^${list}: [0-9]+$`) });
}

function personRow(section: Locator, name: string): Locator {
  return section.getByRole('row').filter({ has: section.page().getByRole('rowheader', { name }) });
}

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setTheme(page, 'dark');
  // A count list's link opens a task tab; the next specs expect the shared user to have none.
  await page.request.patch('/api/v1/me/preferences', { data: { taskTabs: [] } });
  await page.close();
});

test('each person shows what they are working on, or that nothing is, and the leader', async ({
  page,
}) => {
  const section = await openEquipes(page);

  const bruno = personRow(section, WORKER.name);
  await expect(bruno.getByRole('link', { name: 'Operação e2e' })).toBeVisible();
  await expect(bruno).toContainText(/Cliente Beta e2e · Operação Exemplo e2e · na etapa desde /);
  await expect(bruno).toHaveClass(/team-overview__row--working/);
  const carla = personRow(section, NEWCOMER.name);
  await expect(carla).toContainText('Nenhuma tarefa em andamento');
  await expect(carla).not.toHaveClass(/team-overview__row--working/);
  await expect(personRow(section, seed.userA.name).locator('.team-overview__leader')).toHaveText(
    'líder',
  );
});

test('the list has text column headings, and no RR, Seguindo or Abertas para outros', async ({
  page,
}) => {
  const section = await openEquipes(page);

  const headings = section.getByRole('columnheader');
  await expect(headings).toHaveText([
    'Pessoa',
    'Em andamento',
    'Capacidade',
    'Abertas',
    'Entregues · 7 dias',
    'Nova tarefa',
  ]);
  await expect(section).not.toContainText(/Seguindo|para outros|Sem indicação/);
});

test('Abertas counts the open tasks with the person, marks the late and urgent ones, and lists them', async ({
  page,
}) => {
  const section = await openEquipes(page);
  const bruno = personRow(section, WORKER.name);

  await expect(bruno).toContainText('1 atrasada');
  await expect(bruno).toContainText('1 urgente');
  await countButton(bruno, `Tarefas com ${WORKER.name}`).click();
  const list = page.getByRole('dialog', { name: `Tarefas com ${WORKER.name}` });
  await expect(list.getByRole('link', { name: /Operação e2e/ })).toBeVisible();
  await expect(list.getByRole('link', { name: /Tela de equipamentos e2e/ })).toHaveCount(0);

  await list.getByRole('link', { name: /Corrigir login e2e/ }).click();
  await expect(page).toHaveURL(/\/tasks\/\d+/);
});

test('Entregues lists what the person delivered in the last 7 days', async ({ page }) => {
  const section = await openEquipes(page);

  await countButton(
    personRow(section, WORKER.name),
    `Entregues por ${WORKER.name} nos últimos 7 dias`,
  ).click();
  const delivered = page.getByRole('dialog', {
    name: `Entregues por ${WORKER.name} nos últimos 7 dias`,
  });
  await expect(delivered.getByRole('link', { name: /Tela de equipamentos e2e/ })).toBeVisible();
});

// Owner, 2026-12-09: a list brings what it shows, when it shows it. The counts come alone; a
// count's tasks are asked for once the pointer rests on it, so they are there by the click.
test("the counts come without their tasks, and a count's tasks are asked for on hover", async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const counts = page.waitForResponse((res) => res.url().endsWith('/api/v1/teams/overview/tasks'));
  await page.goto('/equipes');
  const { people: counted } = await (await counts).json();
  expect(counted.length).toBeGreaterThan(0);
  for (const person of counted) {
    expect(person).not.toHaveProperty('assigned');
    expect(person).not.toHaveProperty('delivered');
  }

  const isAssignedList = (url: string) => /\/teams\/overview\/people\/[^/]+\/assigned$/.test(url);
  const asked: string[] = [];
  page.on('request', (request) => {
    if (isAssignedList(request.url())) asked.push(request.url());
  });
  const section = page.getByRole('region', { name: TEAM });
  await openTeam(section);
  const count = countButton(personRow(section, WORKER.name), `Tarefas com ${WORKER.name}`);
  const hovered = page.waitForRequest((request) => isAssignedList(request.url()));
  await count.hover();
  await hovered;
  await count.click();

  const list = page.getByRole('dialog', { name: `Tarefas com ${WORKER.name}` });
  await expect(list.getByRole('link', { name: /Corrigir login e2e/ })).toBeVisible();
  expect(asked).toHaveLength(1);
});

test("while a count's tasks come, its list shows placeholder lines, then the tasks", async ({
  page,
}) => {
  const held: Route[] = [];
  let released = false;
  await page.route('**/api/v1/teams/overview/people/*/assigned', async (route) => {
    if (released) return route.continue();
    held.push(route);
  });
  const section = await openEquipes(page);
  const name = `Tarefas com ${WORKER.name}`;

  await countButton(personRow(section, WORKER.name), name).click();
  const list = page.getByRole('dialog', { name });
  await expect(list).toHaveAttribute('aria-busy', 'true');
  await expect(list.locator('.team-overview__placeholder')).toHaveCount(2);
  await expect(list.getByRole('link')).toHaveCount(0);
  await expect.poll(() => lowContrast(page), { message: 'list-loading' }).toEqual([]);
  await list.screenshot({ path: screenshot('list-loading') });

  released = true;
  await Promise.all(held.map((route) => route.continue()));
  await expect(list.getByRole('link', { name: /Corrigir login e2e/ })).toBeVisible();
  await expect(list.locator('.team-overview__placeholder')).toHaveCount(0);
  await expect(list).toHaveAttribute('aria-busy', 'false');
});

test('the team line sums who is working, the open tasks and the deliveries', async ({ page }) => {
  const section = await openEquipes(page);

  const summary = section.locator('.team-overview__summary');
  await expect(summary).toContainText(/\d+ com tarefa em andamento/);
  await expect(summary).toContainText(/\d+ abertas?/);
  await expect(summary).toContainText(/\d+ entregues? em 7 dias/);
});

test('+ Tarefa opens the new-task form with the person as Responsável', async ({ page }) => {
  const section = await openEquipes(page);

  const add = personRow(section, seed.userB.name).getByRole('button', {
    name: `Nova tarefa para ${seed.userB.name}`,
  });
  await expect(add).toHaveText('Tarefa');
  await add.click();

  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await expect(form).toBeVisible();
  // The people are in the Fluxo column's first step, shown once a type is chosen.
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  await expect(form.getByRole('button', { name: /^Alocados/ })).toContainText(seed.userB.name);
});

test('the team name folds its list away and back', async ({ page }) => {
  const section = await openEquipes(page);
  const toggle = section.getByRole('button', { name: new RegExp(TEAM) });

  await toggle.click();
  await expect(section.getByRole('table')).toHaveCount(0);
  await expect(toggle).toContainText('recolhida');
  await toggle.click();
  await expect(section.getByRole('table')).toBeVisible();
});

// Owner, 2026-12-15: folded is the default, not only possible.
test('every team starts folded', async ({ page }) => {
  await logIn(page, seed.userA);
  await page.goto('/equipes');

  const toggles = page.locator('.team-overview__toggle');
  await expect(page.getByRole('region', { name: TEAM })).toContainText('em andamento');
  await expect(page.locator(".team-overview__toggle[aria-expanded='false']")).toHaveCount(
    await toggles.count(),
  );
  await expect(page.locator('.team-overview__table')).toHaveCount(0);
});

test('a click anywhere on the team’s bar folds it, and the page remembers it', async ({ page }) => {
  const section = await openEquipes(page);
  const summary = section.locator('.team-overview__summary');
  await expect(summary).toContainText('em andamento');

  // At the far end from the name: the whole bar is the button.
  const bar = (await section.locator('.team-overview__head').boundingBox())!;
  await page.mouse.click(bar.x + bar.width - 6, bar.y + bar.height / 2);
  await expect(section.getByRole('table')).toHaveCount(0);
  await expect(summary).toBeVisible();

  await page.reload();
  await expect(section).toContainText('recolhida');
  await expect(section.getByRole('table')).toHaveCount(0);
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await expect(summary).toContainText('em andamento');
    await expect.poll(() => lowContrast(page), { message: `contrast, ${theme}` }).toEqual([]);
    await page.screenshot({ path: screenshot(`folded-${theme}`) });
  }

  await section.getByRole('button', { name: new RegExp(TEAM) }).click();
  await expect(section.getByRole('table')).toBeVisible();
  await page.reload();
  await expect(section.getByRole('table')).toBeVisible();
});

test('Gerenciar equipes opens Configurações on Equipes; a member does not see it', async ({
  page,
}) => {
  await openEquipes(page);

  await page.getByRole('button', { name: 'Gerenciar equipes' }).click();
  const panel = page.getByRole('dialog', { name: 'Configurações' });
  await expect(panel.getByRole('tab', { name: 'Equipes' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.keyboard.press('Escape');

  await openEquipes(page, seed.userB);
  await expect(page.getByRole('button', { name: 'Gerenciar equipes' })).toHaveCount(0);
});

// Regression: on the old Equipes cards a long team name ran into the "Arquivada" chip and the
// count. The name is now cut with "…" and never overlaps the people count beside it.
test('a long team name is cut and does not overlap its people count', async ({ page }) => {
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const longName = 'Atendimento e suporte de segunda linha para clientes corporativos e2e';
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', { name: longName });
  await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: ana.id });
  await page.setViewportSize({ width: 480, height: 800 });
  await page.goto('/equipes');

  const toggle = page.getByRole('region', { name: longName }).getByRole('button').first();
  const name = await toggle.locator('.team-overview__team-name').boundingBox();
  const count = await toggle.locator('.team-overview__people-count').boundingBox();
  expect(name && count).toBeTruthy();
  expect(name!.x + name!.width).toBeLessThanOrEqual(count!.x);
});

test('Equipes and a count list, dark and light, for the comparison with the mock', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const section = await openEquipes(page);

  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(section).toBeVisible();
    await expect.poll(() => lowContrast(page), { message: `equipes-${theme}` }).toEqual([]);
    await page.screenshot({ path: screenshot(`equipes-${theme}`) });

    // Bruno's tasks are this spec's own; Márcio may have none when it runs alone.
    await countButton(personRow(section, WORKER.name), `Tarefas com ${WORKER.name}`).click();
    await expect(page.getByRole('dialog', { name: `Tarefas com ${WORKER.name}` })).toBeVisible();
    await expect.poll(() => lowContrast(page), { message: `list-${theme}` }).toEqual([]);
    await page.screenshot({ path: screenshot(`list-${theme}`) });
    await page.keyboard.press('Escape');
  }
});
