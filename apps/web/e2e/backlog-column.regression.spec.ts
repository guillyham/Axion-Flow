// Regression (owner, 2026-12-03: "back log has to be editable (name) and deleteable"): the
// Backlog's Editar coluna was disabled and it had no Apagar coluna. Now it is renamed like any
// column, keeping its place and type (the board's first column, not counting time), and removed
// like any column once its tasks have moved out. A board keeps one open column, where new tasks
// land when nobody picks a column.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pickerField } from './support/pickers.js';
import { getJson, logIn, postJson, postTask, seed } from './support/session.js';

type Stage = { id: string; name: string; isFixed: boolean; timeBehaviour: string };
type Board = { id: string; stages: Stage[] };

/** A board with its Backlog and then `columns`, each a name and a time behaviour. */
async function newBoard(page: Page, name: string, columns: [string, string][]): Promise<Board> {
  const board = await postJson<Board>(page, '/api/v1/boards', { name: `${name} ${Date.now()}` });
  for (const [stageName, timeBehaviour] of columns) {
    await postJson(page, `/api/v1/boards/${board.id}/stages`, { name: stageName, timeBehaviour });
  }
  return getJson<Board>(page, `/api/v1/boards/${board.id}`);
}

async function stagesOnServer(page: Page, boardId: string): Promise<[string, boolean, string][]> {
  const board = await getJson<Board>(page, `/api/v1/boards/${boardId}`);
  return board.stages.map((stage) => [stage.name, stage.isFixed, stage.timeBehaviour]);
}

async function openMenu(page: Page, stage: string): Promise<Locator> {
  await page.getByRole('button', { name: `Opções da coluna ${stage}` }).click();
  return page.getByRole('menu', { name: `Opções da coluna ${stage}` });
}

function column(page: Page, name: string): Locator {
  return page.getByRole('region', { name, exact: true });
}

// Visiting a board makes it the person's board tab: give it back afterwards.
let boardTabBefore: string | null = null;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const me = await getJson<{ preferences: { boardId: string | null } }>(page, '/api/v1/auth/me');
  boardTabBefore = me.preferences.boardId;
  await page.close();
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const res = await page.request.patch('/api/v1/me/preferences', {
    data: { boardId: boardTabBefore },
  });
  expect(res.ok()).toBe(true);
  await page.close();
});

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
});

test('the Backlog is renamed from Editar coluna, and stays first, compact and not counting', async ({
  page,
}) => {
  const board = await newBoard(page, 'Backlog renomeado', [['Fazendo', 'counting']]);
  await page.goto(`/boards/${board.id}`);

  const menu = await openMenu(page, 'Backlog');
  await menu.getByRole('menuitem', { name: 'Editar coluna' }).click();
  const dialog = page.getByRole('dialog', { name: 'Editar coluna Backlog' });
  const name = dialog.getByRole('textbox', { name: 'Nome da coluna' });
  const kind = pickerField(dialog, 'Tipo da coluna');
  await expect(kind).toBeDisabled();
  // A name that suggests another type for other columns does not change the Backlog's.
  await name.fill('Pausada');
  await expect(kind).toHaveText('Não conta tempo');
  await name.fill('Entrada');
  await dialog.getByRole('button', { name: 'Salvar' }).click();
  await expect(dialog).toHaveCount(0);

  await expect(column(page, 'Entrada')).toHaveClass(/column--backlog/);
  await expect(page.locator('main.board .column__title').first()).toHaveText('Entrada');
  expect(await stagesOnServer(page, board.id)).toEqual([
    ['Entrada', true, 'not_counting'],
    ['Fazendo', false, 'counting'],
  ]);
});

test('the Backlog is removed once its tasks have moved out, and new tasks go to the first column', async ({
  page,
}) => {
  const board = await newBoard(page, 'Sem Backlog', [
    ['Fazendo', 'counting'],
    ['Entregue', 'done'],
  ]);
  const [backlog, doing] = board.stages;
  const waiting = await postTask<{ number: number; stageId: string }>(page, {
    boardId: board.id,
    title: 'Tarefa na fila',
  });
  expect(waiting.stageId).toBe(backlog!.id);
  await page.goto(`/boards/${board.id}`);

  // While it holds a task: shown, disabled, with the reason; never the moves.
  let menu = await openMenu(page, 'Backlog');
  const busy = menu.getByRole('menuitem', { name: /Apagar coluna/ });
  await expect(busy).toBeDisabled();
  await expect(busy).toContainText('Mova as tarefas antes de apagar');
  await expect(menu.getByRole('menuitem', { name: /Mover para a/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await postJson(page, `/api/v1/tasks/${waiting.number}/move`, { stageId: doing!.id });
  await page.reload();
  menu = await openMenu(page, 'Backlog');
  await menu.getByRole('menuitem', { name: 'Apagar coluna' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Apagar a coluna Backlog?' });
  await confirm.getByRole('button', { name: 'Apagar coluna' }).click();

  await expect(column(page, 'Backlog')).toHaveCount(0);
  await expect(column(page, 'Fazendo').getByText('Tarefa na fila')).toBeVisible();
  expect(await stagesOnServer(page, board.id)).toEqual([
    ['Fazendo', false, 'counting'],
    ['Entregue', false, 'done'],
  ]);

  // Without a Backlog, a task created without a column lands in the board's first one.
  const next = await postTask<{ stageId: string }>(page, {
    boardId: board.id,
    title: 'Tarefa sem coluna',
  });
  expect(next.stageId).toBe(doing!.id);
});

test('the board’s last open column cannot be removed, the Backlog included', async ({ page }) => {
  const board = await newBoard(page, 'Só o Backlog aberto', [['Entregue', 'done']]);
  await page.goto(`/boards/${board.id}`);

  const menu = await openMenu(page, 'Backlog');
  const remove = menu.getByRole('menuitem', { name: /Apagar coluna/ });
  await expect(remove).toBeDisabled();
  await expect(remove).toContainText('O quadro precisa de uma coluna aberta para as tarefas novas');
});
