// "Abrir telas em abas" (Meu perfil › Preferências, owner idea 2026-12-21): with it on, every
// screen the person opens gets a tab between the board tab and the task tabs, in the order opened,
// that goes back to the screen as it was left. The tabs survive a reload; closing the one shown
// goes to its neighbour; turning the switch off closes them and keeps the task tabs. Screenshots,
// dark and light at 1440×900, in e2e/screenshots/screen-tabs/.
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { logIn, people, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/screen-tabs/${name}.png`, import.meta.url));

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data });
  expect(res.ok()).toBe(true);
}

// The e2e people are shared by every spec: Ana leaves with screen tabs off and no tabs open.
const DEFAULTS = { openScreensInTabs: false, screenTabs: [], taskTabs: [], theme: 'dark' };

const strip = (page: Page) => page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });

/** The names on the screen tabs, left to right. */
const screenTabNames = (page: Page) => strip(page).locator('.screen-tab .task-tab__title');

const screenTab = (page: Page, name: string) =>
  strip(page).locator('.screen-tab').filter({ hasText: name }).getByRole('link');

async function setScreenTabsSwitch(page: Page, isOn: boolean): Promise<void> {
  await page.getByRole('button', { name: 'Menu da sua conta' }).click();
  await page.getByRole('menuitem', { name: 'Meu perfil' }).click();
  const profile = page.getByRole('dialog', { name: 'Meu perfil' });
  await profile.getByRole('tab', { name: 'Preferências', exact: true }).click();
  const toggle = profile.getByRole('switch', { name: 'Abrir telas em abas' });
  await expect(toggle).toBeChecked({ checked: !isOn });
  await profile.getByText('Abrir telas em abas', { exact: true }).click();
  await expect(toggle).toBeChecked({ checked: isOn });
  await profile.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(profile).toHaveCount(0);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await logIn(page, seed.userA);
  await setPreferences(page, { ...DEFAULTS, boardId: seed.boardId });
  // Start on the board: the screen shown when the switch turns on would be the first tab.
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
});

test.afterEach(async ({ page }) => {
  await setPreferences(page, DEFAULTS);
});

test('screens opened become tabs, keep their place, survive a reload and close to a neighbour', async ({
  page,
}) => {
  const { marcio } = await people(page);
  await setScreenTabsSwitch(page, true);
  await expect(screenTabNames(page)).toHaveCount(0);

  // Equipes from the top bar, Projetos from Empresa, a project from its list, a person by address.
  await page.getByRole('navigation', { name: 'Principal' }).getByText('Equipes').click();
  await expect(page).toHaveURL(/\/equipes$/);
  await page.getByRole('button', { name: 'Empresa' }).click();
  await page.getByRole('menuitem', { name: 'Projetos' }).click();
  await expect(page).toHaveURL(/\/projetos/);
  await page.getByRole('searchbox', { name: 'Buscar projetos' }).fill(seed.project.name);
  await expect(page).toHaveURL(/search=/);
  await page.getByRole('main').getByRole('link', { name: seed.project.name }).first().click();
  await expect(page).toHaveURL(new RegExp(`/projetos/${seed.project.id}`));
  await page.goto(`/pessoas/${marcio.id}`);
  await expect(screenTabNames(page)).toHaveText([
    'Equipes',
    'Projetos',
    seed.project.name,
    marcio.name,
  ]);
  await page.screenshot({ path: screenshot('tabs-dark') });

  // The board tab, then the Projetos tab: Projetos is back with its search.
  await strip(page).getByRole('link', { name: seed.boardName }).click();
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));
  await screenTab(page, 'Projetos').click();
  await expect(page).toHaveURL(/\/projetos\?.*search=/);
  await expect(page.getByRole('searchbox', { name: 'Buscar projetos' })).toHaveValue(
    seed.project.name,
  );
  await expect(screenTab(page, 'Projetos')).toHaveAttribute('aria-current', 'page');

  // A reload keeps the tabs, in order.
  await page.reload();
  await expect(screenTabNames(page)).toHaveText([
    'Equipes',
    'Projetos',
    seed.project.name,
    marcio.name,
  ]);

  // Closing the tab shown goes to its right neighbour.
  await strip(page).getByRole('button', { name: 'Fechar a aba Projetos' }).click();
  await expect(page).toHaveURL(new RegExp(`/projetos/${seed.project.id}`));
  await expect(screenTabNames(page)).toHaveText(['Equipes', seed.project.name, marcio.name]);

  await setPreferences(page, { theme: 'light' });
  await page.reload();
  await expect(screenTabNames(page)).toHaveCount(3);
  await page.screenshot({ path: screenshot('tabs-light') });
});

test('turning the switch off closes the screen tabs and keeps the task tabs', async ({ page }) => {
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Tarefa das abas de telas',
  });
  await setScreenTabsSwitch(page, true);
  await page.getByRole('navigation', { name: 'Principal' }).getByText('Equipes').click();
  await expect(screenTabNames(page)).toHaveText(['Equipes']);
  await page.goto(`/tasks/${task.number}`);
  const taskTab = strip(page).getByRole('link', { name: new RegExp(`^#${task.number} `) });
  await expect(taskTab).toBeVisible();

  await setScreenTabsSwitch(page, false);
  await expect(screenTabNames(page)).toHaveCount(0);
  await expect(taskTab).toBeVisible();

  // Off, a screen opened adds no tab.
  await page.getByRole('navigation', { name: 'Principal' }).getByText('Equipes').click();
  await expect(page).toHaveURL(/\/equipes$/);
  await expect(screenTabNames(page)).toHaveCount(0);
});

