// "Ao abrir uma tarefa" (Meu perfil, owner decision 2026-12-03): a plain click on a task always
// opens it as a tab. "Ir para a aba da tarefa" (the default) goes to that tab; "Abrir a aba e
// continuar aqui" stays on the screen (same scroll, same filters) while the tab joins the strip,
// highlighted for a moment. Ctrl-click still opens the task page in a new browser tab. The task
// window over a view opens only through "Abrir em janela" (Equipes rows, board cards), which moves
// a task open as a tab into the window. A task already open is never opened twice (owner request
// 2026-12-03): a click goes to its tab, or only highlights it, or brings its mini window forward.
// Screenshots, dark and light, in e2e/screenshots/task-open-preference/.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import {
  createPerson,
  getJson,
  logIn,
  people,
  postJson,
  postTask,
  seed,
} from './support/session.js';
import { openEquipesUnfolded } from './support/teams.js';

/** Named to come last on Equipes, after the two teams below, so the page has to scroll to it. */
const TEAM = 'Zz Abrir tarefas e2e';
/** On a fresh e2e database Equipes would fit the window without them. */
const TEAMS_ABOVE = ['Zx Abrir tarefas apoio e2e', 'Zy Abrir tarefas apoio e2e'];
const WORKER = { username: 'lia.abrir.e2e', name: 'Lia Janela e2e' };
const EQUIPES_TASK = 'Revisar contrato na janela e2e';
const BOARD = 'Abrir tarefas e2e';
const BOARD_TASK = 'Conferir layout na janela e2e';
const OTHER_BOARD_TASK = 'Outra tarefa do quadro e2e';

let boardId: string;
let equipesTask: number;
let boardTask: number;

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/task-open-preference/${name}.png`, import.meta.url));

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data });
  expect(res.ok()).toBe(true);
}

async function createTeam(page: Page, name: string, memberIds: string[]): Promise<string> {
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', { name });
  for (const userId of memberIds) {
    await postJson(page, `/api/v1/teams/${team.id}/members`, { userId });
  }
  return team.id;
}

/**
 * A team with Ana, Márcio and Lia, who is working on a task (it sits in a counting column), below
 * two more teams of the same people; a board of Ana's with two tasks. Made once, through the API.
 */
async function seedViews(page: Page): Promise<void> {
  const { ana, marcio } = await people(page);
  const lia = await createPerson<{ id: string }>(page, { ...WORKER, role: 'member' });
  const memberIds = [ana.id, marcio.id, lia.id];
  for (const name of TEAMS_ABOVE) await createTeam(page, name, memberIds);
  const teamId = await createTeam(page, TEAM, memberIds);
  const board = await postJson<{ id: string }>(page, '/api/v1/boards', {
    name: BOARD,
    teamIds: [teamId],
  });
  const working = await postJson<{ id: string }>(page, `/api/v1/boards/${board.id}/stages`, {
    name: 'Trabalhando',
    timeBehaviour: 'counting',
  });
  const task = async (title: string, extra: Record<string, unknown> = {}) =>
    (
      await postTask<{ number: number }>(page, {
        boardId: board.id,
        title,
        ...extra,
      })
    ).number;
  await task(EQUIPES_TASK, { assigneeIds: [lia.id], stageId: working.id });
  await task(BOARD_TASK, { stageId: working.id });
  await task(OTHER_BOARD_TASK, { stageId: working.id });
}

async function findSeed(page: Page): Promise<boolean> {
  // Sorted by name, "Abrir…" is among the first boards.
  const { items } = await getJson<{ items: { id: string; name: string }[] }>(
    page,
    '/api/v1/boards?limit=100',
  );
  const board = items.find((each) => each.name === BOARD);
  if (!board) return false;
  boardId = board.id;
  const { items: tasks } = await getJson<{ items: { number: number; title: string }[] }>(
    page,
    `/api/v1/tasks?boardId=${boardId}&limit=50`,
  );
  equipesTask = tasks.find((each) => each.title === EQUIPES_TASK)!.number;
  boardTask = tasks.find((each) => each.title === BOARD_TASK)!.number;
  return true;
}

// Playwright runs beforeAll again in a new worker after a failed test: seed only once.
test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  if (!(await findSeed(page))) {
    await seedViews(page);
    await findSeed(page);
  }
  await page.close();
});

// The specs share Ana: give the next ones back the defaults this spec changes.
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await logIn(page, seed.userA);
  await setPreferences(page, {
    openTasksIn: 'goToTab',
    theme: 'dark',
    taskTabs: [],
    boardId: seed.boardId,
  });
  await page.close();
});

const taskWindow = (page: Page, number: number) =>
  page.getByRole('dialog', { name: `Tarefa ${number}` });

const tabStrip = (page: Page) => page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });

/** The link of task `number`'s tab in the strip. */
const taskTab = (page: Page, number: number) =>
  tabStrip(page).getByRole('link', { name: new RegExp(`^#${number} `) });

