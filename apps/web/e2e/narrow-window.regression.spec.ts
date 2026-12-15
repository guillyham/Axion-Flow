// Regressions found by the window-size sweep (viewport-sweep.spec.ts, owner report 2026-12-03),
// one test per bug. The owner's own examples come first, at the 450×670 window they saw them in:
// the column ⋯ menu opened up past the window's top, the card ⋯ menu sat among the cards, and the
// top bar ran off the right edge. The others are what the sweep found next to them.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { moveToTopOfColumn } from './support/board.js';
import { pickIn } from './support/pickers.js';
import { logIn, people, postJson, postTask, seed } from './support/session.js';
import { openCompanySettings } from './support/settings.js';
import { openEquipesUnfolded } from './support/teams.js';

type Box = { x: number; y: number; width: number; height: number };

const OWNER_WINDOW = { width: 450, height: 670 };

async function box(locator: Locator): Promise<Box> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('not on the screen');
  return found;
}

/** Every edge of `locator` inside the window. */
async function expectInsideTheWindow(page: Page, locator: Locator): Promise<void> {
  const { x, y, width, height } = await box(locator);
  const window = page.viewportSize()!;
  expect(x).toBeGreaterThanOrEqual(0);
  expect(y).toBeGreaterThanOrEqual(0);
  expect(x + width).toBeLessThanOrEqual(window.width);
  expect(y + height).toBeLessThanOrEqual(window.height);
}

/** Nothing covers `locator` at its centre: what a click there reaches is inside it. */
async function expectOnTop(locator: Locator): Promise<void> {
  const isOnTop = await locator.evaluate((element) => {
    const { left, top, width, height } = element.getBoundingClientRect();
    const hit = document.elementFromPoint(left + width / 2, top + height / 2);
    return hit !== null && element.contains(hit);
  });
  expect(isOnTop).toBe(true);
}

async function pageWidth(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth);
}

const column = (page: Page, stage: string) =>
  page.getByRole('region', { name: stage, exact: true });

/**
 * A task first in the board's Backlog, among the cards the column shows however many the other
 * specs left there, with a title long enough to fill its card.
 */
async function backlogTask(page: Page): Promise<number> {
  const task = await postTask<{ number: number }>(page, {
    boardId: seed.boardId,
    title: 'Implementar melhorias nos avisos de envio do painel de pedidos',
  });
  await moveToTopOfColumn(page, seed.boardId, 'Backlog', task.number);
  return task.number;
}

async function openBoard(page: Page, window: { width: number; height: number }) {
  await page.setViewportSize(window);
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);
  await expect(column(page, 'Backlog')).toBeVisible();
}

for (const window of [OWNER_WINDOW, { width: 1366, height: 768 }]) {
  test(`at ${window.width}×${window.height} the column ⋯ menu opens wholly inside the window`, async ({
    page,
  }) => {
    await openBoard(page, window);

    await column(page, 'Backlog').getByRole('button', { name: 'Opções da coluna Backlog' }).click();

    const menu = page.getByRole('menu', { name: 'Opções da coluna Backlog' });
    await expectInsideTheWindow(page, menu);
    await expectOnTop(menu);
    // Taller than the room it has, it scrolls inside: its last item can still be reached. (Placing
    // the menu again on its own scroll once sent it back to its top.)
    const lastItem = menu.getByRole('menuitem').last();
    await lastItem.scrollIntoViewIfNeeded();
    await expectInsideTheWindow(page, lastItem);
  });
}

test('at 450×670 the card ⋯ menu opens inside the window, over the cards around it', async ({
  page,
}) => {
  await openBoard(page, OWNER_WINDOW);
  const number = await backlogTask(page);
  await page.reload();

  await column(page, 'Backlog')
    .getByRole('button', { name: `Ações da tarefa ${number}` })
    .click();

  const menu = page.getByRole('menu', { name: `Ações da tarefa ${number}` });
  await expectInsideTheWindow(page, menu);
  await expectOnTop(menu);
  await expectOnTop(menu.getByRole('menuitem', { name: 'Apagar' }));
});

test('at 450×670 the top bar keeps every button inside the window, with no sideways scroll', async ({
  page,
}) => {
  await openBoard(page, OWNER_WINDOW);

  expect(await pageWidth(page)).toBeLessThanOrEqual(OWNER_WINDOW.width);
  const banner = page.getByRole('banner');
  for (const name of [
    'Nova tarefa',
    'Configurações',
    'Menu da sua conta',
    'Buscar em tudo',
  ] as const) {
    const control =
      name === 'Buscar em tudo'
        ? banner.getByRole('combobox', { name })
        : banner.getByRole('button', { name, exact: true });
    await expectInsideTheWindow(page, control);
  }
  await expectInsideTheWindow(page, banner.getByRole('button', { name: /^Notificações/ }));
});

