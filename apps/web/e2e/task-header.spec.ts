// The task screen's header (owner requests 2026-12-09): the title and the tab row stay at the top
// while only the open part scrolls, in the task tab, the task window and the mini window. In the
// top row, Entregar (it moved there from the stage stepper) sits right before Urgente, both icons;
// one click on Entregar moves the task to its board's delivery stage, the first `done` stage that
// is not aborted, and a board without one shows it greyed out with the reason in its tooltip.
// Delivering over description changes not saved yet asks first. The ⋯ menu is one list on the task
// screen and on the board card: Abrir em janela, Criar a partir desta, Copiar link, Apagar. Screenshots of
// the header in light and dark go to e2e/screenshots/task-header/, for the side-by-side check with
// the Fluxo prototype.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { findInColumn } from './support/board.js';
import { getJson, logIn, postJson, postTask, seed } from './support/session.js';

type Board = { id: string };
type Stage = { id: string; name: string };

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/task-header/${name}.png`, import.meta.url));

const QUESTION =
  'Você está editando a tarefa atual, quer entregar sem salvar? Todas as alterações serão perdidas!';

const tabScreen = (page: Page) => page.getByRole('main').locator('.task-screen');
const topRowOf = (screen: Locator) => screen.locator('.task-top-row');
const deliverOf = (screen: Locator) =>
  topRowOf(screen).getByRole('button', { name: 'Entregar', exact: true });

/** A long description, so the open part has something to scroll. */
const LONG_DESCRIPTION = Array.from(
  { length: 80 },
  (_, index) => `<p>Linha ${index + 1} da descrição longa.</p>`,
).join('');

async function boardWithStages(
  page: Page,
  name: string,
  stages: { name: string; timeBehaviour: string; isAborted?: boolean }[],
): Promise<{ boardId: string; stages: Stage[] }> {
  const board = await postJson<Board>(page, '/api/v1/boards', { name: `${name} ${Date.now()}` });
  const made: Stage[] = [];
  for (const stage of stages) {
    made.push(await postJson<Stage>(page, `/api/v1/boards/${board.id}/stages`, stage));
  }
  return { boardId: board.id, stages: made };
}

async function setTheme(page: Page, theme: 'light' | 'dark'): Promise<void> {
  const saved = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
  expect(saved.ok()).toBe(true);
}

async function topOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (!box) throw new Error('not on screen');
  return box.y;
}

/** Scrolls with the wheel over `where`; the title and tabs of `screen` must not move. */
async function expectHeaderStaysWhileScrolling(
  page: Page,
  screen: Locator,
  where: Locator,
): Promise<void> {
  const title = screen.locator('h1.task-title');
  const tabs = screen.getByRole('tablist', { name: 'Partes da tarefa' });
  const titleBefore = await topOf(title);
  const tabsBefore = await topOf(tabs);
  const firstLine = screen.getByText('Linha 1 da descrição longa.', { exact: true });
  await expect(firstLine).toBeInViewport();

  await where.hover();
  await page.mouse.wheel(0, 4000);

  // Scrolled: the text's start went up out of sight (stacked, the details may come into view).
  await expect(firstLine).not.toBeInViewport();
  expect(await topOf(title)).toBe(titleBefore);
  expect(await topOf(tabs)).toBe(tabsBefore);
  await expect(title).toBeInViewport();
}

test.beforeEach(async ({ page }) => {
  await logIn(page, seed.userA);
});

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user as the other specs expect it: dark theme, no task tabs.
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark', taskTabs: [] } });
  await page.close();
});

test('Entregar, right before Urgente, moves the task to the delivery stage past an aborted one', async ({
  page,
}) => {
  const { boardId, stages } = await boardWithStages(page, 'Entregas', [
    { name: 'Trabalhando', timeBehaviour: 'counting' },
    { name: 'Abortada', timeBehaviour: 'done', isAborted: true },
    { name: 'Entregue', timeBehaviour: 'done' },
  ]);
  const [working, , delivered] = stages;
  const { number } = await postTask<{ number: number }>(page, {
    boardId,
    title: 'Entregar pela linha do topo',
    stageId: working!.id,
  });

  await page.goto(`/tasks/${number}`);
  const screen = tabScreen(page);
  const deliver = deliverOf(screen);
  await expect(deliver).toHaveAttribute('title', 'Entregar: mover para Entregue');
  // Right before Urgente, and no longer in the stage stepper.
  await expect(topRowOf(screen).locator('button[aria-label="Entregar"] + button')).toHaveAttribute(
    'aria-label',
    'Urgente',
  );
  await expect(
    screen.locator('.stage-stepper').getByRole('button', { name: 'Entregar' }),
  ).toHaveCount(0);
  await deliver.click();

  await expect(
    screen.locator('.stage-stepper').getByText('Entregue', { exact: true }),
  ).toBeVisible();
  await expect(deliver).toHaveCount(0);
  const task = await getJson<{ stageId: string }>(page, `/api/v1/tasks/${number}`);
  expect(task.stageId).toBe(delivered!.id);
});

test('on a board without a delivery stage Entregar is greyed out and says why', async ({
  page,
}) => {
  const { boardId, stages } = await boardWithStages(page, 'Sem entrega', [
    { name: 'Trabalhando', timeBehaviour: 'counting' },
    { name: 'Abortada', timeBehaviour: 'done', isAborted: true },
  ]);
  const { number } = await postTask<{ number: number }>(page, {
    boardId,
    title: 'Quadro sem etapa de entrega',
    stageId: stages[0]!.id,
  });

  await page.goto(`/tasks/${number}`);
  const screen = tabScreen(page);
  const deliver = deliverOf(screen);
  await expect(deliver).toHaveAttribute('aria-disabled', 'true');
  await expect(deliver).toHaveAttribute(
    'title',
    'Este quadro não tem uma etapa de entrega. Peça a quem administra o quadro para criar uma.',
  );
  // Playwright will not click what says it is disabled; a person still can, and nothing moves.
  await deliver.click({ force: true });

  await expect(screen.getByRole('button', { name: /^Etapa atual: Trabalhando\./ })).toBeVisible();
  const task = await getJson<{ stageId: string }>(page, `/api/v1/tasks/${number}`);
  expect(task.stageId).toBe(stages[0]!.id);
});

test('Urgente is an icon: named and titled, no word on screen, and it toggles', async ({
  page,
}) => {
  const { number } = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Urgente como ícone',
  });

  await page.goto(`/tasks/${number}`);
  const urgent = topRowOf(tabScreen(page)).getByRole('button', { name: 'Urgente' });
  await expect(urgent).toHaveAttribute('title', 'Urgente');
  await expect(urgent).toHaveText('');
  await expect(urgent).toHaveAttribute('aria-pressed', 'false');
  await urgent.click();

  await expect(urgent).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(
      async () => (await getJson<{ isUrgent: boolean }>(page, `/api/v1/tasks/${number}`)).isUrgent,
    )
    .toBe(true);
});

test('the ⋯ menu is the same on the task screen and the card; Copiar link copies the task’s address', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const title = 'Menu único da tarefa';
  const { number } = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title,
  });
  const MENU = [
    'Abrir em janela',
    'Criar a partir desta',
    'Copiar link',
    'Compartilhar tarefa',
    'Apagar',
  ];

  await page.goto(`/tasks/${number}`);
  await tabScreen(page)
    .getByRole('button', { name: `Ações da tarefa ${number}` })
    .click();
  const menu = page.getByRole('menu', { name: `Ações da tarefa ${number}` });
  await expect(menu.getByRole('menuitem')).toHaveText(MENU);
  await page.keyboard.press('Escape');

  await page.goto(`/boards/${seed.boardId}`);
  await findInColumn(page, 'Backlog', number);
  await page
    .getByRole('article', { name: `#${number} ${title}` })
    .getByRole('button', { name: `Ações da tarefa ${number}` })
    .click();
  await expect(menu.getByRole('menuitem')).toHaveText(MENU);
  await menu.getByRole('menuitem', { name: 'Copiar link' }).click();

  await expect(menu).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(new URL(`/tasks/${number}`, page.url()).href);
});