/** The brief highlight a tab gets when a click added it, or found it, without going there. */
const arrivalHighlight = (page: Page, number: number) =>
  tabStrip(page)
    .locator('.task-tab')
    .filter({ has: page.getByRole('link', { name: new RegExp(`^#${number} `) }) })
    .locator('.task-tab__arrival');

function equipesTaskLink(page: Page): Locator {
  return page
    .getByRole('region', { name: TEAM })
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name: WORKER.name }) })
    .getByRole('link', { name: EQUIPES_TASK });
}

function equipesWindowButton(page: Page): Locator {
  return page
    .getByRole('region', { name: TEAM })
    .getByRole('button', { name: `Abrir em janela a tarefa ${equipesTask}` });
}

function boardTaskLink(page: Page): Locator {
  return page
    .getByRole('article', { name: new RegExp(`^#${boardTask} `) })
    .getByRole('link', { name: BOARD_TASK });
}

/** Equipes scrolls inside its page (main), not the window. */
const pageScroll = (page: Page) =>
  page.locator('main.page').evaluate((element) => element.scrollTop);

async function openEquipesScrolledToTheTeam(page: Page): Promise<number> {
  await openEquipesUnfolded(page);
  const link = equipesTaskLink(page);
  await link.scrollIntoViewIfNeeded();
  await expect(link).toBeVisible();
  const scrollTop = await pageScroll(page);
  expect(scrollTop, 'Equipes should be scrolled to reach the team').toBeGreaterThan(0);
  return scrollTop;
}

/** Task `number` is shown in its one tab, which is the current one. */
async function expectItsOneTabShown(page: Page, number: number): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`/tasks/${number}$`));
  await expect(taskTab(page, number)).toHaveCount(1);
  await expect(taskTab(page, number)).toHaveAttribute('aria-current', 'page');
  await expect(taskWindow(page, number)).toHaveCount(0);
}

/** Task `number` has one tab, not shown, highlighted as just arrived; the screen stayed. */
async function expectItsTabArrived(page: Page, number: number): Promise<void> {
  await expect(taskTab(page, number)).toHaveCount(1);
  await expect(arrivalHighlight(page, number)).toHaveCount(1);
  await expect(taskTab(page, number)).not.toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('status').filter({ hasText: 'aberta numa aba' })).toHaveText(
    `Tarefa #${number} aberta numa aba`,
  );
  await expect(taskWindow(page, number)).toHaveCount(0);
}

async function openMyProfile(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Menu da sua conta' }).click();
  await page.getByRole('menuitem', { name: 'Meu perfil' }).click();
  const dialog = page.getByRole('dialog', { name: 'Meu perfil' });
  // The preference sits in the Preferências section (owner pick B, 2026-12-03).
  await dialog.getByRole('tab', { name: 'Preferências' }).click();
  return dialog;
}

