// The board's columns (spec §27, "Criar e editar etapas"): "Apagar coluna" in the column's ⋯,
// offered only for an empty column (the Backlog too, since 2026-12-03) and confirmed in a dialog; reordering the open columns
// by dragging a header or with "Mover para a esquerda / direita" in the ⋯, with the Backlog kept
// first and the done columns last; another open board seeing the new order live. Screenshots of
// the menu and of a drag in progress, dark and light, at 1440×900 in
// e2e/screenshots/board-columns/.
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { getJson, logIn, people, postJson, seed } from './support/session.js';

type Stage = { id: string; name: string };
type Board = { id: string; stages: Stage[] };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/board-columns/${name}.png`, import.meta.url));

let boardId: string;
let stageIds: Record<string, string>;

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  const { marcio } = await people(page);
  const board = await postJson<Board>(page, '/api/v1/boards', { name: 'Colunas' });
  boardId = board.id;
  stageIds = {};
  for (const [name, timeBehaviour] of [
    ['Fazer', 'counting'],
    ['Revisão', 'paused'],
    ['Teste', 'paused'],
    ['Vazia', 'paused'],
    ['Entregue', 'done'],
    ['Cancelada', 'done'],
  ] as const) {
    const stage = await postJson<Stage>(page, `/api/v1/boards/${boardId}/stages`, {
      name,
      timeBehaviour,
    });
    stageIds[name] = stage.id;
  }
  await postJson(page, `/api/v1/boards/${boardId}/members`, { userId: marcio.id });
  await postJson(page, '/api/v1/tasks', {
    boardId,
    stageId: stageIds.Fazer,
    title: 'Ajustar o layout do boleto',
  });
  await page.close();
});

// Visiting a board makes it the person's board tab: give each person back the tab they had
// before (userB had none, and live-board.spec.ts counts on that), with the dark theme.
const boardTabBefore: Record<string, string | null> = {};

test.beforeAll(async ({ browser }) => {
  for (const user of [seed.userA, seed.userB]) {
    const page = await browser.newPage();
    await logIn(page, user);
    const me = await getJson<{ preferences: { boardId: string | null } }>(page, '/api/v1/auth/me');
    boardTabBefore[user.username] = me.preferences.boardId;
    await page.close();
  }
});

test.afterAll(async ({ browser }) => {
  for (const user of [seed.userA, seed.userB]) {
    const page = await browser.newPage();
    await logIn(page, user);
    const res = await page.request.patch('/api/v1/me/preferences', {
      data: { boardId: boardTabBefore[user.username] ?? null, theme: 'dark', openDoneStages: [] },
    });
    expect(res.ok()).toBe(true);
    await page.close();
  }
});

async function openBoard(page: Page, user = seed.userA): Promise<void> {
  await logIn(page, user);
  await page.goto(`/boards/${boardId}`);
  await expect(page.getByRole('main', { name: 'Colunas' })).toBeVisible();
}

function column(page: Page, name: string): Locator {
  return page.getByRole('region', { name, exact: true });
}

async function openMenu(page: Page, stage: string): Promise<Locator> {
  await page.getByRole('button', { name: `Opções da coluna ${stage}` }).click();
  return page.getByRole('menu', { name: `Opções da coluna ${stage}` });
}

/** The columns' names on screen, left to right (collapsed done columns are not regions). */
function namesOnScreen(page: Page): Promise<string[]> {
  return page.locator('main.board .column__title').allTextContents();
}

async function namesOnServer(page: Page): Promise<string[]> {
  const board = await getJson<Board>(page, `/api/v1/boards/${boardId}`);
  return board.stages.map((stage) => stage.name);
}

/** Puts the board's columns back in a known order through the API. */
async function arrange(page: Page, names: string[]): Promise<void> {
  for (let index = 1; index < names.length; index += 1) {
    const res = await page.request.patch(`/api/v1/stages/${stageIds[names[index]!]}`, {
      data: { after: stageIds[names[index - 1]!] ?? (await backlogId(page)) },
    });
    expect(res.ok()).toBe(true);
  }
}

async function backlogId(page: Page): Promise<string> {
  const board = await getJson<Board>(page, `/api/v1/boards/${boardId}`);
  return board.stages[0]!.id;
}

async function setTheme(page: Page, theme: 'dark' | 'light'): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(res.ok()).toBe(true);
}

/** Presses the pointer on `from`'s header and carries it over `to`, without letting go. */
async function startColumnDrag(page: Page, from: string, to: string): Promise<void> {
  const header = column(page, from).locator('.column__title');
  const target = column(page, to);
  await header.scrollIntoViewIfNeeded();
  const start = (await header.boundingBox())!;
  const end = (await target.boundingBox())!;
  await page.mouse.move(start.x + 10, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + 20, start.y + start.height / 2, { steps: 3 });
  await page.mouse.move(end.x + end.width / 2, start.y + start.height / 2, { steps: 20 });
}

test.describe.configure({ mode: 'serial' });

test('Apagar coluna is offered only for an empty column, and asks first', async ({ page }) => {
  await openBoard(page);

  // A column with a task: shown, disabled, with the reason.
  let menu = await openMenu(page, 'Fazer');
  const busy = menu.getByRole('menuitem', { name: /Apagar coluna/ });
  await expect(busy).toBeDisabled();
  await expect(busy).toContainText('Mova as tarefas antes de apagar');
  await page.keyboard.press('Escape');

  // The Backlog offers it too (owner, 2026-12-03; removing it is backlog-column.regression.spec.ts),
  // but never the moves: it stays first.
  menu = await openMenu(page, 'Backlog');
  await expect(menu.getByRole('menuitem', { name: 'Apagar coluna' })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: /Mover para a/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // An empty column: enabled, at the bottom, and confirmed in a dialog.
  menu = await openMenu(page, 'Vazia');
  const items = menu.getByRole('menuitem');
  const remove = menu.getByRole('menuitem', { name: 'Apagar coluna' });
  await expect(remove).toBeEnabled();
  await expect(items.last()).toHaveText('Apagar coluna');
  await remove.click();
  const dialog = page.getByRole('alertdialog', { name: 'Apagar a coluna Vazia?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(column(page, 'Vazia')).toBeVisible();

  await (await openMenu(page, 'Vazia')).getByRole('menuitem', { name: 'Apagar coluna' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Apagar coluna' }).click();
  await expect(column(page, 'Vazia')).toHaveCount(0);
  expect(await namesOnServer(page)).not.toContain('Vazia');
});

test('a done column moves among the done columns and is removed when empty, but not the last', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await setOpenDoneColumns(page, [stageIds.Entregue!, stageIds.Cancelada!]);
  await openBoard(page);

  // Only the column's own entries: no new task, no bulk actions on delivered work.
  let menu = await openMenu(page, 'Entregue');
  await expect(menu.getByRole('menuitem', { name: 'Nova tarefa nesta coluna' })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Mover para a esquerda' })).toBeDisabled();
  await menu.getByRole('menuitem', { name: 'Mover para a direita' }).click();
  await expect
    .poll(() => namesOnServer(page))
    .toEqual(['Backlog', 'Fazer', 'Revisão', 'Teste', 'Cancelada', 'Entregue']);

  menu = await openMenu(page, 'Cancelada');
  await menu.getByRole('menuitem', { name: 'Apagar coluna' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Apagar coluna' }).click();
  await expect(column(page, 'Cancelada')).toHaveCount(0);

  // The board's last done column stays: shown disabled, with why.
  menu = await openMenu(page, 'Entregue');
  const remove = menu.getByRole('menuitem', { name: /Apagar coluna/ });
  await expect(remove).toBeDisabled();
  await expect(remove).toContainText('O quadro precisa de uma coluna de entregues');
  await page.keyboard.press('Escape');
  await setOpenDoneColumns(page, []);
});

async function setOpenDoneColumns(page: Page, stageIdsOpen: string[]): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', {
    data: { openDoneStages: stageIdsOpen },
  });
  expect(res.ok()).toBe(true);
}

test('someone who may not edit the stages gets neither the moves nor Apagar coluna', async ({
  page,
}) => {
  await openBoard(page, seed.userB);
  const menu = await openMenu(page, 'Revisão');
  await expect(menu.getByRole('menuitem', { name: 'Nova tarefa nesta coluna' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: /Apagar coluna/ })).toHaveCount(0);
  await expect(menu.getByRole('menuitem', { name: 'Mover para a esquerda' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(column(page, 'Revisão').locator('.column__header--draggable')).toHaveCount(0);
});

test('the keyboard moves a column from its menu, and another open board sees it live', async ({
  page,
  browser,
}) => {
  await openBoard(page);
  await arrange(page, ['Fazer', 'Revisão', 'Teste']);
  await page.reload();
  const watcher = await watchBoard(browser);
  await expect.poll(() => namesOnScreen(watcher)).toEqual(['Backlog', 'Fazer', 'Revisão', 'Teste']);

  // The first open column cannot go left of the Backlog; the last, right of the done columns.
  let menu = await openMenu(page, 'Fazer');
  await expect(menu.getByRole('menuitem', { name: 'Mover para a esquerda' })).toBeDisabled();
  await page.keyboard.press('Escape');
  menu = await openMenu(page, 'Teste');
  await expect(menu.getByRole('menuitem', { name: 'Mover para a direita' })).toBeDisabled();
  await page.keyboard.press('Escape');

  // Keyboard only: focus the ⋯, open it, walk to "Mover para a direita", Enter.
  const options = page.getByRole('button', { name: 'Opções da coluna Fazer' });
  await options.focus();
  await page.keyboard.press('Enter');
  menu = page.getByRole('menu', { name: 'Opções da coluna Fazer' });
  await expect(menu.getByRole('menuitem', { name: 'Nova tarefa nesta coluna' })).toBeFocused();
  // "Editar coluna" comes first; "Mover para a esquerda" is disabled here, so the arrow skips it.
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Editar coluna' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Mover para a direita' })).toBeFocused();
  await page.keyboard.press('Enter');

  await expect.poll(() => namesOnScreen(page)).toEqual(['Backlog', 'Revisão', 'Fazer', 'Teste']);
  await expect
    .poll(() => namesOnServer(page))
    .toEqual(['Backlog', 'Revisão', 'Fazer', 'Teste', 'Entregue']);
  // The focus comes back to the ⋯, so the next move is one Enter away.
  await expect(options).toBeFocused();
  await expect.poll(() => namesOnScreen(watcher)).toEqual(['Backlog', 'Revisão', 'Fazer', 'Teste']);
  await watcher.context().close();
});

/** userB's board in a second browser, to see changes arrive live. */
async function watchBoard(browser: Browser): Promise<Page> {
  const context = await browser.newContext();
  const watcher = await context.newPage();
  await openBoard(watcher, seed.userB);
  return watcher;
}

test('dragging a header reorders the columns, never past the Backlog', async ({ page }) => {
  await openBoard(page);
  await arrange(page, ['Fazer', 'Revisão', 'Teste']);
  await page.reload();
  await expect.poll(() => namesOnScreen(page)).toEqual(['Backlog', 'Fazer', 'Revisão', 'Teste']);

  await startColumnDrag(page, 'Teste', 'Fazer');
  await expect(page.locator('.column-drag-preview')).toHaveText(/Teste/);
  await page.mouse.up();
  await expect
    .poll(() => namesOnServer(page))
    .toEqual(['Backlog', 'Teste', 'Fazer', 'Revisão', 'Entregue']);
  await expect.poll(() => namesOnScreen(page)).toEqual(['Backlog', 'Teste', 'Fazer', 'Revisão']);

  // Carried over the Backlog, it lands next to it at most.
  await startColumnDrag(page, 'Revisão', 'Backlog');
  await page.mouse.up();
  await expect
    .poll(() => namesOnServer(page))
    .toEqual(['Backlog', 'Revisão', 'Teste', 'Fazer', 'Entregue']);
});

test('the column menu and a column drag, dark and light, for the prototype comparison', async ({
  page,
}) => {
  await openBoard(page);
  for (const theme of ['dark', 'light'] as const) {
    await setTheme(page, theme);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

    await openMenu(page, 'Fazer');
    await expect.poll(() => lowContrast(page), { message: `menu-${theme}` }).toEqual([]);
    await page.screenshot({ path: screenshot(`menu-${theme}`) });
    await page.keyboard.press('Escape');

    await startColumnDrag(page, 'Fazer', 'Revisão');
    await expect(page.locator('.column--dragging')).toBeVisible();
    // The other columns slide aside; shoot once they have arrived.
    await page.waitForFunction(() => document.getAnimations().length === 0);
    await page.screenshot({ path: screenshot(`drag-${theme}`) });
    await page.keyboard.press('Escape');
    await page.mouse.up();
  }
});