test('Entregar while the description has unsaved changes asks first, then keeps or drops them', async ({
  page,
}) => {
  const { boardId, stages } = await boardWithStages(page, 'Entrega editando', [
    { name: 'Trabalhando', timeBehaviour: 'counting' },
    { name: 'Entregue', timeBehaviour: 'done' },
  ]);
  const { number } = await postTask<{ number: number }>(page, {
    boardId,
    title: 'Entregar com a descrição aberta',
    stageId: stages[0]!.id,
    description: '<p>Texto salvo.</p>',
  });

  await page.goto(`/tasks/${number}`);
  const screen = tabScreen(page);
  await screen.getByRole('button', { name: 'Editar', exact: true }).click();
  const editor = screen
    .locator('.task-description')
    .getByRole('textbox', { name: 'Descrição da tarefa' });
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await editor.getByText('Texto salvo.').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Mudança não salva.');

  // Continuar editando: nothing moves, the text and the editor stay.
  await deliverOf(screen).click();
  const question = page.getByRole('alertdialog', { name: QUESTION });
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Continuar editando' }).click();
  await expect(question).toHaveCount(0);
  await expect(editor).toHaveAttribute('contenteditable', 'true');
  await expect(editor).toContainText('Texto salvo. Mudança não salva.');
  expect((await getJson<{ stageId: string }>(page, `/api/v1/tasks/${number}`)).stageId).toBe(
    stages[0]!.id,
  );

  // Entregar sem salvar: delivered, and the saved description is what it was.
  await deliverOf(screen).click();
  await question.getByRole('button', { name: 'Entregar sem salvar' }).click();
  await expect(question).toHaveCount(0);
  // Delivered: a finished task has no Entregar.
  await expect(deliverOf(screen)).toHaveCount(0);
  const task = await getJson<{ stageId: string; description: string }>(
    page,
    `/api/v1/tasks/${number}`,
  );
  expect(task.stageId).toBe(stages[1]!.id);
  expect(task.description).toBe('<p>Texto salvo.</p>');
  await expect(editor).toHaveAttribute('contenteditable', 'false');
  await expect(screen.getByRole('alert')).toHaveCount(0);
});