test.describe('Meu perfil', () => {
  test('Ao abrir uma tarefa starts on Ir para a aba da tarefa and saves Abrir a aba e continuar aqui', async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [] });
    await page.reload();

    const dialog = await openMyProfile(page);
    const choice = dialog.getByRole('group', { name: 'Ao abrir uma tarefa' });
    await expect(choice.getByRole('button', { name: 'Ir para a aba da tarefa' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(choice).toHaveAccessibleDescription(
      'Ctrl+clique abre numa nova aba do navegador.',
    );
    // The longer explanation is behind the (?) beside the label.
    await expect(
      dialog.getByRole('button', { name: 'Ajuda: Ao abrir uma tarefa' }),
    ).toHaveAccessibleDescription(
      'Um clique numa tarefa sempre a abre numa aba. Ctrl+clique ou o botão do meio abrem a tarefa numa nova aba do navegador.',
    );

    const stay = choice.getByRole('button', { name: 'Abrir a aba e continuar aqui' });
    await stay.click();
    await expect(stay).toHaveAttribute('aria-pressed', 'true');
    await choice.scrollIntoViewIfNeeded();
    await page.screenshot({ path: screenshot('meu-perfil-dark') });
    await dialog.getByRole('button', { name: 'Salvar', exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await expect
      .poll(
        async () =>
          (await getJson<{ preferences: { openTasksIn: string } }>(page, '/api/v1/auth/me'))
            .preferences.openTasksIn,
      )
      .toBe('stayHere');

    await setPreferences(page, { theme: 'light' });
    await page.reload();
    const again = await openMyProfile(page);
    const savedChoice = again.getByRole('group', { name: 'Ao abrir uma tarefa' });
    await expect(
      savedChoice.getByRole('button', { name: 'Abrir a aba e continuar aqui' }),
    ).toHaveAttribute('aria-pressed', 'true');
    await savedChoice.scrollIntoViewIfNeeded();
    await page.screenshot({ path: screenshot('meu-perfil-light') });
    await setPreferences(page, { theme: 'dark' });
  });
});

test.describe('Equipes', () => {
  test.use({ viewport: { width: 1440, height: 600 } });

  // Owner request, 2026-12-03: the task's number before its title, as in the tabs.
  test('the task a person is working on shows its number before the title', async ({ page }) => {
    await logIn(page, seed.userA);
    await openEquipesUnfolded(page);

    const line = equipesTaskLink(page).locator('xpath=..');
    await expect(line.getByText(`#${equipesTask}`, { exact: true })).toBeVisible();
    await expect(line).toHaveText(new RegExp(`^#${equipesTask}\\s`));
  });

  test('with Ir para a aba da tarefa, a click opens the task as a tab and goes there, once', async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [] });
    await openEquipesUnfolded(page);

    await equipesTaskLink(page).click();
    await expectItsOneTabShown(page, equipesTask);

    // Already open: the second click goes to the same tab.
    await openEquipesUnfolded(page);
    await equipesTaskLink(page).click();
    await expectItsOneTabShown(page, equipesTask);
  });

  test('with Abrir a aba e continuar aqui, a click adds the tab and Equipes stays as it was', async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setPreferences(page, { openTasksIn: 'stayHere', taskTabs: [] });
    const scrollTop = await openEquipesScrolledToTheTeam(page);

    await equipesTaskLink(page).click();
    await expectItsTabArrived(page, equipesTask);
    await expect(page).toHaveURL(/\/equipes$/);
    expect(await pageScroll(page)).toBe(scrollTop);
    await page.screenshot({ path: screenshot('equipes-tab-arrived-dark') });

    // The highlight fades; a second click finds the tab already open: no second tab, highlighted
    // again, and Equipes still stays.
    await expect(arrivalHighlight(page, equipesTask)).toHaveCount(0);
    await equipesTaskLink(page).click();
    await expectItsTabArrived(page, equipesTask);
    await expect(page).toHaveURL(/\/equipes$/);
    expect(await pageScroll(page)).toBe(scrollTop);

    // Its tab still goes to the task.
    await taskTab(page, equipesTask).click();
    await expectItsOneTabShown(page, equipesTask);

    await setPreferences(page, { theme: 'light', taskTabs: [] });
    await openEquipesUnfolded(page);
    await equipesTaskLink(page).scrollIntoViewIfNeeded();
    await equipesTaskLink(page).click();
    await expectItsTabArrived(page, equipesTask);
    await page.screenshot({ path: screenshot('equipes-tab-arrived-light') });
    await setPreferences(page, { theme: 'dark' });
  });

  test('Ctrl-click still opens the task page in a new browser tab, and no app tab', async ({
    page,
    context,
  }) => {
    await logIn(page, seed.userA);
    await setPreferences(page, { openTasksIn: 'stayHere', taskTabs: [] });
    await openEquipesUnfolded(page);

    const newTab = context.waitForEvent('page');
    await equipesTaskLink(page).click({ modifiers: ['ControlOrMeta'] });
    const tab = await newTab;
    await tab.waitForLoadState();
    expect(tab.url()).toMatch(new RegExp(`/tasks/${equipesTask}$`));
    await tab.close();
    await expect(page).toHaveURL(/\/equipes$/);
    await expect(taskTab(page, equipesTask)).toHaveCount(0);
  });
});

