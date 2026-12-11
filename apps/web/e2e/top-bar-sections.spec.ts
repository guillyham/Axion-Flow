// The rest of the top bar and the board's strip tools as the Fluxo prototype draws them
// (l-dark.html, board.dc.html): Empresa ▾, Equipes, Eu, "Buscar em tudo", the ⚠ alerts,
// "Gráficos do sprint", "Personalizar cards" and the list of all tabs. Parts with no backend show
// what an empty company has (pending/top-bar.ts): no results. The charts themselves are
// sprint-charts.spec.ts. The ⚠ counts a
// board's urgent and late tasks (board-real-data.regression.spec.ts): 0 on a board of its own.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { logIn, people, postJson, postTask, seed } from './support/session.js';

async function signedIn(browser: Browser, user: typeof seed.userA): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, user);
  return page;
}

async function openBoard(page: Page): Promise<void> {
  await page.goto(`/boards/${seed.boardId}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
}

// A Membro's: without Relatórios or Relatórios SQL in the profile, Relatórios is not offered
// (owner, 2026-12-11; an administrator's list is in empresa-coming-soon.regression.spec.ts).
const EMPRESA_SECTIONS = ['Projetos', 'Tarefas', 'Clientes', 'API'];

test('Empresa opens its sections from the keyboard, and Esc gives focus back', async ({
  browser,
}) => {
  const page = await signedIn(browser, seed.userB);
  await openBoard(page);
  const nav = page.getByRole('navigation', { name: 'Principal' });
  const empresa = nav.getByRole('button', { name: 'Empresa' });

  await empresa.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('menu', { name: 'Empresa' });
  await expect(menu.getByRole('menuitem')).toHaveText(
    EMPRESA_SECTIONS.map((section) => new RegExp(`^${section}`)),
  );
  await expect(empresa).toHaveAttribute('aria-expanded', 'true');
  await expect(menu.getByRole('menuitem', { name: 'Projetos' })).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Tarefas' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByRole('menuitem', { name: 'API', exact: true })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(empresa).toBeFocused();

  await empresa.click();
  await expect(menu).toBeVisible();
  await page.getByRole('main').click();
  await expect(menu).toHaveCount(0);

  await page.context().close();
});

test('Equipes lists the teams the person can see, and Eu goes to /eu', async ({ browser }) => {
  const page = await signedIn(browser, seed.userA);
  await postJson(page, '/api/v1/teams', { name: 'Suporte ao cliente' });
  await openBoard(page);
  const nav = page.getByRole('navigation', { name: 'Principal' });
  await expect(nav.getByRole('link', { name: 'Quadros' })).toHaveAttribute('aria-current', 'page');

  await nav.getByRole('link', { name: 'Equipes' }).click();
  await expect(page).toHaveURL(/\/equipes$/);
  await expect(page.getByRole('heading', { name: 'Equipes' })).toBeVisible();
  // The Equipes overview: one section per team.
  await expect(page.getByRole('region', { name: 'Suporte ao cliente' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Equipes' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Quadros' })).not.toHaveAttribute(
    'aria-current',
    'page',
  );

  await nav.getByRole('link', { name: 'Eu' }).click();
  await expect(page).toHaveURL(/\/eu$/);

  await page.context().close();
});

test('Buscar em tudo opens its results under the field; Esc closes them, then clears', async ({
  browser,
}) => {
  const page = await signedIn(browser, seed.userB);
  await openBoard(page);
  const search = page.getByRole('combobox', { name: 'Buscar em tudo' });
  await expect(search).toHaveAttribute('aria-expanded', 'false');

  // A word no task has: since Buscar em tudo searches for real, other specs' "boleto" tasks
  // would be found.
  await search.focus();
  await page.keyboard.type('xilofone');
  await expect(search).toHaveAttribute('aria-expanded', 'true');
  await expect(
    page.getByRole('status').filter({ hasText: 'Nada encontrado para “xilofone”.' }),
  ).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(search).toHaveAttribute('aria-expanded', 'false');
  await expect(search).toHaveValue('xilofone');
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');

  await page.context().close();
});

test('the ⚠ shows its count, and the reasons while hovered or focused', async ({ browser }) => {
  const page = await signedIn(browser, seed.userA);
  const quiet = await postJson<{ id: string }>(page, '/api/v1/boards', { name: 'Quadro calmo' });
  await page.goto(`/boards/${quiet.id}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  const alerts = page.getByRole('button', {
    name: 'Alertas do quadro: 0 urgentes, 0 atrasadas, 0 bloqueadas',
  });
  await expect(alerts).toHaveText('0');

  await alerts.hover();
  const tooltip = page.getByRole('tooltip');
  await expect(tooltip).toContainText('Precisam de atenção');
  await expect(tooltip).toContainText('Urgentes0');
  await expect(tooltip).toContainText('Atrasadas0');
  await expect(tooltip).toContainText('Bloqueadas0');
  await page.mouse.move(0, 400);
  await expect(tooltip).toHaveCount(0);

  await alerts.focus();
  await expect(tooltip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);

  await page.context().close();
});