test('at 450×670 the open filters float over the board instead of squeezing its columns', async ({
  page,
}) => {
  await openBoard(page, OWNER_WINDOW);

  const columns = await box(page.locator('.board-area__main'));
  expect(columns.width).toBeGreaterThan(OWNER_WINDOW.width / 2);
});

test('at 450×670 the notifications panel opens inside the window', async ({ page }) => {
  await openBoard(page, OWNER_WINDOW);

  await page
    .getByRole('banner')
    .getByRole('button', { name: /^Notificações/ })
    .click();

  await expectInsideTheWindow(page, page.getByRole('dialog', { name: 'Notificações' }));
});

test('at 1366×768 the new task form’s date picker shows whole, not cut by the form', async ({
  page,
}) => {
  await openBoard(page, { width: 1366, height: 768 });
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  await pickIn(form, 'Tipo', 'Desenvolvimento');

  await form.getByRole('button', { name: 'Entrega desejada: sem data. Definir' }).click();

  const picker = page.getByRole('dialog', { name: 'Escolher a entrega desejada' });
  await expectInsideTheWindow(page, picker);
  await expectOnTop(picker.getByRole('button', { name: /^31 de / }));
});

test('at 450×670 the new task form folds into one column, its title full width', async ({
  page,
}) => {
  await openBoard(page, OWNER_WINDOW);
  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });

  const title = await box(form.getByRole('textbox', { name: 'Título da tarefa' }));
  const dialog = await box(form);
  expect(title.width).toBeGreaterThan(dialog.width / 2);
});

test('at 450×670 the task’s tab shows its title, with the details under it', async ({ page }) => {
  await openBoard(page, OWNER_WINDOW);
  const number = await backlogTask(page);

  await page.goto(`/tasks/${number}`);

  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const title = await box(page.getByRole('heading', { level: 1 }));
  const details = await box(page.getByRole('complementary'));
  expect(details.y).toBeGreaterThanOrEqual(title.y + title.height);
});

test('at 450×670 every Configurações › Tipos row keeps its buttons within reach', async ({
  page,
}) => {
  await openBoard(page, OWNER_WINDOW);
  const panel = await openCompanySettings(page);

  const edit = panel.getByRole('button', { name: 'Editar Desenvolvimento' });
  await edit.scrollIntoViewIfNeeded();
  await expectInsideTheWindow(page, edit);
  await expectOnTop(edit);
});

test('at 375×812 a locked team’s row in Configurações › Equipes keeps every button within reach', async ({
  page,
}) => {
  // A team row has the most buttons of any list, and a locked one also its "Bloqueada" chip: in
  // one line they ran past the modal's edge (viewport sweep, 2026-12-04).
  await page.setViewportSize({ width: 375, height: 812 });
  await logIn(page, seed.userA);
  const name = `Equipe bloqueada ${Date.now().toString(36)}`;
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', { name });
  const locked = await page.request.patch(`/api/v1/teams/${team.id}`, {
    data: { isLocked: true },
  });
  expect(locked.ok()).toBe(true);
  await page.goto(`/boards/${seed.boardId}`);
  const panel = await openCompanySettings(page);
  await panel.getByRole('tab', { name: 'Equipes', exact: true }).click();

  // Measured where they are: scrolling one into view would also scroll a box that hides its
  // overflow, which a person cannot do.
  const row = panel.getByRole('listitem').filter({ hasText: name });
  await expect(row).toBeVisible();
  for (const button of await row.getByRole('button').all()) {
    const { x, width } = await box(button);
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x + width).toBeLessThanOrEqual(375);
  }
});

test('at 768×1024 Configurações › Perfis keeps its switches inside the window', async ({
  page,
}) => {
  await openBoard(page, { width: 768, height: 1024 });
  const panel = await openCompanySettings(page);

  await panel.getByRole('tab', { name: 'Perfis' }).click();

  const lastSwitch = panel.locator('button.switch').last();
  // The editor is drawn again while the profiles load, which may replace the switch meanwhile.
  await expect(() => lastSwitch.scrollIntoViewIfNeeded({ timeout: 1000 })).toPass();
  await expectInsideTheWindow(page, lastSwitch);
});

test('at 768×1024 Tarefas scrolls its table inside its frame, never the page sideways', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await logIn(page, seed.userA);

  await page.goto('/tarefas');
  await expect(page.getByRole('heading', { name: 'Tarefas' })).toBeVisible();
  await expect(page.locator('.list-table__row').first()).toBeVisible();

  expect(await pageWidth(page)).toBeLessThanOrEqual(768);
});