test('the title and the tabs stay put while the description scrolls: tab, window, mini window', async ({
  page,
}) => {
  const { number } = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Cabeçalho fixo da tarefa',
    description: LONG_DESCRIPTION,
  });

  // The task tab: the open part scrolls on its own.
  await page.goto(`/tasks/${number}`);
  const tab = tabScreen(page);
  await expectHeaderStaysWhileScrolling(page, tab, tab.locator('.task-description'));

  // The task window over the board.
  await page.goto(`/boards/${seed.boardId}?task=${number}`);
  const window = page.getByRole('dialog', { name: `Tarefa ${number}` });
  await expectHeaderStaysWhileScrolling(page, window, window.locator('.task-description'));

  // The mini window: narrow, so one column scrolls, and the title and tabs stick to its top.
  await window.getByRole('button', { name: 'Mover para mini janela' }).click();
  const mini = page.getByRole('dialog', { name: `Tarefa #${number}`, exact: true });
  await expect(mini).toBeVisible();
  await expectHeaderStaysWhileScrolling(page, mini, mini.locator('.task-description'));

  // Editing there, the editor's toolbar (with Concluir) stops under the title and tabs.
  await mini.getByRole('button', { name: 'Editar', exact: true }).click();
  // Halfway down the long text, whose toolbar sticks while its text is on screen.
  await mini.locator('.task-screen').evaluate((column) => column.scrollTo({ top: 1200 }));
  const topBlock = await mini.locator('.task-screen__top').boundingBox();
  // Its buttons do: the toolbar's own box starts a little higher, with a strip of padding that goes
  // under the tabs so no text scrolls through the gap (mini-windows.css).
  const firstButton = await mini
    .locator('.task-description .rich-toolbar')
    .getByRole('button')
    .first()
    .boundingBox();
  expect(firstButton!.y).toBeGreaterThanOrEqual(topBlock!.y + topBlock!.height - 1);
  await expect(mini.getByRole('button', { name: 'Concluir' })).toBeInViewport();
  await mini.getByRole('button', { name: 'Concluir' }).click();
});

test('the header in light and dark, for the side-by-side check', async ({ page }) => {
  const { boardId, stages } = await boardWithStages(page, 'Aparência', [
    { name: 'Trabalhando', timeBehaviour: 'counting' },
    { name: 'Pausado', timeBehaviour: 'paused' },
    { name: 'Entregue', timeBehaviour: 'done' },
  ]);
  const { number } = await postTask<{ number: number }>(page, {
    boardId,
    title: 'Implementar melhorias nas dashboards - Parte 15',
    stageId: stages[0]!.id,
    description: LONG_DESCRIPTION,
    isUrgent: true,
  });

  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme);
    await page.goto(`/tasks/${number}`);
    const screen = tabScreen(page);
    await expect(deliverOf(screen)).toBeVisible();
    await page.locator('.task-details__head').screenshot({ path: screenshot(`top-row-${theme}`) });
    await screen.locator('.task-description').hover();
    await page.mouse.wheel(0, 1200);
    await page.screenshot({ path: screenshot(`task-tab-scrolled-${theme}`) });

    // The question before delivering over unsaved changes.
    await screen.getByRole('button', { name: 'Editar', exact: true }).click();
    const editor = screen.getByRole('textbox', { name: 'Descrição da tarefa' });
    await expect(editor).toHaveAttribute('contenteditable', 'true');
    await editor.getByText('Linha 30 da descrição longa.').click();
    await page.keyboard.type(' mudança');
    await deliverOf(screen).click();
    const question = page.getByRole('alertdialog', { name: QUESTION });
    await expect(question).toBeVisible();
    await page.screenshot({ path: screenshot(`deliver-unsaved-${theme}`) });
    await question.getByRole('button', { name: 'Continuar editando' }).click();
    await screen.getByRole('button', { name: 'Concluir' }).click();
    await expect(screen.getByRole('button', { name: 'Editar', exact: true })).toBeEnabled();

    // The mini window, scrolled down to the details under the text.
    await page.goto(`/boards/${boardId}?task=${number}`);
    await page
      .getByRole('dialog', { name: `Tarefa ${number}` })
      .getByRole('button', { name: 'Mover para mini janela' })
      .click();
    const mini = page.getByRole('dialog', { name: `Tarefa #${number}`, exact: true });
    await mini.locator('.task-screen').evaluate((column) => column.scrollTo({ top: 99_999 }));
    await mini.screenshot({ path: screenshot(`mini-window-scrolled-${theme}`) });
    await mini.getByRole('button', { name: 'Fechar a janela' }).click();
  }
});
