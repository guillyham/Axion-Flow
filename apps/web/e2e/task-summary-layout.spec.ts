// The task screen's layout as the user asked for it (2026-11-29): the summary puts Projeto, Quadro,
// Tipo and Tags at the top, each of the first three with a small button that opens the searchable
// picker of the new-task form (changing Quadro moves the task to that board); Entrega, Início,
// Alocados and Seguidores sit below it, compact. Descrição's Editar is a pencil in the tab row,
// and the header no longer has its own "Abrir em janela" icon (the ⋯ menu still has it).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { optionNamed } from './support/pickers.js';
import { getJson, logIn, postJson, postTask, seed, typeId } from './support/session.js';

const screenshot = (name: string) => `e2e/screenshots/task-summary-layout/${name}.png`;

type Task = {
  number: number;
  boardId: string;
  stageId: string;
  projectId: string | null;
  typeId: string | null;
};

async function createTask(page: Page, title: string): Promise<number> {
  return (await postTask<{ number: number }>(page, { boardId: seed.boardId, title })).number;
}

async function readTask(page: Page, number: number): Promise<Task> {
  return getJson<Task>(page, `/api/v1/tasks/${number}`);
}

/** The task in its tab; returns the screen and its summary. */
async function openTab(page: Page, number: number) {
  await page.goto(`/tasks/${number}`);
  const screen = page.getByRole('main').locator('.task-screen');
  const summary = screen.getByRole('region', { name: 'Resumo da tarefa' });
  await expect(summary).toBeVisible();
  return { screen, summary };
}

/** Opens a summary picker from its icon button; the search box has the focus. */
async function openPicker(page: Page, summary: Locator, field: 'Projeto' | 'Quadro' | 'Tipo') {
  const button = summary.getByRole('button', { name: `Alterar ${field.toLowerCase()}` });
  await button.click();
  const search = page.getByRole('combobox', { name: /^Digite para procurar/ });
  await expect(search).toBeFocused();
  return { button, search, list: page.getByRole('listbox', { name: field }) };
}

async function top(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  expect(box, 'element on screen').not.toBeNull();
  return box!.y;
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it.
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark', taskTabs: [] } });
  await context.close();
});

test('the summary reads Projeto, Quadro, Tipo, Tags from the top, then the rest below', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { summary } = await openTab(page, await createTask(page, 'Ordem do resumo'));

  const rows = ['Projeto', 'Quadro', 'Tipo', 'Tags', 'Entrega', 'Alocados'];
  const tops: number[] = [];
  for (const name of rows) tops.push(await top(summary.getByRole('group', { name })));
  expect([...tops].sort((a, b) => a - b)).toEqual(tops);

  // Projeto, Quadro and Tipo each have their own button to change them; Tags keeps its +.
  for (const field of ['projeto', 'quadro', 'tipo']) {
    const button = summary.getByRole('button', { name: `Alterar ${field}` });
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('title', `Alterar ${field}`);
  }
  await expect(summary.getByRole('group', { name: 'Projeto' })).toContainText(seed.project.name);
  await expect(summary.getByRole('group', { name: 'Tipo' })).toContainText('Sem tipo');

  // Entrega and Início share a line; Seguidores is on its own line below Alocados.
  const due = await top(summary.getByRole('group', { name: 'Entrega' }));
  expect(Math.abs(due - (await top(summary.getByRole('group', { name: 'Início' }))))).toBeLessThan(
    2,
  );
  const assignees = await top(summary.getByRole('group', { name: 'Alocados' }));
  const followers = await top(summary.getByRole('group', { name: 'Seguidores' }));
  expect(followers).toBeGreaterThan(assignees + 2);
});

test('Projeto: the summary’s button opens the searchable picker, and the pick is saved', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const { items: clients } = await getJson<{ items: { id: string }[] }>(page, '/api/v1/clients');
  // Named apart on each run, so a retry finds one project of that name.
  const otherName = `Resumo e2e ${Date.now()}`;
  const other = await postJson<{ id: string }>(page, '/api/v1/projects', {
    clientId: clients[0]!.id,
    name: otherName,
  });
  const number = await createTask(page, 'Projeto pelo resumo');
  const { summary } = await openTab(page, number);

  // The task's project is chosen; there is no "Sem projeto" to take it off (every task has one).
  const { button, search, list } = await openPicker(page, summary, 'Projeto');
  await expect(list.getByRole('option', { name: seed.project.name })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(list.getByRole('option', { name: 'Sem projeto' })).toHaveCount(0);
  await search.fill('resumo');
  await optionNamed(list, otherName).click();
  await expect(list).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(summary.getByRole('group', { name: 'Projeto' })).toContainText(otherName);
  await expect.poll(async () => (await readTask(page, number)).projectId).toBe(other.id);
});

