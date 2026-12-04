// The product's name and logo (Axion Flow, 2026-11-29): the tab title, the favicon, the mark in
// the top bar and the logo on the login screen, each named "Axion Flow" for screen readers and
// drawn with at least 3:1 contrast in both themes.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { lowContrast } from './support/contrast.js';
import { logIn, seed } from './support/session.js';

const screenshot = (name: string) =>
  fileURLToPath(new URL(`./screenshots/brand/${name}.png`, import.meta.url));

async function pageInTheme(browser: Browser, theme: 'dark' | 'light'): Promise<Page> {
  const context = await browser.newContext();
  await context.addInitScript((value) => localStorage.setItem('rr.theme', value), theme);
  return context.newPage();
}

test('the tab is titled Axion Flow and its icon is the SVG mark, with PNG fallbacks', async ({
  page,
}) => {
  await page.goto('/login');
  await expect(page).toHaveTitle('Axion Flow');
  await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveAttribute(
    'href',
    '/favicon.svg',
  );
  await expect(page.locator('link[rel="icon"][type="image/png"]')).toHaveAttribute(
    'href',
    '/favicon-32.png',
  );
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
    'href',
    '/apple-touch-icon.png',
  );
  const favicon = await page.request.get('/favicon.svg');
  expect(favicon.ok()).toBe(true);
  expect(await favicon.text()).toContain('<svg');
  // Tab strips that only ask for /favicon.ico (the Claude app's browser pane showed a globe).
  const ico = await page.request.get('/favicon.ico');
  expect(ico.ok()).toBe(true);
  expect(ico.headers()['content-type']).toMatch(/icon/);
});

for (const theme of ['dark', 'light'] as const) {
  test(`the login screen shows the Axion Flow logo, readable in ${theme}`, async ({ browser }) => {
    const page = await pageInTheme(browser, theme);
    await page.goto('/login');
    const logo = page.getByRole('img', { name: 'Axion Flow' });
    await expect(logo).toBeVisible();
    await expect(page.getByRole('form', { name: 'Entrar no Axion Flow' })).toBeVisible();
    expect(await lowContrast(page)).toEqual([]);
    await page.screenshot({ path: screenshot(`login-${theme}`) });
    await page.context().close();
  });

  test(`the top bar starts with the Axion Flow mark, the assistant's dock, readable in ${theme}`, async ({
    browser,
  }) => {
    const page = await pageInTheme(browser, theme);
    await logIn(page, seed.userB);
    // Signed in, the saved preference decides the theme, not the browser's copy.
    const saved = await page.request.patch('/api/v1/me/preferences', { data: { theme } });
    expect(saved.ok()).toBe(true);
    await page.goto(`/boards/${seed.boardId}`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const bar = page.getByRole('banner');
    // The mark opens the history assistant (user request 2026-12-03); Quadros is the way home.
    const home = bar.getByRole('button', { name: 'Assistente do histórico', exact: true });
    await expect(home).toBeVisible();
    await expect(home).toHaveAttribute('aria-haspopup', 'dialog');
    // It sits left of the sections, as the first thing in the bar.
    const homeBox = await home.boundingBox();
    const boardsBox = await bar.getByRole('link', { name: 'Quadros' }).boundingBox();
    expect(homeBox!.x).toBeLessThan(boardsBox!.x);
    expect(await lowContrast(page)).toEqual([]);
    await bar.screenshot({ path: screenshot(`top-bar-${theme}`) });
    await page.context().close();
  });
}