test.describe('Equipes, Abrir em janela', () => {
  test.use({ viewport: { width: 1440, height: 600 } });

  test('the button after the title opens the window over Equipes, whatever the choice', async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [] });
    const scrollTop = await openEquipesScrolledToTheTeam(page);
    const button = equipesWindowButton(page);

    // Shown on the row's hover (and keyboard focus), like the card's on a board.
    await equipesTaskLink(page).hover();
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('title', 'Abrir em janela');
    await page.screenshot({ path: screenshot('equipes-button-dark') });

    await button.click();
    const window = taskWindow(page, equipesTask);
    await expect(window.getByRole('heading', { level: 1 })).toHaveText(EQUIPES_TASK);
    await expect(window).toContainText('Equipes');
    await expect(page).toHaveURL(new RegExp(`/equipes\\?task=${equipesTask}$`));

    await page.keyboard.press('Escape');
    await expect(window).toHaveCount(0);
    await expect(page).toHaveURL(/\/equipes$/);
    expect(await pageScroll(page)).toBe(scrollTop);

    // The same with Abrir a aba e continuar aqui: the button is not a plain click on the task.
    await setPreferences(page, { openTasksIn: 'stayHere' });
    await page.reload();
    await equipesTaskLink(page).scrollIntoViewIfNeeded();
    await equipesTaskLink(page).hover();
    await equipesWindowButton(page).click();
    await expect(taskWindow(page, equipesTask).getByRole('heading', { level: 1 })).toHaveText(
      EQUIPES_TASK,
    );
    await expect(taskTab(page, equipesTask)).toHaveCount(0);
    await page.keyboard.press('Escape');

    await setPreferences(page, { theme: 'light' });
    await openEquipesUnfolded(page);
    await equipesTaskLink(page).scrollIntoViewIfNeeded();
    await equipesTaskLink(page).hover();
    await expect(equipesWindowButton(page)).toBeVisible();
    await page.screenshot({ path: screenshot('equipes-button-light') });
    await setPreferences(page, { theme: 'dark' });
  });

  test('the button shows when it has keyboard focus', async ({ page }) => {
    await logIn(page, seed.userA);
    await openEquipesUnfolded(page);
    const button = equipesWindowButton(page);
    await button.focus();
    await expect(button).toHaveCSS('opacity', '1');
  });
});