test('Tipo: the summary’s button opens the searchable picker, and the pick is saved', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Tipo pelo resumo');
  const { summary } = await openTab(page, number);

  const { search, list } = await openPicker(page, summary, 'Tipo');
  await search.fill('revisao');
  await page.keyboard.press('Enter');
  await expect(list).toHaveCount(0);
  await expect(summary.getByRole('group', { name: 'Tipo' })).toContainText('Revisão');
  const revisao = await typeId(page, 'Revisão');
  await expect.poll(async () => (await readTask(page, number)).typeId).toBe(revisao);

  // Esc closes the list without a change.
  const again = await openPicker(page, summary, 'Tipo');
  await page.keyboard.press('Escape');
  await expect(again.list).toHaveCount(0);
  await expect(summary.getByRole('group', { name: 'Tipo' })).toContainText('Revisão');
});

test('Quadro: newest sprint first; the pick moves the task to that board, and the link follows', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  // Two boards of one name, numbered: the higher number is listed first.
  const older = await postJson<{ id: string }>(page, '/api/v1/boards', { name: 'Zona destino 7' });
  const newer = await postJson<{ id: string }>(page, '/api/v1/boards', { name: 'Zona destino 12' });
  const number = await createTask(page, 'Quadro pelo resumo');
  const { summary } = await openTab(page, number);
  await expect(summary.getByRole('link', { name: `Quadro: ${seed.boardName}` })).toBeVisible();

  const { search, list } = await openPicker(page, summary, 'Quadro');
  await expect(optionNamed(list, seed.boardName)).toHaveAttribute('aria-selected', 'true');
  await search.fill('zona destino');
  await expect(list.getByRole('option')).toHaveText(['Zona destino 12', 'Zona destino 7']);
  await page.keyboard.press('Enter');
  await expect(list).toHaveCount(0);

  const link = summary.getByRole('link', { name: 'Quadro: Zona destino 12' });
  await expect(link).toBeVisible();
  await expect.poll(async () => (await readTask(page, number)).boardId).toBe(newer.id);
  // It went to the new board's Backlog, the only stage there with no namesake of its own.
  const board = await getJson<{ stages: { id: string; isFixed: boolean }[] }>(
    page,
    `/api/v1/boards/${newer.id}`,
  );
  const backlog = board.stages.find((stage) => stage.isFixed)!;
  expect((await readTask(page, number)).stageId).toBe(backlog.id);
  expect(older.id).not.toBe(newer.id);

  // The board's link opens the board the task is on now.
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/boards/${newer.id}$`));
  await expect(
    page
      .getByRole('region', { name: 'Backlog' })
      .getByRole('article', { name: /Quadro pelo resumo/ }),
  ).toBeVisible();
});

test('Editar is a pencil in the tab row, beside the tabs, and Concluir still ends editing', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Editar na linha das abas');
  await page.request.patch(`/api/v1/tasks/${number}`, {
    data: { description: '<p>Texto da descrição</p>' },
  });
  const { screen } = await openTab(page, number);

  const editar = screen.getByRole('button', { name: 'Editar', exact: true });
  await expect(editar).toHaveAttribute('title', 'Editar');
  await expect(editar).toHaveText('');
  // On the tabs' line, to their right.
  const tab = (await screen.getByRole('tab', { name: 'Registro' }).boundingBox())!;
  const pencil = (await editar.boundingBox())!;
  expect(Math.abs(pencil.y + pencil.height / 2 - (tab.y + tab.height / 2))).toBeLessThan(6);
  expect(pencil.x).toBeGreaterThan(tab.x + tab.width);

  await editar.click();
  await expect(screen.getByRole('toolbar')).toBeVisible();
  await expect(editar).toHaveCount(0);
  await screen.getByRole('button', { name: 'Concluir' }).click();
  await expect(screen.getByRole('toolbar')).toHaveCount(0);
  await expect(editar).toBeVisible();

  // Only Descrição has something to edit.
  await screen.getByRole('tab', { name: /^Comentários/ }).click();
  await expect(editar).toHaveCount(0);
});

test('the header has no window icon; the ⋯ menu still opens the task in a window', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Sem ícone de janela');
  const { screen } = await openTab(page, number);

  await expect(screen.getByRole('button', { name: 'Copiar o link da tarefa' })).toBeVisible();
  await expect(screen.getByRole('link', { name: 'Abrir em janela' })).toHaveCount(0);

  await screen.getByRole('button', { name: /^Ações da tarefa/ }).click();
  await page.getByRole('menuitem', { name: 'Abrir em janela' }).click();
  await expect(page.getByRole('dialog', { name: `Tarefa ${number}` })).toBeVisible();
});

test('screenshots of the new layout in both themes', async ({ page }) => {
  await logIn(page, seed.userA);
  const number = await createTask(page, 'Resumo nos dois temas');
  await page.request.patch(`/api/v1/tasks/${number}`, {
    data: { typeId: await typeId(page, 'Revisão') },
  });
  for (const theme of ['dark', 'light'] as const) {
    await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    const { screen } = await openTab(page, number);
    await expect(screen.getByRole('button', { name: 'Editar', exact: true })).toBeVisible();
    await page.screenshot({ path: screenshot(`task-${theme}`) });
    await screen.getByRole('complementary').screenshot({ path: screenshot(`summary-${theme}`) });
  }
});