test('at 450×670 the Eu tabs scroll sideways instead of running off the window', async ({
  page,
}) => {
  await page.setViewportSize(OWNER_WINDOW);
  await logIn(page, seed.userA);

  await page.goto('/eu');

  const lastTab = page.getByRole('tab').last();
  await lastTab.scrollIntoViewIfNeeded();
  await expectInsideTheWindow(page, lastTab);
  expect(await pageWidth(page)).toBeLessThanOrEqual(OWNER_WINDOW.width);
});

test('at 375×812 the board’s Automações tabs keep each name on one line and scroll sideways', async ({
  page,
}) => {
  // Since Criar em outro quadro became a third tab, the strip squeezed its names onto three lines
  // and cut the last tab off (viewport sweep, 2026-12-04).
  await openBoard(page, { width: 375, height: 812 });
  await page.getByRole('button', { name: 'Configurações do quadro' }).click();
  const tabs = page
    .getByRole('dialog', { name: 'Configurações do quadro' })
    .getByRole('tablist', { name: 'Automações do quadro' });
  const strip = await box(tabs);

  for (const tab of await tabs.getByRole('tab').all()) {
    await tab.scrollIntoViewIfNeeded();
    const { x, width, height } = await box(tab);
    expect(height).toBeLessThan(40);
    expect(x).toBeGreaterThanOrEqual(strip.x - 1);
    expect(x + width).toBeLessThanOrEqual(strip.x + strip.width + 1);
  }
  expect(await pageWidth(page)).toBeLessThanOrEqual(375);
});

test('at 450×670 Configurações › Feriados stays inside the window, the same size as other tabs', async ({
  page,
}) => {
  await openBoard(page, OWNER_WINDOW);
  const panel = await openCompanySettings(page);
  const firstTab = await box(panel);

  await panel.getByRole('tab', { name: 'Feriados' }).click();

  await expect(panel.locator('.holiday-calendar')).toBeVisible();
  await expectInsideTheWindow(page, panel);
  expect(await box(panel)).toEqual(firstTab);
});

test('at 1366×768 the search results open under the field, inside the window', async ({ page }) => {
  await openBoard(page, { width: 1366, height: 768 });
  await backlogTask(page);
  const field = page.getByRole('banner').getByRole('combobox', { name: 'Buscar em tudo' });

  await field.fill('Implementar');

  const results = page.locator('.search-everything__panel');
  await expect(page.getByRole('listbox')).toBeVisible();
  await expectInsideTheWindow(page, results);
  const fieldBox = await box(field);
  const resultsBox = await box(results);
  expect(resultsBox.x).toBeLessThan(fieldBox.x + fieldBox.width);
  expect(resultsBox.x + resultsBox.width).toBeGreaterThan(fieldBox.x);
});

test('at 375×812 the count of open tabs stays clear of the board’s tools', async ({ page }) => {
  await openBoard(page, { width: 375, height: 812 });
  for (let opened = 0; opened < 3; opened++) {
    await page.goto(`/tasks/${await backlogTask(page)}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  }
  await page.goto(`/boards/${seed.boardId}`);

  const count = page.getByRole('button', { name: /^Ver todas as abas abertas/ });
  await expectOnTop(count);
  await count.click();
  await expectInsideTheWindow(page, page.getByRole('group', { name: 'Todas as abas abertas' }));
});

test('at 375×812 a single open task tab settles: its screen shows instead of the error page', async ({
  page,
}) => {
  await openBoard(page, { width: 375, height: 812 });
  await page.request.patch('/api/v1/me/preferences', {
    data: { theme: 'dark', boardId: seed.boardId, taskTabs: [], openDoneStages: [] },
  });
  const number = await backlogTask(page);

  await page.goto(`/tasks/${number}`);

  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('Algo deu errado nesta tela')).toHaveCount(0);
});

test('at 450×670 a team on Equipes scrolls its wide table inside its frame, never the page sideways', async ({
  page,
}) => {
  await page.setViewportSize(OWNER_WINDOW);
  await logIn(page, seed.userA);
  const { ana } = await people(page);
  const team = await postJson<{ id: string }>(page, '/api/v1/teams', {
    name: `Equipe estreita ${Date.now()}`,
  });
  await postJson(page, `/api/v1/teams/${team.id}/members`, { userId: ana.id });

  await openEquipesUnfolded(page);
  await expect(page.locator('.team-overview__table').first()).toBeVisible();

  expect(await pageWidth(page)).toBeLessThanOrEqual(OWNER_WINDOW.width);
});