test('Gráficos do sprint opens its five charts from the keyboard, and Esc gives focus back', async ({
  browser,
}) => {
  // Other specs may change the seed board's sprint dates; use dedicated chart history.
  const admin = await signedIn(browser, seed.userA);
  const { marcio } = await people(admin);
  const board = await postJson<{ id: string }>(admin, '/api/v1/boards', {
    name: 'Keyboard chart fixture',
    memberIds: [marcio.id],
  });
  await postTask(admin, {
    boardId: board.id,
    title: 'History for keyboard charts',
    estimateMinutes: 60,
  });
  await admin.context().close();
  const page = await signedIn(browser, seed.userB);
  await page.goto(`/boards/${board.id}`);
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  const button = page.getByRole('button', { name: 'Gráficos do sprint' });

  await button.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Gráficos do sprint' });
  await expect(dialog.getByRole('heading', { level: 3 })).toHaveText([
    'Burndown',
    'Burnup',
    'Mudança de escopo',
    'Fluxo acumulado',
    'Tempo de ciclo',
  ]);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(button).toBeFocused();

  await page.context().close();
});

test('Personalizar cards keeps a saved choice and drops a cancelled one', async ({ browser }) => {
  const page = await signedIn(browser, seed.userB);
  await openBoard(page);
  const button = page.getByRole('button', { name: 'Personalizar cards' });
  const panel = page.getByRole('dialog', { name: 'Personalizar cards' });
  const all = panel.getByRole('checkbox', { name: 'Todos' });
  const type = panel.getByRole('checkbox', { name: 'Tipo' });

  await button.click();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(all).toBeChecked();
  await all.uncheck();
  await expect(type).not.toBeChecked();
  await panel.getByRole('button', { name: 'Cancelar' }).click();
  await expect(panel).toHaveCount(0);

  await button.click();
  await expect(all).toBeChecked();
  await type.uncheck();
  await expect(all).toHaveJSProperty('indeterminate', true);
  await panel.getByRole('button', { name: 'Salvar', exact: true }).click();
  await expect(panel).toHaveCount(0);

  await button.click();
  await expect(type).not.toBeChecked();
  await expect(panel.getByRole('checkbox', { name: 'Projeto' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();

  // The choice is kept in the preferences now: give the other specs the seeded board's cards back.
  await page.request.patch('/api/v1/me/preferences', { data: { hiddenCardFieldsByBoard: {} } });
  await page.context().close();
});

test('the list of all tabs counts them, opens one in a window and closes them all', async ({
  browser,
}) => {
  const page = await signedIn(browser, seed.userB);
  const numbers: number[] = [];
  // Enough tabs to overflow the strip, which is when the button listing them all shows.
  const titles = ['Conferir a remessa', 'Responder o cliente'];
  for (let i = 3; i <= 9; i++) titles.push(`Aba a mais número ${i}`);
  for (const title of titles) {
    const task = await postTask<{ number: number }>(page, {
      boardId: seed.boardId,
      title,
    });
    numbers.push(task.number);
  }
  const saved = await page.request.patch('/api/v1/me/preferences', {
    data: { boardId: seed.boardId, taskTabs: numbers },
  });
  expect(saved.ok()).toBe(true);
  await page.goto(`/tasks/${numbers[0]}`);

  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  const pill = strip.getByRole('button', { name: 'Ver todas as abas abertas (9)' });
  const list = page.getByRole('group', { name: 'Todas as abas abertas' });
  await pill.click();
  await expect(list).toContainText('9 tarefas abertas');

  await list.getByRole('button', { name: `Abrir a tarefa ${numbers[1]} em janela` }).click();
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}\\?task=${numbers[1]}$`));
  await expect(page.getByRole('dialog').getByText('Responder o cliente').first()).toBeVisible();
  await page.goto(`/tasks/${numbers[0]}`);

  await pill.click();
  await list.getByRole('button', { name: 'Fechar todas' }).click();
  await expect(page).toHaveURL(new RegExp(`/boards/${seed.boardId}$`));
  await expect(strip.getByRole('link', { name: /^#\d+ / })).toHaveCount(0);

  await page.context().close();
});