test('when the tabs no longer fit, the list of every tab shows the screen tabs first', async ({
  page,
}) => {
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Tarefa da lista de abas',
  });
  await setPreferences(page, {
    openScreensInTabs: true,
    screenTabs: ['/equipes', '/projetos', '/clientes', '/tarefas', '/eu', '/relatorios'],
    taskTabs: [task.number],
  });
  await page.setViewportSize({ width: 900, height: 700 });
  await page.goto('/equipes');

  const pill = strip(page).getByRole('button', { name: 'Ver todas as abas abertas (7)' });
  await pill.click();
  const list = page.getByRole('group', { name: 'Todas as abas abertas' });
  await expect(list.getByText('6 telas abertas')).toBeVisible();
  await expect(list.getByText('1 tarefa aberta')).toBeVisible();
  const links = list.getByRole('link');
  await expect(links).toHaveText([
    'Equipes',
    'Projetos',
    'Clientes',
    'Tarefas',
    'Eu',
    'Relatórios',
    new RegExp(`#${task.number} Tarefa da lista de abas`),
  ]);
  await page.screenshot({ path: screenshot('all-tabs-list-dark') });

  await list.getByRole('button', { name: 'Fechar a aba Clientes' }).click();
  await expect(list.getByText('5 telas abertas')).toBeVisible();
  await list.getByRole('link', { name: 'Tarefas', exact: true }).click();
  await expect(page).toHaveURL(/\/tarefas/);
  await expect(list).toHaveCount(0);
});

test('the app going to Quadros by itself opens no Quadros tab', async ({ page }) => {
  await setPreferences(page, { boardId: null, openScreensInTabs: true, screenTabs: [] });
  await page.goto('/equipes');
  await expect(screenTabNames(page)).toHaveText(['Equipes']);

  // Closing the last screen tab, with no board tab, lands on Quadros without a tab for it.
  await strip(page).getByRole('button', { name: 'Fechar a aba Equipes' }).click();
  await expect(page).toHaveURL(/\/boards$/);
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
  await expect(screenTabNames(page)).toHaveCount(0);

  // Nor does the landing on the app's own address.
  await page.goto('/');
  await expect(page).toHaveURL(/\/boards$/);
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
  await expect(screenTabNames(page)).toHaveCount(0);
});
