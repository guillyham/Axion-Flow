// The board's filter sidebar and the finished cards (U2; l-dark.html, board.dc.html). On a board
// of its own, so the tasks other specs make do not get in the way:
// - each real filter (Responsável, Criada por, Projeto, Tipo, Coluna, Entrega) narrows the board,
//   shows its chip, and is still there after a reload;
// - "Buscar campo" finds a field, "Limpar filtros" clears them all;
// - the sidebar collapses into its rail and stays collapsed after a reload;
// - a card's and a Backlog row's controls are reachable with Tab;
// - "+ Nova coluna" adds a column before Entregue;
// - the comment count on a card is the task's real one.
import { expect, test, type Page } from '@playwright/test';
import { logIn, people, postJson, seed, typeId, type Person } from './support/session.js';

type Board = { id: string; stages: { id: string; name: string }[] };

const BOARD_NAME = 'Quadro dos filtros';
const TITLES = {
  ana: 'Contrato da Ana',
  marcio: 'Boleto do Márcio',
  backlog: 'Ideia sem dono',
};

let boardId: string;
let ana: Person;
let marcio: Person;

const yesterday = () => new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();
const nextWeek = () => new Date(Date.now() + 5 * 24 * 3600 * 1000).toISOString();

test.beforeAll(async ({ browser }) => {
  const adminPage = await browser.newPage();
  await logIn(adminPage, seed.userA);
  ({ ana, marcio } = await people(adminPage));
  const board = await postJson<Board>(adminPage, '/api/v1/boards', { name: BOARD_NAME });
  boardId = board.id;
  await postJson(adminPage, `/api/v1/boards/${boardId}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  await postJson(adminPage, `/api/v1/boards/${boardId}/stages`, {
    name: 'Entregue',
    timeBehaviour: 'done',
  });
  await postJson(adminPage, `/api/v1/boards/${boardId}/members`, { userId: marcio.id });
  const stages = (await (await adminPage.request.get(`/api/v1/boards/${boardId}`)).json()) as Board;
  const working = stages.stages.find((stage) => stage.name === 'Trabalhando')!;
  const client = await postJson<{ id: string }>(adminPage, '/api/v1/clients', {
    name: 'Cliente dos filtros',
  });
  const project = await postJson<{ id: string }>(adminPage, '/api/v1/projects', {
    clientId: client.id,
    name: 'Projeto dos filtros',
  });
  const anaTask = await postJson<{ number: number }>(adminPage, '/api/v1/tasks', {
    boardId,
    stageId: working.id,
    title: TITLES.ana,
    assigneeIds: [ana.id],
    projectId: project.id,
    typeId: await typeId(adminPage, 'Desenvolvimento'),
    desiredDueAt: nextWeek(),
  });
  await postJson(adminPage, '/api/v1/tasks', { boardId, title: TITLES.backlog });
  for (const body of ['Primeiro comentário', 'Segundo comentário']) {
    await postJson(adminPage, `/api/v1/tasks/${anaTask.number}/comments`, { body });
  }
  await adminPage.close();

  // Márcio makes his own task, so "Criada por" has two people to tell apart.
  const marcioPage = await browser.newPage();
  await logIn(marcioPage, seed.userB);
  await postJson(marcioPage, '/api/v1/tasks', {
    boardId,
    stageId: working.id,
    title: TITLES.marcio,
    assigneeIds: [marcio.id],
    typeId: await typeId(marcioPage, 'Teste'),
    desiredDueAt: yesterday(),
  });
  await marcioPage.close();
});

// Visiting a board makes it the person's board tab; give the other specs back the seeded one.
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const res = await page.request.patch('/api/v1/me/preferences', {
    data: { boardId: seed.boardId, theme: 'dark', openDoneStages: [] },
  });
  expect(res.ok()).toBe(true);
  await page.close();
});

async function openBoard(page: Page): Promise<void> {
  await logIn(page, seed.userA);
  const res = await page.request.patch('/api/v1/me/preferences', {
    data: { onlyMyTasks: false, theme: 'dark' },
  });
  expect(res.ok()).toBe(true);
  await page.goto(`/boards/${boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
}

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Filtros', exact: true });
const board = (page: Page) => page.getByRole('main', { name: BOARD_NAME });

/** The titles of the tasks the board shows, in any column. */
async function shownTitles(page: Page): Promise<string[]> {
  const titles = await board(page)
    .getByRole('article')
    .evaluateAll((items) => items.map((item) => item.getAttribute('aria-label') ?? ''));
  return titles.map((label) => label.replace(/^#\d+ /, '')).sort();
}

/** Opens a field's list in the sidebar (opening its section first) and picks `choice`. */
async function pick(page: Page, section: string, field: string, choice: string): Promise<void> {
  const toggle = sidebar(page).getByRole('button', { name: new RegExp(`^${section}`, 'i') });
  if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
  await sidebar(page)
    .getByRole('button', { name: new RegExp(`^${field}: `) })
    .click();
  await page.getByRole('menu', { name: field }).getByText(choice, { exact: true }).click();
  await page.keyboard.press('Escape');
}

const cases = [
  { section: 'Pessoas', field: 'Responsável', choice: 'Márcio Membro', shows: [TITLES.marcio] },
  { section: 'Pessoas', field: 'Criada por', choice: 'Márcio Membro', shows: [TITLES.marcio] },
  {
    section: 'Organização',
    field: 'Projeto',
    choice: 'Projeto dos filtros',
    shows: [TITLES.ana],
  },
  { section: 'Organização', field: 'Tipo', choice: 'Teste', shows: [TITLES.marcio] },
  { section: 'Etapa', field: 'Coluna', choice: 'Backlog', shows: [TITLES.backlog] },
  { section: 'Datas', field: 'Entrega', choice: 'Atrasada', shows: [TITLES.marcio] },
];

for (const { section, field, choice, shows } of cases) {
  test(`the ${field} filter narrows the board and survives a reload`, async ({ page }) => {
    await openBoard(page);
    expect(await shownTitles(page)).toEqual(Object.values(TITLES).sort());

    await pick(page, section, field, choice);
    const chip = sidebar(page).getByRole('list', { name: 'Filtros ativos' });
    await expect(chip).toContainText(`${field}: ${choice}`);
    await expect(sidebar(page)).toContainText('1 ativo');
    await expect.poll(() => shownTitles(page)).toEqual(shows);

    await page.reload();
    await expect(page.getByRole('main', { name: BOARD_NAME })).toBeVisible();
    await expect.poll(() => shownTitles(page)).toEqual(shows);

    await sidebar(page)
      .getByRole('button', { name: `Remover filtro ${field}: ${choice}` })
      .click();
    await expect.poll(() => shownTitles(page)).toEqual(Object.values(TITLES).sort());
  });
}

test('a Coluna filter leaves only the columns picked', async ({ page }) => {
  await openBoard(page);
  await pick(page, 'Etapa', 'Coluna', 'Trabalhando');
  await expect(page.getByRole('region', { name: 'Trabalhando' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Backlog' })).toHaveCount(0);
  await sidebar(page).getByRole('button', { name: 'Limpar filtros' }).click();
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
});

test('Buscar campo finds a field; Limpar filtros clears every filter', async ({ page }) => {
  await openBoard(page);
  await sidebar(page).getByRole('searchbox', { name: 'Buscar um campo para filtrar' }).fill('entr');
  await expect(sidebar(page).getByRole('button', { name: /^Entrega: / })).toBeVisible();
  await expect(sidebar(page).getByRole('button', { name: /^Responsável: / })).toHaveCount(0);
  await sidebar(page)
    .getByRole('searchbox', { name: 'Buscar um campo para filtrar', exact: true })
    .fill('');

  await pick(page, 'Pessoas', 'Responsável', 'Você');
  await pick(page, 'Organização', 'Tipo', 'Desenvolvimento');
  await expect(sidebar(page)).toContainText('2 ativos');
  await sidebar(page).getByRole('button', { name: 'Limpar filtros' }).click();
  await expect(sidebar(page)).toContainText('0 ativos');
  await expect.poll(() => shownTitles(page)).toEqual(Object.values(TITLES).sort());
});

test('the sidebar collapses into its rail and stays collapsed after a reload', async ({ page }) => {
  await openBoard(page);
  await sidebar(page).getByRole('button', { name: 'Recolher filtros' }).click();
  const rail = page.getByRole('complementary', { name: 'Filtros, recolhidos' });
  await expect(rail).toBeVisible();
  await expect(sidebar(page)).toHaveCount(0);

  await page.reload();
  await expect(rail).toBeVisible();
  await rail.getByRole('button', { name: 'Expandir filtros, 0 ativos' }).click();
  await expect(sidebar(page)).toBeVisible();
});

test("a card's and a Backlog row's controls are reachable with Tab", async ({ page }) => {
  await openBoard(page);
  const card = page.getByRole('article', { name: new RegExp(TITLES.ana) });
  const number = (await card.getAttribute('aria-label'))!.match(/^#(\d+)/)![1];
  await card.getByRole('checkbox').focus();
  const reached: string[] = [];
  for (let step = 0; step < 8; step += 1) {
    await page.keyboard.press('Tab');
    reached.push(
      await page.evaluate(
        () =>
          document.activeElement?.getAttribute('aria-label') ??
          document.activeElement?.textContent ??
          '',
      ),
    );
  }
  expect(reached).toEqual(
    expect.arrayContaining([
      `Abrir em janela a tarefa ${number}`,
      `Marcar a tarefa ${number} como urgente`,
      `Dar play na tarefa ${number}`,
      TITLES.ana,
    ]),
  );

  const row = page.getByRole('article', { name: new RegExp(TITLES.backlog) });
  const rowNumber = (await row.getAttribute('aria-label'))!.match(/^#(\d+)/)![1];
  await row.getByRole('link', { name: TITLES.backlog }).focus();
  const rowReached: string[] = [];
  for (let step = 0; step < 6; step += 1) {
    await page.keyboard.press('Tab');
    rowReached.push(
      await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''),
    );
  }
  expect(rowReached).toEqual(
    expect.arrayContaining([
      `Atribuir responsável à tarefa #${rowNumber}`,
      `Atribuir a tarefa ${rowNumber} a você e dar play`,
    ]),
  );
});

test('a card shows its real comment count, and no empty checklist', async ({ page }) => {
  await openBoard(page);
  const card = page.getByRole('article', { name: new RegExp(TITLES.ana) });
  await expect(card.getByText('2 comentários')).toBeAttached();
  await expect(card.getByText('Checklist: 0 de 0 itens feitos')).toHaveCount(0);
});

test('+ Nova coluna adds a column before Entregue', async ({ page }) => {
  await openBoard(page);
  await board(page).getByRole('button', { name: 'Nova coluna' }).click();
  await page.getByRole('textbox', { name: 'Nome da nova coluna' }).fill('Revisão');
  await page.getByRole('button', { name: 'Criar', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Revisão' })).toBeVisible();
  const stages = (await (await page.request.get(`/api/v1/boards/${boardId}`)).json()) as Board;
  expect(stages.stages.map((stage) => stage.name)).toEqual([
    'Backlog',
    'Trabalhando',
    'Revisão',
    'Entregue',
  ]);
});