test.describe('a board', () => {
  async function searchBoard(page: Page, text: string): Promise<Locator> {
    const search = page
      .getByRole('complementary', { name: 'Filtros', exact: true })
      .getByRole('searchbox', { name: 'Buscar na board' });
    await search.fill(text);
    await expect(
      page.getByRole('article', { name: new RegExp(`^#\\d+ ${OTHER_BOARD_TASK}`) }),
    ).toHaveCount(0);
    return search;
  }

  test('with Ir para a aba da tarefa, a card opens the task as a tab and goes there, once', async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [] });
    await page.goto(`/boards/${boardId}`);

    await boardTaskLink(page).click();
    await expectItsOneTabShown(page, boardTask);

    // Already open: the card goes to the same tab.
    await page.goto(`/boards/${boardId}`);
    await boardTaskLink(page).click();
    await expectItsOneTabShown(page, boardTask);
  });

  test('with Abrir a aba e continuar aqui, a card adds the tab and the board and its search stay', async ({
    page,
    context,
  }) => {
    await logIn(page, seed.userA);
    await setPreferences(page, { openTasksIn: 'stayHere', taskTabs: [] });
    await page.goto(`/boards/${boardId}`);
    const search = await searchBoard(page, 'Conferir layout');

    await boardTaskLink(page).click();
    await expectItsTabArrived(page, boardTask);
    await expect(page).toHaveURL(new RegExp(`/boards/${boardId}$`));
    await expect(search).toHaveValue('Conferir layout');
    await expect(
      page.getByRole('article', { name: new RegExp(`^#\\d+ ${OTHER_BOARD_TASK}`) }),
    ).toHaveCount(0);
    await page.screenshot({ path: screenshot('board-tab-arrived-dark') });

    // Already open: a second click highlights the same tab again.
    await expect(arrivalHighlight(page, boardTask)).toHaveCount(0);
    await boardTaskLink(page).click();
    await expectItsTabArrived(page, boardTask);
    await expect(page).toHaveURL(new RegExp(`/boards/${boardId}$`));
    await expect(search).toHaveValue('Conferir layout');

    // Ctrl-click opens the task page in a new browser tab and leaves the board alone.
    const newTab = context.waitForEvent('page');
    await boardTaskLink(page).click({ modifiers: ['ControlOrMeta'] });
    const tab = await newTab;
    await tab.waitForLoadState();
    expect(tab.url()).toMatch(new RegExp(`/tasks/${boardTask}$`));
    await tab.close();
    await expect(page).toHaveURL(new RegExp(`/boards/${boardId}$`));

    await setPreferences(page, { theme: 'light', taskTabs: [] });
    await page.reload();
    await boardTaskLink(page).click();
    await expectItsTabArrived(page, boardTask);
    await page.screenshot({ path: screenshot('board-tab-arrived-light') });
    await setPreferences(page, { theme: 'dark' });
  });
});

