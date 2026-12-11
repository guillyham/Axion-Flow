// Themes in a real browser (plan: front end slice 1, Task 6; spec §25): both themes reach WCAG AA
// on the screens that exist, the theme survives a reload without a dark first frame, and it follows
// the person to another browser because it is saved on the server.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import type { E2eSeed } from './support/api-server.js';
import { openAccountMenu, switchTheme } from './support/account-menu.js';

const seed = JSON.parse(process.env.RR_E2E_SEED ?? 'null') as E2eSeed;
const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/${name}.png`, import.meta.url));
const seededTitle = 'Análise sobre relatórios enviados pelo suporte';
const user = () => seed.userA;

async function logIn(page: Page): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Usuário').fill(user().username);
  await page.getByLabel('Senha', { exact: true }).fill(user().password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Quadros' })).toBeVisible();
}

/** Contrast is polled so a colour transition after a theme switch can settle first. */
async function expectAaContrast(page: Page, where: string): Promise<void> {
  await expect.poll(() => lowContrast(page), { message: `contrast on ${where}` }).toEqual([]);
}

/**
 * The shell's popovers: board switcher and account menu, each opened and checked. The list of all
 * tabs shows only on an overflowing strip; top-bar-sections-look.spec.ts checks its contrast.
 */
async function expectAaContrastInMenus(page: Page, theme: string): Promise<void> {
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  const menus = [
    { opener: strip.getByRole('button', { name: 'Trocar de quadro' }), name: 'board switcher' },
    { opener: page.getByRole('button', { name: 'Menu da sua conta' }), name: 'account menu' },
  ];
  for (const { opener, name } of menus) {
    await opener.click();
    await expect(opener).toHaveAttribute('aria-expanded', 'true');
    await expectAaContrast(page, `${name} (${theme})`);
    await page.keyboard.press('Escape');
    await expect(opener).toHaveAttribute('aria-expanded', 'false');
  }
}

async function savedTheme(page: Page): Promise<string> {
  const me = (await (await page.request.get('/api/v1/auth/me')).json()) as {
    preferences: { theme: string };
  };
  return me.preferences.theme;
}

/** A fresh browser whose localStorage already holds `rr.theme` (or nothing for `null`). */
async function contextWithStoredTheme(browser: Browser, theme: 'dark' | 'light' | null) {
  const context = await browser.newContext();
  if (theme) {
    await context.addInitScript((value) => localStorage.setItem('rr.theme', value), theme);
  }
  return context;
}

test.afterAll(async ({ browser }) => {
  // Leave the shared seed user on the default theme for whatever runs next.
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page);
  await page.request.patch('/api/v1/me/preferences', { data: { theme: 'dark' } });
  await context.close();
});

test('the contrast check reports what fails and spares the exceptions', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible();
  await page.evaluate(() => {
    const box = document.createElement('div');
    box.style.background = '#ffffff';
    box.innerHTML = `
      <p style="color:#777777">grey text</p>
      <p style="color:#777777;font-size:24px">large grey</p>
      <p style="color:rgb(0 0 0 / 0.3)">faint alpha</p>
      <button disabled style="color:#cccccc;background:#ffffff">disabled</button>
      <input type="checkbox" checked style="color:#ffffff" aria-label="a switch">
      <span style="color:#ffffff"><svg width="16" height="16"><path d="M0 0h16v16" stroke="currentColor"/></svg></span>`;
    document.body.prepend(box);
  });
  const report = await lowContrast(page);
  expect(report).toContainEqual(expect.stringMatching(/^4\.48 text "grey text"/));
  expect(report).toContainEqual(expect.stringMatching(/ text "faint alpha"/));
  expect(report).toContainEqual(expect.stringMatching(/^1\.00 icon /));
  expect(report.join('\n')).not.toMatch(/large grey|disabled/);
  // Regression: a checkbox never draws its value ("on"), so its colour is not text.
  expect(report.join('\n')).not.toMatch(/a switch|"on"/);
});

test('the login page reaches AA in both themes', async ({ browser }) => {
  for (const theme of ['dark', 'light'] as const) {
    const context = await contextWithStoredTheme(browser, theme);
    const page = await context.newPage();
    await page.goto('/login');
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible();
    await expectAaContrast(page, `login (${theme})`);
    await context.close();
  }
});

test('board and task screens reach AA in both themes; light is saved, survives a reload without a dark frame and follows the person', async ({
  browser,
}) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page);
  // No task tabs left by earlier specs (the e2e users are shared), so the strip holds only the one
  // opened below.
  await page.request.patch('/api/v1/me/preferences', { data: { taskTabs: [] } });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  // A task tab open, so the strip shows the board tab and a task tab; then back on the board.
  await page.getByRole('main').getByRole('link', { name: seed.boardName }).click();
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: seededTitle }).click();
  await expect(page.getByRole('heading', { name: seededTitle })).toBeVisible();
  const strip = page.getByRole('navigation', { name: 'Quadro e tarefas abertas' });
  await expect(strip.getByRole('link', { name: /^#\d+ / })).toBeVisible();
  await expectAaContrast(page, 'task (dark)');
  await strip.getByRole('link', { name: seed.boardName }).click();
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  await expectAaContrast(page, 'board (dark)');
  await expectAaContrastInMenus(page, 'dark');

  await switchTheme(page, 'light');
  const menu = await openAccountMenu(page);
  await expect(menu.getByRole('menuitem', { name: 'Mudar para o tema escuro' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expectAaContrast(page, 'board (light)');
  await expectAaContrastInMenus(page, 'light');
  await page.screenshot({ path: screenshot('board-light') });
  await expect.poll(() => savedTheme(page)).toBe('light');

  // Reload: every value data-theme takes, from the first one, must be light (no dark frame).
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __themes: string[] }).__themes = seen;
    // Init scripts run before <html> exists, so watch the document for it.
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.target === document.documentElement) {
          seen.push(document.documentElement.dataset.theme ?? '');
        }
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-theme'] });
  });
  await page.reload();
  await expect(page.getByRole('region', { name: 'Backlog' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const themes = await page.evaluate(() => (window as unknown as { __themes: string[] }).__themes);
  expect(themes.length, 'data-theme was set during load').toBeGreaterThan(0);
  expect(themes, 'every data-theme value during load').toEqual(themes.map(() => 'light'));

  await page.getByRole('main').getByRole('link', { name: seededTitle }).click();
  await expect(page.getByRole('heading', { name: seededTitle })).toBeVisible();
  await expect(strip.getByRole('link', { name: /^#\d+ / })).toBeVisible();
  await expectAaContrast(page, 'task (light)');
  await context.close();

  // Another browser (empty localStorage): the saved light theme comes from the server.
  const other = await contextWithStoredTheme(browser, null);
  const otherPage = await other.newPage();
  await logIn(otherPage);
  await expect(otherPage.locator('html')).toHaveAttribute('data-theme', 'light');
  const otherMenu = await openAccountMenu(otherPage);
  await expect(otherMenu.getByRole('menuitem', { name: 'Mudar para o tema escuro' })).toBeVisible();
  await otherPage.keyboard.press('Escape');
  await expectAaContrast(otherPage, 'board list (light)');
  await other.close();
});
