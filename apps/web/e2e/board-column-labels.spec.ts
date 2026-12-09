// A plain click on a card's type and tag pills collapses or expands them on every card of its
// column; Ctrl+click, or Ctrl+Enter from the keyboard, on that card alone; Enter and Space act on
// the column; none of it opens the task or edits it; and this browser remembers the column's
// choice after a reload (board/columnLabels.ts). It also shoots a column with one card left
// expanded in a collapsed column, in light and dark, in e2e/screenshots/board-column-labels/.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { getJson, logIn, postJson, postTask, seed, typeId } from './support/session.js';

type Board = { id: string };
type Stage = { id: string; name: string };

const RUN = Date.now();
const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/board-column-labels/${name}.png`, import.meta.url));

let boardId: string;
let working: Stage;
let paused: Stage;

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data });
  expect(res.ok()).toBe(true);
}

async function putJson(page: Page, path: string, data: unknown): Promise<void> {
  const res = await page.request.put(path, { data });
  expect(res.ok()).toBe(true);
}

/** A task with a type and a tag in the stage; each test makes its own, on its own board. */
async function labelledTask(page: Page, stage: Stage, title: string): Promise<number> {
  const tag = await postJson<{ id: string }>(page, '/api/v1/tags', {
    name: `Etiqueta ${title} ${RUN}`,
    color: '#17b890',
  });
  const task = await postTask<{ number: number }>(page, {
    boardId,
    title,
    stageId: stage.id,
    typeId: await typeId(page, 'Analisar requisitos'),
  });
  await putJson(page, `/api/v1/tasks/${task.number}/tags`, { tagIds: [tag.id] });
  return task.number;
}

const cardOf = (page: Page, number: number) =>
  page.getByRole('article', { name: new RegExp(`^#${number} `) });
const pillsOf = (page: Page, number: number): Locator =>
  cardOf(page, number).locator('.card-labels');

async function expectCollapsed(page: Page, number: number, collapsed: boolean) {
  await expect(pillsOf(page, number)).toHaveAttribute('aria-expanded', String(!collapsed));
}

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
  const board = await postJson<Board>(page, '/api/v1/boards', {
    name: `Etiquetas da coluna ${Date.now()}`,
  });
  boardId = board.id;
  working = await postJson<Stage>(page, `/api/v1/boards/${boardId}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  paused = await postJson<Stage>(page, `/api/v1/boards/${boardId}/stages`, {
    name: 'Pausada',
    timeBehaviour: 'paused',
  });
  await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [] });
});

test.afterAll(async ({ browser }) => {
  // Visiting a board makes it the person's board tab; give the other specs back the seeded one.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setPreferences(page, { boardId: seed.boardId, taskTabs: [], theme: 'dark' });
  await page.close();
});

test('a plain click collapses every card of the column, not the other column, and survives a reload', async ({
  page,
}) => {
  const first = await labelledTask(page, working, 'Primeiro card');
  const second = await labelledTask(page, working, 'Segundo card');
  const elsewhere = await labelledTask(page, paused, 'Card em outra coluna');
  await page.goto(`/boards/${boardId}`);

  await pillsOf(page, first).click();

  await expectCollapsed(page, first, true);
  await expectCollapsed(page, second, true);
  await expectCollapsed(page, elsewhere, false);
  await expect(page).toHaveURL(new RegExp(`/boards/${boardId}$`));
  await expect(pillsOf(page, second)).toHaveAccessibleName(
    /^Expandir etiquetas da coluna: .*Ctrl\/⌘ \+ clique ou Ctrl\/⌘ \+ Enter: só neste card$/,
  );

  await page.reload();

  await expectCollapsed(page, first, true);
  await expectCollapsed(page, second, true);
  await expectCollapsed(page, elsewhere, false);

  await pillsOf(page, second).click();

  await expectCollapsed(page, first, false);
  await expectCollapsed(page, second, false);
});

test('Ctrl+click toggles one card as an exception, and a plain click brings the column together again', async ({
  page,
}) => {
  const first = await labelledTask(page, working, 'Card de exceção');
  const second = await labelledTask(page, working, 'Card que segue a coluna');
  await page.goto(`/boards/${boardId}`);
  await pillsOf(page, first).click();

  await pillsOf(page, second).click({ modifiers: ['ControlOrMeta'] });

  await expectCollapsed(page, first, true);
  await expectCollapsed(page, second, false);
  // Ctrl+click on a card's pills keeps the board: it is not the title link's "new tab".
  await expect(page).toHaveURL(new RegExp(`/boards/${boardId}$`));
  expect(page.context().pages()).toHaveLength(1);

  // A plain click changes the card it lands on, and the whole column takes that card's new look:
  // the expanded exception collapses, so every card of the column shows dots.
  await pillsOf(page, second).click();

  await expectCollapsed(page, first, true);
  await expectCollapsed(page, second, true);
});

test('from the keyboard, Enter and Space act on the column and Ctrl+Enter on the card', async ({
  page,
}) => {
  const first = await labelledTask(page, working, 'Card do teclado');
  const second = await labelledTask(page, working, 'Outro card do teclado');
  await page.goto(`/boards/${boardId}`);

  await pillsOf(page, first).focus();
  await page.keyboard.press('Enter');
  await expectCollapsed(page, first, true);
  await expectCollapsed(page, second, true);

  await page.keyboard.press('Space');
  await expectCollapsed(page, first, false);
  await expectCollapsed(page, second, false);

  await page.keyboard.press('ControlOrMeta+Enter');
  await expectCollapsed(page, first, true);
  await expectCollapsed(page, second, false);
  await expect(page).toHaveURL(new RegExp(`/boards/${boardId}$`));
});

test('collapsing the pills never edits the task', async ({ page }) => {
  const number = await labelledTask(page, working, 'Card que não muda');
  const before = await getJson<Record<string, unknown>>(page, `/api/v1/tasks/${number}`);
  await page.goto(`/boards/${boardId}`);

  await pillsOf(page, number).click();
  await pillsOf(page, number).click({ modifiers: ['ControlOrMeta'] });
  await expectCollapsed(page, number, false);

  expect(await getJson<Record<string, unknown>>(page, `/api/v1/tasks/${number}`)).toEqual(before);
});

test('a collapsed column with one card left expanded, in light and dark', async ({ page }) => {
  const first = await labelledTask(page, working, 'Revisar o fluxo de cadastro');
  const second = await labelledTask(page, working, 'Ajustar o relatório mensal');
  await labelledTask(page, working, 'Testar a importação de clientes');
  await page.goto(`/boards/${boardId}`);
  await pillsOf(page, first).click();
  await pillsOf(page, second).click({ modifiers: ['ControlOrMeta'] });

  for (const theme of ['light', 'dark'] as const) {
    await setPreferences(page, { theme });
    await page.reload();
    // The reload keeps the column collapsed and drops the one-card exception; make it again.
    await expectCollapsed(page, second, true);
    await pillsOf(page, second).click({ modifiers: ['ControlOrMeta'] });
    await expectCollapsed(page, second, false);
    await page
      .getByRole('region', { name: 'Trabalhando' })
      .screenshot({ path: screenshot(`column-labels-${theme}`) });
  }
});
