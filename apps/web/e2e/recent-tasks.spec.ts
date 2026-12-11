// Tarefas recentes (owner request 2026-12-11): the clock in the top bar lists the tasks a person
// opened last, newest first. A task's page, the task window over the board and a mini window count;
// a tab added by "Continuar aqui" that was not looked at does not. A click opens the task as every
// task link does, ↑/↓ and Esc work as in the other menus, and Limpar tudo empties the list. The
// theme button and "?" now sit in the account menu's name row. Screenshots of the panel and the
// menu, dark and light, at 1500 and 390 px, go to e2e/screenshots, beside the bell's panel.
//
// Each test signs in as a person it adds itself: a recent list is its owner's alone, and other
// specs open tasks as the seed's people while these run.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { accountMenu, accountMenuButton, switchTheme } from './support/account-menu.js';
import { findInColumn } from './support/board.js';
import { lowContrast } from './support/contrast.js';
import { createPerson, logIn, postJson, postTask, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/recent-tasks-${name}.png`, import.meta.url));

type Person = { username: string; password: string; name: string };

/** A new member of the seed's board, signed in in a browser of their own. */
async function newPerson(
  browser: Browser,
  purpose: string,
  name?: string,
): Promise<{ page: Page; person: Person }> {
  const admin = await (await browser.newContext()).newPage();
  await logIn(admin, seed.userA);
  const suffix = `${purpose}-${Date.now().toString(36)}`;
  const person = {
    username: `recentes-${suffix}`,
    password: 'uma-senha-longa-e2e',
    name: name ?? `Pessoa ${suffix}`,
  };
  const created = await createPerson<{ id: string }>(admin, { ...person, role: 'member' });
  await postJson(admin, `/api/v1/boards/${seed.boardId}/members`, { userId: created.id });
  await admin.context().close();
  const page = await (await browser.newContext()).newPage();
  await logIn(page, person);
  return { page, person };
}

async function newTask(page: Page, title: string): Promise<number> {
  return (await postTask<{ number: number }>(page, { boardId: seed.boardId, title })).number;
}

async function setPreferences(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.patch('/api/v1/me/preferences', { data });
  expect(res.ok()).toBe(true);
}

const clock = (page: Page) =>
  page.getByRole('banner').getByRole('button', { name: 'Tarefas recentes', exact: true });
const panel = (page: Page) => page.getByRole('dialog', { name: 'Tarefas recentes', exact: true });
const entries = (page: Page) => panel(page).locator('.recent-task__link');

async function openPanel(page: Page) {
  await clock(page).click();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).locator('.loading-placeholder')).toHaveCount(0);
}

async function listedNumbers(page: Page): Promise<string[]> {
  return (await entries(page).locator('.recent-task__number').allTextContents()).map((text) =>
    text.trim(),
  );
}

/** Opens the task's large window from its card, as "Abrir em janela" does. */
async function openInWindow(page: Page, number: number, title: string) {
  await findInColumn(page, 'Backlog', number);
  await page
    .getByRole('region', { name: 'Backlog', exact: true })
    .getByRole('article', { name: `#${number} ${title}` })
    .getByRole('button', { name: `Abrir em janela a tarefa ${number}` })
    .click();
  const window = page.getByRole('dialog', { name: `Tarefa ${number}` });
  await expect(window.getByRole('heading', { name: title })).toBeVisible();
  return window;
}