test.describe('a task already open', () => {
  test('a second click from another place goes to its tab, never a second one', async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [] });

    // First from Equipes: the task opens in its tab.
    await openEquipesUnfolded(page);
    await equipesTaskLink(page).click();
    await expectItsOneTabShown(page, equipesTask);

    // Then from a board.
    await page.goto(`/boards/${boardId}`);
    await page
      .getByRole('article', { name: new RegExp(`^#${equipesTask} `) })
      .getByRole('link', { name: EQUIPES_TASK })
      .click();
    await expectItsOneTabShown(page, equipesTask);

    // And the search on top.
    await openEquipesUnfolded(page);
    await page.getByRole('combobox', { name: 'Buscar em tudo' }).fill(EQUIPES_TASK);
    await page.getByRole('option', { name: new RegExp(EQUIPES_TASK) }).click();
    await expectItsOneTabShown(page, equipesTask);
  });

  test('with Abrir a aba e continuar aqui, the search adds the tab and the screen stays', async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setPreferences(page, { openTasksIn: 'stayHere', taskTabs: [] });
    await openEquipesUnfolded(page);

    await page.getByRole('combobox', { name: 'Buscar em tudo' }).fill(EQUIPES_TASK);
    await page.getByRole('option', { name: new RegExp(EQUIPES_TASK) }).click();
    await expectItsTabArrived(page, equipesTask);
    await expect(page).toHaveURL(/\/equipes$/);

    // From a board, the same task: no second tab.
    await page.goto(`/boards/${boardId}`);
    await page
      .getByRole('article', { name: new RegExp(`^#${equipesTask} `) })
      .getByRole('link', { name: EQUIPES_TASK })
      .click();
    await expectItsTabArrived(page, equipesTask);
    await expect(page).toHaveURL(new RegExp(`/boards/${boardId}$`));
  });

  // Owner request, 2026-12-03: the window button says "here, over this view", so a task open as a
  // tab moves into the window and its tab closes.
  test('Abrir em janela moves a task open as a tab into the window, closing its tab', async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [] });
    await openEquipesUnfolded(page);
    await equipesTaskLink(page).click();
    await expectItsOneTabShown(page, equipesTask);

    // From Equipes.
    await openEquipesUnfolded(page);
    await equipesTaskLink(page).hover();
    await equipesWindowButton(page).click();
    await expect(taskWindow(page, equipesTask).getByRole('heading', { level: 1 })).toHaveText(
      EQUIPES_TASK,
    );
    await expect(page).toHaveURL(new RegExp(`/equipes\\?task=${equipesTask}$`));
    await expect(taskTab(page, equipesTask)).toHaveCount(0);
    await page.keyboard.press('Escape');

    // From a board card, after the task went back to a tab.
    await equipesTaskLink(page).click();
    await expectItsOneTabShown(page, equipesTask);
    await page.goto(`/boards/${boardId}`);
    const card = page.getByRole('article', { name: new RegExp(`^#${equipesTask} `) });
    await card.hover();
    await card.getByRole('button', { name: `Abrir em janela a tarefa ${equipesTask}` }).click();
    await expect(taskWindow(page, equipesTask)).toBeVisible();
    await expect(taskTab(page, equipesTask)).toHaveCount(0);

    // And it stays out of the tabs after a reload.
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(tabStrip(page)).toBeVisible();
    await expect(taskTab(page, equipesTask)).toHaveCount(0);
  });

  // "Abrir em aba" in the task window asks for the tab itself: it goes there whatever the choice.
  test('the task window’s Abrir em aba goes to the tab even with continuar aqui', async ({
    page,
  }) => {
    await logIn(page, seed.userA);
    await setPreferences(page, { openTasksIn: 'stayHere', taskTabs: [] });
    await page.goto(`/boards/${boardId}`);
    const card = page.getByRole('article', { name: new RegExp(`^#${boardTask} `) });
    await card.hover();
    await card.getByRole('button', { name: `Abrir em janela a tarefa ${boardTask}` }).click();

    await taskWindow(page, boardTask).getByRole('link', { name: 'Abrir em aba' }).click();
    await expectItsOneTabShown(page, boardTask);
  });

  test('a task in a mini window is brought forward instead of opening again', async ({ page }) => {
    const miniWindow = () =>
      page.getByRole('dialog', { name: `Tarefa #${equipesTask}`, exact: true });

    await logIn(page, seed.userA);
    await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [] });
    await page.goto(`/boards/${boardId}`);
    const card = page.getByRole('article', { name: new RegExp(`^#${equipesTask} `) });
    await card.hover();
    await card.getByRole('button', { name: `Abrir em janela a tarefa ${equipesTask}` }).click();
    await taskWindow(page, equipesTask)
      .getByRole('button', { name: 'Mover para mini janela' })
      .click();
    await expect(miniWindow()).toBeVisible();

    // The title on Equipes: Equipes stays, the mini window takes focus, no tab is added.
    await openEquipesUnfolded(page);
    await expect(miniWindow()).toBeVisible();
    await page.getByRole('heading', { name: 'Equipes' }).click();
    await equipesTaskLink(page).click();
    await expect(page).toHaveURL(/\/equipes$/);
    await expect(miniWindow().locator('.mini-window__bar')).toBeFocused();
    await expect(taskTab(page, equipesTask)).toHaveCount(0);

    // The same with Abrir a aba e continuar aqui: the mini window, not a tab.
    await setPreferences(page, { openTasksIn: 'stayHere' });
    await page.reload();
    await page.getByRole('heading', { name: 'Equipes' }).click();
    await equipesTaskLink(page).click();
    await expect(page).toHaveURL(/\/equipes$/);
    await expect(miniWindow().locator('.mini-window__bar')).toBeFocused();
    await expect(taskTab(page, equipesTask)).toHaveCount(0);

    // Its Abrir em janela: no large window over it.
    await equipesTaskLink(page).hover();
    await equipesWindowButton(page).click();
    await expect(taskWindow(page, equipesTask)).toHaveCount(0);
    await expect(page).toHaveURL(/\/equipes$/);
    await expect(taskTab(page, equipesTask)).toHaveCount(0);

    await miniWindow().locator('.mini-window__bar').focus();
    await page.keyboard.press('Escape');
    await expect(miniWindow()).toHaveCount(0);
  });
});