test('the clock lists what the person opened, newest first, and opens it as any task link', async ({
  browser,
}) => {
  const { page } = await newPerson(browser, 'fluxo');
  await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [] });
  const onPage = await newTask(page, 'Aberta na página');
  const inWindow = await newTask(page, 'Aberta na janela');
  const inMini = await newTask(page, 'Aberta na mini janela');
  const leftAside = await newTask(page, 'Só deixada nas abas');

  await openPanel(page);
  await expect(panel(page)).toContainText('As tarefas que você abrir aparecem aqui.');
  await expect(panel(page).getByRole('button', { name: 'Limpar tudo' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(clock(page)).toBeFocused();

  await page.goto(`/tasks/${onPage}`);
  await expect(page.getByRole('heading', { name: 'Aberta na página' })).toBeVisible();
  await page.goto(`/boards/${seed.boardId}`);
  const window = await openInWindow(page, inWindow, 'Aberta na janela');
  await page.keyboard.press('Escape');
  await expect(window).toHaveCount(0);
  const large = await openInWindow(page, inMini, 'Aberta na mini janela');
  await large.getByRole('button', { name: 'Mover para mini janela' }).click();
  await expect(page.getByRole('dialog', { name: `Tarefa #${inMini}`, exact: true })).toBeVisible();
  // Found with the search and opened with "Continuar aqui": its tab joins the strip, but nobody
  // looked at the task, so neither the search nor the new tab counts.
  await setPreferences(page, { openTasksIn: 'stayHere' });
  await page.reload();
  const search = page.getByRole('banner').getByRole('combobox', { name: 'Buscar em tudo' });
  await search.fill(String(leftAside));
  await expect(page.getByRole('option').first()).toContainText('Só deixada nas abas');
  await search.press('Enter');
  await expect(page.locator(`.task-tab a[href="/tasks/${leftAside}"]`)).toBeVisible();
  await expect(page).not.toHaveURL(new RegExp(`/tasks/${leftAside}$`));

  await openPanel(page);

  expect(await listedNumbers(page)).toEqual([`#${inMini}`, `#${inWindow}`, `#${onPage}`]);
  await expect(entries(page).first()).toContainText('Aberta na mini janela');
  await expect(entries(page).first()).toContainText(`${seed.boardName} ·`);
  await expect(entries(page).first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(entries(page).nth(1)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(entries(page).nth(2)).toBeFocused();

  // A click goes where every task link goes: with "Ir para a aba", to the task. The mini window
  // goes first: it floats over every menu, the bell's included (mini-windows.css).
  await page.keyboard.press('Escape');
  await page
    .getByRole('dialog', { name: `Tarefa #${inMini}`, exact: true })
    .getByRole('button', { name: 'Fechar a janela' })
    .click();
  await setPreferences(page, { openTasksIn: 'goToTab' });
  await page.reload();
  await openPanel(page);
  await entries(page).filter({ hasText: 'Aberta na página' }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/tasks/${onPage}$`));
  await expect(page.getByRole('heading', { name: 'Aberta na página' })).toBeVisible();

  await openPanel(page);
  expect((await listedNumbers(page))[0]).toBe(`#${onPage}`);
  await panel(page).getByRole('button', { name: 'Limpar tudo' }).click();
  await expect(entries(page)).toHaveCount(0);
  await expect(panel(page)).toContainText('As tarefas que você abrir aparecem aqui.');
  await page.context().close();
});

/** Records an opening the way the task screen does, without going through the screen. */
async function recordOpened(page: Page, number: number): Promise<void> {
  const res = await page.request.post(`/api/v1/tasks/${number}/opened`);
  expect(res.status()).toBe(204);
}

/** Whether entry `index` is wholly inside the list's visible part, and whether it shows at all. */
async function entryVisibility(page: Page, index: number) {
  return panel(page)
    .locator('.recent-tasks__list')
    .evaluate((list, at) => {
      const shown = list.getBoundingClientRect();
      const entry = list.children[at]!.getBoundingClientRect();
      return {
        whole: entry.top >= shown.top - 1 && entry.bottom <= shown.bottom + 1,
        partly: entry.top < shown.bottom - 1 && entry.bottom > shown.top + 1,
      };
    }, index);
}

// Owner, 2026-12-11: "we list 5 task for height then scroll". Titles of one and two lines alike.
test('the list is five tasks high and the rest scroll, wide and on a phone', async ({
  browser,
}) => {
  const { page } = await newPerson(browser, 'cinco');
  const titles = [
    'Primeira',
    'Uma tarefa com um título bem longo, que ocupa duas linhas inteiras no painel das recentes',
    'Terceira',
    'Outra tarefa de título comprido, para que a lista misture entradas de uma e de duas linhas',
    'Quinta',
    'Sexta',
    'Sétima',
  ];
  for (const title of titles) await recordOpened(page, await newTask(page, title));

  for (const size of [
    { width: 1500, height: 900 },
    { width: 390, height: 812 },
  ]) {
    await page.setViewportSize(size);
    await openPanel(page);
    await expect(entries(page)).toHaveCount(7);
    for (const index of [0, 1, 2, 3, 4]) {
      expect((await entryVisibility(page, index)).whole, `entry ${index + 1}`).toBe(true);
    }
    expect((await entryVisibility(page, 5)).partly, 'the sixth starts below').toBe(false);

    await entries(page).nth(4).focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(entries(page).nth(6)).toBeFocused();
    expect((await entryVisibility(page, 6)).whole, 'the seventh scrolled into view').toBe(true);
    await page.keyboard.press('Escape');
  }
  await page.context().close();
});

test('a reload that brings back mini windows does not reorder the list', async ({ browser }) => {
  const { page } = await newPerson(browser, 'recarga');
  await setPreferences(page, { openTasksIn: 'goToTab', taskTabs: [] });
  const inMini = await newTask(page, 'Fica na mini janela');
  const later = await newTask(page, 'Aberta depois');
  await page.goto(`/boards/${seed.boardId}`);
  const large = await openInWindow(page, inMini, 'Fica na mini janela');
  await large.getByRole('button', { name: 'Mover para mini janela' }).click();
  await page.goto(`/tasks/${later}`);
  await expect(page.getByRole('heading', { name: 'Aberta depois' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('dialog', { name: `Tarefa #${inMini}`, exact: true })).toBeVisible();
  await openPanel(page);

  expect(await listedNumbers(page)).toEqual([`#${later}`, `#${inMini}`]);
  await page.context().close();
});

test('the account menu holds the theme and the shortcuts, and a long name never covers them', async ({
  browser,
}) => {
  const longName = 'Maria Aparecida dos Santos Albuquerque de Oliveira Figueiredo';
  const { page } = await newPerson(browser, 'menu', longName);
  await page.goto('/boards');
  const banner = page.getByRole('banner');
  await expect(banner.getByRole('button', { name: /tema/ })).toHaveCount(0);
  await expect(banner.getByRole('button', { name: 'Abrir atalhos de teclado' })).toHaveCount(0);

  await accountMenuButton(page).click();
  const menu = accountMenu(page);
  const name = menu.locator('.menu__name');
  await expect(name).toHaveAttribute('title', longName);
  const nameBox = (await name.boundingBox())!;
  const themeButton = menu.getByRole('menuitem', { name: 'Mudar para o tema claro' });
  const helpButton = menu.getByRole('menuitem', { name: 'Abrir atalhos de teclado' });
  const themeBox = (await themeButton.boundingBox())!;
  const menuBox = (await menu.boundingBox())!;
  expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(themeBox.x);
  expect(themeBox.x + themeBox.width).toBeLessThanOrEqual(menuBox.x + menuBox.width);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(await name.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);

  // The theme changes with the menu open; ↑ from Meu perfil reaches the two buttons.
  await themeButton.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Mudar para o tema escuro' })).toBeFocused();
  await menu.getByRole('menuitem', { name: 'Mudar para o tema escuro' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await menu.getByRole('menuitem', { name: 'Meu perfil' }).focus();
  await page.keyboard.press('ArrowUp');
  await expect(helpButton).toBeFocused();

  // "?" closes the menu and opens the help; closing it puts focus back on the avatar.
  await page.keyboard.press('Enter');
  const help = page.getByRole('dialog', { name: 'Atalhos de teclado', exact: true });
  await expect(help).toBeVisible();
  await expect(menu).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(help).toHaveCount(0);
  await expect(accountMenuButton(page)).toBeFocused();

  // The ? key still opens the help without the menu.
  await page.locator('body').press('?');
  await expect(help).toBeVisible();
  await expect(menu).toHaveCount(0);
  await page.context().close();
});

for (const theme of ['dark', 'light'] as const) {
  for (const width of [1500, 390]) {
    test(`the panel and the account menu look part of the top bar (${theme}, ${width} px)`, async ({
      browser,
    }) => {
      const { page } = await newPerson(browser, `look-${theme}-${width}`);
      await page.setViewportSize({ width, height: 900 });
      for (const title of [
        'Corrigir o cálculo do imposto na nota de serviço emitida pelo aplicativo do assinante',
        'Revisar o contrato',
        'Daily Scrum',
      ]) {
        const number = await newTask(page, title);
        await page.request.post(`/api/v1/tasks/${number}/opened`);
      }
      await page.goto('/boards');
      await switchTheme(page, theme);

      await openPanel(page);
      await expect(entries(page)).toHaveCount(3);
      const panelBox = (await panel(page).boundingBox())!;
      expect(panelBox.x).toBeGreaterThanOrEqual(0);
      expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(width);
      await expect.poll(() => lowContrast(page), { message: `panel-${theme}` }).toEqual([]);
      await page.screenshot({ path: screenshot(`panel-${theme}-${width}`) });
      await page.keyboard.press('Escape');

      await page
        .getByRole('banner')
        .getByRole('button', { name: /^Notificações/ })
        .click();
      await page.screenshot({ path: screenshot(`bell-${theme}-${width}`) });
      await page.keyboard.press('Escape');

      await accountMenuButton(page).click();
      await expect(accountMenu(page)).toBeVisible();
      const menuBox = (await accountMenu(page).boundingBox())!;
      expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(width);
      await expect.poll(() => lowContrast(page), { message: `menu-${theme}` }).toEqual([]);
      await page.screenshot({ path: screenshot(`account-menu-${theme}-${width}`) });
      await page.context().close();
    });
  }
}
